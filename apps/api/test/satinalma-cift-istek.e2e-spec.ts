/**
 * Sipariş, teslim ve alış faturasına aynı anda gelen istekler: mal stoğa bir
 * kez girer, bir kez çıkar; ters sırayla gelen istekler birbirini düşürmez.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import type request from 'supertest';

import { createTestApp, signup, SignedUp, testEnv } from './helpers';
import { posKit } from './pos-helpers';
import { codes, raceKit } from './yaris-kit';

jest.setTimeout(180_000);

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

describe('satın almada aynı anda gelen istekler', () => {
  let app: INestApplication;
  let db: Client;
  let holder: Client;
  let A: SignedUp;
  let depo: string;
  let un: string;
  let tuz: string;
  let kg: string;
  let supplier: string;
  let no = 0;
  const { api } = posKit(() => app, () => A);
  const { race, row } = raceKit(() => db, () => holder);
  const post = (url: string, body: object = {}) => () => api(A).post(url).send(body);
  const del = (url: string) => () => api(A).delete(url);
  const level = async (productId = un) => Number((await db.query(`SELECT COALESCE(sum(quantity), 0) AS q FROM stock_levels WHERE warehouse_id = $1 AND product_id = $2`, [depo, productId])).rows[0].q);

  /** Onaylı sipariş. */
  const order = async (quantity: number, lines?: object[]) => {
    const o = (await api(A).post('/purchasing/orders').send({ warehouseId: depo, supplierId: supplier, lines: lines ?? [{ productId: un, unitId: kg, quantity, unitPrice: 1_000 }] }).expect(201)).body;
    return (await api(A).post(`/purchasing/orders/${o.id}/approve`).expect(201)).body;
  };
  const receipt = (o: any, quantity: number, extra: object = {}) => post(`/purchasing/orders/${o.id}/receipts`, { lines: [{ orderLineId: o.lines[0].id, quantity, ...extra }] });
  const receive = async (o: any, quantity: number) => (await receipt(o, quantity)().expect(201)).body;
  const invoice = async (quantity: number, extra: object = {}, productIds = [un]) => {
    no += 1;
    return (await api(A).post('/finance/invoices').send({
      branchId: A.branchId, kind: 'PURCHASE', partyType: 'SUPPLIER', partyId: supplier, documentNo: `CFT2027${String(no).padStart(9, '0')}`, documentDate: today(), stockWarehouseId: depo,
      lines: productIds.map((stockProductId) => ({ productName: 'Kalem', quantity, unit: 'Kg', unitPrice: 1_000, vatRate: 1, stockProductId, stockUnitId: kg })), ...extra,
    }).expect(201)).body.id as string;
  };
  const approve = (id: string) => post(`/finance/invoices/${id}/approve`);
  const reason = { reason: 'Yanlış kayıt' };

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    holder = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    await holder.connect();
    A = await signup(app, 'Çift Alım');
    for (const m of ['STOCK', 'FINANCE']) await api(A).put(`/modules/${m}`).send({ enabled: true }).expect(200);
    kg = (await api(A).get('/stock/units').expect(200)).body.items.find((u: any) => u.abbreviation === 'kg').id;
    depo = (await api(A).get('/stock/warehouses').expect(200)).body.items[0].id;
    const categoryId = (await api(A).post('/stock/categories').send({ businessId: A.businessId, name: 'Kuru gıda' }).expect(201)).body.id;
    const card = async (name: string) => (await api(A).post('/stock/products').send({ businessId: A.businessId, categoryId, name, unitId: kg }).expect(201)).body.id as string;
    un = await card('Un');
    tuz = await card('Tuz');
    supplier = (await api(A).post('/finance/parties').send({ businessId: A.businessId, name: 'Değirmen Toptan', isSupplier: true }).expect(201)).body.id;
  });
  afterEach(async () => {
    const r = await db.query(
      `SELECT l.id FROM stock_levels l WHERE l.account_id = $1 AND l.quantity <>
        COALESCE((SELECT sum(m.quantity) FROM stock_movements m WHERE m.warehouse_id = l.warehouse_id AND m.product_id = l.product_id), 0)`,
      [A.accountId],
    );
    expect(r.rowCount).toBe(0);
  });
  afterAll(async () => {
    await holder?.end();
    await db?.end();
    await app?.close();
  });

  describe('sipariş teslimi', () => {
    it('iki tam teslim: mal bir kez girer', async () => {
      const before = await level();
      const o = await order(10);
      const r = await race(row('stock_products', un), receipt(o, 10), receipt(o, 10));
      expect(codes(r).sort()).toEqual([201, 409]);
      expect(await level()).toBe(before + 10);
    });

    it('aynı kısmi teslim iki kez gelirse bir kez girer', async () => {
      const before = await level();
      const o = await order(10);
      const r = await race(row('stock_products', un), receipt(o, 4), receipt(o, 4));
      expect(codes(r).sort()).toEqual([201, 409]);
      expect(await level()).toBe(before + 4);
      // Sonraki kısmi teslim engellenmez.
      await receive(o, 1);
      expect(await level()).toBe(before + 5);
    });

    it('ekranda görülen teslim miktarı gönderilirse sonradan yinelenen istek de işlenmez', async () => {
      const before = await level();
      const o = await order(10);
      await receipt(o, 4, { receivedBefore: 0 })().expect(201);
      const again = await receipt(o, 4, { receivedBefore: 0 })().expect(409);
      expect(again.body.message).toBe('Belge bu arada değişti; sayfayı yenileyip yeniden deneyin.');
      await receipt(o, 2, { receivedBefore: 4 })().expect(201);
      expect(await level()).toBe(before + 6);
    });

    it('iki teslim iptali: mal ve sipariş satırı bir kez geri döner', async () => {
      const before = await level();
      const o = await order(10);
      await receive(o, 3);
      const id = (await receive(o, 5)).receipt.id;
      const cancel = post(`/purchasing/receipts/${id}/cancel`, reason);
      const r = await race(row('purchase_orders', o.id), cancel, cancel);
      expect(codes(r).sort()).toEqual([201, 409]);
      expect(r.find((x) => x.status === 409)!.body.message).toBe('Bu teslim zaten geri alınmış.');
      const now = (await api(A).get(`/purchasing/orders/${o.id}`).expect(200)).body;
      expect(now).toMatchObject({ status: 'PARTIAL', lines: [{ receivedQuantity: 3 }] });
      expect(await level()).toBe(before + 3);
    });

    it('teslim iptali ile teslimin stok girişinin iptali: mal bir kez çıkar', async () => {
      const before = await level();
      for (const first of ['receipt', 'entry']) {
        const o = await order(5);
        const { id, stockEntryId } = (await receive(o, 5)).receipt;
        const byReceipt = post(`/purchasing/receipts/${id}/cancel`, reason);
        const byEntry = post(`/stock/entries/${stockEntryId}/cancel`, reason);
        const r = await race(row('stock_products', un), ...(first === 'receipt' ? [byReceipt, byEntry] : [byEntry, byReceipt]));
        expect(codes(r)).toEqual(first === 'receipt' ? [201, 409] : [200, 201]);
        expect(await level()).toBe(before);
        expect((await api(A).get(`/purchasing/orders/${o.id}`).expect(200)).body.lines[0].receivedQuantity).toBe(0);
      }
    });

    it('teslim ile kapatma: kapanan sipariş teslim alınmaz', async () => {
      const before = await level();
      const o = await order(5);
      const r = await race(row('purchase_orders', o.id), post(`/purchasing/orders/${o.id}/close`, reason), receipt(o, 5));
      expect(codes(r)).toEqual([201, 409]);
      expect(await level()).toBe(before);
    });
  });

  describe('alış faturası', () => {
    it('iki onay: mal bir kez girer; iki onay kaldırma ve iki iptal: bir kez çıkar', async () => {
      const before = await level();
      const id = await invoice(6);
      expect(codes(await race(row('stock_products', un), approve(id), approve(id))).sort()).toEqual([200, 409]);
      expect(await level()).toBe(before + 6);
      const back = post(`/finance/invoices/${id}/unapprove`, reason);
      expect(codes(await race(row('stock_products', un), back, back)).sort()).toEqual([200, 409]);
      expect(await level()).toBe(before);
      await approve(id)().expect(200);
      const cancel = post(`/finance/invoices/${id}/cancel`, reason);
      expect(codes(await race(row('stock_products', un), cancel, cancel)).sort()).toEqual([200, 409]);
      expect(await level()).toBe(before);
    });

    it('iade faturası: iki onay bir kez düşer, iki onay kaldırma bir kez geri yazar', async () => {
      const before = await level();
      const id = await invoice(2, { isReturn: true });
      expect(codes(await race(row('stock_products', un), approve(id), approve(id))).sort()).toEqual([200, 409]);
      expect(await level()).toBe(before - 2);
      const back = post(`/finance/invoices/${id}/unapprove`, reason);
      expect(codes(await race(row('stock_products', un), back, back)).sort()).toEqual([200, 409]);
      expect(await level()).toBe(before);
    });

    it('onay ile düzeltme ve silme: onaylanan belge değişmez, silinmez', async () => {
      const before = await level();
      const a = await invoice(3);
      const lines = [{ productName: 'Kalem', quantity: 30, unit: 'Kg', unitPrice: 1_000, vatRate: 1, stockProductId: un, stockUnitId: kg }];
      const r = await race(row('ledger_invoices', a), approve(a), () => api(A).patch(`/finance/invoices/${a}`).send({ lines }));
      expect(codes(r)).toEqual([200, 409]);
      const b = await invoice(4);
      const r2 = await race(row('ledger_invoices', b), approve(b), del(`/finance/invoices/${b}`));
      expect(codes(r2)).toEqual([200, 409]);
      expect(await level()).toBe(before + 7);
    });
  });

  describe('fatura eşleme', () => {
    const match = (o: any, invoiceId: string) => post(`/purchasing/orders/${o.id}/matches`, { invoiceId, note: 'Fark biliniyor' });

    it('teslim alınmış siparişe eşleme ile fatura onayı: mal ikinci kez girmez', async () => {
      const before = await level();
      let sum = 0;
      for (const first of ['match', 'approve']) {
        const o = await order(5);
        await receive(o, 5);
        sum += 5;
        const inv = await invoice(5);
        const r = await race(row('ledger_invoices', inv), ...(first === 'match' ? [match(o, inv), approve(inv)] : [approve(inv), match(o, inv)]));
        expect(codes(r).sort()).toEqual([200, 201]);
        expect(await level()).toBe(before + sum);
      }
    });

    it('eşli faturanın onayı ile siparişin teslimi: mal bir kez girer', async () => {
      const before = await level();
      let sum = 0;
      for (const first of ['approve', 'receive']) {
        const o = await order(5);
        const inv = await invoice(5);
        await match(o, inv)().expect(201);
        const r = await race(row('stock_products', un), ...(first === 'approve' ? [approve(inv), receipt(o, 5)] : [receipt(o, 5), approve(inv)]));
        expect(codes(r).sort()).toEqual([200, 201]);
        sum += 5;
        expect(await level()).toBe(before + sum);
      }
    });

    it('iki eşleme ve iki eşleme kaldırma: biri işler', async () => {
      const o = await order(5);
      const inv = await invoice(5);
      expect(codes(await race(row('purchase_orders', o.id), match(o, inv), match(o, inv))).sort()).toEqual([201, 409]);
      const m = (await db.query(`SELECT id FROM purchase_invoice_matches WHERE invoice_id = $1`, [inv])).rows[0].id;
      const r = codes(await race(row('purchase_orders', o.id), del(`/purchasing/matches/${m}`), del(`/purchasing/matches/${m}`)));
      expect(r.sort()).toEqual([200, 404]);
    });

    it('eşleme kaldırma ile fatura onayı: korunan mal ikinci kez girmez', async () => {
      const before = await level();
      const o = await order(5);
      await receive(o, 5);
      const inv = await invoice(5);
      await match(o, inv)().expect(201);
      const m = (await db.query(`SELECT id FROM purchase_invoice_matches WHERE invoice_id = $1`, [inv])).rows[0].id;
      const r = await race(row('purchase_orders', o.id), del(`/purchasing/matches/${m}?confirm=true`), approve(inv));
      expect(codes(r)).toEqual([200, 200]);
      expect(await level()).toBe(before + 5);
    });
  });

  it('ters sırayla gelen teslim, onay, eşleme ve iptaller kilitlenmez', async () => {
    const seen: string[] = [];
    for (let i = 0; i < 6; i++) {
      const both = (a: string, b: string) => [a, b].map((productId) => ({ productId, unitId: kg, quantity: 2, unitPrice: 1_000 }));
      const [o1, o2] = [await order(0, both(un, tuz)), await order(0, both(tuz, un))];
      const done = (await api(A).post(`/purchasing/orders/${o2.id}/receipts`).send({ lines: o2.lines.map((l: any) => ({ orderLineId: l.id, quantity: 2 })) }).expect(201)).body;
      const [a, b] = [await invoice(2, {}, [un, tuz]), await invoice(2, {}, [tuz, un])];
      const requests: (() => request.Test)[] = [
        post(`/purchasing/orders/${o1.id}/receipts`, { lines: o1.lines.map((l: any) => ({ orderLineId: l.id, quantity: 2 })) }),
        post(`/purchasing/orders/${o1.id}/matches`, { invoiceId: a, note: 'Fark biliniyor' }),
        approve(a),
        approve(b),
        post(`/purchasing/orders/${o2.id}/matches`, { invoiceId: b, note: 'Fark biliniyor' }),
        post(`/purchasing/receipts/${done.receipt.id}/cancel`, reason),
      ];
      const order2 = i % 2 ? [...requests].reverse() : requests;
      for (const r of await Promise.all(order2.map((f) => f().then((x) => x)))) if (![200, 201, 409].includes(r.status)) seen.push(`${r.status} ${r.body?.message}`);
    }
    expect(seen).toEqual([]);
  });
});
