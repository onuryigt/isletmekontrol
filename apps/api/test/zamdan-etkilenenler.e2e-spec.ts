/** Malzeme zammının kârını düşürdüğü ürünler (docs/sozlesme/zamdan-etkilenenler.md). */
import request from 'supertest';

import { signup, SignedUp } from './helpers';
import { istDay, pos5Setup, Pos5 } from './pos5-kit';

jest.setTimeout(120_000);

type Row = Record<string, any>;

describe('zamdan etkilenen ürünler', () => {
  let k: Pos5;
  let kg: string, g: string, category: string, depot: string, pushKey: string;
  let n = 0;
  const api = (p?: { token: string }) => k.kit.api((p ?? k.A) as SignedUp);
  const get = async (path: string, q: object = {}) => (await api().get(path).query(q).expect(200)).body as Row;
  const make = async (path: string, body: object) => (await api().post(path).send({ businessId: k.A.businessId, ...body }).expect(201)).body.id as string;
  const card = (name: string, type = 'RAW') => make('/stock/products', { categoryId: category, name, unitId: kg, type });
  const buy = (productId: string, unitPrice: number, back: number) => api().post('/stock/entries').send({ warehouseId: depot, entryDate: istDay(back), confirmPriceDeviation: true, lines: [{ productId, quantity: 100, unitId: kg, unitPrice }] }).expect(201);
  const product = async (name: string, price: number, lines: [string, number][], extra: object = {}) => {
    const id = (await api().post('/pos/menu/items').send({ businessId: k.A.businessId, name, price, taxRateBp: 1000 }).expect(201)).body.id as string;
    const productKey = (await k.db.query('SELECT product_key FROM pos_menu_items WHERE id = $1', [id])).rows[0].product_key as string;
    await api().post('/stock/recipes').send({ businessId: k.A.businessId, kind: 'MENU', name, productKey, lines: lines.map(([productId, quantity]) => ({ productId, quantity, unitId: g })), ...extra }).expect(201);
    return id;
  };
  const sell = (name: string, quantity: number, back: number) => request(k.app.getHttpServer()).post('/integrations/sales').set('Authorization', `Bearer ${pushKey}`).send({
    sales: [{ externalId: `z${++n}`, soldAt: new Date(Date.now() - 60_000 - back * 86_400_000).toISOString(), total: 11_000 * quantity, items: [{ name, quantity, unitPrice: 11_000, taxRate: 10, category: 'Yemek' }] }],
  }).expect(200);
  const rises = (days?: number, roundTo?: number) => get('/stock/costs/price-rises', { businessId: k.A.businessId, days, roundTo });
  const home = async () => ((await get('/overview/today', { detail: true })).attention.items as Row[]).find((i) => i.kind === 'COST_RISE');
  let kofte: string, et: string, un: string;

  beforeAll(async () => {
    k = await pos5Setup('Zam Mutfak', ['SALES', 'STOCK'], false);
    const units = (await get('/stock/units')).items;
    kg = units.find((u: Row) => u.abbreviation === 'kg').id;
    g = units.find((u: Row) => u.abbreviation === 'g').id;
    category = await make('/stock/categories', { name: 'Hammadde' });
    depot = (await get('/stock/warehouses')).items.find((w: Row) => w.isSales).id;
    const src = await make('/sales-sources', { name: 'Kasa', kind: 'API' });
    pushKey = (await api().post(`/sales-sources/${src}/keys`).send({ branchId: k.A.branchId, name: 'Kasa' }).expect(201)).body.key;
    et = await card('Kıyma');
    un = await card('Un');
  });
  afterAll(async () => k?.close());

  it('zam yokken boştur; zam gelince kaybı, nedeni ve kaybı kapatan fiyatı yazar', async () => {
    await buy(et, 20_000, 20);
    await buy(un, 2_000, 20);
    kofte = await product('Zam köfte', 11_000, [[et, 200], [un, 100]]);
    await product('Zam ekmek', 1_100, [[un, 100]]);
    for (const back of [2, 10]) await sell('Zam köfte', 10, back);
    await sell('Zam köfte', 50, 40); // 30 günden eski satış kayba girmez
    expect(await rises()).toMatchObject({ items: [], loss: 0, materials: [], canDraft: true });
    expect(await home()).toBeUndefined();

    await buy(et, 30_000, 1);
    // Maliyet 42 → 62 lira; KDV hariç fiyat 100, marj 58 → 38.
    const r = await rises();
    expect(r).toMatchObject({ loss: 2_000 * 20, covered: 0, unknown: 0, materials: [{ name: 'Kıyma', before: 20_000, after: 30_000, pct: 50, products: 1 }] });
    expect(r.items).toEqual([expect.objectContaining({
      name: 'Zam köfte', itemId: kofte, costBefore: 4_200, costNow: 6_200, priceBefore: 11_000, priceNow: 11_000, marginBefore: 58, marginNow: 38, drop: 2_000, sold: 20, loss: 40_000,
      causes: [{ productId: et, name: 'Kıyma', unit: 'kg', before: 20_000, after: 30_000, effect: 2_000 }],
    })]);
    // 62 / 0,42 = 147,62 + KDV = 162,38 → lira katına yukarı.
    expect(r.items[0]).toMatchObject({ suggestedPrice: 13_200, marginPrice: 16_300 });
    expect((await rises(30, 500)).items[0]).toMatchObject({ suggestedPrice: 13_500, marginPrice: 16_500 });
    expect(await home()).toMatchObject({ severity: 'warning', link: `/panel/stok/maliyet?gorunum=zam&gun=7&isletme=${k.A.businessId}`, data: { count: 1, loss: 40_000, material: 'Kıyma', productName: 'Zam köfte' } });
  });

  it('ucuzlayan malzeme ve reçete değişikliği zam sayılmaz; yarı mamuldeki zam menüye yansır', async () => {
    const yag = await card('Yağ');
    const hamur = await card('Hamur', 'SEMI');
    await buy(yag, 10_000, 20);
    await api().post('/stock/recipes').send({ businessId: k.A.businessId, kind: 'SEMI', name: 'Hamur', stockProductId: hamur, yieldQuantity: 1, lines: [{ productId: yag, quantity: 500, unitId: g }] }).expect(201);
    await product('Zam börek', 5_500, [[hamur, 100]]);
    await buy(yag, 8_000, 3);
    expect((await rises()).items.map((i: Row) => i.name)).toEqual(['Zam köfte']);
    await buy(yag, 14_000, 2);
    const borek = (await rises()).items.find((i: Row) => i.name === 'Zam börek');
    // Satışı yok: kaybı 0, ama kârı düştü. Neden, yarı mamulün içindeki malzemedir.
    expect(borek).toMatchObject({ costBefore: 500, costNow: 700, drop: 200, sold: 0, loss: 0, causes: [{ name: 'Yağ', effect: 200 }] });
    // Yedi gün öncesine göre de aynı; kayıt haftadan eskiyse yalnız uzun dönemde görünür.
    expect((await rises(7)).items).toHaveLength(2);
  });

  it('menüde fiyat yükselince ürün listeden düşer, taslak yayınlanana kadar durur', async () => {
    const v = (await api().post('/pos/price-versions').send({ businessId: k.A.businessId }).expect(201)).body;
    await api().put(`/pos/price-versions/${v.id}/items`).send({ itemId: kofte, price: 16_300 }).expect(200);
    expect((await rises()).items.find((i: Row) => i.name === 'Zam köfte')).toMatchObject({ draftPrice: 16_300 });
    await api().post(`/pos/price-versions/${v.id}/publish`).send({}).expect(200);
    const r = await rises();
    expect(r).toMatchObject({ covered: 1, loss: 0 });
    expect(r.items.map((i: Row) => i.name)).toEqual(['Zam börek']);
    expect(await home()).toBeUndefined();
  });

  it('fiyat indirimi ve kaldırılan şube fiyatı zammın kaybı sayılmaz', async () => {
    const tuz = await card('Tuz');
    await buy(tuz, 1_000, 20);
    const indirim = await product('Zam indirimli', 22_000, [[tuz, 100]]);
    const sube = await product('Zam şubeli', 10_000, [[tuz, 100]]);
    await api().patch(`/pos/menu/items/${indirim}`).send({ price: 16_500 }).expect(200);
    for (const price of [15_000, null]) await api().put(`/pos/menu/items/${sube}/branches/${k.A.branchId}`).send({ price }).expect(200);
    const log = (await k.db.query("SELECT old_price, new_price FROM sale_price_changes WHERE external_id LIKE $1 ORDER BY changed_at", [`pos:${sube}:%:sube:%`])).rows;
    expect(log).toEqual([{ old_price: 10_000, new_price: 15_000 }, { old_price: 15_000, new_price: 10_000 }]);
    await buy(tuz, 1_100, 1);
    const { items } = await rises();
    // Zammın payı bir adette 10 kuruş; öneri bugünkü fiyatın bir lira üstüdür, eski fiyat değil.
    expect(items.find((i: Row) => i.name === 'Zam indirimli')).toMatchObject({ drop: 10, priceBefore: 16_500, priceNow: 16_500, suggestedPrice: 16_600 });
    expect(items.find((i: Row) => i.name === 'Zam şubeli')).toMatchObject({ drop: 10, priceBefore: 10_000, priceNow: 10_000, suggestedPrice: 10_100 });
  });

  it('alış kaydedilmeden önce fiyatın etkisi: kâr, zarar, anlaşılan ve daha ucuz fiyat; kaydedince sonuç aynıdır', async () => {
    await api().put('/modules/FINANCE').send({ enabled: true }).expect(200);
    const sut = await card('Süt');
    await buy(sut, 4_000, 5);
    await product('Etki sütlaç', 1_100, [[sut, 200]]); // maliyet 8, KDV hariç fiyat 10 lira
    await product('Etki latte', 11_000, [[sut, 250]]);
    await sell('Etki sütlaç', 30, 2);
    const [pahali, ucuz] = [await make('/finance/parties', { name: 'Etki Mandıra', isSupplier: true }), await make('/finance/parties', { name: 'Etki Toptan', isSupplier: true })];
    for (const [supplierId, unitPrice] of [[pahali, 5_500], [ucuz, 4_500]] as const) await api().post('/purchasing/prices').send({ businessId: k.A.businessId, supplierId, validFrom: istDay(10), lines: [{ productId: sut, unitId: kg, unitPrice }] }).expect(201);
    const effect = async (unitPrice: number, extra: object = {}) => (await api().post('/stock/costs/price-effect').send({ businessId: k.A.businessId, lines: [{ productId: sut, unitId: kg, unitPrice }], ...extra }).expect(200)).body as Row;

    const e = await effect(6_000, { supplierName: ' etki MANDIRA ' });
    expect(e).toMatchObject({ count: 2, losing: 1, monthly: -400 * 30, unknown: 0 });
    expect(e.materials).toEqual([{ productId: sut, name: 'Süt', unit: 'kg', before: 4_000, after: 6_000, pct: 50, products: 2, older: false, agreed: 5_500, cheaper: { supplierName: 'Etki Toptan', price: 4_500 } }]);
    // Maliyet 8 → 12 lira: 10 liraya satılan ürün artık zararına.
    expect(e.items[0]).toMatchObject({ name: 'Etki sütlaç', costBefore: 800, costNow: 1_200, diff: -400, sold: 30, monthly: -12_000, loss: true });
    expect(e.items[1]).toMatchObject({ name: 'Etki latte', diff: -500, sold: 0, monthly: 0, loss: false });

    // Aynı fiyatın gramı da kilosu da aynı sonucu verir; değişmeyen fiyat boş döner.
    expect((await api().post('/stock/costs/price-effect').send({ businessId: k.A.businessId, lines: [{ productId: sut, unitId: g, unitPrice: 6 }] }).expect(200)).body).toMatchObject({ monthly: -12_000, materials: [{ agreed: null, cheaper: { price: 4_500 } }] });
    expect(await effect(4_000)).toMatchObject({ materials: [], items: [], count: 0 });
    // Ucuzlayan alış kazançtır; tedarikçi önerilmez.
    expect(await effect(3_000)).toMatchObject({ monthly: 6_000, losing: 0, materials: [{ agreed: null, cheaper: null }] });
    // Karttakinden eski tarihli giriş son alış fiyatını değiştirmez.
    expect(await effect(6_000, { entryDate: istDay(9) })).toMatchObject({ count: 0, monthly: 0, materials: [{ older: true, products: 0 }] });

    // Yalnız okudu; gerçek giriş aynı maliyeti verir.
    expect((await rises()).items.some((i: Row) => i.name.startsWith('Etki'))).toBe(false);
    await buy(sut, 6_000, 0);
    expect((await rises()).items.find((i: Row) => i.name === 'Etki sütlaç')).toMatchObject({ costBefore: 800, costNow: 1_200, drop: 400, loss: 12_000 });
  });

  it('maliyeti göremeyen, başka hesap ve bozuk dönem', async () => {
    const q = { businessId: k.A.businessId };
    await k.kit.api(k.cashier as never, k.A).get('/stock/costs/price-rises').query(q).expect(403);
    const lines = [{ productId: et, unitId: kg, unitPrice: 40_000 }];
    await k.kit.api(k.cashier as never, k.A).post('/stock/costs/price-effect').send({ ...q, lines }).expect(403);
    await api().get('/stock/costs/price-rises').query({ ...q, days: 5 }).expect(400);
    const B = await signup(k.app, 'Yabancı');
    await k.kit.api(B, B).put('/modules/STOCK').send({ enabled: true }).expect(200);
    const res = await k.kit.api(B, B).get('/stock/costs/price-rises').query(q);
    expect([403, 404]).toContain(res.status);
    expect([403, 404]).toContain((await k.kit.api(B, B).post('/stock/costs/price-effect').send({ ...q, lines })).status);
  });
});
