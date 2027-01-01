/** Gelir merkezleri (docs/sozlesme/gelir-merkezi.md): bölüme ve cihaza bağlama, adisyona yazılması, günlük gelir. */
import { randomUUID } from 'node:crypto';

import { signup } from './helpers';
import { istDay, Pos5, pos5Setup } from './pos5-kit';

jest.setTimeout(180_000);

const URL = '/pos-admin/revenue-centers';

describe('Gelir merkezleri', () => {
  let k: Pos5;
  let bar: string, garden: string, device: string;
  const areas: Record<string, { id: string; tables: string[] }> = {};
  const api = () => k.kit.api(k.A);
  const centers = async () => (await api().get(URL).query({ branchId: k.A.branchId }).expect(200)).body.centers;
  const area = async (name: string) => {
    const { id } = (await api().post('/pos/areas').send({ branchId: k.A.branchId, name }).expect(201)).body;
    await api().post(`/pos/areas/${id}/tables`).send({ count: 3 }).expect(201);
    const plan = (await api().get('/pos/floor-plan').query({ branchId: k.A.branchId }).expect(200)).body;
    areas[name] = { id, tables: plan.areas.find((a: { id: string }) => a.id === id).tables.map((t: { id: string }) => t.id) };
  };
  const at = async (tableId?: string) => {
    const t = (await k.W().post('/pos/tickets').send({ clientOpId: randomUUID(), ...(tableId ? { tableId } : {}) }).expect(200)).body.ticket;
    return (await k.kit.cmd(k.W(), t, { type: 'ADD_ITEM', menuItemId: k.items.cay, quantity: 1 })).ticket;
  };
  const centerOf = async (t: { id: string }) => (await k.db.query('SELECT revenue_center_id AS id FROM pos_tickets WHERE id = $1', [t.id])).rows[0].id;
  const pay = async (t: { id: string; version: number }) => (await k.kit.cmd(k.W(), t, { type: 'PAY', paymentMethodId: k.methods.cash.id })).ticket;
  const linkTerminal = (revenueCenterId: string | null, status = 200) => api().patch(`/pos/terminals/${device}`).send({ revenueCenterId }).expect(status);

  beforeAll(async () => {
    k = await pos5Setup('Merkezli Kafe');
    await api().put('/modules/SALES').send({ enabled: true }).expect(200);
    device = (await k.db.query('SELECT id FROM pos_terminals WHERE branch_id = $1', [k.A.branchId])).rows[0].id;
    await area('Salon');
    await area('Teras');
  });
  afterAll(async () => { await k?.close(); });

  it('merkez açılmadıkça adisyon merkezsizdir; aynı ad iki kez açılmaz', async () => {
    expect(await centerOf(await at(areas.Salon.tables[0]))).toBeNull();
    const add = (name: string, status = 201) => api().post(URL).send({ branchId: k.A.branchId, name }).expect(status);
    bar = (await add('Bar')).body.id;
    garden = (await add(' Bahçe ')).body.id;
    expect((await add('BAR', 409)).body.code).toBe('REVENUE_CENTER_NAME_TAKEN');
    await add('  ', 400);
    expect(await centers()).toEqual([
      { id: bar, name: 'Bar', sortOrder: 0, areas: [], terminals: [], members: [], groupName: null, hiddenCategoryIds: [], closedCurrencies: [], stationSwaps: [], taxRates: [], ticketRules: {} }, { id: garden, name: 'Bahçe', sortOrder: 1, areas: [], terminals: [], members: [], groupName: null, hiddenCategoryIds: [], closedCurrencies: [], stationSwaps: [], taxRates: [], ticketRules: {} }]);
  });

  it('masanın bölümü önce gelir, masasız satışta cihazınki geçer; masa değişince merkez de değişir', async () => {
    expect((await api().patch(`/pos/areas/${areas.Teras.id}`).send({ revenueCenterId: garden }).expect(200)).body.revenueCenterId).toBe(garden);
    expect((await linkTerminal(bar)).body.revenueCenterId).toBe(bar);
    expect(await centers()).toMatchObject([{ name: 'Bar', terminals: [{ id: device }] }, { name: 'Bahçe', areas: [{ id: areas.Teras.id, name: 'Teras' }] }]);

    expect(await centerOf(await at())).toBe(bar);
    // Bölümü merkezsizse yine cihazın merkezi.
    const t = await at(areas.Salon.tables[1]);
    expect(await centerOf(t)).toBe(bar);
    const moved = (await k.kit.cmd(k.M(), (await k.W().post(`/pos/tickets/${t.id}/unlock`).expect(200)).body.ticket, { type: 'MOVE_TABLE', tableId: areas.Teras.tables[0] })).ticket;
    expect(await centerOf(t)).toBe(garden);

    // Ayar değişse de açık ve kapanmış adisyonun merkezi değişmez.
    await linkTerminal(null);
    await api().patch(`/pos/areas/${areas.Teras.id}`).send({ revenueCenterId: null }).expect(200);
    await k.M().post(`/pos/tickets/${t.id}/unlock`).expect(200);
    await pay(moved);
    expect(await centerOf(t)).toBe(garden);
    await api().patch(`/pos/areas/${areas.Teras.id}`).send({ revenueCenterId: garden }).expect(200);
    await linkTerminal(bar);
  });

  it('günlük gelir merkeze göre ayrılır; iade satışın merkezinden düşer, toplam gün defterini tutar', async () => {
    const paid = await pay(await at());
    await pay(await at(areas.Teras.tables[1]));
    await k.W().post(`/pos/tickets/${paid.id}/unlock`);
    await k.kit.cmd(k.M(), paid, { type: 'REFUND', reason: 'Müşteri iade etti', lines: [{ lineId: paid.lines[0].id, quantity: 1 }] });
    await linkTerminal(null);
    await pay(await at());
    await linkTerminal(bar);

    const day = istDay();
    const report = async (slug: string, q: object) => (await api().get('/sales-reports/' + slug).query({ from: day, to: day, ...q }).expect(200)).body;
    const matrix = await report('matrix', { dim: 'revenueCenter', bucket: 'day' });
    const byName = (rows: any[], key: string) => Object.fromEntries(rows.map((r) => [r.label, r[key]]));
    expect(byName(matrix.rows, 'total')).toEqual({ Bahçe: 4_000, Bar: 0, 'Gelir merkezi yok': 2_000 });
    expect(matrix.totals.total).toBe((await report('ledger', {})).totals.net);
    const register = await report('register', { groupBy: 'revenueCenter' });
    expect(byName(register.rows, 'amount')).toEqual({ Bahçe: 4_000, Bar: 0, 'Gelir merkezi yok': 2_000 });
    const products = await report('matrix', { dim: 'revenueCenter', bucket: 'day', measure: 'quantity', product: 'Çay' });
    expect(byName(products.rows, 'total')).toEqual({ Bahçe: 2, Bar: 0, 'Gelir merkezi yok': 1 });
  });

  it('merkezler gruplanır; grup raporda tek satırda toplanır, yazımı ilk grubunki olur', async () => {
    const put = (id: string, groupName: string | null, status = 200) => api().patch(`${URL}/${id}`).send({ groupName }).expect(status);
    expect((await put(bar, ' Açık alan ')).body.groupName).toBe('Açık alan');
    expect((await put(garden, 'AÇIK ALAN')).body.groupName).toBe('Açık alan');
    await put(garden, 'x'.repeat(41), 400);
    expect((await api().get(URL).query({ branchId: k.A.branchId }).expect(200)).body.groups).toEqual(['Açık alan']);
    const day = istDay();
    const report = async (slug: string, q: object) => (await api().get('/sales-reports/' + slug).query({ from: day, to: day, ...q }).expect(200)).body.rows;
    const byName = (rows: any[], key: string) => Object.fromEntries(rows.map((r) => [r.label, r[key]]));
    expect(byName(await report('matrix', { dim: 'revenueCenterGroup', bucket: 'day' }), 'total')).toEqual({ 'Açık alan': 4_000, 'Gelir merkezi yok': 2_000 });
    // Gruptan çıkan merkez raporda kaybolmaz.
    expect((await put(garden, '')).body.groupName).toBeNull();
    expect(byName(await report('register', { groupBy: 'revenueCenterGroup' }), 'amount')).toEqual({ 'Açık alan': 0, 'Merkez grubu yok': 4_000, 'Gelir merkezi yok': 2_000 });
  });

  it('merkezin satmadığı kategori o merkezin adisyonuna eklenmez; masası başka merkezdeyse eklenir', async () => {
    const category = async (name: string, parentId?: string) => (await api().post('/pos/menu/categories').send({ businessId: k.A.businessId, name, ...(parentId ? { parentId } : {}) }).expect(201)).body.id as string;
    const food = await category('Yemek');
    const grill = await category('Izgara', food);
    await api().patch(`/pos/menu/items/${k.items.kebap}`).send({ menuCategoryId: grill }).expect(200);
    const hide = (hiddenCategoryIds: string[], status = 200) => api().patch(`${URL}/${bar}`).send({ hiddenCategoryIds }).expect(status);
    expect((await hide([randomUUID()], 400)).body.code).toBe('POS_REVENUE_CENTER_CATEGORY_INVALID');
    const pack = async () => (await k.W().get('/pos/menu/terminal').expect(200)).body;
    const before = await pack();
    expect(before.centerMenus).toBeUndefined();
    expect((await hide([food])).body.hiddenCategoryIds).toEqual([food]);

    // Üçüncü seviye de kapanır.
    const fish = await category('Balık', grill);
    await api().patch(`/pos/menu/items/${k.items.kebap}`).send({ menuCategoryId: fish }).expect(200);
    // Üst kategori kapanınca altındakiler de kapanır; kasa kapalı kategorileri bölüm bölüm bilir.
    const after = await pack();
    expect(after.version).not.toBe(before.version);
    expect(after.centerMenus).toEqual({ terminal: [food, grill, fish].sort(), areas: [{ areaId: areas.Teras.id, categoryIds: [] }] });
    const add = (t: unknown, status = 200, extra = {}) => k.kit.cmd(k.W(), t as never, { type: 'ADD_ITEM', menuItemId: k.items.kebap, quantity: 1, ...extra }, status);
    const inBar = await at();
    const no = await add(inBar, 400);
    expect(no).toMatchObject({ code: 'POS_ITEM_CENTER', menuItemId: k.items.kebap });
    expect(no.message).toContain('Bar');
    const inGarden = await at(areas.Teras.tables[0]);
    expect((await add(inGarden)).ticket.lines).toHaveLength(2);

    // Kesintide eklenmiş ürün geri çevrilmez: müşteriye verilmiştir.
    await api().put('/pos/settings').send({ businessId: k.A.businessId, offline: { enabled: true } }).expect(200);
    const late = await add(await at(), 200, { offline: true, clientAt: new Date().toISOString() });
    expect(late.ticket.lines).toHaveLength(2);

    // Kısıt kalkınca satılır.
    await hide([]);
    expect((await pack()).centerMenus).toBeUndefined();
    await add(inBar);
    await hide([food]);
  });

  it('merkezde kabul edilmeyen döviz o merkezin adisyonunda alınmaz, kasa hangi yerde kapalı olduğunu bilir', async () => {
    await api().put('/pos-admin/currency-rates').send({ businessId: k.A.businessId, rates: [{ code: 'EUR', rate: 44 }, { code: 'USD', rate: 40 }] }).expect(200);
    const close = (closedCurrencies: string[], status = 200) => api().patch(`${URL}/${bar}`).send({ closedCurrencies }).expect(status);
    const pack = async () => (await k.W().get('/pos/menu/terminal').expect(200)).body;
    expect((await api().get(URL).query({ branchId: k.A.branchId }).expect(200)).body.currencies).toEqual(['EUR', 'USD']);
    expect((await pack()).centerCurrencies).toBeUndefined();
    await close(['euro'], 400);
    expect((await close(['EUR'])).body.closedCurrencies).toEqual(['EUR']);
    const menu = await pack();
    // Kurlar değişmez: eski ekran çalışır, geri çevrilince nedenini okur.
    expect(menu.currencyRates.map((r: { code: string }) => r.code)).toEqual(['EUR', 'USD']);
    expect(menu.centerCurrencies).toEqual({ terminal: ['EUR'], areas: [{ areaId: areas.Teras.id, codes: [] }] });
    const euro = (t: unknown, status = 200, code = 'EUR', rate = 44) => k.kit.cmd(k.M(), t as never, { type: 'PAY', paymentMethodId: k.methods.cash.id, foreign: { code, amount: 1_000, rate } }, status);
    const open = async (table?: unknown) => {
      const t = await at(table as never);
      await k.W().post(`/pos/tickets/${t.id}/unlock`);
      return t;
    };
    const inBar = await open();
    const no = await euro(inBar, 409);
    expect(no).toMatchObject({ code: 'POS_CURRENCY_CLOSED' });
    expect(no.message).toContain('Bar');
    expect((await euro(inBar, 200, 'USD', 40)).ticket.status).toBe('PAID');
    expect((await euro(await open(areas.Teras.tables[1]))).ticket.status).toBe('PAID');
    await close([]);
    expect((await pack()).centerCurrencies).toBeUndefined();
    await close(['EUR']);
  });

  it('kaldırılan merkezin satışları adıyla kalır, bağları kalkar; kaldırılmış ve yabancı merkez bağlanmaz', async () => {
    await api().patch(`${URL}/${garden}`).send({ name: 'Yaz bahçesi' }).expect(200);
    await api().delete(`${URL}/${garden}`).expect(200);
    await api().delete(`${URL}/${garden}`).expect(404);
    expect((await centers()).map((c: { name: string }) => c.name)).toEqual(['Bar']);
    expect((await api().patch(`/pos/areas/${areas.Teras.id}`).send({ revenueCenterId: garden }).expect(400)).body.code).toBe('POS_REVENUE_CENTER_INVALID');
    expect(await centerOf(await at(areas.Teras.tables[2]))).toBe(bar);
    const day = istDay();
    const rows = (await api().get('/sales-reports/matrix').query({ from: day, to: day, dim: 'revenueCenter', bucket: 'day' }).expect(200)).body.rows;
    expect(rows.find((r: any) => r.label === 'Yaz bahçesi').total).toBe(6_000);
    // Boşalan ad yeniden açılır.
    await api().post(URL).send({ branchId: k.A.branchId, name: 'Yaz bahçesi' }).expect(201);

    const B = await signup(k.app, 'Yabancı Kafe');
    const other = k.kit.api(B, B);
    await other.put('/modules/POS').send({ enabled: true }).expect(200);
    await other.get(URL).query({ branchId: k.A.branchId }).expect(404);
    await other.patch(`${URL}/${bar}`).send({ name: 'Ele geçti' }).expect(404);
    await other.delete(`${URL}/${bar}`).expect(404);
    const actions = (await k.db.query(`SELECT action FROM audit_logs WHERE account_id = $1 AND action LIKE 'pos.revenue_center_%' ORDER BY created_at`, [k.A.accountId])).rows.map((r) => r.action.slice(19));
    expect(actions).toEqual(['created', 'created', 'grouped', 'grouped', 'grouped', 'menu_updated', 'menu_updated', 'menu_updated', 'currencies_updated', 'currencies_updated', 'currencies_updated', 'updated', 'archived', 'created']);
  });

  it('şube kopyalanınca merkezler bölüm bağlarıyla yeni şubeye taşınır', async () => {
    await api().patch(`/pos/areas/${areas.Salon.id}`).send({ revenueCenterId: bar }).expect(200);
    const copy = (await api().post(`/branches/${k.A.branchId}/copy`).send({ name: 'Kopya şube' }).expect(201)).body.branch.id;
    const list = (await api().get(URL).query({ branchId: copy }).expect(200)).body.centers;
    expect(list).toMatchObject([{ name: 'Bar', groupName: 'Açık alan', hiddenCategoryIds: [expect.any(String)], closedCurrencies: ['EUR'], areas: [{ name: 'Salon' }], terminals: [] }, { name: 'Yaz bahçesi', areas: [] }]);
    expect(list[0].id).not.toBe(bar);
  });
});
