/**
 * Menüde olmayan ürün: ayar açıkken adı, fiyatı ve KDV'si yazılarak satılır; ciroya ve KDV'ye girer,
 * stoktan düşmez, aynı adlı menü ürününün reçetesini kullanmaz ve reçetesi eksik ürünler arasında çıkmaz.
 */
import { pos5Setup, Pos5 } from './pos5-kit';

jest.setTimeout(180_000);

describe('menüde olmayan ürün', () => {
  let k: Pos5;
  const customItem = { name: 'Kebap', price: 45_000, taxRateBp: 2000 };
  const add = (t: any, body: object = {}, status = 200) => k.kit.cmd(k.W(), t, { type: 'ADD_ITEM', customItem, ...body }, status);

  beforeAll(async () => {
    k = await pos5Setup('Serbest Ürün Kafe', ['STOCK']);
    const api = k.kit.api(k.A);
    const { businessId } = k.A;
    const unitId = (await api.get('/stock/units').expect(200)).body.items.find((u: any) => u.abbreviation === 'adet').id;
    const categoryId = (await api.post('/stock/categories').send({ businessId, name: 'Hammadde' }).expect(201)).body.id;
    const productId = (await api.post('/stock/products').send({ businessId, categoryId, name: 'Et', unitId, type: 'RAW' }).expect(201)).body.id;
    const productKey = (await api.get('/pos/menu').query({ businessId }).expect(200)).body.items.find((i: any) => i.id === k.items.kebap).productKey;
    await api.post('/stock/recipes').send({ businessId, kind: 'MENU', productKey, name: 'Kebap', lines: [{ productId, quantity: 1, unitId }] }).expect(201);
    await api.put('/stock/sale-deduction/settings').send({ businessId, saleDeduction: true, allowNegative: true, restockReturns: false }).expect(200);
  });
  afterAll(async () => k?.close());

  it('ayar kapalıyken reddedilir (varsayılan)', async () => {
    const t = await k.ticketWith(k.W(), []);
    expect((await add(t, {}, 403)).code).toBe('POS_CUSTOM_ITEM_OFF');
  });

  it('satılır, ödenir ve rapora yazılan adla girer; stok değişmez', async () => {
    await k.putSettings({ customItems: true });
    let t = await k.ticketWith(k.W(), [[k.items.kebap, 1]]);
    const added = await add(t, { quantity: 2, note: 'Az pişmiş' });
    expect(added.addedLineIds).toHaveLength(1);
    t = added.ticket;
    const line = t.lines.find((l: any) => l.id === added.addedLineIds[0]);
    expect(line).toMatchObject({ name: 'Kebap', menuItemId: null, unitPrice: 45_000, quantity: 2, total: 90_000, taxRateBp: 2000, note: 'Az pişmiş' });
    t = (await k.kit.cmd(k.W(), t, { type: 'SET_QUANTITY', lineId: line.id, quantity: 1 })).ticket;
    t = (await k.W().post(`/pos/tickets/${t.id}/unlock`).expect(200)).body.ticket;
    const paid = (await k.kit.cmd(k.M(), t, { type: 'PAY', paymentMethodId: k.methods.cash.id })).ticket;
    expect(paid).toMatchObject({ status: 'PAID', total: 75_000 });
    const sale = await k.saleOf(t.id);
    const items = (await k.db.query('SELECT name, product_key, category, unit_price FROM sale_items WHERE sale_id = $1 ORDER BY unit_price', [sale.id])).rows;
    expect(items).toEqual([
      { name: 'Kebap', product_key: 'n:kebap', category: null, unit_price: 30_000 },
      { name: 'Kebap', product_key: 'pos:custom:kebap', category: 'Menü dışı ürün', unit_price: 45_000 },
    ]);
    // Yalnız menüdeki kebabın reçetesi düşer.
    expect((await k.db.query('SELECT sum(quantity)::float8 AS q FROM stock_movements WHERE source_id = $1', [sale.id])).rows[0].q).toBe(-1);
    const listed = JSON.stringify((await k.kit.api(k.A).get('/stock/recipes/sale-products').query({ businessId: k.A.businessId }).expect(200)).body);
    expect(listed).toContain('n:kebap');
    expect(listed).not.toContain('pos:custom:');
  });

  it('ikram, iptal ve indirim öbür kalemler gibidir; geçersiz istek reddedilir', async () => {
    let t = (await add(await k.ticketWith(k.M(), []))).ticket;
    t = (await k.W().post(`/pos/tickets/${t.id}/unlock`).expect(200)).body.ticket;
    const lineId = t.lines[0].id;
    t = (await k.kit.cmd(k.M(), t, { type: 'DISCOUNT', lineId, discountType: 'PERCENT', discountValue: 1_000, reason: 'Sadık müşteri' })).ticket;
    expect(t.total).toBe(40_500);
    t = (await k.kit.cmd(k.M(), t, { type: 'TREAT', lineId, reason: 'Sadık müşteri' })).ticket;
    expect(t.total).toBe(0);
    t = (await k.kit.cmd(k.M(), t, { type: 'VOID_LINE', lineId, reason: 'Yanlış giriş' })).ticket;
    for (const bad of [{ menuItemId: k.items.cay }, { unitPrice: 5 }, { customItem: { name: '', price: 100, taxRateBp: 0 } }, { customItem: { name: 'X', price: 100 } }, { customItem: { name: 'X', price: 0, taxRateBp: 0 } }]) await k.kit.cmd(k.M(), t, { type: 'ADD_ITEM', customItem, ...bad }, 400);
  });

  it('ad temizlenir; tanımsız KDV oranı ve sığmayan tutar reddedilir', async () => {
    const t = await k.ticketWith(k.M(), []);
    const send = (over: object, body: object = {}, status = 400) => k.kit.cmd(k.M(), t, { type: 'ADD_ITEM', customItem: { ...customItem, ...over }, ...body }, status);
    expect((await send({ taxRateBp: 1234 })).code).toBe('POS_TAX_RATE_INVALID');
    expect((await send({ name: '\u001b\u202e\n' }))).toBeTruthy();
    expect((await send({ price: 100_000_000 }, { quantity: 100 })).code).toBe('POS_AMOUNT_TOO_LARGE');
    const added = await send({ name: ' Özel\u001b\n\u202etabak \u0007', price: 100_000_000 }, { quantity: 20 }, 200);
    expect(added.ticket.lines.at(-1)).toMatchObject({ name: 'Özel tabak', total: 2_000_000_000 });
    expect((await k.kit.cmd(k.M(), added.ticket, { type: 'SET_QUANTITY', lineId: added.addedLineIds[0], quantity: 22 }, 400)).code).toBe('POS_AMOUNT_TOO_LARGE');
    expect((await k.kit.cmd(k.M(), added.ticket, { type: 'ADD_ITEM', customItem: { ...customItem, price: 100_000_000 }, quantity: 5 }, 400)).code).toBe('POS_AMOUNT_TOO_LARGE');
  });

  it('kesintide satılan ürün, ayar sonradan kapansa da işlenir', async () => {
    await k.kit.api(k.A).put('/pos/settings').send({ businessId: k.A.businessId, offline: { enabled: true } }).expect(200);
    const t = await k.ticketWith(k.W(), [], false);
    await k.putSettings({ customItems: false });
    expect((await add(t, {}, 403)).code).toBe('POS_CUSTOM_ITEM_OFF');
    const r = await add(t, { offline: true, clientAt: new Date().toISOString() });
    expect(r.ticket.lines).toHaveLength(1);
  });
});
