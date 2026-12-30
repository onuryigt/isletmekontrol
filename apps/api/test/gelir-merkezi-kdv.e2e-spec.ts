/** Gelir merkezine özel KDV (docs/sozlesme/gelir-merkezi.md): satış, satış kaydı, menü bileşeni, ürün değişimi, kasa paketi ve şube kopyası. */
import { randomUUID } from 'node:crypto';

import { kitchenApp, kitchenSetup } from './pos6-kit';

jest.setTimeout(180_000);

const URL = '/pos-admin/revenue-centers';

describe('Gelir merkezinin KDV oranı', () => {
  let env: Awaited<ReturnType<typeof kitchenApp>>;
  let s: Awaited<ReturnType<typeof kitchenSetup>>;
  let drinks: string, hot: string, food: string, tea: string, kebab: string, garden: string, area: string, set: string;
  const rates = (taxRates: unknown[], status = 200) => s.admin().patch(`${URL}/${garden}`).send({ taxRates }).expect(status);
  const list = async (branchId = s.A.branchId) => (await s.admin().get(URL).query({ branchId }).expect(200)).body;
  const pack = async () => (await s.M().get('/pos/menu/terminal').expect(200)).body;
  const lineRates = async (ticketId: string) => Object.fromEntries((await env.db.query('SELECT name, tax_rate_bp FROM pos_ticket_lines WHERE ticket_id = $1 AND removed_at IS NULL', [ticketId])).rows.map((r) => [r.name, r.tax_rate_bp]));
  const sell = async (table: string | undefined, items: string[]) => { const t = await s.ticket(s.W(), items, { table }); return { t, rates: await lineRates(t.id) }; };

  beforeAll(async () => {
    env = await kitchenApp();
    s = await kitchenSetup(env.app, 'KDV Bahçesi');
    drinks = await s.category('İçecekler');
    food = await s.category('Yemekler');
    hot = (await s.admin().post('/pos/menu/categories').send({ businessId: s.A.businessId, name: 'Sıcak içecekler', parentId: drinks }).expect(201)).body.id;
    tea = await s.item({ name: 'Çay', price: 2_000, menuCategoryId: hot, taxRateBp: 1000 });
    kebab = await s.item({ name: 'Kebap', price: 30_000, menuCategoryId: food, taxRateBp: 1000 });
    const a = (await s.admin().post('/pos/areas').send({ branchId: s.A.branchId, name: 'Bahçe' }).expect(201)).body;
    area = a.id;
    const saved = (await s.admin().put(`/pos/areas/${area}/layout`).send({ layoutVersion: 1, tables: Array.from({ length: 7 }, (_, i) => ({ name: `B${i + 1}`, shape: 'RECT', x: i, y: 0, w: 1, h: 1, rotation: 0, seats: 4 })), fixtures: [] }).expect(200)).body;
    for (const x of saved.tables) s.tables[x.name] = x.id;
    garden = (await s.admin().post(URL).send({ branchId: s.A.branchId, name: 'Bahçe' }).expect(201)).body.id;
    await s.admin().patch(`/pos/areas/${area}`).send({ revenueCenterId: garden }).expect(200);
  });
  afterAll(async () => {
    await env.db.end();
    await env.app.close();
  });

  it('oran seçilmedikçe satış ve kasa paketi eskisi gibidir; liste seçilebilecek oranları söyler', async () => {
    const l = await list();
    expect(l.centers[0].taxRates).toEqual([]);
    expect(l.taxRates).toEqual([0, 100, 1000, 2000]);
    expect((await sell('B1', [tea])).rates).toEqual({ Çay: 1000 });
    expect((await pack()).centerTaxes).toBeUndefined();
  });

  it('merkezin masasında kategori ve altındakiler merkezin oranıyla satılır; salon, öteki ürün ve tutar aynı kalır', async () => {
    const saved = (await rates([{ categoryId: drinks, rateBp: 2000 }])).body;
    expect(saved.taxRates).toEqual([{ categoryId: drinks, rateBp: 2000 }]);
    const g = await sell('B2', [tea, kebab]);
    expect(g.rates).toEqual({ Çay: 2000, Kebap: 1000 });
    expect(g.t.total).toBe(32_000);
    expect((await sell('M1', [tea])).rates).toEqual({ Çay: 1000 });
    // En yakın kategori kazanır; şube oranının da önündedir.
    await s.admin().put(`/pos/menu/items/${tea}/branches/${s.A.branchId}`).send({ taxRateBp: 100 }).expect(200);
    expect((await sell('B3', [tea])).rates).toEqual({ Çay: 2000 });
    expect((await sell('M2', [tea])).rates).toEqual({ Çay: 100 });
    await rates([{ categoryId: drinks, rateBp: 2000 }, { categoryId: hot, rateBp: 0 }]);
    expect((await sell('B4', [tea])).rates).toEqual({ Çay: 0 });
    await s.admin().put(`/pos/menu/items/${tea}/branches/${s.A.branchId}`).send({ taxRateBp: null }).expect(200);
    await rates([{ categoryId: drinks, rateBp: 2000 }]);
  });

  it('kasa paketi bölümün oranlarını alt kategorileriyle verir', async () => {
    expect((await pack()).centerTaxes).toEqual({ terminal: {}, areas: [{ areaId: area, rates: { [drinks]: 2000, [hot]: 2000 } }] });
  });

  it('masa başka merkeze geçince yazılmış kalemin oranı kalır, yeni eklenen ayrı satırda yeni oranla yazılır', async () => {
    let t = await s.ticket(s.W(), [tea], { table: 'M3' });
    t = await s.relock(s.M(), t.id);
    await s.cmd(s.M(), t, { type: 'MOVE_TABLE', tableId: s.tables.B5 });
    t = await s.relock(s.M(), t.id);
    await s.cmd(s.M(), t, { type: 'ADD_ITEM', menuItemId: tea });
    const rows = (await env.db.query('SELECT tax_rate_bp, quantity::float AS q FROM pos_ticket_lines WHERE ticket_id = $1 AND removed_at IS NULL ORDER BY tax_rate_bp', [t.id])).rows;
    expect(rows).toEqual([{ tax_rate_bp: 1000, q: 1 }, { tax_rate_bp: 2000, q: 1 }]);
  });

  it('panelden ürün değiştirilince de adisyonun merkezindeki oran yazılır', async () => {
    const t = await s.ticket(s.W(), [kebab], { table: 'B7' });
    expect(await lineRates(t.id)).toMatchObject({ Kebap: 1000 });
    const line = (await env.db.query("SELECT id FROM pos_ticket_lines WHERE ticket_id = $1 AND name = 'Kebap'", [t.id])).rows[0].id;
    await s.admin().post(`/pos-admin/tickets/${t.id}/lines/${line}/change-product`).send({ menuItemId: tea, reason: 'Yanlış giriş' }).expect(200);
    expect((await env.db.query('SELECT name, tax_rate_bp FROM pos_ticket_lines WHERE id = $1', [line])).rows[0]).toEqual({ name: 'Çay', tax_rate_bp: 2000 });
  });

  it('menünün içindeki ürün kendi kategorisinin oranını alır', async () => {
    const slot = (await s.admin().post('/pos/set-slots').send({ businessId: s.A.businessId, name: 'İçecek', items: [{ menuItemId: tea, isDefault: true }] }).expect(201)).body.id;
    set = (await s.admin().post('/pos/menu/items').send({ businessId: s.A.businessId, name: 'Öğle menüsü', price: 20_000, taxRateBp: 1000, kind: 'SET' }).expect(201)).body.id;
    await s.admin().put(`/pos/menu/items/${set}/set-slots`).send({ slots: [{ slotId: slot }] }).expect(200);
    const t = await s.ticket(s.W(), [], { table: 'B6' });
    await s.cmd(s.W(), t, { type: 'ADD_ITEM', menuItemId: set, components: [{ slotId: slot, menuItemId: tea }] });
    expect(await lineRates(t.id)).toMatchObject({ Çay: 2000 });
  });

  it('bilinmeyen oran, başka işletmenin kategorisi ve iki kez yazılan kategori reddedilir; boş liste kaldırır', async () => {
    expect((await rates([{ categoryId: drinks, rateBp: 1234 }], 400)).body.code).toBe('POS_TAX_RATE_INVALID');
    expect((await rates([{ categoryId: randomUUID(), rateBp: 1000 }], 400)).body.code).toBe('POS_REVENUE_CENTER_CATEGORY_INVALID');
    expect((await rates([{ categoryId: drinks, rateBp: 1000 }, { categoryId: drinks, rateBp: 2000 }], 400)).body.code).toBe('POS_REVENUE_CENTER_CATEGORY_INVALID');
    expect((await list()).centers[0].taxRates).toEqual([{ categoryId: drinks, rateBp: 2000 }]);
    const log = (await env.db.query("SELECT meta FROM audit_logs WHERE action = 'pos.revenue_center_taxes_updated' ORDER BY created_at LIMIT 1")).rows[0].meta;
    expect(log).toMatchObject({ name: 'Bahçe', before: [], after: ['İçecekler %20'] });
  });

  it('şube kopyasında oranlar da taşınır; kaldırılınca eski oran geçer', async () => {
    await s.admin().post(`/branches/${s.A.branchId}/copy`).send({ name: 'Kopya şube', parts: ['FLOOR'] }).expect(201);
    const copy = (await env.db.query("SELECT id FROM branches WHERE name = 'Kopya şube' AND account_id = $1", [s.A.accountId])).rows[0].id;
    const copied = await list(copy);
    expect(copied.centers[0]?.taxRates).toEqual([{ categoryId: drinks, rateBp: 2000 }]);
    await rates([]);
    expect((await sell('M4', [tea])).rates).toEqual({ Çay: 1000 });
    expect((await pack()).centerTaxes).toBeUndefined();
  });
});
