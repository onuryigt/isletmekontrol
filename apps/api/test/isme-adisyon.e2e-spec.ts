/** Masasız adisyonu müşteri adıyla açma: kapatma ayarı ve listede yalnız isme açılanlar. */
import { randomUUID } from 'node:crypto';

import { pos5Setup, Pos5 } from './pos5-kit';

jest.setTimeout(180_000);

describe('isme açılan adisyon', () => {
  let k: Pos5;
  const open = (body: object = {}) => k.W().post('/pos/tickets').send({ clientOpId: randomUUID(), ...body });

  const tableId = randomUUID();
  beforeAll(async () => {
    k = await pos5Setup('İsim Kafe');
    const area = (await k.kit.api(k.A).post('/pos/areas').send({ branchId: k.A.branchId, name: 'Salon' }).expect(201)).body;
    await k.db.query(`INSERT INTO pos_tables (id, account_id, branch_id, area_id, name, updated_at) VALUES ($1, $2, $3, $4, 'M1', now())`, [tableId, k.A.accountId, k.A.branchId, area.id]);
  });
  afterAll(async () => k?.close());

  it('listede ve sayıda yalnız isme açılan masasız adisyonlar istenir; arama ve sayfa birlikte çalışır', async () => {
    const isil = (await open({ customerName: ' Işıl ' }).expect(200)).body.ticket;
    await open().expect(200);
    await open({ tableId, customerName: 'Masalı' }).expect(200);
    // Gel-al siparişinde garson yoktur; isme açılmış hızlı satış sayılmaz.
    await k.db.query(`INSERT INTO pos_tickets (id, account_id, business_id, branch_id, number, order_type, customer_name, waiter_membership_id, opened_by_name, opened_at, updated_at)
      SELECT gen_random_uuid(), account_id, business_id, branch_id, 900, 'TAKEAWAY', 'Gel al', NULL, 'x', now(), now() FROM pos_tickets WHERE id = $1`, [isil.id]);
    const names = async (q: object = {}) => ((await k.W().get('/pos/tickets').query({ view: 'OPEN', named: 'true', ...q }).expect(200)).body as any[]).map((t) => t.customerName);
    const count = async (q: object = {}) => (await k.W().get('/pos/tickets/count').query({ named: 'true', ...q }).expect(200)).body.count;
    expect(await names()).toEqual(['Işıl']);
    expect(await names({ q: 'isil' })).toEqual(['Işıl']);
    expect(await names({ q: 'masali' })).toEqual([]);
    await k.db.query(`INSERT INTO pos_tickets (id, account_id, business_id, branch_id, number, order_type, customer_name, waiter_membership_id, opened_by_name, opened_at, updated_at)
      SELECT gen_random_uuid(), account_id, business_id, branch_id, 1000 + g, 'TAKEAWAY', 'Toplu', waiter_membership_id, 'x', '2026-01-01', now() FROM pos_tickets, generate_series(1, 120) g WHERE id = $1`, [isil.id]);
    expect([await names(), await names({ skip: 100 })].map((p) => p.length)).toEqual([100, 21]);
    expect(await count()).toBe(121);
    expect((await k.W().get('/pos/tickets/count').expect(200)).body.count).toBe(124);
    await k.W().get('/pos/tickets').query({ named: 'belki' }).expect(400);
  });

  it('kapatılınca masasız adisyona ad verilemez; adsız satış, masa ve ad silme sürer', async () => {
    let named = (await open({ customerName: 'Ece' }).expect(200)).body.ticket;
    await k.putSettings({ namedTickets: false });
    const refused = (await open({ customerName: 'Deniz' }).expect(400)).body;
    expect(refused).toMatchObject({ code: 'POS_NAMED_TICKETS_OFF', message: 'Bu kasada isme adisyon açma kapalı.' });
    let plain = (await open({ customerName: '  ' }).expect(200)).body.ticket;
    const cmd = (t: any, customerName: string | null) => k.W().post(`/pos/tickets/${t.id}/commands`).send({ clientOpId: randomUUID(), version: t.version, type: 'SET_INFO', customerName });
    expect((await cmd(plain, 'Deniz').expect(400)).body.code).toBe('POS_NAMED_TICKETS_OFF');
    expect((await cmd(named, 'Başkası').expect(400)).body.code).toBe('POS_NAMED_TICKETS_OFF');
    // Aynı adı yeniden gönderen ya da adı silen kayıt engellenmez.
    named = (await cmd(named, 'Ece').expect(200)).body.ticket;
    named = (await cmd(named, null).expect(200)).body.ticket;
    expect(named.customerName).toBeNull();
    const table = (await k.W().get('/pos/tickets').query({ q: 'M1' }).expect(200)).body[0];
    expect((await cmd(table, 'Masa adı').expect(200)).body.ticket.customerName).toBe('Masa adı');
    await k.putSettings({ namedTickets: true });
    plain = (await cmd(plain, 'Deniz').expect(200)).body.ticket;
    expect(plain.customerName).toBe('Deniz');
  });
});
