/**
 * Menü kârlılığı raporu: satış adedi ve reçete maliyetinden ürünün kategorisindeki
 * sınıfı; ikram adede girmez, maliyeti görme yetkisi olmayan kişi kâr görmez.
 */
import request from 'supertest';

import { istDay, pos5Setup, Pos5 } from './pos5-kit';

jest.setTimeout(180_000);

describe('menü kârlılığı raporu', () => {
  let k: Pos5;
  const report = async (who: { token: string } = k.A, q: object = {}) =>
    (await k.kit.api(who as any).get('/sales-reports/menu-engineering').query({ businessId: k.A.businessId, from: istDay(1), to: istDay(0), ...q }).expect(200)).body;

  beforeAll(async () => {
    k = await pos5Setup('Menü Kâr Kafe', ['SALES', 'STOCK']);
    const api = k.kit.api(k.A);
    const { businessId } = k.A;
    const make = async (path: string, body: object) => (await api.post(path).send({ businessId, ...body }).expect(201)).body.id as string;
    const kg = (await api.get('/stock/units').expect(200)).body.items.find((u: any) => u.abbreviation === 'kg').id;
    const et = await make('/stock/products', { categoryId: await make('/stock/categories', { name: 'Hammadde' }), name: 'Et', unitId: kg, type: 'RAW' });
    const depot = (await api.get('/stock/warehouses').expect(200)).body.items.find((w: any) => w.isSales).id;
    await api.post('/stock/entries').send({ warehouseId: depot, entryDate: istDay(1), lines: [{ productId: et, quantity: 100, unitId: kg, unitPrice: 10_000 }] }).expect(201);
    const key = (await api.post(`/sales-sources/${await make('/sales-sources', { name: 'Kasa', kind: 'API' })}/keys`).send({ branchId: k.A.branchId, name: 'Kasa' }).expect(201)).body.key;
    // Ad, adet, KDV dahil fiyat (TL), reçetedeki kg (kilosu 100 ₺).
    const menu: [string, number, number, number | null][] = [['Kebap', 20, 330, 1], ['Köfte', 20, 165, 1], ['Kuzu', 2, 550, 1], ['Güveç', 2, 132, 1], ['Yeni', 4, 110, null]];
    for (const [name, , , quantity] of menu) if (quantity) await api.post('/stock/recipes').send({ businessId, kind: 'MENU', name, lines: [{ productId: et, quantity, unitId: kg }] }).expect(201);
    const soldAt = new Date(Date.now() - 60_000).toISOString();
    const item = (name: string, quantity: number, unitPrice: number, extra: object = {}) => ({ name, quantity, unitPrice, taxRate: 10, category: 'Izgara', ...extra });
    const sales = [
      { externalId: 'm1', soldAt, total: menu.reduce((a, [, q, p]) => a + q * p, 0), items: menu.map(([name, q, p]) => item(name, q, p)) },
      { externalId: 'm2', soldAt, total: 0, items: [item('Kuzu', 30, 550, { treat: true, total: 0 })] },
      { externalId: 'm3', soldAt, total: 10, items: [{ ...item('Çay', 1, 10), category: 'İçecek' }] },
    ];
    const res = await request(k.app.getHttpServer()).post('/integrations/sales').set('Authorization', `Bearer ${key}`).send({ sales }).expect(200);
    expect(JSON.stringify(res.body)).not.toContain('"rejected":1');
  });
  afterAll(async () => k?.close());

  it('ürünü kategorisinde sınıflar; ikram ve maliyeti eksik ürün kıyası bozmaz', async () => {
    const r = await report();
    const of = (label: string) => r.rows.find((x: any) => x.label === label);
    expect(Object.fromEntries(r.rows.map((x: any) => [x.label, x._kind]))).toEqual({ Kebap: 'STAR', Köfte: 'VOLUME', Kuzu: 'HIDDEN', Güveç: 'WEAK', Yeni: 'NO_COST', Çay: 'NO_COST' });
    expect(of('Kebap')).toMatchObject({ sold: 20, netPrice: 30_000, unitCost: 10_000, unitProfit: 20_000, profit: 400_000, kind: 'Çok satan, çok kazandıran' });
    expect(of('Kuzu')).toMatchObject({ sold: 2, unitProfit: 40_000 });
    expect(of('Yeni')).toMatchObject({ profit: null, _recipe: expect.stringContaining('/panel/stok/receteler') });
    expect(r.cards.find((x: any) => x.key === 'noCost').value).toBe(2);
    expect(r.totals.profit).toBe(400_000 + 100_000 + 80_000 + 4_000);
  });

  it('aynı adlı menü dışı ürün, ücretli seçenek ve teslimat ücreti kıyasa girmez', async () => {
    const before = await report();
    await k.putSettings({ customItems: true });
    let t = await k.ticketWith(k.M(), []);
    t = (await k.kit.cmd(k.M(), t, { type: 'ADD_ITEM', customItem: { name: 'Kuzu', price: 100, taxRateBp: 1000 }, quantity: 40 })).ticket;
    const api = k.kit.api(k.A);
    const { businessId } = k.A;
    await api.post('/pos/option-groups').send({ businessId, name: 'Süt', minSelect: 0, maxSelect: 1, options: [{ name: 'Yulaf sütü', priceDelta: 1000 }] }).expect(201);
    const groups = (await api.get('/pos/option-groups').query({ businessId }).expect(200)).body;
    const [group] = groups.items ?? groups.groups ?? groups;
    await api.put(`/pos/menu/items/${k.items.cay}/option-groups`).send({ groupIds: [group.id] }).expect(200);
    t = (await k.kit.cmd(k.M(), t, { type: 'ADD_ITEM', menuItemId: k.items.cay, quantity: 1, options: [{ optionId: group.options[0].id, quantity: 1 }] })).ticket;
    t = (await k.M().post(`/pos/tickets/${t.id}/unlock`).expect(200)).body.ticket;
    await k.kit.cmd(k.M(), t, { type: 'PAY', paymentMethodId: k.methods.cash.id });
    const after = await report();
    const of = (r: any, label: string) => r.rows.find((x: any) => x.label === label);
    expect(of(after, 'Kuzu')).toEqual(of(before, 'Kuzu'));
    expect(of(after, 'Çay').sold).toBe(2);
    expect(after.rows.map((x: any) => x.label)).not.toContain('Yulaf sütü');
    // Satış sayıları raporu değişmez: menü dışı satış orada görünür, reçete önerisi çıkmaz.
    const counts = (await api.get('/sales-reports/sell-counts').query({ businessId, from: istDay(1), to: istDay(0), cost: 'yes' }).expect(200)).body;
    expect(of(counts, 'Kuzu').quantity).toBe(72);
    expect(JSON.stringify(counts.costInfo)).not.toContain('pos:custom:');
  });

  it('eski kasadan kodsuz gelen ürün, aynı adlı tek menü ürünüyle aynı satırda toplanır', async () => {
    const api = k.kit.api(k.A);
    const { businessId } = k.A;
    const item = async (name: string, code: string) => (await api.post('/pos/menu/items').send({ businessId, name, code, price: 33_000, taxRateBp: 1000 }).expect(201)).body.productKey as string;
    const key = await item('Ali Nazik', 'A9');
    await item('Lahmacun', 'L1');
    await item('Lahmacun', 'L2');
    const kg = (await api.get('/stock/units').expect(200)).body.items.find((u: any) => u.abbreviation === 'kg').id;
    const et = (await api.get('/stock/products').query({ businessId }).expect(200)).body.items.find((p: any) => p.name === 'Et').id;
    await api.post('/stock/recipes').send({ businessId, kind: 'MENU', productKey: key, name: 'Ali Nazik', lines: [{ productId: et, quantity: 1, unitId: kg }] }).expect(201);
    const source = (await api.post('/sales-sources').send({ businessId, name: 'Eski kasa', kind: 'API' }).expect(201)).body.id;
    const auth = (await api.post(`/sales-sources/${source}/keys`).send({ branchId: k.A.branchId, name: 'Eski' }).expect(201)).body.key;
    const line = (name: string, quantity: number, code?: string) => ({ name, quantity, unitPrice: 330, taxRate: 10, category: 'Yöresel', ...(code ? { code } : {}) });
    const items = [line('Ali Nazik', 3, 'A9'), line('ALİ NAZİK', 2), line('Lahmacun', 1, 'L1'), line('Lahmacun', 1)];
    const res = await request(k.app.getHttpServer()).post('/integrations/sales').set('Authorization', `Bearer ${auth}`).send({ sales: [{ externalId: 'e1', soldAt: new Date(Date.now() - 60_000).toISOString(), total: 7 * 330, items }] }).expect(200);
    expect(JSON.stringify(res.body)).not.toContain('"rejected":1');
    const rows = (await report()).rows.filter((x: any) => x.category === 'Yöresel');
    const nazik = rows.filter((x: any) => x.label.toLocaleLowerCase('tr') === 'ali nazik');
    expect(nazik).toHaveLength(1);
    expect(nazik[0]).toMatchObject({ sold: 5, unitCost: 10_000, unitProfit: 20_000, profit: 100_000 });
    // Aynı adda iki menü ürünü varsa hangisi olduğu bilinmez; satır ayrı kalır.
    expect(rows.filter((x: any) => x.label === 'Lahmacun')).toHaveLength(2);
  });

  it('katalogda görünür; kategoriyle süzülür; dosya iner', async () => {
    const list = (await k.kit.api(k.A).get('/sales-reports').query({ businessId: k.A.businessId }).expect(200)).body;
    expect(JSON.stringify(list)).toContain('menu-engineering');
    expect((await report(k.A, { categories: encodeURIComponent('İçecek') })).rows.map((x: any) => x.label)).toEqual(['Çay']);
    const file = await k.kit.api(k.A).get('/sales-reports/menu-engineering/export').query({ businessId: k.A.businessId, from: istDay(1), to: istDay(0), format: 'csv' }).expect(200);
    expect(file.text).toContain('Az satan, çok kazandıran');
  });

  it('stok değerini görme yetkisi olmayan kişi adedi görür, maliyet ve kârı görmez', async () => {
    await k.kit.api(k.A).post('/roles').send({ name: 'Yalnız satış', permissions: [{ permission: 'SALES_VIEW', scope: 'BUSINESS' }] }).expect(201);
    const seller = await k.kit.invite('Yalnız satış', [{ businessId: k.A.businessId }], 'Sema Satış');
    const r = await report(seller);
    expect(r.costInfo.state).toBe('NO_PERMISSION');
    expect(r.rows.every((x: any) => x.unitCost === null && x.unitProfit === null && x.profit === null)).toBe(true);
  });
});
