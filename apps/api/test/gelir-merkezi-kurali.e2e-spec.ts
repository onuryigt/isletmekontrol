/** Gelir merkezinin kendi adisyon kuralları (docs/sozlesme/gelir-merkezi.md): açılış, ödeme, masanın boşalması, kasa paketi ve şube kopyası. */
import { randomUUID } from 'node:crypto';

import { kitchenApp, kitchenSetup } from './pos6-kit';

jest.setTimeout(180_000);

const URL = '/pos-admin/revenue-centers';

describe('Gelir merkezinin adisyon kuralları', () => {
  let env: Awaited<ReturnType<typeof kitchenApp>>;
  let s: Awaited<ReturnType<typeof kitchenSetup>>;
  let garden: string, area: string, tea: string;
  const rules = (ticketRules: unknown, status = 200) => s.admin().patch(`${URL}/${garden}`).send({ ticketRules }).expect(status);
  const list = async (branchId = s.A.branchId) => (await s.admin().get(URL).query({ branchId }).expect(200)).body;
  const pack = async () => (await s.M().get('/pos/menu/terminal').expect(200)).body;
  const settings = (values: object) => s.admin().put('/pos/settings').send({ businessId: s.A.businessId, settings: values }).expect(200);
  const open = (table: string, extra: object = {}) => s.M().post('/pos/tickets').send({ clientOpId: randomUUID(), tableId: s.tables[table], ...extra });
  const dirty = async (table: string) => !!(await env.db.query('SELECT dirty_at FROM pos_tables WHERE id = $1', [s.tables[table]])).rows[0].dirty_at;
  const cash = async () => (await pack()).paymentMethods.find((m: { kind: string }) => m.kind === 'CASH').id;
  const pay = async (table: string, typeName?: string) => {
    let t = (await open(table, { guestCount: 2 }).expect(200)).body.ticket;
    t = (await s.cmd(s.M(), t, { type: 'ADD_ITEM', menuItemId: tea })).ticket;
    if (typeName) t = (await s.cmd(s.M(), t, { type: 'SET_INFO', typeName })).ticket;
    return s.M().post(`/pos/tickets/${t.id}/commands`).send({ clientOpId: randomUUID(), version: t.version, type: 'PAY', paymentMethodId: await cash() });
  };

  beforeAll(async () => {
    env = await kitchenApp();
    s = await kitchenSetup(env.app, 'Kurallı Bahçe');
    tea = await s.item({ name: 'Çay', price: 2_000, menuCategoryId: await s.category('İçecekler') });
    area = (await s.admin().post('/pos/areas').send({ branchId: s.A.branchId, name: 'Bahçe' }).expect(201)).body.id;
    const saved = (await s.admin().put(`/pos/areas/${area}/layout`).send({ layoutVersion: 1, tables: Array.from({ length: 7 }, (_, i) => ({ name: `B${i + 1}`, shape: 'RECT', x: i, y: 0, w: 1, h: 1, rotation: 0, seats: 4 })), fixtures: [] }).expect(200)).body;
    for (const x of saved.tables) s.tables[x.name] = x.id;
    garden = (await s.admin().post(URL).send({ branchId: s.A.branchId, name: 'Bahçe' }).expect(201)).body.id;
    await s.admin().patch(`/pos/areas/${area}`).send({ revenueCenterId: garden }).expect(200);
  });
  afterAll(async () => {
    await env.db.end();
    await env.app.close();
  });

  it('kural seçilmedikçe her yerde kasa ayarı geçer', async () => {
    expect((await list()).centers[0].ticketRules).toEqual({});
    expect((await list()).ticketRuleKeys).toEqual(['askGuestCount', 'guestCountRequired', 'askCustomerName', 'orderTypeRequired', 'closeTableOnPay']);
    expect((await pack()).centerRules).toBeUndefined();
    await open('B1').expect(200);
  });

  it('kişi sayısı yalnız bu merkezin masasında zorunlu olur; kasada zorunluysa merkez kapatabilir', async () => {
    expect((await rules({ guestCountRequired: true })).body.ticketRules).toEqual({ guestCountRequired: true });
    expect((await open('B2').expect(400)).body.code).toBe('POS_GUEST_COUNT_REQUIRED');
    await open('M1').expect(200);
    let t = (await open('B2', { guestCount: 3 }).expect(200)).body.ticket;
    const body = { clientOpId: randomUUID(), version: t.version, type: 'SET_INFO', guestCount: null };
    expect((await s.M().post(`/pos/tickets/${t.id}/commands`).send(body).expect(400)).body.code).toBe('POS_GUEST_COUNT_REQUIRED');
    // Masa değişince yeni yerin kuralı geçer.
    t = (await s.cmd(s.M(), t, { type: 'MOVE_TABLE', tableId: s.tables.M2 })).ticket;
    await s.cmd(s.M(), t, { type: 'SET_INFO', guestCount: null });

    await settings({ guestCountRequired: true });
    await rules({ guestCountRequired: false });
    await open('B3').expect(200);
    await open('M3').expect(400);
    await settings({});
  });

  it('ödenen masa yalnız kuralı kapatan merkezde temizlenecek olur; sipariş türü yalnız orada zorunludur', async () => {
    await settings({ orderTypes: ['Salon', 'Gel al'] });
    await rules({ closeTableOnPay: false, orderTypeRequired: true });
    expect((await (await pay('B4')).body).code).toBe('POS_ORDER_TYPE_REQUIRED');
    expect((await pay('B5', 'Salon')).status).toBe(200);
    expect(await dirty('B5')).toBe(true);
    expect((await pay('M4')).status).toBe(200);
    expect(await dirty('M4')).toBe(false);
    await settings({});
  });

  it('merkezin kasasında açılan satış başka kasada da kendi kuralıyla gelir', async () => {
    const at = async (id: string | null) => env.db.query('UPDATE pos_terminals SET revenue_center_id = $1 WHERE branch_id = $2', [id, s.A.branchId]);
    await at(garden);
    const { ticket } = (await s.M().post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body;
    await at(null);
    expect((await pack()).centerRules.terminal).toEqual({});
    expect((await s.M().get(`/pos/tickets/${ticket.id}`).expect(200)).body.centerRules).toEqual({ closeTableOnPay: false, orderTypeRequired: true });
    const own = (await s.M().post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    expect(own.centerRules).toEqual({});
  });

  it('kasa paketi bölümün kurallarını verir; bilinmeyen kural ve yanlış değer reddedilir', async () => {
    expect((await pack()).centerRules).toEqual({ terminal: {}, areas: [{ areaId: area, rules: { closeTableOnPay: false, orderTypeRequired: true } }] });
    await rules({ multiTicket: true }, 400);
    await rules({ askGuestCount: 'evet' }, 400);
    await rules({ askGuestCount: null }, 400);
    const log = (await env.db.query("SELECT meta FROM audit_logs WHERE action = 'pos.revenue_center_rules_updated' ORDER BY created_at LIMIT 1")).rows[0].meta;
    expect(log).toMatchObject({ name: 'Bahçe', before: [], after: ['Kişi sayısı zorunlu: Açık'] });
  });

  it('şube kopyasında kurallar da taşınır; boş nesne kasa ayarına döner', async () => {
    await s.admin().post(`/branches/${s.A.branchId}/copy`).send({ name: 'Kopya şube', parts: ['FLOOR'] }).expect(201);
    const copy = (await env.db.query("SELECT id FROM branches WHERE name = 'Kopya şube' AND account_id = $1", [s.A.accountId])).rows[0].id;
    expect((await list(copy)).centers[0]?.ticketRules).toEqual({ closeTableOnPay: false, orderTypeRequired: true });
    await rules({});
    expect((await pack()).centerRules).toBeUndefined();
    expect((await pay('B6')).status).toBe(200);
    expect(await dirty('B6')).toBe(false);
  });
});
