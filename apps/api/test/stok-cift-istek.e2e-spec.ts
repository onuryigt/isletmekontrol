/**
 * Aynı belgeye aynı anda gelen iki istek stoğu iki kez değiştirmez: birinci
 * istek işler, ikinci güncel durumu görür (durum değiştiyse 409). Ters sırayla
 * kilitlenen istekler de birbirini düşürmez.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { createTestApp, signup, SignedUp, testEnv } from './helpers';
import { posKit } from './pos-helpers';
import { codes, raceKit } from './yaris-kit';

jest.setTimeout(180_000);

const day = (back = 0) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() - back * 86_400_000));

describe('stok belgelerinde aynı anda gelen istekler', () => {
  let app: INestApplication;
  let db: Client;
  let holder: Client;
  let A: SignedUp;
  let depo1: string;
  let depo2: string;
  /** İkinci işletmenin deposu. */
  let depo3: string;
  let un: string;
  let tuz: string;
  let un3: string;
  let sut: string;
  let business2: string;
  let kg: string;
  let reasonId: string;
  let categoryId: string;
  const { api, invite } = posKit(() => app, () => A);
  const { race, row } = raceKit(() => db, () => holder);
  const post = (url: string, body: object = {}) => () => api(A).post(url).send(body);
  const put = (url: string, body: object) => () => api(A).put(url).send(body);

  const level = async (warehouseId: string, productId: string) =>
    Number((await db.query(`SELECT COALESCE(sum(quantity), 0) AS q FROM stock_levels WHERE warehouse_id = $1 AND product_id = $2`, [warehouseId, productId])).rows[0].q);
  /** Bakiye her zaman hareketlerin toplamıdır. */
  const levelsMatchMoves = async () => {
    const r = await db.query(
      `SELECT l.id FROM stock_levels l WHERE l.account_id = $1 AND l.quantity <>
        COALESCE((SELECT sum(m.quantity) FROM stock_movements m WHERE m.warehouse_id = l.warehouse_id AND m.product_id = l.product_id), 0)`,
      [A.accountId],
    );
    expect(r.rowCount).toBe(0);
  };
  const line = (productId: string, quantity: number, unitPrice?: number) => ({ productId, quantity, unitId: kg, ...(unitPrice ? { unitPrice } : {}) });
  const send = async (lines: object[], extra: object = {}) => (await api(A).post('/stock/transfers').send({ sourceWarehouseId: depo1, targetWarehouseId: depo2, lines, ...extra }).expect(201)).body;
  const entry = async (warehouseId: string, lines: object[]) => (await api(A).post('/stock/entries').send({ warehouseId, lines }).expect(201)).body.id as string;
  const card = async (name: string, businessId = A.businessId, category = categoryId, extra: object = {}) =>
    (await api(A).post('/stock/products').send({ businessId, categoryId: category, name, unitId: kg, type: 'RAW', requestable: true, ...extra }).expect(201)).body.id as string;
  const warehouse = async (name: string) => (await api(A).post('/stock/warehouses').send({ branchId: A.branchId, name }).expect(201)).body.id as string;

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    holder = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    await holder.connect();
    A = await signup(app, 'Çift İstek');
    for (const m of ['STOCK', 'FINANCE']) await api(A).put(`/modules/${m}`).send({ enabled: true }).expect(200);
    const branch2 = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    business2 = (await api(A).post('/businesses').send({ name: 'İkinci işletme' }).expect(201)).body.id;
    const branch3 = (await api(A).post('/branches').send({ businessId: business2, name: 'Moda' }).expect(201)).body.id;
    kg = (await api(A).get('/stock/units').expect(200)).body.items.find((u: any) => u.abbreviation === 'kg').id;
    const list = (await api(A).get('/stock/warehouses').expect(200)).body.items;
    const of = (branchId: string) => list.find((w: any) => w.branchId === branchId).id;
    [depo1, depo2, depo3] = [of(A.branchId), of(branch2), of(branch3)];
    categoryId = (await api(A).post('/stock/categories').send({ businessId: A.businessId, name: 'Kuru gıda' }).expect(201)).body.id;
    const category2 = (await api(A).post('/stock/categories').send({ businessId: business2, name: 'Kuru gıda' }).expect(201)).body.id;
    un = await card('Un');
    tuz = await card('Tuz');
    sut = await card('Süt', A.businessId, categoryId, { trackLots: true });
    un3 = await card('Un', business2, category2);
    await card('Tuz', business2, category2);
    reasonId = (await api(A).get('/stock/waste-reasons').query({ businessId: A.businessId }).expect(200)).body.items[0].id;
    await entry(depo1, [line(un, 10_000, 1_000), line(tuz, 10_000, 500)]);
    await entry(depo2, [line(un, 10_000), line(tuz, 10_000)]);
    await entry(depo3, [line(un3, 10_000)]);
  });
  afterEach(levelsMatchMoves);
  afterAll(async () => {
    await holder?.end();
    await db?.end();
    await app?.close();
  });

  describe('transfer', () => {
    it('iki teslim alma: biri işler, öbürü 409 alır; hedefe bir kez girer', async () => {
      const before = await level(depo2, un);
      const t = await send([line(un, 7)]);
      const r = await race(row('stock_products', un), post(`/stock/transfers/${t.id}/receive`), post(`/stock/transfers/${t.id}/receive`));
      expect(codes(r).sort()).toEqual([200, 409]);
      expect(r.find((x) => x.status === 409)!.body.message).toBe('Transfer zaten teslim alındı.');
      expect(await level(depo2, un)).toBe(before + 7);
    });

    it('iki iptal: mal kaynağa bir kez döner (yolda ve teslim alınmış transferde)', async () => {
      for (const receiveNow of [false, true]) {
        const before = [await level(depo1, un), await level(depo2, un)];
        const t = await send([line(un, 5)], { receiveNow });
        const r = await race(row('stock_products', un), post(`/stock/transfers/${t.id}/cancel`, { reason: 'Yanlış depo' }), post(`/stock/transfers/${t.id}/cancel`, { reason: 'Yanlış depo' }));
        expect(codes(r).sort()).toEqual([200, 409]);
        expect([await level(depo1, un), await level(depo2, un)]).toEqual(before);
      }
    });

    it('iki düzeltme: kaynaktan çıkan miktar son kaydın miktarıdır; aynı düzeltmenin tekrarı bir şey eklemez', async () => {
      const before = await level(depo1, un);
      const t = await send([line(un, 4)]);
      const edit = (quantity: number) => put(`/stock/transfers/${t.id}`, { lines: [{ id: t.lines[0].id, ...line(un, quantity) }] });
      expect(codes(await race(row('stock_products', un), edit(9), edit(9)))).toEqual([200, 200]);
      expect(await level(depo1, un)).toBe(before - 9);
      await race(row('stock_products', un), edit(3), edit(6));
      const last = (await api(A).get(`/stock/transfers/${t.id}`).expect(200)).body.lines;
      expect(last).toHaveLength(1);
      expect(await level(depo1, un)).toBe(before - last[0].quantity);
    });

    it('teslim alma ile iptal: hangi sıra olursa olsun mal kaybolmaz', async () => {
      const before = [await level(depo1, un), await level(depo2, un)];
      for (const first of ['receive', 'cancel']) {
        const t = await send([line(un, 6)]);
        const receive = post(`/stock/transfers/${t.id}/receive`);
        const cancel = post(`/stock/transfers/${t.id}/cancel`, { reason: 'Yanlış depo' });
        const r = await race(row('stock_products', un), ...(first === 'receive' ? [receive, cancel] : [cancel, receive]));
        // Teslim alınmış transfer de iptal edilebilir; iptal edilen teslim alınamaz.
        expect(codes(r)).toEqual(first === 'receive' ? [200, 200] : [200, 409]);
        expect((await api(A).get(`/stock/transfers/${t.id}`).expect(200)).body.status).toBe('CANCELLED');
        expect([await level(depo1, un), await level(depo2, un)]).toEqual(before);
      }
    });

    it('düzeltme ile teslim alma: çıkan ve giren miktar aynıdır', async () => {
      for (const first of ['edit', 'receive']) {
        const before = [await level(depo1, un), await level(depo2, un)];
        const t = await send([line(un, 4)]);
        const edit = put(`/stock/transfers/${t.id}`, { lines: [{ id: t.lines[0].id, ...line(un, 9) }] });
        const receive = post(`/stock/transfers/${t.id}/receive`);
        const r = await race(row('stock_products', un), ...(first === 'edit' ? [edit, receive] : [receive, edit]));
        expect(codes(r)).toEqual(first === 'edit' ? [200, 200] : [200, 409]);
        const q = first === 'edit' ? 9 : 4;
        expect([await level(depo1, un), await level(depo2, un)]).toEqual([before[0] - q, before[1] + q]);
      }
    });

    it('iki düzeltme-iptal: iptal edilen transfer yeniden stok düşmez', async () => {
      const before = await level(depo1, un);
      const t = await send([line(un, 4)]);
      const r = await race(row('stock_products', un), post(`/stock/transfers/${t.id}/cancel`, { reason: 'Yanlış depo' }), put(`/stock/transfers/${t.id}`, { lines: [line(un, 9)] }));
      expect(codes(r)).toEqual([200, 409]);
      expect(await level(depo1, un)).toBe(before);
    });

    it('iki faturalama: belgeler bir kez oluşur', async () => {
      const t = await send([line(un, 2, 1_000)]);
      const r = await race(row('stock_transfers', t.id), post(`/stock/transfers/${t.id}/invoice`), post(`/stock/transfers/${t.id}/invoice`));
      expect(codes(r).sort()).toEqual([200, 409]);
      expect((await db.query(`SELECT 1 FROM ledger_invoices WHERE stock_transfer_id = $1`, [t.id])).rowCount).toBe(3);
    });

    it('iki fark faturası: tek taslak çifti oluşur', async () => {
      const t = await send([line(un, 2, 1_000)], { invoiced: true });
      await api(A).post(`/stock/transfers/${t.id}/receive`).send({ shortageAction: 'WRITE_OFF', lines: [{ lineId: t.lines[0].id, receivedQuantity: 1, reason: 'SHORT' }] }).expect(200);
      const make = post(`/stock/transfers/${t.id}/difference-invoice`);
      const r = await race({ sql: 'LOCK TABLE ledger_invoices IN SHARE MODE', params: [] }, make, make);
      expect(codes(r).sort()).toEqual([201, 409]);
      expect((await db.query(`SELECT 1 FROM ledger_invoices WHERE difference_of_transfer_id = $1`, [t.id])).rowCount).toBe(2);
    });
  });

  describe('giriş, zayi, sıfırlama ve açılış', () => {
    it('iki giriş iptali: miktar bir kez düşer', async () => {
      const before = await level(depo1, un);
      const id = await entry(depo1, [line(un, 11), line(tuz, 1)]);
      const cancel = post(`/stock/entries/${id}/cancel`, { reason: 'Yanlış giriş' });
      const r = await race(row('stock_products', un), cancel, cancel);
      expect(codes(r).sort()).toEqual([200, 409]);
      expect(r.find((x) => x.status === 409)!.body.message).toBe('Bu giriş zaten iptal edilmiş.');
      expect(await level(depo1, un)).toBe(before);
    });

    it('iki zayi iptali: miktar bir kez geri gelir', async () => {
      const before = await level(depo1, un);
      await api(A).post('/stock/wastes').send({ warehouseId: depo1, lines: [{ ...line(un, 3), reasonId }] }).expect(201);
      const id = (await db.query(`SELECT id FROM stock_wastes WHERE account_id = $1 ORDER BY created_at DESC LIMIT 1`, [A.accountId])).rows[0].id;
      const cancel = post(`/stock/wastes/${id}/cancel`, { reason: 'Yanlış kayıt' });
      expect(codes(await race(row('stock_products', un), cancel, cancel)).sort()).toEqual([200, 409]);
      expect(await level(depo1, un)).toBe(before);
    });

    it('iki depo sıfırlama: ikincisi sıfırlanacak bakiye bulmaz', async () => {
      const depo = await warehouse('Sıfırlanacak');
      await entry(depo, [line(un, 8), line(tuz, 2)]);
      const reset = post('/stock/reset', { warehouseId: depo, confirm: 'SIFIRLA', reason: 'Yıl sonu sıfırlaması' });
      const r = await race(row('stock_products', un, tuz), reset, reset);
      expect(codes(r).sort()).toEqual([200, 409]);
      expect(r.find((x) => x.status === 200)!.body.productCount).toBe(2);
      expect((await db.query(`SELECT 1 FROM audit_logs WHERE entity_id = $1 AND action = 'stock.reset'`, [depo])).rowCount).toBe(1);
    });

    it('iki açılış aktarımı: miktar bir kez yazılır', async () => {
      const depo = await warehouse('Açılış deposu');
      const code = (await api(A).get(`/stock/products/${un}`).expect(200)).body.product.code;
      const load = post('/stock/opening/import', { warehouseId: depo, dryRun: false, rows: [{ code, quantity: 12 }] });
      const r = await race(row('stock_products', un), load, load);
      expect(codes(r)).toEqual([200, 200]);
      expect(await level(depo, un)).toBe(12);
    });
  });

  describe('ürün talebi', () => {
    const ask = async (quantity: number) =>
      (await api(A).post('/stock/product-requests').send({ warehouseId: depo2, supplyWarehouseId: depo1, lines: [{ productId: un, quantity, unitId: kg }] }).expect(201)).body;
    const approved = async (quantity: number) => {
      const r = await ask(quantity);
      return (await api(A).post(`/stock/product-requests/${r.id}/approve`).send({}).expect(200)).body;
    };

    it('onay ile ret: yalnız biri işler', async () => {
      const q = await ask(3);
      const r = await race(row('stock_product_requests', q.id), post(`/stock/product-requests/${q.id}/approve`), post(`/stock/product-requests/${q.id}/cancel`));
      expect(codes(r)).toEqual([200, 200]);
      const q2 = await ask(3);
      const r2 = await race(row('stock_product_requests', q2.id), post(`/stock/product-requests/${q2.id}/reject`, { reason: 'Stok yok' }), post(`/stock/product-requests/${q2.id}/approve`));
      expect(codes(r2)).toEqual([200, 409]);
    });

    it('iki tam sevk: tek transfer oluşur, kaynaktan bir kez çıkar', async () => {
      const before = await level(depo1, un);
      const q = await approved(5);
      const ship = post('/stock/product-requests/ship', { ids: [q.id] });
      expect(codes(await race(row('stock_products', un), ship, ship)).sort()).toEqual([200, 409]);
      expect(await level(depo1, un)).toBe(before - 5);
    });

    it('farklı günle yazılan iki sevk de aynı talebi iki kez göndermez', async () => {
      const before = await level(depo1, un);
      for (const lines of [undefined, 2]) {
        const q = await approved(5);
        const ship = (transferDate: string) => post('/stock/product-requests/ship', { ids: [q.id], transferDate, ...(lines ? { lines: [{ lineId: q.lines[0].id, quantity: lines }] } : {}) });
        const r = await race(row('stock_products', un), ship(day(1)), ship(day(2)));
        expect(codes(r).sort()).toEqual([200, 409]);
      }
      expect(await level(depo1, un)).toBe(before - 7);
    });

    it('aynı kısmi sevk iki kez gelirse bir kez işler; ekrandaki miktar gönderilirse sonraki tekrar da işlenmez', async () => {
      const before = await level(depo1, un);
      const q = await approved(10);
      const lines = [{ lineId: q.lines[0].id, quantity: 3 }];
      const ship = post('/stock/product-requests/ship', { ids: [q.id], lines });
      expect(codes(await race(row('stock_products', un), ship, ship)).sort()).toEqual([200, 409]);
      expect(await level(depo1, un)).toBe(before - 3);
      const again = { ids: [q.id], lines: [{ ...lines[0], shippedBefore: 3 }] };
      await api(A).post('/stock/product-requests/ship').send(again).expect(200);
      await api(A).post('/stock/product-requests/ship').send(again).expect(409);
      expect(await level(depo1, un)).toBe(before - 6);
    });

    it('sevkin transferine iki iptal: talep bir kez açılır, sevk miktarı sıfırdan aşağı düşmez', async () => {
      const q = await approved(6);
      const first = (await api(A).post('/stock/product-requests/ship').send({ ids: [q.id], lines: [{ lineId: q.lines[0].id, quantity: 2 }] }).expect(200)).body.transfers[0];
      const second = (await api(A).post('/stock/product-requests/ship').send({ ids: [q.id], lines: [{ lineId: q.lines[0].id, quantity: 3 }] }).expect(200)).body.transfers[0];
      const cancel = (id: string) => post(`/stock/transfers/${id}/cancel`, { reason: 'Araç gelmedi' });
      // Aynı talebin iki ayrı sevki aynı anda iptal edilirse ikisi de düşülür.
      expect(codes(await race(row('stock_product_request_lines', q.lines[0].id), cancel(first.transferId), cancel(second.transferId)))).toEqual([200, 200]);
      const now = (await db.query(`SELECT r.status, l.shipped_quantity::float8 AS q FROM stock_product_requests r JOIN stock_product_request_lines l ON l.request_id = r.id WHERE r.id = $1`, [q.id])).rows[0];
      expect(now).toEqual({ status: 'APPROVED', q: 0 });
    });

    it('iki birleştirme: miktar bir kez toplanır', async () => {
      const [a, b] = [await ask(1), await ask(2)];
      const merge = post('/stock/product-requests/merge', { ids: [a.id, b.id] });
      expect(codes(await race(row('stock_product_requests', a.id, b.id), merge, merge)).sort()).toEqual([200, 409]);
      expect((await db.query(`SELECT sum(quantity)::float8 AS q FROM stock_product_request_lines WHERE request_id = $1`, [a.id])).rows[0].q).toBe(3);
    });
  });

  describe('sayım', () => {
    const count = async (counted: number) => {
      const depo = await warehouse(`Sayım ${counted}`);
      await entry(depo, [line(un, 10)]);
      const made = (await api(A).post('/stock/counts').send({ warehouseIds: [depo] }).expect(201)).body;
      const id = made.created[0] as string;
      await api(A).post(`/stock/counts/${id}/entries`).send({ entries: [{ productId: un, quantity: counted, unitId: kg }] }).expect(200);
      return { id, depo };
    };

    it('iki gönderme, iki onay ve iki geri açma: her biri bir kez işler', async () => {
      const { id, depo } = await count(7);
      const twice = async (path: string, body: object = {}) => codes(await race(row('stock_products', un), post(`/stock/counts/${id}/${path}`, body), post(`/stock/counts/${id}/${path}`, body))).sort();
      expect(await twice('submit')).toEqual([200, 409]);
      expect(await twice('approve', { approveAll: true })).toEqual([200, 409]);
      expect(await level(depo, un)).toBe(7);
      expect(await twice('reopen', { reason: 'Raf arkası sayılmamış' })).toEqual([200, 409]);
      expect(await level(depo, un)).toBe(10);
    });

    it('gönderim sürerken yazılan hareket beklenen miktarı bozmaz', async () => {
      const { id, depo } = await count(8);
      // Başka bir işlem ürünü kilitleyip 2 birim düşer; sayım bakiyeyi ve hareketleri aynı andan okumalıdır.
      await holder.query('BEGIN');
      await holder.query(`SELECT 1 FROM stock_products WHERE id = $1 FOR UPDATE`, [un]);
      await holder.query('LOCK TABLE stock_movements IN ACCESS EXCLUSIVE MODE');
      const submit = api(A).post(`/stock/counts/${id}/submit`).then((r) => r);
      for (let n = 0; n < 60; n++) {
        if (Number((await db.query(`SELECT count(*) AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`)).rows[0].n)) break;
        await new Promise((r) => setTimeout(r, 20));
      }
      await holder.query(
        `INSERT INTO stock_movements (id, account_id, business_id, branch_id, warehouse_id, product_id, type, quantity, balance_after, entered_quantity, entered_unit_id, business_date, source_type, created_by_name)
         SELECT gen_random_uuid(), account_id, business_id, branch_id, $1, $2, 'WASTE', -2, 8, 2, $3, current_date, 'WASTE', 'Test' FROM stock_warehouses WHERE id = $1`,
        [depo, un, kg],
      );
      await holder.query(`UPDATE stock_levels SET quantity = quantity - 2 WHERE warehouse_id = $1 AND product_id = $2`, [depo, un]);
      await holder.query('COMMIT');
      expect((await submit).status).toBe(200);
      const l = (await db.query(`SELECT expected_quantity::float8 AS q FROM stock_count_lines WHERE count_id = $1 AND product_id = $2`, [id, un])).rows[0];
      expect(l.q).toBe(8);
    });
  });

  describe('geri çağırma ve satış düşümü', () => {
    it('kapatılan geri çağırma, girişi o sırada iptal edilen miktarı ikinci kez düşmez', async () => {
      const depo = await warehouse('Parti deposu');
      const source = await entry(depo, [{ ...line(sut, 10), lotNo: 'L1' }]);
      const recall = (await api(A).post('/stock/recalls').send({ businessId: A.businessId, productId: sut, lotNo: 'L1', source: 'SUPPLIER', reason: 'Tedarikçi yazısı' }).expect(201)).body.recall.id;
      // Açan kişi kapatamaz: ikinci yetkili kapatır.
      const other = await invite('İşletme Yöneticisi', [{ businessId: A.businessId }], 'İkinci Yetkili');
      const close = () => api(other).post(`/stock/recalls/${recall}/close`).send({ disposition: 'WASTED' });
      const r = await race(row('stock_products', sut), post(`/stock/entries/${source}/cancel`, { reason: 'Yanlış giriş' }), close, close);
      expect(codes(r)).toEqual([200, 201, 409]);
      expect(await level(depo, sut)).toBe(0);
    });

    it('iki geriye dönük düşüm: fiş bir kez düşülür', async () => {
      const src = (await api(A).post('/sales-sources').send({ businessId: A.businessId, name: 'Kasa', kind: 'API' }).expect(201)).body.id;
      const key = (await api(A).post(`/sales-sources/${src}/keys`).send({ branchId: A.branchId, name: 'Kasa 1' }).expect(201)).body.key;
      const push = () => request(app.getHttpServer()).post('/integrations/sales').set('Authorization', `Bearer ${key}`)
        .send({ sales: [{ externalId: 'F1', soldAt: new Date(Date.now() - 60_000).toISOString(), total: 90, items: [{ name: 'Ekmek', quantity: 1, unitPrice: 90, category: 'Fırın' }] }] });
      await push().expect(200);
      const productKey = (await db.query(`SELECT i.product_key AS k FROM sale_items i JOIN sales s ON s.id = i.sale_id WHERE s.account_id = $1`, [A.accountId])).rows[0].k;
      await api(A).post('/stock/recipes').send({ businessId: A.businessId, kind: 'MENU', productKey, name: 'Ekmek', lines: [{ productId: un, quantity: 2, unitId: kg }] }).expect(201);
      await api(A).put('/stock/sale-deduction/settings').send({ businessId: A.businessId, saleDeduction: true, allowNegative: true, restockReturns: false }).expect(200);
      const before = await level(depo1, un);
      const back = post('/stock/sale-deduction/backfill', { businessId: A.businessId, from: day(1), to: day(0), recompute: true });
      const r = await race(row('stock_products', un), back, back, push);
      expect(codes(r)).toEqual([200, 200, 200]);
      expect(await level(depo1, un)).toBe(before - 2);
    });
  });

  describe('ters sıra', () => {
    /** İstekleri aynı anda gönderir; hiçbiri kilitlenme (500) ya da numara çakışması vermez. */
    const together = async (rounds: number, make: () => (() => request.Test)[], allowed: number[]) => {
      const seen: string[] = [];
      for (let i = 0; i < rounds; i++) {
        const r = await Promise.all(make().map((f) => f().then((x) => x)));
        for (const x of r) if (!allowed.includes(x.status)) seen.push(`${x.status} ${x.body?.message}`);
      }
      expect(seen).toEqual([]);
    };
    const create = (from: string, to: string, lines: object[], receiveNow = true) => post('/stock/transfers', { sourceWarehouseId: from, targetWarehouseId: to, lines, receiveNow });

    it('aynı ürünleri ters sırayla gönderen, düşen ve giren istekler', async () => {
      await together(6, () => [
        create(depo1, depo2, [line(un, 1), line(tuz, 1)]),
        create(depo2, depo1, [line(tuz, 1), line(un, 1)]),
        create(depo1, depo2, [line(tuz, 1), line(un, 1)]),
        post('/stock/entries', { warehouseId: depo1, lines: [line(tuz, 1), line(un, 1)] }),
        post('/stock/wastes', { warehouseId: depo2, lines: [{ ...line(un, 1), reasonId }, { ...line(tuz, 1), reasonId }] }),
      ], [201]);
    });

    it('iki işletme birbirine aynı anda gönderir ve teslim alır', async () => {
      await together(6, () => [create(depo1, depo3, [line(un, 1)]), create(depo3, depo1, [line(un3, 1)]), create(depo1, depo3, [line(un, 1)]), create(depo3, depo1, [line(un3, 1)])], [201]);
      for (let i = 0; i < 4; i++) {
        const out = await send([line(un, 1)], { targetWarehouseId: depo3, receiveNow: false });
        const back = await send([line(un3, 1)], { sourceWarehouseId: depo3, targetWarehouseId: depo1, receiveNow: false });
        await together(1, () => [out, back].flatMap((t) => [post(`/stock/transfers/${t.id}/receive`), post(`/stock/transfers/${t.id}/cancel`, { reason: 'Yanlış depo' })]), [200, 409]);
      }
      const inTransit = await db.query(`SELECT 1 FROM stock_transfers WHERE account_id = $1 AND status = 'IN_TRANSIT' AND (source_warehouse_id = $2 OR target_warehouse_id = $2)`, [A.accountId, depo3]);
      expect(inTransit.rowCount).toBe(0);
    });

    it('talep sevki ile o talebin önceki transferinin iptali', async () => {
      for (let i = 0; i < 5; i++) {
        const q = (await api(A).post('/stock/product-requests').send({ warehouseId: depo2, supplyWarehouseId: depo1, lines: [{ productId: un, quantity: 4, unitId: kg }, { productId: tuz, quantity: 4, unitId: kg }] }).expect(201)).body;
        await api(A).post(`/stock/product-requests/${q.id}/approve`).send({}).expect(200);
        const one = (await api(A).post('/stock/product-requests/ship').send({ ids: [q.id], lines: q.lines.map((l: any) => ({ lineId: l.id, quantity: 1 })) }).expect(200)).body.transfers[0];
        await together(1, () => [post('/stock/product-requests/ship', { ids: [q.id] }), post(`/stock/transfers/${one.transferId}/cancel`, { reason: 'Araç gelmedi' })], [200, 409]);
        const s = (await db.query(
          `SELECT l.shipped_quantity::float8 AS shipped, COALESCE((SELECT sum((x->>'quantity')::numeric) FROM stock_product_request_shipments s, jsonb_array_elements(s.lines) x WHERE s.request_id = l.request_id AND x->>'lineId' = l.id::text), 0)::float8 AS sent
             FROM stock_product_request_lines l WHERE l.request_id = $1`, [q.id])).rows;
        for (const l of s) expect(l.shipped).toBe(l.sent);
      }
    });

    it('sayım onayı, sıfırlama, zayi ve transfer aynı depoda', async () => {
      const depo = await warehouse('Karışık');
      for (let i = 0; i < 4; i++) {
        await entry(depo, [line(un, 20), line(tuz, 20)]);
        const w = (lines: object[]) => post('/stock/wastes', { warehouseId: depo, lines: lines.map((l) => ({ ...l, reasonId })) });
        await together(1, () => [
          post('/stock/reset', { warehouseId: depo, confirm: 'SIFIRLA', reason: 'Yıl sonu sıfırlaması' }),
          w([line(tuz, 1), line(un, 1)]),
          w([line(un, 1), line(tuz, 1)]),
          create(depo, depo2, [line(tuz, 1), line(un, 1)]),
        ], [200, 201, 409]);
        expect(await level(depo, un)).toBeGreaterThanOrEqual(0);
      }
    });

    it('parça parça işlenen kalabalık satış aktarımı (400 fişten çok) ile transfer', async () => {
      const [low, high] = [un, tuz].sort();
      const src = (await api(A).post('/sales-sources').send({ businessId: A.businessId, name: 'Kalabalık kasa', kind: 'API' }).expect(201)).body.id;
      const key = (await api(A).post(`/sales-sources/${src}/keys`).send({ branchId: A.branchId, name: 'Kasa 2' }).expect(201)).body.key;
      const sale = (id: string, name: string) => ({ externalId: id, soldAt: new Date(Date.now() - 60_000).toISOString(), total: 90, items: [{ name, quantity: 1, unitPrice: 90, category: 'Fırın' }] });
      const push = (sales: object[]) => () => request(app.getHttpServer()).post('/integrations/sales').set('Authorization', `Bearer ${key}`).send({ sales });
      await push([sale('Y0', 'Yüksek'), sale('A0', 'Alçak')])().expect(200);
      for (const [name, productId] of [['Yüksek', high], ['Alçak', low]]) {
        const productKey = (await db.query(`SELECT i.product_key AS k FROM sale_items i JOIN sales s ON s.id = i.sale_id WHERE s.account_id = $1 AND i.name = $2`, [A.accountId, name])).rows[0].k;
        await api(A).post('/stock/recipes').send({ businessId: A.businessId, kind: 'MENU', productKey, name, lines: [{ productId, quantity: 2, unitId: kg }] }).expect(201);
      }
      await api(A).put('/stock/sale-deduction/settings').send({ businessId: A.businessId, saleDeduction: true, allowNegative: true, restockReturns: false }).expect(200);
      const before = [await level(depo1, low), await level(depo1, high)];
      // İlk parça büyük kimlikli ürünü, ikinci parça küçük kimlikli ürünü düşer; transfer ikisini birden ister.
      const crowd = [sale('Y1', 'Yüksek'), ...Array.from({ length: 399 }, (_, i) => sale(`B${i}`, 'Reçetesiz')), sale('A1', 'Alçak')];
      const r = await race({ sql: 'LOCK TABLE stock_sale_syncs IN SHARE MODE', params: [] }, push(crowd), create(depo1, depo2, [line(un, 1), line(tuz, 1)]));
      expect(codes(r)).toEqual([200, 201]);
      expect([await level(depo1, low), await level(depo1, high)]).toEqual(before.map((q) => q - 3));
    });
  });
});
