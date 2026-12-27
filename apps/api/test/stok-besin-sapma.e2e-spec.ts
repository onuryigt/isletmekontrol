/** Stok kartında besin değeri, reçeteden porsiyon hesabı ve teslimde miktar sapma sınırı (docs/sozlesme/stok-besin-ve-miktar-sapmasi.md). */
import type { INestApplication } from '@nestjs/common';
import { Client } from 'pg';

import { as, createTestApp, signup, type SignedUp, testEnv } from './helpers';

jest.setTimeout(120_000);

describe('besin değeri ve miktar sapma sınırı', () => {
  let app: INestApplication;
  let A: SignedUp;
  let cat: string, depo: string, supplierId: string;
  let unit: Record<string, string>;
  const api = () => as(app, A.token, A.accountId);
  const make = (name: string, extra: object = {}, abbr = 'kg') => api().post('/stock/products').send({ businessId: A.businessId, categoryId: cat, name, unitId: unit[abbr], ...extra });
  const card = async (name: string, extra: object = {}, abbr = 'kg') => (await make(name, extra, abbr).expect(201)).body.id as string;
  const read = async (id: string) => (await api().get(`/stock/products/${id}`).expect(200)).body;
  const cardOf = async (id: string) => { const r = await read(id); return r.product ?? r; };

  beforeAll(async () => {
    app = await createTestApp();
    A = await signup(app, 'Besinli Mutfak');
    for (const m of ['STOCK', 'FINANCE', 'POS']) await api().put(`/modules/${m}`).send({ enabled: true }).expect(200);
    unit = Object.fromEntries((await api().get('/stock/units').expect(200)).body.items.map((u: any) => [u.abbreviation, u.id]));
    depo = (await api().get('/stock/warehouses').expect(200)).body.items.find((w: any) => w.isSales).id;
    cat = (await api().post('/stock/categories').send({ businessId: A.businessId, name: 'Gıda' }).expect(201)).body.id;
    supplierId = (await api().post('/finance/parties').send({ businessId: A.businessId, isSupplier: true, name: 'Toptancı' }).expect(201)).body.id;
  });
  afterAll(async () => app?.close());

  it('besin değeri karta yazılır, gönderilmezse kalır, boşaltılır; hatalı değer reddedilir', async () => {
    const un = await card('Deneme unu', { nutrition: { energyKcal: 364, protein: 10.3, salt: null } });
    expect(await cardOf(un)).toMatchObject({ nutrition: { energyKcal: 364, protein: 10.3 }, nutritionBasis: '100 g', quantityDeviationPct: null });
    await api().patch(`/stock/products/${un}`).send({ brand: 'X' }).expect(200);
    expect((await cardOf(un)).nutrition).toEqual({ energyKcal: 364, protein: 10.3 });
    for (const nutrition of [{ protein: 200 }, { energyKcal: -1 }, { sekerr: 1 }, 5]) await api().patch(`/stock/products/${un}`).send({ nutrition }).expect(400);
    await make('Kumaş', { nutrition: { energyKcal: 1 } }, 'm').expect(400);
    // Gramdan mililitreye geçen kartta "100 g" değeri artık doğru değildir.
    await api().patch(`/stock/products/${un}`).send({ unitId: unit.g }).expect(200);
    expect((await cardOf(un)).nutrition).toEqual({ energyKcal: 364, protein: 10.3 });
    await api().patch(`/stock/products/${un}`).send({ unitId: unit.ml }).expect(200);
    expect(await cardOf(un)).toMatchObject({ nutrition: null, nutritionBasis: '100 ml' });
    await api().patch(`/stock/products/${un}`).send({ nutrition: { fat: 1 } }).expect(200);
    await api().patch(`/stock/products/${un}`).send({ nutrition: null }).expect(200);
    expect((await cardOf(un)).nutrition).toBeNull();
    expect(await cardOf(await card('Yumurta', { nutrition: { energyKcal: 70 } }, 'adet'))).toMatchObject({ nutritionBasis: '1 adet' });
  });

  it('reçete porsiyonun besinini hesaplar: fire sayılmaz, yarı mamul açılır, eksik malzeme söylenir', async () => {
    const et = await card('Kıyma', { nutrition: { energyKcal: 250, protein: 20 } });
    const ekmek = await card('Ekmek', { nutrition: { energyKcal: 80, protein: 3 } }, 'adet');
    const sut = await card('Süt', { nutrition: { energyKcal: 60, protein: 3 } }, 'lt');
    const tuz = await card('Tuz');
    const sos = await card('Beyaz sos', { type: 'SEMI' });
    const line = (productId: string, quantity: number, abbr: string, extra: object = {}) => ({ productId, quantity, unitId: unit[abbr], ...extra });
    // 2 kg sos 1 lt sütten: 600 kcal, kilosu 300 kcal.
    await api().post('/stock/recipes').send({ businessId: A.businessId, kind: 'SEMI', stockProductId: sos, yieldQuantity: 2, explodeOnSale: true, lines: [line(sut, 1, 'lt')] }).expect(201);
    const menu = (await api().post('/pos/menu/items').send({ businessId: A.businessId, name: 'Burger', price: 20_000, taxRateBp: 1000, calories: 500 }).expect(201)).body;
    const key = (await api().get('/pos/menu').query({ businessId: A.businessId }).expect(200)).body.items.find((i: any) => i.id === menu.id).productKey;
    const send = { businessId: A.businessId, kind: 'MENU', productKey: key, name: 'Burger', lines: [line(et, 150, 'g', { wastePercent: 10 }), line(ekmek, 1, 'adet'), line(sos, 100, 'g')],
      groups: [{ name: 'Boy', required: true, options: [{ name: 'Çift', lines: [line(et, 150, 'g')] }, { name: 'Tek', isDefault: true, lines: [line(sut, 100, 'ml')] }] }, { name: 'Ek', required: false, options: [{ name: 'Ekmek', lines: [line(ekmek, 1, 'adet')] }] }] };
    const id = (await api().post('/stock/recipes').send(send).expect(201)).body.id;
    // 375 + 80 + 30 (sos) + 60 (varsayılan boy); protein 30 + 3 + 1,5 + 3.
    expect((await api().get(`/stock/recipes/${id}`).expect(200)).body.nutrition).toEqual({
      per: 'PORTION', unit: null, values: { energyKcal: 545, protein: 37.5 }, complete: true, missing: [], menuItem: { id: menu.id, calories: 500 },
    });
    await api().put(`/stock/recipes/${id}`).send({ name: 'Burger', lines: [...send.lines, line(tuz, 1, 'g')], groups: send.groups }).expect(200);
    expect((await api().get(`/stock/recipes/${id}`).expect(200)).body.nutrition).toMatchObject({ values: { energyKcal: 545 }, complete: false, missing: [{ productId: tuz, name: 'Tuz', fields: ['energyKcal', 'protein'] }] });
    // Yarı mamulün kendi yazılmış değeri hesaptan önce gelir.
    await api().patch(`/stock/products/${sos}`).send({ nutrition: { energyKcal: 100, protein: 0 } }).expect(200);
    expect((await api().get(`/stock/recipes/${id}`).expect(200)).body.nutrition.values).toEqual({ energyKcal: 615, protein: 36 });
  });

  it('siparişten sınırı aşan fazla teslim sorulur; onaylanınca alınır ve kayda geçer', async () => {
    const strict = await card('Şeker', { quantityDeviationPct: 10 });
    const zero = await card('Pirinç', { quantityDeviationPct: 0 });
    const free = await card('Makarna');
    const o = (await api().post('/purchasing/orders').send({ warehouseId: depo, supplierId, lines: [strict, zero, free].map((productId) => ({ productId, quantity: 10, unitId: unit.kg, unitPrice: 1_000 })) }).expect(201)).body;
    await api().post(`/purchasing/orders/${o.id}/approve`).expect(201);
    const lineOf = (productId: string) => o.lines.find((l: any) => (l.productId ?? l.product?.id) === productId).id;
    const take = (rows: [string, number][], extra: object = {}) => api().post(`/purchasing/orders/${o.id}/receipts`).send({ lines: rows.map(([p, quantity]) => ({ orderLineId: lineOf(p), quantity })), ...extra });
    // Eksik ve sınır içindeki teslim sorulmaz; toplam teslim ölçülür.
    await take([[strict, 6], [zero, 10], [free, 30]]).expect(201);
    const denied = (await take([[strict, 5.5], [zero, 0.5]]).expect(409)).body;
    expect(denied).toMatchObject({ code: 'QUANTITY_DEVIATION', deviations: [
      { orderLineId: lineOf(strict), productId: strict, name: 'Şeker', ordered: 10, received: 11.5, excess: 1.5, changePct: 15, threshold: 10, unit: 'kg' },
      { orderLineId: lineOf(zero), received: 10.5, changePct: 5, threshold: 0 },
    ] });
    await take([[zero, 0.5]]).expect(409);
    await take([[zero, 0.5]], { confirmQuantityDeviation: true }).expect(201);
    const db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    const meta = (await db.query(`SELECT meta FROM audit_logs WHERE account_id = $1 AND action = 'purchase.received' ORDER BY created_at DESC LIMIT 1`, [A.accountId])).rows[0].meta;
    await db.end();
    expect(meta.quantityDeviations).toEqual([{ product: 'Pirinç', ordered: 10, received: 10.5, changePct: 5 }]);
    await take([[strict, 5]]).expect(201);
    for (const quantityDeviationPct of [-1, 501, 1.5]) await api().patch(`/stock/products/${free}`).send({ quantityDeviationPct }).expect(400);
  });
});
