/**
 * Boy çarpanı: "1,5 porsiyon" seçilince fiyat ve reçete 1,5 katı işlenir.
 * Fiyat tek yuvarlama kuralıyla (yarım kuruş yukarı) bulunur; stok düşümü,
 * iade, ikram maliyeti, zayi ve maliyet raporları aynı katsayıyı kullanır.
 * Çarpan boşken bugünkü tutar ve düşüm aynıdır.
 */
import { randomUUID } from 'node:crypto';

import request from 'supertest';

import { defaults } from '../src/pos/delivery/settings';
import { istDay, Pos5, pos5Setup } from './pos5-kit';

jest.setTimeout(240_000);

describe('Boy çarpanı', () => {
  let k: Pos5;
  let boy: string;
  let tek: string;
  let bucuk: string;
  let ikram: string;
  let et: string;
  let ekmek: string;
  let menu: string;
  let slot: string;
  const api = () => k.kit.api(k.A);
  const q = () => ({ businessId: k.A.businessId });
  const post = (url: string, body: object, status = 201) => api().post(url).send({ ...q(), ...body }).expect(status).then((r) => r.body);
  const group = async (id = boy) => (await api().get('/pos/option-groups').query(q()).expect(200)).body.groups.find((g: any) => g.id === id);
  const open = async () => (await k.M().post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
  const add = async (t: any, optionIds: string[], extra: object = {}) => (await k.kit.cmd(k.M(), t, { type: 'ADD_ITEM', menuItemId: k.items.kebap, options: optionIds.map((optionId) => ({ optionId })), ...extra })).ticket;
  const pay = (t: any) => k.kit.cmd(k.M(), t, { type: 'PAY', paymentMethodId: k.methods.cash.id }).then((r) => r.ticket);
  const save = async (t: any) => (await k.M().post(`/pos/tickets/${t.id}/unlock`).expect(200)).body.ticket;
  /** Fişin hammadde hareketleri (düşüm eksi). */
  const moves = async (externalId: string, type = 'SALE') => {
    const rows = (await k.db.query('SELECT m.product_id, SUM(m.quantity)::float8 AS q FROM stock_movements m JOIN sales s ON s.id = m.source_id WHERE s.external_id = $1 AND m.source_type = $2 GROUP BY 1', [externalId, type])).rows;
    return Object.fromEntries(rows.map((r) => [r.product_id === et ? 'et' : 'ekmek', r.q]));
  };
  const kebapRow = async () => (await api().get('/sales-reports/sell-counts').query({ cost: 'yes', from: istDay(0), to: istDay(0), ...q() }).expect(200)).body;

  beforeAll(async () => {
    k = await pos5Setup('Buçuk Kebap', ['STOCK']);
    await api().patch(`/pos/menu/items/${k.items.kebap}`).send({ price: 30_001 }).expect(200);
    const adet = (await api().get('/stock/units').expect(200)).body.items.find((u: any) => u.abbreviation === 'adet').id;
    const depo = (await api().get('/stock/warehouses').expect(200)).body.items.find((w: any) => w.branchId === k.A.branchId && w.isSales).id;
    const cat = (await post('/stock/categories', { name: 'Hammadde' })).id;
    et = (await post('/stock/products', { categoryId: cat, name: 'Et', unitId: adet, type: 'RAW' })).id;
    ekmek = (await post('/stock/products', { categoryId: cat, name: 'Ekmek', unitId: adet, type: 'RAW' })).id;
    await api().post('/stock/entries').send({ warehouseId: depo, entryDate: istDay(1), lines: [{ productId: et, quantity: 1000, unitId: adet, unitPrice: 1_000 }, { productId: ekmek, quantity: 1000, unitId: adet, unitPrice: 100 }] }).expect(201);
    const key = (await api().get('/pos/menu').query(q()).expect(200)).body.items.find((i: any) => i.id === k.items.kebap).productKey;
    await post('/stock/recipes', { kind: 'MENU', productKey: key, name: 'Kebap', lines: [{ productId: et, quantity: 2, unitId: adet }, { productId: ekmek, quantity: 1, unitId: adet }] });
    await api().put('/stock/sale-deduction/settings').send({ ...q(), saleDeduction: true, allowNegative: true, restockReturns: true }).expect(200);
    slot = (await post('/pos/set-slots', { name: 'Ana', minSelect: 1, maxSelect: 1, items: [{ menuItemId: k.items.kebap }] })).id;
    menu = (await post('/pos/menu/items', { name: 'Kebap menü', price: 40_000, taxRateBp: 1000, kind: 'SET' })).id;
    await api().put(`/pos/menu/items/${menu}/set-slots`).send({ slots: [{ slotId: slot }] }).expect(200);
  });
  afterAll(() => k?.close());

  it('çarpan yalnız boyda verilir, aralığı denetlenir; gönderilmeyen alan korunur, null kaldırır, kopya taşır', async () => {
    const options = [{ name: 'Tek', isDefault: true }, { name: '1,5 porsiyon', multiplier: 1.5, barcode: '8690000000015' }];
    expect((await post('/pos/option-groups', { name: 'Ek', options: [{ name: 'X', multiplier: 2 }] }, 400)).message).toContain('yalnız boyda');
    for (const multiplier of [0, -1, 20.5, 1.2345]) await post('/pos/option-groups', { name: 'Boy', kind: 'PORTION', minSelect: 1, maxSelect: 1, options: [{ name: 'A', multiplier }] }, 400);
    boy = (await post('/pos/option-groups', { name: 'Boy', kind: 'PORTION', minSelect: 1, maxSelect: 1, options })).id;
    const made = await group();
    [tek, bucuk] = made.options.map((o: any) => o.id);
    expect(made.options.map((o: any) => o.multiplier)).toEqual([null, 1.5]);
    // Alanı bilmeyen eski ekran kaydeder.
    await api().patch(`/pos/option-groups/${boy}`).send({ options: made.options.map((o: any) => ({ id: o.id, name: o.name, priceDelta: o.priceDelta, isDefault: o.isDefault, active: true })) }).expect(200);
    expect((await group()).options.map((o: any) => o.multiplier)).toEqual([null, 1.5]);
    const copy = (await api().post(`/pos/option-groups/${boy}/copy`).send({ name: 'Boy 2' }).expect(201)).body.id;
    const copied = await group(copy);
    expect(copied.options.map((o: any) => o.multiplier)).toEqual([null, 1.5]);
    await api().patch(`/pos/option-groups/${copy}`).send({ options: copied.options.map((o: any) => ({ id: o.id, name: o.name, multiplier: null })) }).expect(200);
    expect((await group(copy)).options.map((o: any) => o.multiplier)).toEqual([null, null]);
    // Seçenek grubuna dönen boyun çarpanı kalkar.
    await api().patch(`/pos/option-groups/${copy}`).send({ options: copied.options.map((o: any) => ({ id: o.id, name: o.name, multiplier: o.multiplier })) }).expect(200);
    await api().patch(`/pos/option-groups/${copy}`).send({ kind: 'OPTION' }).expect(200);
    expect((await group(copy)).options.map((o: any) => o.multiplier)).toEqual([null, null]);
    const all = (await api().get('/pos/option-groups').query(q()).expect(200)).body;
    expect(all.multiplierMax).toBe(20);
    await api().put(`/pos/menu/items/${k.items.kebap}/option-groups`).send({ groupIds: [boy] }).expect(200);
  });

  it('fiyat 1,5 katıdır, yarım kuruş yukarı yuvarlanır; çarpansız boy bugünkü tutardır', async () => {
    let t = await add(await open(), [tek]);
    expect(t.total).toBe(30_001);
    t = await add(t, [bucuk]);
    expect(t.lines[1]).toMatchObject({ name: 'Kebap (1,5 porsiyon)', unitPrice: 45_002, quantity: 1 });
    expect(t.lines[1].children).toEqual([expect.objectContaining({ kind: 'PORTION', unitPrice: 0, priceDelta: 15_001 })]);
    expect(t.total).toBe(30_001 + 45_002);
    // Barkod adayı ve barkodla ekleme aynı fiyatı verir.
    const scanned = (await k.kit.cmd(k.M(), t, { type: 'ADD_ITEM', barcode: '8690000000015' })).ticket;
    expect(scanned.total).toBe(30_001 + 2 * 45_002);
  });

  it('eski kasa paketten doğru fiyatı hesaplar: boyun ek fiyatı ürünün fiyatına göre gelir', async () => {
    const pkg = (await k.M().get('/pos/menu/terminal').expect(200)).body;
    const item = pkg.items.find((i: any) => i.id === k.items.kebap);
    const g = pkg.optionGroups.find((x: any) => x.id === item.groupIds[0]);
    expect(g.baseGroupId).toBe(boy);
    expect(g.options.map((o: any) => [o.id, o.priceDelta, o.multiplier])).toEqual([[tek, 0, undefined], [bucuk, 15_001, 1.5]]);
    expect(item.price + g.options[1].priceDelta).toBe(45_002);
  });

  it('stoktan reçetenin 1,5 katı düşer; kısmi iade aynı oranla geri alır', async () => {
    const one = await pay(await add(await open(), [tek]));
    expect(await moves(one.id)).toEqual({ et: -2, ekmek: -1 });
    let t = await add(await open(), [bucuk], { quantity: 2 });
    t = await pay(t);
    expect(await moves(t.id)).toEqual({ et: -6, ekmek: -3 });
    await k.kit.cmd(k.M(), t, { type: 'REFUND', lines: [{ lineId: t.lines[0].id, quantity: 1 }], reason: 'Ürün hatalı' });
    expect(await moves(`${t.id}:refund:1`)).toEqual({ et: 3, ekmek: 1.5 });
    const rows = (await k.db.query("SELECT i.quantity::float8 AS q, i.portion_milli AS p FROM sale_items i JOIN sales s ON s.id = i.sale_id WHERE s.external_id LIKE $1 ORDER BY s.external_id", [`${t.id}%`])).rows;
    expect(rows).toEqual([{ q: 2, p: 1500 }, { q: 1, p: 1500 }]);
  });

  it('menü bileşeni de reçetenin 1,5 katını düşer', async () => {
    let t = await open();
    t = (await k.kit.cmd(k.M(), t, { type: 'ADD_ITEM', menuItemId: menu, components: [{ slotId: slot, menuItemId: k.items.kebap, options: [{ optionId: bucuk }] }] })).ticket;
    expect(t.total).toBe(40_000);
    await pay(t);
    expect(await moves(t.id)).toEqual({ et: -3, ekmek: -1.5 });
  });

  it('ikram maliyeti ve zayi 1,5 katıdır; bölünen kalem çarpanı korur, boy değişince düşüm de değişir', async () => {
    let t = await save(await add(await add(await open(), [bucuk], { quantity: 2 }), [tek]));
    ikram = t.lines[0].id;
    const r = await k.kit.cmd(k.M(), t, { type: 'TREAT', lineId: ikram, quantity: 1, reason: 'Sadık müşteri' });
    t = r.ticket;
    // 3 et × 1.000 + 1,5 ekmek × 100
    const costs = (await k.db.query('SELECT treat, treat_cost, quantity::float8 AS q, portion_milli AS p FROM pos_ticket_lines WHERE ticket_id = $1 AND parent_line_id IS NULL AND removed_at IS NULL ORDER BY sort_order, treat', [t.id])).rows;
    expect(costs).toEqual([{ treat: false, treat_cost: null, q: 1, p: 1500 }, { treat: true, treat_cost: 3_150, q: 1, p: 1500 }, { treat: false, treat_cost: null, q: 1, p: null }]);
    const waste = t.lines.find((l: any) => !l.treat && l.unitPrice === 45_002);
    t = (await k.kit.cmd(k.M(), t, { type: 'WASTE_LINE', lineId: waste.id, reason: 'Kırılma ya da dökülme' })).ticket;
    await pay(t);
    expect(await moves(t.id)).toEqual({ et: -5, ekmek: -2.5 });
    expect(await moves(t.id, 'SALE_WASTE')).toEqual({ et: -3, ekmek: -1.5 });
    const docs = (await k.db.query('SELECT w.quantity::float8 AS q, w.cost_amount AS c FROM stock_wastes w JOIN sales s ON s.id = w.sale_id WHERE s.external_id = $1 AND w.product_id = $2', [t.id, et])).rows;
    expect(docs).toEqual([{ q: 3, c: 3_000 }]);

    let u = await add(await open(), [bucuk]);
    u = (await k.kit.cmd(k.M(), u, { type: 'UPDATE_LINE', lineId: u.lines[0].id, options: [{ optionId: tek }] })).ticket;
    expect(u.total).toBe(30_001);
    await pay(u);
    expect(await moves(u.id)).toEqual({ et: -2, ekmek: -1 });
  });

  it('panelden ürün değişiminde varsayılan boyun çarpanı fiyata ve düşüme geçer', async () => {
    const options = (cift: boolean) => ({ options: [{ id: tek, name: 'Tek', isDefault: !cift }, { id: bucuk, name: '1,5 porsiyon', isDefault: cift }] });
    await api().patch(`/pos/option-groups/${boy}`).send(options(true)).expect(200);
    const t = await save((await k.kit.cmd(k.M(), await open(), { type: 'ADD_ITEM', menuItemId: k.items.cay, quantity: 2 })).ticket);
    const url = `/pos-admin/tickets/${t.id}/lines/${t.lines[0].id}/change-product`;
    const pv = (await api().post(`${url}/preview`).send({ menuItemId: k.items.kebap }).expect(200)).body;
    expect(pv.to).toMatchObject({ unitPrice: 45_002, amount: 90_004 });
    await api().post(url).send({ menuItemId: k.items.kebap, reason: 'Yanlış ürün' }).expect(200);
    expect(await moves(t.id)).toEqual({ et: -6, ekmek: -3 });
    await api().patch(`/pos/option-groups/${boy}`).send(options(false)).expect(200);
  });

  it('QR menüde boyun farkı ürünün fiyatına göre gösterilir', async () => {
    const area = (await api().post('/pos/areas').send({ branchId: k.A.branchId, name: 'Salon' }).expect(201)).body;
    await api().put(`/pos/areas/${area.id}/layout`).send({ layoutVersion: 1, tables: [{ name: 'M1', shape: 'RECT', x: 0, y: 0, w: 1, h: 1, rotation: 0, seats: 4 }], fixtures: [] }).expect(200);
    const panel = `/pos/delivery/${k.A.branchId}`;
    await api().post(`${panel}/menu`).send({ ...defaults.qr, published: true }).expect(201);
    const token = (await api().get(panel).expect(200)).body.links[0].url.split('#')[1];
    const seen = (await request(k.app.getHttpServer()).get('/pos/qr').set('x-menu-token', token).expect(200)).body.items.find((i: any) => i.id === k.items.kebap);
    expect(seen.groups[0]).toMatchObject({ id: boy, options: [{ id: tek, priceDelta: 0 }, { id: bucuk, priceDelta: 15_001 }] });
    expect(JSON.stringify(seen)).not.toContain('multiplier');
  });

  it('personel puanıyla alınan 1,5 porsiyonun maliyeti 1,5 katıdır', async () => {
    await api().put(`/pos-admin/staff-points/items/${k.items.kebap}`).send({ staffAllowed: true, staffPoints: 1 }).expect(200);
    await api().put(`/pos-admin/staff-points/wallets/${k.cashier.membershipId}`).send({ ...q(), dailyPoints: 500 }).expect(200);
    const method = (await post('/pos/payment-methods', { kind: 'STAFF_POINTS', name: 'Personel puanı' })).id;
    const t = await add(await open(), [bucuk]);
    await k.kit.cmd(k.M(), t, { type: 'PAY', paymentMethodId: method, mode: 'ITEMS', lines: [{ lineId: t.lines[0].id }], staffMembershipId: k.cashier.membershipId, staffPin: '1357' });
    const report = (await api().get('/pos-admin/reports/staff-consumption').query(q()).expect(200)).body;
    expect(report.rows).toEqual([expect.objectContaining({ quantity: 1, listValue: 45_002, cost: 3_150 })]);
    expect(await moves(t.id)).toEqual({ et: -3, ekmek: -1.5 });
  });

  it('raporlarda satış adedi aynı kalır, maliyet ve tüketim 1,5 katı sayılır', async () => {
    const sums = async (where: string) => (await k.db.query(`SELECT SUM(x.adet)::float8 AS adet, SUM(x.adet * x.p)::float8 AS porsiyon FROM (
      SELECT CASE WHEN s.type = 'RETURN' THEN -i.quantity ELSE i.quantity END AS adet, COALESCE(i.portion_milli, 1000) / 1000.0 AS p
      FROM sale_items i JOIN sales s ON s.id = i.sale_id WHERE s.business_id = $1 AND i.name LIKE 'Kebap%' AND ${where}) x`, [k.A.businessId])).rows[0];
    const list = await sums("s.status = 'COMPLETED'");
    expect(list.porsiyon).toBeGreaterThan(list.adet);
    const report = await kebapRow();
    expect(report.totals.cost).toBe(Math.round(list.porsiyon * 2_100));
    const breakdown = (await api().get(`/stock/products/${et}/consumption-breakdown`).query({ from: istDay(0), to: istDay(0) }).expect(200)).body;
    const total = breakdown.items.reduce((a: number, r: any) => a + r.quantity, 0);
    // Açık adisyonun kalemi de stoktan düşmüştür.
    const live = await sums("s.status <> 'CANCELLED'");
    expect(total).toBeCloseTo(live.porsiyon * 2, 4);
    expect(breakdown.items.reduce((a: number, r: any) => a + r.soldQuantity, 0)).toBeCloseTo(live.adet, 3);
    const pulse = (await api().get('/overview/stock-pulse').query({ preset: 'today' }).expect(200)).body;
    const cost = (kind: string) => pulse.lines.find((l: any) => l.kind === kind).cost;
    expect(cost('sale') + cost('treat') + cost('staff')).toBe(Math.round(list.porsiyon * 2_100));
    const usage = (await api().get(`/stock/products/${et}/insights`).expect(200)).body.usedIn[0];
    const sold = await sums("s.status = 'COMPLETED' AND s.type = 'SALE'");
    expect(usage).toMatchObject({ soldQuantity: sold.adet, consumed: sold.porsiyon * 2 });
  });

  const waste = (t: any, lineId: string) => k.kit.cmd(k.M(), t, { type: 'WASTE_LINE', lineId, reason: 'Kırılma ya da dökülme' }).then((r) => r.ticket);
  /** Stok "Zayi" listesindeki belgeler: hammadde başına miktar ve notlar. */
  const wasteDocs = async (externalId: string) =>
    (await k.db.query('SELECT w.product_id AS p, w.quantity::float8 AS q, w.note FROM stock_wastes w JOIN sales s ON s.id = w.sale_id WHERE s.external_id = $1 ORDER BY w.quantity DESC', [externalId])).rows.map((r) => ({ ...r, p: r.p === et ? 'et' : 'ekmek' }));

  it('menü zayisi içindeki ürünlerin reçetesini düşer; silinen ürün raporunda tek satır kalır', async () => {
    let t = await open();
    t = (await k.kit.cmd(k.M(), t, { type: 'ADD_ITEM', menuItemId: menu, components: [{ slotId: slot, menuItemId: k.items.kebap, options: [{ optionId: bucuk }] }] })).ticket;
    t = await save(await add(t, [tek]));
    await pay(await waste(t, t.lines[0].id));
    expect({ satis: await moves(t.id), zayi: await moves(t.id, 'SALE_WASTE') }).toEqual({ satis: { et: -2, ekmek: -1 }, zayi: { et: -3, ekmek: -1.5 } });
    expect(await wasteDocs(t.id)).toEqual([
      { p: 'et', q: 3, note: expect.stringMatching(/^Adisyon #\d+ · Kebap menü$/) },
      { p: 'ekmek', q: 1.5, note: expect.stringMatching(/^Adisyon #\d+ · Kebap menü$/) },
    ]);
    const removed = (await k.db.query('SELECT r.name, r.quantity::float8 AS q, r.total FROM sale_removed_items r JOIN sales s ON s.id = r.sale_id WHERE s.external_id = $1', [t.id])).rows;
    expect(removed).toEqual([{ name: 'Kebap menü', q: 1, total: 40_000 }]);
  });

  it('zayide ek seçeneğin reçetesi de düşer; öbür zayinin seçimine karışmaz', async () => {
    const g = (await post('/pos/option-groups', { name: 'Ek', minSelect: 0, maxSelect: 1, options: [{ name: 'Ekstra ekmek', priceDelta: 500 }] })).id;
    const o = (await group(g)).options[0].id;
    const adet = (await api().get('/stock/units').expect(200)).body.items.find((u: any) => u.abbreviation === 'adet').id;
    await api().put(`/pos/menu/items/${k.items.kebap}/option-groups`).send({ groupIds: [boy, g] }).expect(200);
    await api().put(`/pos/option-groups/${g}/options/${o}/recipe`).send({ lines: [{ productId: ekmek, quantity: 5, unitId: adet }] }).expect(200);
    const sold = await pay(await add(await open(), [tek, o]));
    let t = await save(await add(await add(await open(), [tek, o]), [tek]));
    t = await waste(t, t.lines[0].id);
    await pay(t);
    expect({ satis: await moves(sold.id), zayi: await moves(t.id, 'SALE_WASTE') }).toEqual({ satis: { et: -2, ekmek: -6 }, zayi: { et: -2, ekmek: -6 } });
    // Hareket ile zayi belgelerinin toplamı aynıdır.
    const docs = await wasteDocs(t.id);
    expect(docs.filter((d) => d.p === 'ekmek').reduce((a, d) => a + d.q, 0)).toBe(6);
    await api().put(`/pos/menu/items/${k.items.kebap}/option-groups`).send({ groupIds: [boy] }).expect(200);
  });

  it('küçülten çarpan ve ek fark birlikte; toplam çarpan sıfırın altına inemez', async () => {
    const yarim = (await post('/pos/option-groups', { name: 'Yarım', kind: 'PORTION', minSelect: 1, maxSelect: 1, options: [{ name: 'Tam', isDefault: true }, { name: 'Yarım', multiplier: 0.5, priceDelta: 1_000 }, { name: 'Tadımlık', multiplier: 0.1 }] })).id;
    const [, half, taste] = (await group(yarim)).options.map((o: any) => o.id);
    await api().put(`/pos/menu/items/${k.items.kebap}/option-groups`).send({ groupIds: [boy, yarim] }).expect(200);
    let t = await add(await open(), [tek, half]);
    // 15.000,5 -> 15.001 + 1.000
    expect(t.total).toBe(16_001);
    t = await add(await open(), [bucuk, half]);
    expect(t.total).toBe(30_001 + 15_001 - 15_000 + 1_000);
    await pay(t);
    expect(await moves(t.id)).toEqual({ et: -2, ekmek: -1 });
    await api().patch(`/pos/option-groups/${boy}`).send({ options: [{ id: tek, name: 'Tek', isDefault: true }, { id: bucuk, name: '1,5 porsiyon', multiplier: 0.5 }] }).expect(200);
    const res = await k.kit.cmd(k.M(), await open(), { type: 'ADD_ITEM', menuItemId: k.items.kebap, options: [{ optionId: bucuk }, { optionId: taste }] }, 400);
    expect(res.code).toBe('POS_OPTION_INVALID');
  });
});
