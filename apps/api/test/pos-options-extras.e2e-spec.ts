/**
 * POS-2b: seçenek ekleri — koşullu seçim grubu, "seçenekleri adet boyunca
 * dağıt", menüyü fişte tek satır bayrağı, seçenek/grup/bölüm adlarında çok
 * dil ve stok kartından "ürünlere seçenek olarak ekle" (stok düşümüyle).
 */
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';

import { createTestApp, signup, SignedUp, testEnv } from './helpers';
import { Person, posKit } from './pos-helpers';

const DAY = 86_400_000;
const istDay = (offset: number) => new Date(Date.now() + 3 * 3600_000 - offset * DAY).toISOString().slice(0, 10);

describe('POS-2b seçenek ekleri', () => {
  let app: INestApplication;
  let A: SignedUp;
  let B: SignedUp;
  let db: Client;
  let cashier: Person;
  let deviceToken: string;
  let session: string;
  let depo: string;
  let gram: string;
  let kg: string;
  let adet: string;
  let cheddar: string;
  const ids: Record<string, string> = {};
  const kit = posKit(() => app, () => A);
  const { api, invite, pairedTerminal, terminal, login, cmd } = kit;
  const T = () => terminal(deviceToken, session);
  const open = async () => (await T().post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
  const item = async (body: Record<string, unknown>) => (await api(A).post('/pos/menu/items').send({ businessId: A.businessId, ...body }).expect(201)).body;
  const groups = async () => (await api(A).get('/pos/option-groups').query({ businessId: A.businessId }).expect(200)).body.groups;
  const menu = async () => (await api(A).get('/pos/menu').query({ businessId: A.businessId }).expect(200)).body;
  const level = async (productId: string) => (await db.query(`SELECT quantity::float8 AS q FROM stock_levels WHERE warehouse_id = $1 AND product_id = $2`, [depo, productId])).rows[0]?.q ?? 0;

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Koşullu Kafe');
    B = await signup(app, 'Yabancı Kafe');
    for (const m of ['POS', 'STOCK']) await api(A).put(`/modules/${m}`).send({ enabled: true }).expect(200);
    await api(B, B).put('/modules/POS').send({ enabled: true }).expect(200);
    cashier = await invite('Personel', [{ branchId: A.branchId }], 'Ece Kasa');
    await api(A).put(`/pos/staff/${cashier.membershipId}/pin`).send({ pin: '4826' }).expect(200);
    ids.kofte = (await item({ name: 'Köfte', price: 20_000 })).id;
    ids.burger = (await item({ name: 'Burger', price: 30_000 })).id;
    ids.tost = (await item({ name: 'Tost', price: 10_000, splitOptionsPerUnit: true })).id;
    const units = (await api(A).get('/stock/units').expect(200)).body.items;
    adet = units.find((u: any) => u.abbreviation === 'adet').id;
    gram = units.find((u: any) => u.abbreviation === 'g').id;
    kg = units.find((u: any) => u.abbreviation === 'kg').id;
    depo = (await api(A).get('/stock/warehouses').expect(200)).body.items.find((w: any) => w.branchId === A.branchId && w.isSales).id;
    const cat = (await api(A).post('/stock/categories').send({ businessId: A.businessId, name: 'Şarküteri' }).expect(201)).body.id;
    cheddar = (await api(A).post('/stock/products').send({ businessId: A.businessId, categoryId: cat, name: 'Cheddar', unitId: kg, type: 'RAW' }).expect(201)).body.id;
    await api(A).post('/stock/entries').send({ warehouseId: depo, entryDate: istDay(1), lines: [{ productId: cheddar, quantity: 10, unitId: kg, unitPrice: 40_000 }] }).expect(201);
    await api(A).put('/stock/sale-deduction/settings').send({ businessId: A.businessId, saleDeduction: true, allowNegative: true, restockReturns: false }).expect(200);
    deviceToken = (await pairedTerminal(A, A.branchId, 'Kasa 1')).deviceToken;
    session = await login(deviceToken, cashier.membershipId, '4826');
  });
  afterAll(async () => {
    await db.end();
    await app.close();
  });

  it('koşullu grup: yalnız önceki grubun seçeneğine bağlanır; pakette ürünün koşulları; adisyonda koşul denetlenir', async () => {
    const servis = (await api(A).post('/pos/option-groups').send({ businessId: A.businessId, name: 'Servis', minSelect: 1, maxSelect: 1, options: [{ name: 'Sade', isDefault: true }, { name: 'Soslu' }] }).expect(201)).body.id;
    const sos = (await api(A).post('/pos/option-groups').send({ businessId: A.businessId, name: 'Sos', minSelect: 1, maxSelect: 1, nameI18n: { en: 'Sauce' }, options: [{ name: 'Barbekü', nameI18n: { en: 'BBQ' } }, { name: 'Acılı', priceDelta: 500 }] }).expect(201)).body.id;
    const g = await groups();
    const opt = (gid: string, name: string) => g.find((x: any) => x.id === gid).options.find((o: any) => o.name === name).id;
    expect(g.find((x: any) => x.id === sos)).toMatchObject({ nameI18n: { en: 'Sauce' } });
    expect(g.find((x: any) => x.id === sos).options.find((o: any) => o.name === 'Barbekü').nameI18n).toEqual({ en: 'BBQ' });
    const soslu = opt(servis, 'Soslu');
    const bbq = opt(sos, 'Barbekü');
    // Koşul sonraki ya da kendi grubunun seçeneğine bağlanamaz; ürüne bağlı olmayan grup için verilemez.
    await api(A).put(`/pos/menu/items/${ids.kofte}/option-groups`).send({ groupIds: [sos, servis], conditions: [{ groupId: sos, showWhenOptionIds: [soslu] }] }).expect(400);
    await api(A).put(`/pos/menu/items/${ids.kofte}/option-groups`).send({ groupIds: [servis, sos], conditions: [{ groupId: sos, showWhenOptionIds: [bbq] }] }).expect(400);
    await api(A).put(`/pos/menu/items/${ids.kofte}/option-groups`).send({ groupIds: [servis], conditions: [{ groupId: sos, showWhenOptionIds: [soslu] }] }).expect(400);
    const r = (await api(A).put(`/pos/menu/items/${ids.kofte}/option-groups`).send({ groupIds: [servis, sos], conditions: [{ groupId: sos, showWhenOptionIds: [soslu] }] }).expect(200)).body;
    expect(r.conditions).toEqual({ [sos]: [soslu] });
    expect((await menu()).items.find((i: any) => i.id === ids.kofte).optionGroupConditions).toEqual({ [sos]: [soslu] });
    const pkgItem = (await T().get('/pos/menu/terminal').expect(200)).body.items.find((i: any) => i.id === ids.kofte);
    expect(pkgItem).toMatchObject({ groupIds: [servis, sos], conditions: { [sos]: [soslu] } });

    let t = await open();
    // Varsayılan "Sade": sos sorulmaz, eksik sayılmaz.
    t = (await cmd(T(), t, { type: 'ADD_ITEM', menuItemId: ids.kofte })).ticket;
    expect(t.lines[0].children.map((c: any) => c.name)).toEqual(['Sade']);
    // Soslu seçilince sos zorunlu; sade iken sos seçilemez.
    const req = await T().post(`/pos/tickets/${t.id}/commands`).send({ clientOpId: randomUUID(), version: t.version, type: 'ADD_ITEM', menuItemId: ids.kofte, options: [{ optionId: soslu }] }).expect(400);
    expect(req.body).toMatchObject({ code: 'POS_OPTION_REQUIRED' });
    const cond = await T().post(`/pos/tickets/${t.id}/commands`).send({ clientOpId: randomUUID(), version: t.version, type: 'ADD_ITEM', menuItemId: ids.kofte, options: [{ optionId: opt(servis, 'Sade') }, { optionId: bbq }] }).expect(400);
    expect(cond.body).toMatchObject({ code: 'POS_OPTION_CONDITION', groupId: sos });
    t = (await cmd(T(), t, { type: 'ADD_ITEM', menuItemId: ids.kofte, options: [{ optionId: soslu }, { optionId: opt(sos, 'Acılı') }] })).ticket;
    expect(t.lines[1]).toMatchObject({ displayTotal: 20_500 });
    // Koşulsuz yeniden kaydedilince koşul kalkar.
    await api(A).put(`/pos/menu/items/${ids.kofte}/option-groups`).send({ groupIds: [servis, sos] }).expect(200);
    expect((await menu()).items.find((i: any) => i.id === ids.kofte).optionGroupConditions).toEqual({});
  });

  it('seçenekleri adet boyunca dağıt: 3 adet 3 ayrı seçimle tek komutta eklenir; aynı seçimler birleşir', async () => {
    const ek = (await api(A).post('/pos/option-groups').send({ businessId: A.businessId, name: 'Tost içi', minSelect: 1, maxSelect: 1, options: [{ name: 'Kaşarlı' }, { name: 'Sucuklu', priceDelta: 1_000 }] }).expect(201)).body.id;
    await api(A).put(`/pos/menu/items/${ids.tost}/option-groups`).send({ groupIds: [ek] }).expect(200);
    expect((await menu()).items.find((i: any) => i.id === ids.tost)).toMatchObject({ splitOptionsPerUnit: true });
    expect((await T().get('/pos/menu/terminal').expect(200)).body.items.find((i: any) => i.id === ids.tost)).toMatchObject({ splitOptionsPerUnit: true });
    const g = (await groups()).find((x: any) => x.id === ek);
    const kasar = g.options.find((o: any) => o.name === 'Kaşarlı').id;
    const sucuk = g.options.find((o: any) => o.name === 'Sucuklu').id;
    let t = await open();
    t = (await cmd(T(), t, { type: 'ADD_ITEM', menuItemId: ids.tost, quantity: 3, units: [{ options: [{ optionId: kasar }] }, { options: [{ optionId: sucuk }], note: 'Bol' }, { options: [{ optionId: kasar }] }] })).ticket;
    expect(t.lines.map((l: any) => [l.quantity, l.children.map((c: any) => c.name).join(), l.note])).toEqual([
      [2, 'Kaşarlı', null],
      [1, 'Sucuklu', 'Bol'],
    ]);
    expect(t.total).toBe(31_000);
    // Adet ile seçim sayısı tutmazsa reddedilir; bir adedin seçimi eksikse tamamı reddedilir.
    await cmd(T(), t, { type: 'ADD_ITEM', menuItemId: ids.tost, quantity: 2, units: [{ options: [{ optionId: kasar }] }] }, 400);
    await cmd(T(), t, { type: 'ADD_ITEM', menuItemId: ids.tost, units: [{ options: [{ optionId: kasar }] }, { options: [] }] }, 400);
    const after = (await T().get(`/pos/tickets/${t.id}`).expect(200)).body;
    expect(after.lines).toHaveLength(2);
  });

  it('menüyü fişte tek satır bayrağı panelde ve pakette; çok dilli bölüm adı', async () => {
    const set = await item({ name: 'Kahvaltı menüsü', price: 25_000, kind: 'SET', printAsSingleLine: true });
    expect(set).toMatchObject({ printAsSingleLine: true });
    const slot = (await api(A).post('/pos/set-slots').send({ businessId: A.businessId, name: 'Ana', nameI18n: { en: 'Main', ru: 'Основное' }, items: [{ menuItemId: ids.burger, isDefault: true }] }).expect(201)).body.id;
    await api(A).put(`/pos/menu/items/${set.id}/set-slots`).send({ slots: [{ slotId: slot }] }).expect(200);
    const slots = (await api(A).get('/pos/set-slots').query({ businessId: A.businessId }).expect(200)).body.slots;
    expect(slots.find((s: any) => s.id === slot).nameI18n).toEqual({ en: 'Main', ru: 'Основное' });
    await api(A).patch(`/pos/set-slots/${slot}`).send({ nameI18n: { en: '' } }).expect(200);
    expect((await api(A).get('/pos/set-slots').query({ businessId: A.businessId }).expect(200)).body.slots.find((s: any) => s.id === slot).nameI18n).toEqual({});
    await api(A).post('/pos/set-slots').send({ businessId: A.businessId, name: 'X', nameI18n: { xx: 'y' } }).expect(400);
    expect((await T().get('/pos/menu/terminal').expect(200)).body.items.find((i: any) => i.id === set.id)).toMatchObject({ printAsSingleLine: true });
    await api(A).patch(`/pos/menu/items/${set.id}`).send({ printAsSingleLine: false }).expect(200);
    expect((await menu()).items.find((i: any) => i.id === set.id).printAsSingleLine).toBe(false);
  });

  it('stok kartından ürünlere seçenek olarak ekle: grup açılır, ürünlere bağlanır, reçete opsiyonu yazılır, satışta stok düşer', async () => {
    const res = (
      await api(A)
        .post('/pos/option-groups/from-stock')
        .send({ businessId: A.businessId, stockProductId: cheddar, quantity: 30, unitId: gram, optionName: 'Ekstra cheddar', priceDelta: 1_500, groupName: 'Ekstralar', itemIds: [ids.burger, ids.kofte] })
        .expect(200)
    ).body;
    expect(res).toMatchObject({ items: 2, linked: 2, recipesCreated: 2 });
    const g = (await groups()).find((x: any) => x.id === res.groupId);
    expect(g).toMatchObject({ name: 'Ekstralar', kind: 'OPTION', minSelect: 0 });
    expect(g.options.map((o: any) => [o.name, o.priceDelta])).toEqual([['Ekstra cheddar', 1_500]]);
    expect(g.items.map((i: any) => i.name).sort()).toEqual(['Burger', 'Köfte']);
    // Seçenek reçetenin stok opsiyonuna bağlı: maliyet görünür (30 g × 400 TL/kg = 12 TL).
    expect(g.options[0].stock).toMatchObject({ cost: 1_200 });
    // İkinci kez: aynı seçenek güncellenir, yeniden bağlanmaz, reçete satırı çoğalmaz.
    const again = (await api(A).post('/pos/option-groups/from-stock').send({ businessId: A.businessId, stockProductId: cheddar, quantity: 40, unitId: gram, optionName: 'Ekstra cheddar', priceDelta: 2_000, groupId: res.groupId, itemIds: [ids.burger] }).expect(200)).body;
    expect(again).toMatchObject({ optionId: res.optionId, linked: 0, recipesCreated: 0 });
    const lines = (await db.query(`SELECT l.base_quantity::float8 AS q FROM stock_recipe_lines l JOIN stock_recipe_options o ON o.id = l.option_id WHERE o.sale_key = $1 ORDER BY q`, [res.saleKey])).rows.map((r) => r.q);
    expect(lines).toEqual([0.03, 0.04]);
    // Birim çevrilemez / başka hesap / porsiyon grubu.
    await api(A).post('/pos/option-groups/from-stock').send({ businessId: A.businessId, stockProductId: cheddar, quantity: 1, unitId: adet, priceDelta: 0, itemIds: [ids.burger] }).expect(400);
    await api(B, B).post('/pos/option-groups/from-stock').send({ businessId: A.businessId, stockProductId: cheddar, quantity: 1, unitId: gram, priceDelta: 0, itemIds: [ids.burger] }).expect(404);

    const before = await level(cheddar);
    let t = await open();
    t = (await cmd(T(), t, { type: 'ADD_ITEM', menuItemId: ids.burger, quantity: 2, options: [{ optionId: res.optionId }] })).ticket;
    expect(t.total).toBe(2 * 32_000);
    const cash = (await api(A).get('/pos/payment-methods').query({ businessId: A.businessId }).expect(200)).body.methods.find((m: any) => m.kind === 'CASH');
    await cmd(T(), t, { type: 'PAY', paymentMethodId: cash.id, tendered: t.total });
    expect(Math.round((before - (await level(cheddar))) * 1000) / 1000).toBe(0.08);
  });

  it('ek fiyat gönderilmezse var olan seçeneğin fiyatı korunur; yeni seçenek ücretsiz açılır; 0 yazılırsa sıfırlanır', async () => {
    const send = async (body: object) => (await api(A).post('/pos/option-groups/from-stock').send({ businessId: A.businessId, stockProductId: cheddar, quantity: 5, unitId: gram, groupName: 'Fiyatı kalan', ...body }).expect(200)).body;
    const priceOf = async (r: any) => (await groups()).find((x: any) => x.id === r.groupId).options.find((o: any) => o.id === r.optionId).priceDelta;
    const extra = async (r: any) => (await db.query('SELECT extra_price::int AS p FROM stock_recipe_options WHERE sale_key = $1 ORDER BY 1', [r.saleKey])).rows.map((x) => x.p);
    await send({ optionName: 'Dilim cheddar', priceDelta: 1_500, itemIds: [ids.burger] });
    const r = await send({ optionName: 'Dilim cheddar', itemIds: [ids.kofte] });
    expect(await priceOf(r)).toBe(1_500);
    expect(await extra(r)).toEqual([1_500, 1_500]);
    expect(await priceOf(await send({ optionName: 'Rende cheddar', itemIds: [ids.kofte] }))).toBe(0);
    expect(await priceOf(await send({ optionName: 'Dilim cheddar', priceDelta: 0, itemIds: [ids.kofte] }))).toBe(0);
    // Burger'in reçetesinde eski ek fiyat duruyor: fiyatsız miktar güncellemesi onu ortak fiyatla ezmez.
    expect(await extra(r)).toEqual([0, 1_500]);
    await send({ optionName: 'Dilim cheddar', quantity: 6, itemIds: [ids.burger] });
    expect(await extra(r)).toEqual([0, 1_500]);
    await send({ optionName: 'Dilim cheddar', priceDelta: 700, itemIds: [ids.burger] });
    expect(await extra(r)).toEqual([0, 700]);
    await send({ optionName: 'Rende cheddar', itemIds: [], removeItemIds: [ids.kofte] });
    await send({ optionName: 'Dilim cheddar', itemIds: [], removeItemIds: [ids.kofte, ids.burger] });
  });

  it('aynı istekte bazı ürünlere eklenir, bazılarından kaldırılır; yanıt iki sayıyı ayrı verir', async () => {
    const send = (body: object, status = 200) =>
      api(A).post('/pos/option-groups/from-stock').send({ businessId: A.businessId, stockProductId: cheddar, quantity: 30, unitId: gram, optionName: 'Ekstra cheddar', priceDelta: 2_000, groupName: 'Ekstralar', ...body }).expect(status).then((r) => r.body);
    const recipeOf = async (id: string) =>
      (await db.query(`SELECT count(*)::int AS n FROM stock_recipe_lines l JOIN stock_recipe_options o ON o.id = l.option_id JOIN stock_recipes r ON r.id = l.recipe_id JOIN pos_menu_items i ON i.product_key = r.product_key AND i.business_id = r.business_id WHERE i.id = $1 AND l.product_id = $2`, [id, cheddar])).rows[0].n;
    // Aynı ürün iki listede ya da yabancı ürün: hiçbiri değişmez.
    await send({ itemIds: [ids.tost], removeItemIds: [ids.tost] }, 400);
    await send({ itemIds: [ids.tost], removeItemIds: [ids.burger, randomUUID()] }, 400);
    expect([await recipeOf(ids.tost), await recipeOf(ids.burger)]).toEqual([0, 1]);

    const res = await send({ itemIds: [ids.tost, ids.kofte], removeItemIds: [ids.burger] });
    expect(res).toMatchObject({ items: 2, linked: 1, added: 1, removed: 1 });
    const g = (await groups()).find((x: any) => x.id === res.groupId);
    // Tek seçenekli grupta seçenek kalkınca grup üründen çıkar; öbür ürünler etkilenmez.
    expect(g.items.map((i: any) => i.name).sort()).toEqual(['Köfte', 'Tost']);
    expect([await recipeOf(ids.tost), await recipeOf(ids.kofte), await recipeOf(ids.burger)]).toEqual([1, 1, 0]);

    // Grupta başka seçenek varsa yalnız bu seçenek o üründe gizlenir; yeniden eklenince görünür.
    await send({ optionName: 'Çift cheddar', itemIds: [ids.kofte] });
    expect(await send({ itemIds: [], removeItemIds: [ids.kofte], priceDelta: 9_999 })).toMatchObject({ items: 0, linked: 0, added: 0, removed: 1, optionId: res.optionId });
    const row = async () => (await db.query('SELECT hidden_option_ids AS h FROM pos_menu_item_option_groups WHERE item_id = $1 AND group_id = $2', [ids.kofte, res.groupId])).rows[0].h;
    expect(await row()).toEqual([res.optionId]);
    expect((await groups()).find((x: any) => x.id === res.groupId).options.find((o: any) => o.id === res.optionId).priceDelta).toBe(2_000);
    expect(await send({ itemIds: [], removeItemIds: [ids.kofte] })).toMatchObject({ removed: 0 });
    expect(await send({ itemIds: [ids.kofte] })).toMatchObject({ linked: 0, added: 1, removed: 0 });
    expect(await row()).toEqual([]);
    expect(await recipeOf(ids.kofte)).toBe(2);
  });

  it('5.000 ürüne tek istekte eklenir ve kaldırılır', async () => {
    await db.query(
      `INSERT INTO pos_menu_items (id, account_id, business_id, name, product_key, price, updated_at)
       SELECT gen_random_uuid(), $1, $2, 'Çok ' || n, 'cok:' || n, 1000, now() FROM generate_series(1, 5000) n`,
      [A.accountId, A.businessId],
    );
    const all = (await db.query("SELECT id FROM pos_menu_items WHERE business_id = $1 AND product_key LIKE 'cok:%'", [A.businessId])).rows.map((r) => r.id);
    const send = (body: object) => api(A).post('/pos/option-groups/from-stock').send({ businessId: A.businessId, stockProductId: cheddar, quantity: 5, unitId: gram, optionName: 'Toplu peynir', priceDelta: 100, groupName: 'Toplu grup', ...body }).expect(200).then((r) => r.body);
    expect(await send({ itemIds: all })).toMatchObject({ items: 5_000, linked: 5_000, recipesCreated: 5_000, added: 5_000, removed: 0 });
    expect(await send({ itemIds: [], removeItemIds: all })).toMatchObject({ added: 0, removed: 5_000 });
  });
});
