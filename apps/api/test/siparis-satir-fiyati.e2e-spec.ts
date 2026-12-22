/**
 * Sipariş düzeltmede satır fiyatının niyeti: satır kimliğiyle "eski fiyat
 * kalsın" ya da "fiyat budur" denir. Alanlar verilmezse eski davranış sürer.
 * Teslimde küçük fiyatın gerçek değişimi işlem geçmişine yazılır.
 */
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';

import { createTestApp, signup, SignedUp, testEnv } from './helpers';
import { Person, posKit } from './pos-helpers';
import { codes, raceKit } from './yaris-kit';

jest.setTimeout(180_000);

const CHANGED = 'Belge bu arada değişti; sayfayı yenileyip yeniden deneyin.';

describe('sipariş satırının fiyatı', () => {
  let app: INestApplication;
  let db: Client;
  let holder: Client;
  let A: SignedUp;
  let B: SignedUp;
  /** Mal teslim alır; fiyatı görmez, siparişi düzeltemez. */
  let gizli: Person;
  let depo: string;
  let supplierId: string;
  let categoryId: string;
  const unit: Record<string, string> = {};
  const kit = posKit(() => app, () => A);
  const api = (who: { token: string } = A) => kit.api(who, who === B ? B : A);
  const { race, row } = raceKit(() => db, () => holder);
  const ok = (r: { status: number; body: unknown }) => { if (r.status >= 300) throw new Error(`${r.status} ${JSON.stringify(r.body)}`); };
  const post = async (url: string, body: object = {}, who: { token: string } = A) => (await api(who).post(url).send(body).expect(ok)).body;
  const detail = async (id: string, who: { token: string } = A) => (await api(who).get(`/purchasing/orders/${id}`).expect(200)).body;
  const put = (id: string, lines: object[], who: { token: string } = A) => api(who).put(`/purchasing/orders/${id}`).send({ lines });
  const edit = async (id: string, ...lines: object[]) => (await put(id, lines).expect(ok)).body;
  const refuse = async (id: string, status: number, ...lines: object[]) => (await put(id, lines).expect((r) => { if (r.status !== status) throw new Error(`${r.status} ${JSON.stringify(r.body)}`); })).body;
  const stored = async (id: string) =>
    (await db.query(`SELECT quantity::float8 AS q, unit_price::float8 AS p, exact_unit_price::float8 AS e FROM purchase_order_lines WHERE order_id = $1 ORDER BY sort_order`, [id])).rows;

  /** Kartın kilo maliyeti `perKg` kuruş; gramla sipariş edilince fiyat bunun binde biridir. */
  const card = async (name: string, perKg: number) => {
    const id = (await post('/stock/products', { businessId: A.businessId, categoryId, name, unitId: unit.kg, type: 'RAW' })).id as string;
    await setCost(id, perKg);
    return id;
  };
  const setCost = (id: string, perKg: number) => db.query(`UPDATE stock_products SET last_cost = $2, last_cost_at = now() WHERE id = $1`, [id, perKg]);
  const lineOf = (productId: string, quantity = 1_000) => ({ productId, unitId: unit.g, quantity });
  const draft = (...lines: object[]) => post('/purchasing/orders', { warehouseId: depo, supplierId, lines });
  /** Aynı ürün ve birimde, ikisi de 0 diye görünen iki satır: 0,4 ve 0,3 kuruş. */
  const twins = async () => {
    const p = await card(`İkiz ${randomUUID().slice(0, 8)}`, 400);
    const o = await draft(lineOf(p), lineOf(p));
    await db.query(`UPDATE purchase_order_lines SET unit_price = 0.3 WHERE id = $1`, [o.lines[1].id]);
    return { p, o: await detail(o.id) };
  };

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    holder = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    await holder.connect();
    A = await signup(app, 'Satır Fiyatı');
    B = await signup(app, 'Komşu Hesap');
    for (const who of [A, B]) for (const m of ['STOCK', 'FINANCE']) await api(who).put(`/modules/${m}`).send({ enabled: true }).expect(200);
    await post('/roles', { name: 'Depocu', permissions: [{ permission: 'STOCK_ENTRY', scope: 'BUSINESS' }] });
    gizli = await kit.invite('Depocu', [{ businessId: A.businessId }], 'Gizem Gizli');
    for (const u of (await api().get('/stock/units').expect(200)).body.items) unit[u.abbreviation] = u.id;
    depo = (await api().get('/stock/warehouses').expect(200)).body.items[0].id;
    categoryId = (await post('/stock/categories', { businessId: A.businessId, name: 'Kuru gıda' })).id;
    supplierId = (await post('/finance/parties', { businessId: A.businessId, name: 'Değirmen', isSupplier: true })).id;
  });
  afterAll(async () => {
    await holder?.end();
    await db?.end();
    await app?.close();
  });

  describe('yeni alanlar yokken eski davranış', () => {
    it('yuvarlanmışı dönen fiyat korunur, başkası yazılır, boş fiyat son alış fiyatını alır; fazladan satır yazıldığı gibi kalır', async () => {
      const p = await card('Kimyon', 400);
      const o = await draft(lineOf(p));
      expect(o.lines[0].unitPrice).toBe(0.4);
      expect(await edit(o.id, { ...lineOf(p), unitPrice: 0 })).toMatchObject({ totalAmount: 400, lines: [{ unitPrice: 0.4 }] });
      expect(await edit(o.id, { ...lineOf(p), unitPrice: 0 }, { ...lineOf(p), unitPrice: 0 })).toMatchObject({ lines: [{ unitPrice: 0.4 }, { unitPrice: 0 }] });
      expect(await edit(o.id, { ...lineOf(p), unitPrice: 2 })).toMatchObject({ lines: [{ unitPrice: 2 }] });
      await setCost(p, 700);
      expect(await edit(o.id, lineOf(p))).toMatchObject({ lines: [{ unitPrice: 0.7 }] });
      await refuse(o.id, 400, { ...lineOf(p), unitPrice: 0.5 });
    });
  });

  describe('fiyatın niyeti', () => {
    it('NEW: 0,4 kuruşluk fiyat bilerek 0 yapılır; kimliksiz yeni satırda da yazılan geçerlidir', async () => {
      const p = await card('Nane', 400);
      const o = await draft(lineOf(p));
      const now = await edit(o.id, { ...lineOf(p), id: o.lines[0].id, priceMode: 'NEW', unitPrice: 0 });
      expect(now).toMatchObject({ totalAmount: 0, unpricedCount: 0, lines: [{ unitPrice: 0, lineTotal: 0 }] });
      expect(await stored(o.id)).toEqual([{ q: 1_000, p: 0, e: null }]);
      const o2 = await draft(lineOf(p));
      expect(await edit(o2.id, { ...lineOf(p), priceMode: 'NEW', unitPrice: 0 })).toMatchObject({ lines: [{ unitPrice: 0 }] });
    });

    it('KEEP: miktar ve son alış fiyatı değişse de saklanan fiyat altı hanesiyle kalır', async () => {
      const p = await card('Safran', 1_234.567);
      const o = await draft(lineOf(p, 10));
      await setCost(p, 9_000);
      const now = await edit(o.id, { ...lineOf(p, 10_000), id: o.lines[0].id, priceMode: 'KEEP', note: 'taze' });
      expect(now).toMatchObject({ totalAmount: 12_346, lines: [{ unitPrice: 1.234567, quantity: 10_000, note: 'taze' }] });
      expect(await stored(o.id)).toEqual([{ q: 10_000, p: 1.23, e: 1.234567 }]);
    });

    it('KEEP: fiyatsız satır fiyatsız kalır, gerçek 0 da 0 kalır', async () => {
      const p = await card('Yulaf', 400);
      await db.query(`UPDATE stock_products SET last_cost = NULL, last_cost_at = NULL WHERE id = $1`, [p]);
      const o = await draft(lineOf(p), { ...lineOf(p), unitPrice: 0 });
      expect(o.lines.map((l: any) => l.unitPrice)).toEqual([null, 0]);
      await setCost(p, 400);
      const now = await edit(o.id, ...o.lines.map((l: any) => ({ ...lineOf(p), id: l.id, priceMode: 'KEEP', unitPrice: null })));
      expect(now).toMatchObject({ unpricedCount: 1, lines: [{ unitPrice: null }, { unitPrice: 0 }] });
    });

    it('birbirine benzeyen iki satır kimliğiyle ayrılır: sıra değişir, biri 0 olur, öteki fiyatını korur', async () => {
      const { p, o } = await twins();
      expect(o.lines.map((l: any) => l.unitPrice)).toEqual([0.4, 0.3]);
      const [a, b] = o.lines;
      const swapped = await edit(o.id, { ...lineOf(p), id: b.id, priceMode: 'KEEP' }, { ...lineOf(p), id: a.id, priceMode: 'KEEP' });
      expect(swapped.lines.map((l: any) => l.unitPrice)).toEqual([0.3, 0.4]);
      const [b2, a2] = swapped.lines;
      const one = await edit(o.id, { ...lineOf(p), id: b2.id, priceMode: 'KEEP' }, { ...lineOf(p), id: a2.id, priceMode: 'NEW', unitPrice: 0 });
      expect(one.lines.map((l: any) => l.unitPrice)).toEqual([0.3, 0]);
    });

    it('yalnız kimlik verilirse fiyat kuralı eskisi gibidir ama başka satırın fiyatına bakmaz', async () => {
      const { p, o } = await twins();
      const [a, b] = o.lines;
      const now = await edit(o.id, { ...lineOf(p), unitPrice: 0 }, { ...lineOf(p), id: a.id, unitPrice: 0 }, { ...lineOf(p), id: b.id });
      expect(now.lines.map((l: any) => l.unitPrice)).toEqual([0, 0.4, 0.4]);
    });
  });

  describe('geçersiz istek siparişi değiştirmez', () => {
    it('çelişen fiyat isteği, yinelenen kimlik, ürünü ya da birimi değişen satır', async () => {
      const { p, o } = await twins();
      const other = await card('Başka', 900);
      const [a, b] = o.lines;
      const before = await stored(o.id);
      const conflict = '1. satır: fiyat ya korunur ya da yeni fiyat yazılır; birini seçin.';
      expect((await refuse(o.id, 400, { ...lineOf(p), priceMode: 'KEEP' })).message).toBe(conflict);
      expect((await refuse(o.id, 400, { ...lineOf(p), id: a.id, priceMode: 'KEEP', unitPrice: 0 })).message).toBe(conflict);
      expect((await refuse(o.id, 400, { ...lineOf(p), id: a.id, priceMode: 'NEW' })).message).toBe(conflict);
      expect((await refuse(o.id, 400, { ...lineOf(p), id: a.id, priceMode: 'NEW', unitPrice: null })).message).toBe(conflict);
      await refuse(o.id, 400, { ...lineOf(p), id: a.id, priceMode: 'NEW', unitPrice: -1 });
      await refuse(o.id, 400, { ...lineOf(p), id: a.id, priceMode: 'BAŞKA' });
      expect((await refuse(o.id, 400, { ...lineOf(p), id: a.id, priceMode: 'KEEP' }, { ...lineOf(p), id: a.id, priceMode: 'NEW', unitPrice: 5 })).message).toBe('Aynı satır iki kez girilmiş.');
      const moved = '2. satır: ürünü ya da birimi değişen satırın eski fiyatı korunamaz; yeni fiyat yazın.';
      const keepA = { ...lineOf(p), id: a.id, priceMode: 'KEEP' };
      expect((await refuse(o.id, 400, keepA, { ...lineOf(other), id: b.id, priceMode: 'KEEP' })).message).toBe(moved);
      expect((await refuse(o.id, 400, keepA, { ...lineOf(p), unitId: unit.kg, id: b.id, priceMode: 'KEEP' })).message).toBe(moved);
      expect(await stored(o.id)).toEqual(before);
      // Yeni fiyatla ürün ve birim değişebilir.
      expect(await edit(o.id, keepA, { ...lineOf(other, 2), unitId: unit.kg, id: b.id, priceMode: 'NEW', unitPrice: 950 })).toMatchObject({ totalAmount: 2_300, lines: [{ unitPrice: 0.4 }, { unitPrice: 950 }] });
    });

    it('başka siparişin, başka hesabın ya da eski ekranın kimliği aynı yanıtı alır; fiyat sızmaz', async () => {
      const { p, o } = await twins();
      const o2 = await draft({ ...lineOf(p), unitPrice: 7_321 });
      const cat = (await post('/stock/categories', { businessId: B.businessId, name: 'Kuru gıda' }, B)).id;
      const kg = (await api(B).get('/stock/units').expect(200)).body.items.find((u: any) => u.abbreviation === 'kg').id;
      const far = await post('/purchasing/orders', {
        warehouseId: (await api(B).get('/stock/warehouses').expect(200)).body.items[0].id,
        supplierId: (await post('/finance/parties', { businessId: B.businessId, name: 'Komşu Değirmen', isSupplier: true }, B)).id,
        lines: [{ productId: (await post('/stock/products', { businessId: B.businessId, categoryId: cat, name: 'Un', unitId: kg, type: 'RAW' }, B)).id, unitId: kg, quantity: 1, unitPrice: 7_321 }],
      }, B);
      const before = await stored(o.id);
      for (const id of [o2.lines[0].id, far.lines[0].id, randomUUID()]) {
        const body = await refuse(o.id, 409, { ...lineOf(p), id, priceMode: 'KEEP' });
        expect(body.message).toBe(CHANGED);
        expect(JSON.stringify(body)).not.toMatch(/7321/);
      }
      await refuse(o.id, 409, { ...lineOf(p), id: o2.lines[0].id, priceMode: 'NEW', unitPrice: 1 });
      await refuse(o.id, 409, { ...lineOf(p), id: o2.lines[0].id, unitPrice: 0 });
      // Komşu hesap siparişi göremez.
      expect((await put(o.id, [{ ...lineOf(p), id: o.lines[0].id, priceMode: 'NEW', unitPrice: 1 }], B)).status).toBe(404);
      expect(await stored(o.id)).toEqual(before);
      // Yeni sipariş açarken bu alanlar yoktur.
      await api().post('/purchasing/orders').send({ warehouseId: depo, supplierId, lines: [{ ...lineOf(p), id: o.lines[0].id, priceMode: 'KEEP' }] }).expect(400);
    });

    it('fiyatı görmeyen kişi ne görür ne siler', async () => {
      const { p, o } = await twins();
      const before = await stored(o.id);
      const seen = await detail(o.id, gizli);
      expect(seen).toMatchObject({ totalAmount: null, can: { edit: false }, lines: [{ id: o.lines[0].id, unitPrice: null, lineTotal: null }, { unitPrice: null }] });
      for (const extra of [{ priceMode: 'KEEP' }, { priceMode: 'NEW', unitPrice: 0 }, {}]) {
        const r = await put(o.id, [{ ...lineOf(p), id: o.lines[0].id, ...extra }], gizli);
        expect(r.status).toBe(403);
        expect(JSON.stringify(r.body)).not.toMatch(/0\.[34]/);
      }
      expect(await stored(o.id)).toEqual(before);
    });

    it('onaylı, kısmen teslim alınmış ve kapanmış sipariş düzeltilmez', async () => {
      const p = await card('Pirinç', 400);
      const o = await draft(lineOf(p));
      const id = o.lines[0].id;
      const before = await stored(o.id);
      const tryAll = async () => {
        for (const extra of [{ priceMode: 'KEEP' }, { priceMode: 'NEW', unitPrice: 0 }]) expect((await refuse(o.id, 409, { ...lineOf(p), id, ...extra })).message).toBe('Yalnız taslak sipariş düzeltilebilir.');
      };
      await post(`/purchasing/orders/${o.id}/approve`);
      await tryAll();
      expect(await post(`/purchasing/orders/${o.id}/receipts`, { lines: [{ orderLineId: id, quantity: 400 }] })).toMatchObject({ status: 'PARTIAL' });
      await tryAll();
      await post(`/purchasing/orders/${o.id}/close`, { reason: 'Kalanı gelmeyecek' });
      await tryAll();
      expect(await stored(o.id)).toEqual(before);
    });
  });

  describe('aynı anda', () => {
    it('iki düzeltme: ilki yazılır, eski satırları tutan ikincisi öncekini ezmez', async () => {
      const { p, o } = await twins();
      const [a, b] = o.lines;
      const r = await race(
        row('purchase_orders', o.id),
        () => put(o.id, [{ ...lineOf(p), id: a.id, priceMode: 'NEW', unitPrice: 0 }, { ...lineOf(p), id: b.id, priceMode: 'KEEP' }]),
        () => put(o.id, [{ ...lineOf(p, 5), id: a.id, priceMode: 'KEEP' }, { ...lineOf(p, 5), id: b.id, priceMode: 'KEEP' }]),
      );
      expect(codes(r).sort()).toEqual([200, 409]);
      const lost = r.find((x) => x.status === 409)!;
      expect(lost.body.message).toBe(CHANGED);
      const rows = await stored(o.id);
      expect(rows).toEqual(r[0].status === 200 ? [{ q: 1_000, p: 0, e: null }, { q: 1_000, p: 0.3, e: null }] : [{ q: 5, p: 0.4, e: null }, { q: 5, p: 0.3, e: null }]);
      // Yenilenen ekranın kimlikleriyle yeniden denenir.
      const fresh = await detail(o.id);
      expect(await edit(o.id, ...fresh.lines.map((l: any) => ({ ...lineOf(p, 7), id: l.id, priceMode: 'KEEP' })))).toMatchObject({ lines: [{ quantity: 7 }, { quantity: 7 }] });
    });

    it('düzeltme ile onay: onaylanan sipariş değişmez', async () => {
      const p = await card('Mercimek', 400);
      const o = await draft(lineOf(p));
      const r = await race(row('purchase_orders', o.id), () => api().post(`/purchasing/orders/${o.id}/approve`), () => put(o.id, [{ ...lineOf(p), id: o.lines[0].id, priceMode: 'NEW', unitPrice: 0 }]));
      const last = await detail(o.id);
      expect(last.status).toBe('APPROVED');
      expect(last.lines[0].unitPrice).toBe(r[1].status === 200 ? 0 : 0.4);
      expect([200, 409]).toContain(r[1].status);
    });
  });

  describe('teslimde değişen fiyat', () => {
    it.each([
      ['0,4 kuruş bedavaya döndü', 400, 0, 1],
      ['0,4 kuruş 1 kuruş oldu', 400, 1, 1],
      ['0,5 kuruş 1 kuruş oldu', 500, 1, 1],
      ['1,4 kuruş 1 kuruşa indi', 1_400, 1, 1],
      ['bedava mal ücretli oldu', 0, 1, 1],
      ['1.234,567 kuruşun yuvarlanmışı', 1_234_567, 1_235, 0],
      ['1.234,567 kuruş 1.236 oldu', 1_234_567, 1_236, 1],
      ['fiyat yazılmadı', 400, null, 0],
      ['aynı fiyat', 2_000, 2, 0],
    ] as const)('%s', async (name, perKg, unitPrice, changed) => {
      const p = await card(name, perKg);
      const o = await draft(perKg ? lineOf(p) : { ...lineOf(p), unitPrice: 0 });
      expect(o.lines[0].unitPrice).toBe(perKg / 1_000);
      await post(`/purchasing/orders/${o.id}/approve`);
      const got = await post(`/purchasing/orders/${o.id}/receipts`, { confirmPriceDeviation: true, lines: [{ orderLineId: o.lines[0].id, quantity: 1_000, unitPrice }] });
      expect(got.receipts[0].lines[0].unitPrice).toBe(unitPrice ?? perKg / 1_000);
      const meta = (await db.query(`SELECT meta FROM audit_logs WHERE action = 'purchase.received' AND entity_id = $1`, [o.id])).rows[0].meta;
      expect(meta.priceChanged).toBe(changed);
    });
  });
});
