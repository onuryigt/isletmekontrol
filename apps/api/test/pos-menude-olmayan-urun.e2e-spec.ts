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
    // Satır en çok 1.000.000 ₺; sınırdaki satır eklenir, artırılamaz ve pahalılaştırılamaz.
    for (const quantity of [100, 1.001]) expect((await send({ price: 100_000_000 }, { quantity })).code).toBe('POS_AMOUNT_TOO_LARGE');
    const added = await send({ name: ' Özel\u001b\n\u202etabak \u0007', price: 50_000_000 }, { quantity: 2 }, 200);
    const lineId = added.addedLineIds[0];
    expect(added.ticket.lines.at(-1)).toMatchObject({ name: 'Özel tabak', total: 100_000_000 });
    expect((await k.kit.cmd(k.M(), added.ticket, { type: 'SET_QUANTITY', lineId, quantity: 3 }, 400)).code).toBe('POS_AMOUNT_TOO_LARGE');
    expect((await k.kit.cmd(k.M(), added.ticket, { type: 'PRICE_OVERRIDE', lineId, unitPrice: 60_000_000, reason: 'Fiyat hatalı' }, 400)).code).toBe('POS_AMOUNT_TOO_LARGE');
  });

  it('birleşik emoji ve Farsça yazımı bozulmaz; yalnız görünmeyen işaretten ad olmaz', async () => {
    let t = await k.ticketWith(k.M(), []);
    for (const [name, saved] of [['Aile 👨\u200d👩\u200d👧', 'Aile 👨\u200d👩\u200d👧'], ['می\u200cخواهم', 'می\u200cخواهم'], ['\u200d Çay \u200c', 'Çay']]) {
      t = (await k.kit.cmd(k.M(), t, { type: 'ADD_ITEM', customItem: { ...customItem, name } })).ticket;
      expect(t.lines.at(-1).name).toBe(saved);
    }
    await k.kit.cmd(k.M(), t, { type: 'ADD_ITEM', customItem: { ...customItem, name: '\u200d\u200c' } }, 400);
  });

  it('menü ürününde de sığmayan fiyat açık hatayla reddedilir', async () => {
    const t = await k.ticketWith(k.M(), [[k.items.kebap, 90]]);
    expect((await k.kit.cmd(k.M(), t, { type: 'PRICE_OVERRIDE', lineId: t.lines[0].id, unitPrice: 50_000_000, reason: 'Fiyat hatalı' }, 400)).code).toBe('POS_AMOUNT_TOO_LARGE');
  });

  it('sık yazılan ürün menüye ekleme önerisinde çıkar; eklenince düşer, öteki işletme göremez', async () => {
    const api = k.kit.api(k.A), { businessId } = k.A;
    const read = async () => (await api.get('/pos/menu/custom-sales').query({ businessId }).expect(200)).body;
    expect((await api.get('/pos/menu').query({ businessId }).expect(200)).body.customSales).toBe(true);
    await k.putSettings({ customItems: true });
    let t = (await add(await k.ticketWith(k.W(), []), { customItem: { name: 'Ev Limonatası', price: 7_500, taxRateBp: 1_000 } })).ticket;
    t = (await k.W().post(`/pos/tickets/${t.id}/unlock`).expect(200)).body.ticket;
    await k.kit.cmd(k.M(), t, { type: 'PAY', paymentMethodId: k.methods.cash.id });
    const sale = await k.saleOf(t.id);
    expect((await read()).items).toEqual([]);
    // Aynı satış önceki dört günde de yapılmış.
    await k.db.query(`WITH n AS (INSERT INTO sales SELECT (jsonb_populate_record(NULL::sales, to_jsonb(s) || jsonb_build_object('id', gen_random_uuid(), 'external_id', gen_random_uuid(), 'sold_at', s.sold_at - make_interval(days => g), 'business_date', s.business_date - g))).* FROM sales s, generate_series(1, 4) g WHERE s.id = $1 RETURNING id)
      INSERT INTO sale_items SELECT (jsonb_populate_record(NULL::sale_items, to_jsonb(i) || jsonb_build_object('id', gen_random_uuid(), 'sale_id', n.id))).* FROM sale_items i, n WHERE i.sale_id = $1`, [sale.id]);
    expect((await read()).items).toMatchObject([{ name: 'Ev Limonatası', sales: 5, days: 5, price: 7_500, taxRateBp: 1_000, itemId: null }]);
    // İkram satış sayılmaz.
    await k.db.query('UPDATE sale_items SET treat = true WHERE sale_id = $1', [sale.id]);
    expect((await read()).items).toEqual([]);
    await k.db.query('UPDATE sale_items SET treat = false WHERE sale_id = $1', [sale.id]);
    await api.post('/pos/menu/items').send({ businessId, name: 'Ev limonatası', price: 7_500, taxRateBp: 1_000 }).expect(201);
    expect((await read()).items).toEqual([]);
    const other = await pos5Setup('Başka Kafe');
    try { await other.kit.api(other.A).get('/pos/menu/custom-sales').query({ businessId }).expect((r: { status: number }) => expect([403, 404]).toContain(r.status)); } finally { await other.close(); }
  });

  it('kesintide satılan ürün, ayar sonradan kapansa da işlenir', async () => {
    const api = k.kit.api(k.A);
    const { businessId } = k.A;
    const now = () => new Date().toISOString();
    const queued = (t: any, clientAt?: string, status = 200) => add(t, { offline: true, ...(clientAt ? { clientAt } : {}) }, status);
    await api.put('/pos/settings').send({ businessId, offline: { enabled: true } }).expect(200);
    const terminalId = (await k.db.query('SELECT id FROM pos_terminals WHERE branch_id = $1', [k.A.branchId])).rows[0].id;
    const closers: [string, () => Promise<unknown>, () => Promise<unknown>][] = [
      ['işletme', () => k.putSettings({ customItems: false }), () => k.putSettings({ customItems: true })],
      ['terminal', () => api.patch(`/pos/terminals/${terminalId}`).send({ settings: { customItems: false } }).expect(200), () => api.patch(`/pos/terminals/${terminalId}`).send({ settings: {} }).expect(200)],
    ];
    await k.putSettings({ customItems: true });
    for (const [, close, open] of closers) {
      let t = await k.ticketWith(k.W(), [], false);
      const soldAt = now();
      await close();
      expect((await add(t, {}, 403)).code).toBe('POS_CUSTOM_ITEM_OFF');
      t = (await queued(t, soldAt)).ticket;
      expect(t.lines).toHaveLength(1);
      for (const at of [undefined, now()]) expect((await queued(t, at, 403)).code).toBe('POS_CUSTOM_ITEM_OFF');
      await open();
    }
    // Profilden kapatma ve kapalı profile geçiş de aynıdır.
    const profile = (await api.post('/pos/terminal-profiles').send({ businessId, name: 'Kapalı', role: 'CASHIER', settings: { customItems: false } }).expect(201)).body;
    let t = await k.ticketWith(k.W(), [], false);
    const soldAt = now();
    await api.patch(`/pos/terminals/${terminalId}`).send({ profileId: profile.id }).expect(200);
    t = (await queued(t, soldAt)).ticket;
    expect((await queued(t, now(), 403)).code).toBe('POS_CUSTOM_ITEM_OFF');
    // Adisyondan çok önceki satış anı beyanı sayılmaz: sunucu saati geçer.
    t = await k.ticketWith(k.W(), [], false);
    expect((await queued(t, new Date(Date.now() - 60 * 60_000).toISOString(), 403)).code).toBe('POS_CUSTOM_ITEM_OFF');
  });

  it('hiç açılmamış kasada kesinti beyanı kabul edilmez', async () => {
    const fresh = await pos5Setup('Kapalı Serbest Ürün');
    try {
      await fresh.kit.api(fresh.A).put('/pos/settings').send({ businessId: fresh.A.businessId, offline: { enabled: true } }).expect(200);
      const t = await fresh.ticketWith(fresh.W(), [], false);
      for (const clientAt of [undefined, new Date().toISOString()]) expect((await fresh.kit.cmd(fresh.W(), t, { type: 'ADD_ITEM', customItem, offline: true, ...(clientAt ? { clientAt } : {}) }, 403)).code).toBe('POS_CUSTOM_ITEM_OFF');
    } finally {
      await fresh.close();
    }
  });
});
