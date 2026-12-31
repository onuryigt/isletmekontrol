/**
 * Reçetede fire yüzdesi ve ek maliyet kalemleri: stok düşümü (menü satışı,
 * seçenek, yarı mamul, üretim emri), maliyet, geçmiş ve kaydetmeden deneme.
 */
import request from 'supertest';

import { SignedUp } from './helpers';
import { istDay, pos5Setup, Pos5 } from './pos5-kit';

jest.setTimeout(180_000);

describe('reçetede fire ve ek maliyetler', () => {
  let k: Pos5;
  let A: SignedUp;
  let kg: string;
  let g: string;
  let category: string;
  let depot: string;
  let pushKey: string;
  const who: Record<'chef' | 'approver' | 'stockViewer' | 'branchViewer' | 'pos', { token: string }> = {} as never;
  const api = (p: { token: string } = A) => k.kit.api(p as SignedUp);
  const make = async (path: string, body: object) => (await api().post(path).send({ businessId: A.businessId, ...body }).expect(201)).body.id as string;
  /** Kilosu 100 TL olan, 100 kg stoklu malzeme. */
  const card = async (name: string, price: number | null = 10_000, type = 'RAW') => {
    const id = await make('/stock/products', { categoryId: category, name, unitId: kg, type });
    if (type === 'RAW') await api().post('/stock/entries').send({ warehouseId: depot, entryDate: istDay(1), lines: [{ productId: id, quantity: 100, unitId: kg, unitPrice: price }] }).expect(201);
    return id;
  };
  const level = async (productId: string) => (await k.db.query('SELECT quantity::float8 AS q FROM stock_levels WHERE warehouse_id = $1 AND product_id = $2', [depot, productId])).rows[0]?.q ?? 0;
  let n = 0;
  const sell = async (...items: [string, number][]) => {
    const externalId = `f${++n}`;
    const sales = [{ externalId, soldAt: new Date(Date.now() - 60_000).toISOString(), total: 1100 * items.length, items: items.map(([name, quantity]) => ({ name, quantity, unitPrice: 1100, taxRate: 10, category: 'Izgara' })) }];
    await request(k.app.getHttpServer()).post('/integrations/sales').set('Authorization', `Bearer ${pushKey}`).send({ sales }).expect(200);
    return externalId;
  };
  const recipe = async (name: string, lines: object[], extra: object = {}) => (await api().post('/stock/recipes').send({ businessId: A.businessId, kind: 'MENU', name, salePrice: 110_000, lines, ...extra }).expect(201)).body;
  const semiRecipe = async (stockProductId: string, lines: object[], extra: object = {}) => (await api().post('/stock/recipes').send({ businessId: A.businessId, kind: 'SEMI', stockProductId, lines, ...extra }).expect(201)).body;
  const line = (productId: string, quantity: number, extra: object = {}) => ({ productId, quantity, unitId: g, ...extra });
  const detail = async (id: string) => (await api().get(`/stock/recipes/${id}`).expect(200)).body;
  const costDetail = async (id: string) => (await api().get(`/stock/costs/${id}`).expect(200)).body;
  const reportCost = async (name: string) => (await api().get('/sales-reports/sell-counts').query({ cost: 'yes', from: istDay(1), to: istDay(0), businessId: A.businessId }).expect(200)).body.rows.find((r: any) => r.label === name)?.unitCost;

  beforeAll(async () => {
    k = await pos5Setup('Fire Izgara', ['SALES', 'STOCK']);
    A = k.A;
    const units = (await api().get('/stock/units').expect(200)).body.items;
    kg = units.find((u: any) => u.abbreviation === 'kg').id;
    g = units.find((u: any) => u.abbreviation === 'g').id;
    category = await make('/stock/categories', { name: 'Hammadde' });
    depot = (await api().get('/stock/warehouses').expect(200)).body.items.find((w: any) => w.isSales).id;
    await api().put('/stock/sale-deduction/settings').send({ businessId: A.businessId, saleDeduction: true, allowNegative: true, restockReturns: false }).expect(200);
    const src = await make('/sales-sources', { name: 'Kasa', kind: 'API' });
    pushKey = (await api().post(`/sales-sources/${src}/keys`).send({ branchId: A.branchId, name: 'Kasa' }).expect(201)).body.key;
    const role = (name: string, permissions: string[], scope = 'BUSINESS') => api().post('/roles').send({ name, permissions: permissions.map((permission) => ({ permission, scope })) }).expect(201);
    await role('Şef', ['PRODUCTION_MANAGE']);
    await role('Onaycı', ['PRODUCTION_MANAGE', 'PRODUCTION_APPROVE', 'STOCK_VIEW']);
    await role('Stok gören', ['STOCK_VIEW']);
    await role('Şube stoğu gören', ['STOCK_VIEW'], 'BRANCH');
    await role('Katalog', ['POS_MANAGE']);
    const all = [{ businessId: A.businessId }];
    who.chef = await k.kit.invite('Şef', all, 'Şefik Şef');
    who.approver = await k.kit.invite('Onaycı', all, 'Onur Onay');
    who.stockViewer = await k.kit.invite('Stok gören', all, 'Suna Stok');
    who.branchViewer = await k.kit.invite('Şube stoğu gören', [{ branchId: A.branchId }], 'Beril Şube');
    who.pos = await k.kit.invite('Katalog', all, 'Kaan Katalog');
  });
  afterAll(async () => k?.close());

  it('menü satışı: net 800 g ve %20 fire stoktan 1000 g düşer, maliyet 1000 g üzerinden', async () => {
    const et = await card('Bonfile et');
    const r = await recipe('Bonfile', [line(et, 800, { wastePercent: 20 })]);
    expect(r.lines[0]).toMatchObject({ quantity: 800, wastePercent: 20, baseQuantity: 1, baseUnit: 'kg' });
    expect(r.cost).toMatchObject({ cost: 10_000, incomplete: false });
    await sell(['Bonfile', 2]);
    expect(await level(et)).toBe(98);
    expect(await reportCost('Bonfile')).toBe(10_000);
    expect((await costDetail(r.id)).lines[0]).toMatchObject({ quantity: 800, wastePercent: 20, baseQuantity: 1, cost: 10_000 });
    for (const wastePercent of [-1, 95.5, 100, 12.345]) await api().put(`/stock/recipes/${r.id}`).send({ lines: [line(et, 800, { wastePercent })] }).expect(400);
    expect((await api().put(`/stock/recipes/${r.id}`).send({ lines: [line(et, 100, { wastePercent: 95 })] }).expect(200)).body.lines[0].baseQuantity).toBe(2);
  });

  it('işçilik, paketleme ve diğer kalemler maliyete eklenir, stoktan düşmez, raporda ayrı satırdır', async () => {
    const et = await card('Köfte eti');
    const r = await recipe('Köfte', [line(et, 500)], { laborCost: 1_500, packagingCost: 300, otherCost: 200 });
    expect(r).toMatchObject({ laborCost: 1_500, packagingCost: 300, otherCost: 200, cost: { cost: 7_000, min: 7_000, max: 7_000, extraCost: 2_000 } });
    await sell(['Köfte', 1]);
    expect(await level(et)).toBe(99.5);
    expect(await reportCost('Köfte')).toBe(7_000);
    expect(await costDetail(r.id)).toMatchObject({ cost: 7_000, laborCost: 1_500, packagingCost: 300, otherCost: 200, lines: [{ cost: 5_000 }] });
    const row = (await api().get('/stock/costs').query({ businessId: A.businessId, branchId: A.branchId }).expect(200)).body.items.find((x: any) => x.id === r.id);
    expect(row).toMatchObject({ cost: 7_000, branchCost: 7_000, laborCost: 1_500 });
    const csv = (await api().get('/stock/costs/export').query({ businessId: A.businessId, format: 'csv' }).expect(200)).text;
    expect(csv.split('\n')[0]).toMatch(/İşçilik \(TL\).*Paketleme \(TL\).*Diğer \(TL\)/);
    await api().put(`/stock/recipes/${r.id}`).send({ lines: [line(et, 500)], laborCost: -1 }).expect(400);
  });

  it('seçenek reçetesi: fire hem reçeteden hem satış kataloğundan yazılan malzemede geçerli', async () => {
    const et = await card('Dürüm eti');
    const peynir = await card('Cheddar', 20_000);
    const base = await recipe('Dürüm', [line(et, 100)]);
    const key = base.productKey.replace(/durum|dürüm/i, 'cheddar');
    const r = (await api().put(`/stock/recipes/${base.id}`).send({ lines: [line(et, 100)], groups: [{ name: 'Ekstra', options: [{ name: 'Cheddar', saleKey: key, lines: [line(peynir, 90, { wastePercent: 10 })] }] }] }).expect(200)).body;
    expect(r.groups[0].options[0]).toMatchObject({ cost: 2_000, lines: [{ quantity: 90, wastePercent: 10, baseQuantity: 0.1 }] });
    await sell(['Dürüm', 1], ['Cheddar', 1]);
    expect(await level(peynir)).toBe(99.9);
    expect(await reportCost('Cheddar')).toBe(2_000);

    const group = (await api().post('/pos/option-groups').send({ businessId: A.businessId, name: 'Sos', options: [{ name: 'Mantar sos' }] }).expect(201)).body.id;
    await api().put(`/pos/menu/items/${k.items.kebap}/option-groups`).send({ groupIds: [group] }).expect(200);
    const option = (await api().get('/pos/option-groups').query({ businessId: A.businessId }).expect(200)).body.groups.find((x: any) => x.id === group).options[0].id;
    const put = (lines: object[], p?: { token: string }) => api(p).put(`/pos/option-groups/${group}/options/${option}/recipe`).send({ lines });
    const read = async () => (await api().get(`/pos/option-groups/${group}/recipes`).expect(200)).body.options[0].lines;
    const gross = async () => (await k.db.query(`SELECT l.base_quantity::float8 AS b FROM stock_recipe_lines l JOIN stock_recipe_options o ON o.id = l.option_id WHERE o.name = 'Mantar sos'`)).rows.map((x) => x.b);
    await put([line(peynir, 80, { wastePercent: 20 })]).expect(200);
    expect(await read()).toEqual([expect.objectContaining({ quantity: 80, wastePercent: 20 })]);
    expect(await gross()).toEqual([0.1]);
    // Fire alanını bilmeyen ekran miktarı değiştirince fire korunur.
    await put([line(peynir, 40)], who.pos).expect(200);
    expect(await gross()).toEqual([0.05]);
    await api().post(`/pos/option-groups/${group}/recipes/apply-all`).send(line(peynir, 160)).expect(200);
    expect(await gross()).toEqual([0.2]);
    await put([line(peynir, 160, { wastePercent: 0 })]).expect(200);
    expect(await gross()).toEqual([0.16]);
  });

  it('yarı mamul: satışta malzemesi fireyle açılır, işçiliği verime bölünür', async () => {
    const domates = await card('Domates');
    const sos = await card('Domates sos', null, 'SEMI');
    await semiRecipe(sos, [line(domates, 800, { wastePercent: 20 })], { yieldQuantity: 2, laborCost: 1_000 });
    const r = await recipe('Makarna', [{ productId: sos, quantity: 1, unitId: kg, wastePercent: 0 }]);
    // (1 kg × 100 TL + 10 TL işçilik) ÷ 2 kg
    expect(r.cost.cost).toBe(5_500);
    await sell(['Makarna', 1]);
    expect(await level(domates)).toBe(99.5);
    expect(await reportCost('Makarna')).toBe(5_500);
  });

  it('üretim emri fireli miktarı düşer, işçilik üretim maliyetine girer; sürüm fireyi ve kalemleri taşır', async () => {
    const un = await card('Hamur unu');
    const hamur = await card('Hamur', null, 'SEMI');
    const s = await semiRecipe(hamur, [line(un, 1_000)], { yieldQuantity: 2, explodeOnSale: false });
    const order = async (quantity: number) => {
      const wo = (await api().post('/production/work-orders').send({ recipeId: s.id, sourceWarehouseId: depot, plannedDate: istDay(0), quantity }).expect(201)).body.order;
      const need = (await api().get(`/production/work-orders/${wo.id}/preview`).query({ quantity }).expect(200)).body;
      expect((await api().get(`/production/recipes/${s.id}/requirement`).query({ warehouseId: depot, quantity }).expect(200)).body).toEqual(need);
      await api().post(`/production/work-orders/${wo.id}/start`).send({}).expect(201);
      const done = (await api().post(`/production/work-orders/${wo.id}/complete`).send({ quantity }).expect(201)).body.order;
      return { need, done };
    };
    const plain = await order(2);
    expect(plain.need).toMatchObject({ totalCost: 10_000, unitCost: 5_000 });
    expect(plain.done).toMatchObject({ totalCost: 10_000, unitCost: 5_000 });
    expect(await level(un)).toBe(99);

    const v = (await api().post(`/production/recipes/${s.id}/versions`).send({ yieldQuantity: 2, note: 'Fire eklendi', laborCost: 600, lines: [line(un, 1_000, { wastePercent: 20 })] }).expect(201)).body;
    expect(v.recipe).toMatchObject({ laborCost: 0, lines: [{ wastePercent: 0, baseQuantity: 1 }] });
    expect(v.items[0]).toMatchObject({ status: 'PENDING', extraCosts: { laborCost: 600, packagingCost: 0, otherCost: 0 }, lines: [{ quantity: 1_000, wastePercent: 20, baseQuantity: 1.25 }], cost: { current: 5_000, proposed: 6_550 } });
    expect(v.items[1]).toMatchObject({ status: 'APPROVED', extraCosts: { laborCost: 0 }, lines: [{ wastePercent: 0 }] });
    await api(who.approver).post(`/production/versions/${v.items[0].id}/approve`).send({ note: 'Uygun' }).expect(201);
    expect(await detail(s.id)).toMatchObject({ laborCost: 600, lines: [{ quantity: 1_000, wastePercent: 20, baseQuantity: 1.25 }] });

    // Maliyeti göremeyen kişi ek kalemleri de göremez.
    const blind = (await api(who.chef).get(`/production/recipes/${s.id}/versions`).expect(200)).body;
    expect(blind.recipe).not.toHaveProperty('laborCost');
    expect(blind.items.map((x: any) => x.extraCosts)).toEqual([null, null]);

    const wasted = await order(4);
    expect(wasted.need).toMatchObject({ totalCost: 26_200, unitCost: 6_550, extraCost: 1_200, items: [{ required: 2.5 }] });
    expect(wasted.done).toMatchObject({ totalCost: 26_200, unitCost: 6_550 });
    expect(await level(un)).toBe(96.5);
    // Fireyi bilmeyen ekranın önerisi fireyi ve kalemleri değiştirmez.
    const old = (await api(who.chef).post(`/production/recipes/${s.id}/versions`).send({ yieldQuantity: 2, note: 'Miktar arttı', lines: [line(un, 1_200)] }).expect(201)).body.items[0];
    expect(old).toMatchObject({ extraCosts: null, lines: [{ wastePercent: 20, baseQuantity: 1.5 }] });
  });

  it('menüden oluşturulan üretim reçetesi fireyi bir kez taşır', async () => {
    const tavuk = await card('Tavuk');
    const menu = await recipe('Tavuk ızgara', [line(tavuk, 80, { wastePercent: 20 })], { laborCost: 500 });
    const hazir = await card('Hazır tavuk', null, 'SEMI');
    const s = (await api().post('/production/recipes/from-menu').send({ menuRecipeId: menu.id, stockProductId: hazir, portionsPerBatch: 10, linkMenu: true }).expect(201)).body;
    expect(await detail(s.id)).toMatchObject({ laborCost: 0, lines: [{ quantity: 800, wastePercent: 20, baseQuantity: 1 }] });
    expect(await detail(menu.id)).toMatchObject({ laborCost: 500, cost: { cost: 1_500 }, lines: [{ quantity: 1, wastePercent: 0, baseQuantity: 1 }] });
  });

  it('fire ve ek kalem verilmeyen reçete eskisi gibidir; eski ekranın kaydı bunları silmez', async () => {
    const et = await card('Pirzola eti', 9_999);
    const r = await recipe('Pirzola', [line(et, 333)]);
    expect(r).toMatchObject({ laborCost: 0, packagingCost: 0, otherCost: 0, lines: [{ wastePercent: 0, baseQuantity: 0.333 }], cost: { cost: 3_330, extraCost: 0 } });
    await sell(['Pirzola', 3]);
    expect(await level(et)).toBe(99.001);
    await api().put(`/stock/recipes/${r.id}`).send({ lines: [line(et, 300, { wastePercent: 25 })], otherCost: 100 }).expect(200);
    const kept = (await api().put(`/stock/recipes/${r.id}`).send({ lines: [line(et, 150)] }).expect(200)).body;
    expect(kept).toMatchObject({ otherCost: 100, lines: [{ quantity: 150, wastePercent: 25, baseQuantity: 0.2 }] });
  });

  it('geçmiş satışın hareketi değişmez; fire değişimi fiyatsız malzemede bile geçmişte görünür', async () => {
    const et = await card('Biftek eti');
    const tuz = await card('Tuz', null);
    const r = await recipe('Biftek', [line(et, 500), line(tuz, 10)]);
    const sale = await sell(['Biftek', 1]);
    const moves = async () => (await k.db.query('SELECT m.id, m.quantity::float8 AS q FROM stock_movements m JOIN sales s ON s.id = m.source_id WHERE s.external_id = $1 ORDER BY m.id', [sale])).rows;
    const before = await moves();
    expect(before).toHaveLength(2);
    await api().put(`/stock/recipes/${r.id}`).send({ lines: [line(et, 500, { wastePercent: 20 }), line(tuz, 10)] }).expect(200);
    await api().put(`/stock/recipes/${r.id}`).send({ lines: [line(et, 500, { wastePercent: 20 }), line(tuz, 10, { wastePercent: 7.5 })], laborCost: 250 }).expect(200);
    expect(await moves()).toEqual(before);
    expect((await costDetail(r.id)).history.map((h: any) => h.reason)).toEqual([
      'Reçete değiştirildi: Tuz firesi %0 → %7,5; İşçilik 0,00 → 2,50 TL',
      'Reçete değiştirildi: Biftek eti firesi %0 → %20',
      'Reçete oluşturuldu',
    ]);
  });

  it('kaydetmeden deneme: yeni maliyet ve kâr oranı döner, hiçbir kayıt oluşmaz', async () => {
    const et = await card('Antrikot eti');
    const but = await card('But eti', 5_000);
    const r = await recipe('Antrikot', [line(et, 500)], { laborCost: 1_000 });
    const count = async () => (await k.db.query('SELECT (SELECT count(*) FROM stock_recipes) + (SELECT count(*) FROM stock_recipe_lines) + (SELECT count(*) FROM stock_recipe_costs) + (SELECT count(*) FROM audit_logs) AS n')).rows[0].n;
    const before = await count();
    const preview = (body: object, p?: { token: string }) => api(p).post('/stock/recipes/preview').send({ businessId: A.businessId, kind: 'MENU', ...body });
    const same = (await preview({ recipeId: r.id, lines: [line(et, 500)] }).expect(200)).body;
    expect(same).toMatchObject({ cost: 6_000, extraCost: 1_000, salePrice: 110_000, margin: 94.5, incomplete: false });
    const other = (await preview({ recipeId: r.id, laborCost: 0, salePrice: 10_000, lines: [line(but, 800, { wastePercent: 20 })] }).expect(200)).body;
    expect(other).toMatchObject({ cost: 5_000, salePrice: 10_000, grossProfit: 5_000, margin: 50, lines: [{ productId: but, grossQuantity: 1, unit: 'kg', cost: 5_000 }] });
    const fresh = (await preview({ lines: [line(et, 500)], groups: [{ name: 'Porsiyon', required: true, options: [{ name: 'Tek', isDefault: true, lines: [line(but, 100)] }, { name: 'Duble', lines: [line(but, 200)] }] }] }).expect(200)).body;
    expect(fresh).toMatchObject({ cost: 5_500, min: 5_500, max: 6_000, salePrice: null, margin: null });
    const sos = await card('Deneme sos', null, 'SEMI');
    const start = await count();
    const semi = (await preview({ kind: 'SEMI', stockProductId: sos, yieldQuantity: 4, laborCost: 1_000, lines: [line(et, 100)] }).expect(200)).body;
    expect(semi).toMatchObject({ cost: 2_000, unitCost: 500 });
    await preview({ kind: 'SEMI', stockProductId: sos, lines: [{ productId: sos, quantity: 1, unitId: kg }] }).expect(400);
    expect(await count()).toBe(start);
    expect(Number(start) - Number(before)).toBeLessThanOrEqual(2);
    expect(await detail(r.id)).toMatchObject({ laborCost: 1_000, lines: [{ productId: et, quantity: 500 }] });

    // Maliyeti göremeyen deneyemez; başka işletmenin reçetesi kullanılamaz.
    for (const p of [who.chef, who.pos, k.cashier]) await preview({ lines: [line(et, 500)] }, p).expect(403);
    await preview({ lines: [line(et, 500)] }, who.stockViewer).expect(200);
    await api().get(`/stock/recipes/${r.id}`).expect(200);
    await api(who.chef).get(`/stock/recipes/${r.id}`).expect(403);
  });

  it('fire miktar olarak girilir: net 800 g ve 50 g fire stoktan 850 g düşer; yüzdeyle birlikte olmaz', async () => {
    const et = await card('Kuşbaşı eti');
    const r = await recipe('Kuşbaşı', [line(et, 800, { wasteQuantity: 50 })]);
    expect(r.lines[0]).toMatchObject({ quantity: 800, wastePercent: 0, wasteQuantity: 50, baseQuantity: 0.85 });
    expect(r.cost.cost).toBe(8_500);
    await sell(['Kuşbaşı', 2]);
    expect(await level(et)).toBe(98.3);
    expect((await costDetail(r.id)).lines[0]).toMatchObject({ wasteQuantity: 50, baseQuantity: 0.85, cost: 8_500 });
    const put = (extra: object, status = 200, quantity = 800, unitId = g) => api().put(`/stock/recipes/${r.id}`).send({ lines: [{ productId: et, quantity, unitId, ...extra }] }).expect(status);
    await put({ wastePercent: 10, wasteQuantity: 50 }, 400);
    for (const wasteQuantity of [-1, 0.00001, 'x']) await put({ wasteQuantity }, 400);
    // Okunan satır aynen geri yazılabilir.
    const { quantity, unitId, wastePercent, wasteQuantity } = r.lines[0];
    expect((await put({ wastePercent, wasteQuantity }, 200, quantity, unitId)).body.lines[0]).toMatchObject({ wasteQuantity: 50, baseQuantity: 0.85 });
    // Miktarla fireyi bilmeyen ekran yüzdeyi 0 yollar: fire silinmez; birim değişirse fire de çevrilir.
    expect((await put({ wastePercent: 0 }, 200, 400)).body.lines[0]).toMatchObject({ wasteQuantity: 50, baseQuantity: 0.45 });
    expect((await put({}, 200, 0.4, kg)).body.lines[0]).toMatchObject({ quantity: 0.4, wasteQuantity: 0.05, baseQuantity: 0.45 });
    // Yüzde yazılınca miktarın yerine geçer, 0 yazılınca fire kalkar.
    expect((await put({ wastePercent: 20 })).body.lines[0]).toMatchObject({ wastePercent: 20, wasteQuantity: 0, baseQuantity: 1 });
    expect((await put({ wasteQuantity: 200 })).body.lines[0]).toMatchObject({ wastePercent: 0, wasteQuantity: 200, baseQuantity: 1 });
    expect((await put({ wasteQuantity: 0 })).body.lines[0]).toMatchObject({ wastePercent: 0, wasteQuantity: 0, baseQuantity: 0.8 });
    expect((await costDetail(r.id)).history.map((h: any) => h.reason).slice(0, 3)).toEqual([
      'Reçete değiştirildi: Kuşbaşı eti firesi 200 g → %0',
      'Reçete değiştirildi: Kuşbaşı eti firesi %20 → 200 g',
      'Reçete değiştirildi: Kuşbaşı eti 0,4 kg → 800 g; Kuşbaşı eti firesi 0,05 kg → %20',
    ]);
    const preview = (await api().post('/stock/recipes/preview').send({ businessId: A.businessId, kind: 'MENU', recipeId: r.id, lines: [line(et, 800, { wasteQuantity: 200 })] }).expect(200)).body;
    expect(preview).toMatchObject({ cost: 10_000, lines: [{ grossQuantity: 1 }] });
  });

  it('miktarla fire seçenekte, sürümde ve menüden üretim reçetesinde taşınır; stok birimi değişince yeniden hesaplanır', async () => {
    const peynir = await card('Kaşar', 20_000);
    const group = (await api().post('/pos/option-groups').send({ businessId: A.businessId, name: 'Ek peynir', options: [{ name: 'Kaşar ek' }] }).expect(201)).body.id;
    await api().put(`/pos/menu/items/${k.items.kebap}/option-groups`).send({ groupIds: [group] }).expect(200);
    const option = (await api().get('/pos/option-groups').query({ businessId: A.businessId }).expect(200)).body.groups.find((x: any) => x.id === group).options[0].id;
    const read = async () => (await api().get(`/pos/option-groups/${group}/recipes`).expect(200)).body.options[0].lines[0];
    const gross = async () => (await k.db.query(`SELECT l.base_quantity::float8 AS b FROM stock_recipe_lines l JOIN stock_recipe_options o ON o.id = l.option_id WHERE o.name = 'Kaşar ek'`)).rows.map((x) => x.b);
    await api().put(`/pos/option-groups/${group}/options/${option}/recipe`).send({ lines: [line(peynir, 80, { wasteQuantity: 20 })] }).expect(200);
    expect(await read()).toMatchObject({ quantity: 80, wastePercent: 0, wasteQuantity: 20 });
    expect(await gross()).toEqual([0.1]);
    await api().put(`/pos/option-groups/${group}/options/${option}/recipe`).send({ lines: [line(peynir, 180)] }).expect(200);
    expect(await gross()).toEqual([0.2]);

    // Hareketi olmayan kart: stok birimi değişebilir.
    const tavuk = await make('/stock/products', { categoryId: category, name: 'Göğüs', unitId: kg, type: 'RAW' });
    const menu = await recipe('Izgara göğüs', [line(tavuk, 80, { wasteQuantity: 20 })]);
    const hazir = await card('Hazır göğüs', null, 'SEMI');
    const s = (await api().post('/production/recipes/from-menu').send({ menuRecipeId: menu.id, stockProductId: hazir, portionsPerBatch: 10, linkMenu: true }).expect(201)).body;
    expect((await detail(s.id)).lines).toEqual([expect.objectContaining({ quantity: 800, wasteQuantity: 200, baseQuantity: 1 })]);

    const propose = async (body: object) => (await api().post(`/production/recipes/${s.id}/versions`).send({ yieldQuantity: 10, note: 'Fire', ...body }).expect(201)).body;
    const v = await propose({ transferCost: 700, lines: [line(tavuk, 900, { wasteQuantity: 100 })] });
    expect(v.items[0]).toMatchObject({ extraCosts: { laborCost: 0, transferCost: 700 }, lines: [{ quantity: 900, wasteQuantity: 100, baseQuantity: 1 }] });
    expect(v.items[1].lines[0]).toMatchObject({ quantity: 800, wasteQuantity: 200 });
    // Bekleyen sürüm ve reçete, kartın stok birimi değişince birlikte çevrilir.
    await api().patch(`/stock/products/${tavuk}`).send({ unitId: g }).expect(200);
    expect((await detail(s.id)).lines[0]).toMatchObject({ wasteQuantity: 200, baseQuantity: 1_000 });
    expect((await api().get(`/production/recipes/${s.id}/versions`).expect(200)).body.items[0].lines[0]).toMatchObject({ wasteQuantity: 100, baseQuantity: 1_000 });
    await api(who.approver).post(`/production/versions/${v.items[0].id}/approve`).send({ note: 'Uygun' }).expect(201);
    expect(await detail(s.id)).toMatchObject({ transferCost: 700, lines: [{ quantity: 900, wastePercent: 0, wasteQuantity: 100 }] });
  });

  it('transfer gideri ayrı kalemdir: maliyete girer, dökümde ve dışa aktarımda görünür, eski ekran silmez', async () => {
    const et = await card('Taşınan et');
    const r = await recipe('Taşınan', [line(et, 500)], { laborCost: 1_000, transferCost: 400 });
    expect(r).toMatchObject({ transferCost: 400, cost: { cost: 6_400, extraCost: 1_400 } });
    expect(await reportCost('Taşınan')).toBeUndefined();
    await sell(['Taşınan', 1]);
    expect(await level(et)).toBe(99.5);
    expect(await reportCost('Taşınan')).toBe(6_400);
    expect(await costDetail(r.id)).toMatchObject({ cost: 6_400, transferCost: 400 });
    expect((await api().get('/stock/costs/export').query({ businessId: A.businessId, format: 'csv' }).expect(200)).text.split('\n')[0]).toContain('Transfer (TL)');
    expect((await api().put(`/stock/recipes/${r.id}`).send({ lines: [line(et, 500)], laborCost: 0 }).expect(200)).body).toMatchObject({ laborCost: 0, transferCost: 400 });
    await api().put(`/stock/recipes/${r.id}`).send({ lines: [line(et, 500)], transferCost: -1 }).expect(400);
    await api().put(`/stock/recipes/${r.id}`).send({ lines: [line(et, 500)], transferCost: 500 }).expect(200);
    expect((await costDetail(r.id)).history[0].reason).toBe('Reçete değiştirildi: Transfer 4,00 → 5,00 TL');
  });
});
