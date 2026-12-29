/** Kapanan adisyonları görme izinleri: biri bütün kapananları, biri açık kasadan öncekileri gizler. */
import { as } from './helpers';
import { pos5Setup, Pos5 } from './pos5-kit';

jest.setTimeout(180_000);

describe('kapanan adisyonları görme', () => {
  let k: Pos5;
  let paid: any, voided: any, old: any, live: any;
  const api = () => as(k.app, k.A.token, k.A.accountId);
  const url = (p: string) => `/members/${k.cashier.membershipId}/permission-overrides/${p}`;
  const deny = (p: string) => api().put(url(p)).send({ effect: 'REVOKE', note: 'Deneme' }).expect(200);
  const allow = (p: string) => api().delete(url(p)).expect((r) => { if (r.status >= 300) throw new Error(`${r.status} ${r.text}`); });
  const can = async () => (await k.W().get('/pos/terminal/ops').expect(200)).body.can;
  const history = async (t = k.W()) => (await t.get('/pos/receipts').expect(200)).body;
  const recent = async () => (await k.W().get('/pos/tickets').query({ view: 'RECENT' }).expect(200)).body.map((t: any) => t.id).sort();
  const ids = (rows: { id: string }[]) => rows.map((t) => t.id).sort();
  const pay = async () => {
    const t = await k.ticketWith(k.W(), [[k.items.cay, 1]]);
    return (await k.kit.cmd(k.W(), t, { type: 'PAY', paymentMethodId: k.methods.cash.id })).ticket;
  };

  beforeAll(async () => {
    k = await pos5Setup('Kapanan Kafe');
    old = await pay();
    paid = await pay();
    const t = await k.ticketWith(k.M(), [[k.items.tatli, 1]]);
    voided = (await k.kit.cmd(k.M(), t, { type: 'CANCEL_TICKET', reason: 'Müşteri ayrıldı' })).ticket;
    live = await k.ticketWith(k.W(), [[k.items.kebap, 1]]);
    // Önceki kasadan kalma: açık kasanın açılışından önce kapanmış.
    await k.db.query(`UPDATE pos_tickets SET closed_at = (SELECT min(opened_at) FROM pos_drawer_sessions WHERE branch_id = $2 AND closed_at IS NULL) - interval '1 hour' WHERE id = $1`, [old.id, k.A.branchId]);
  });
  afterAll(async () => k?.close());

  it('izinler varsayılan açık: geçmiş bugünkü gibidir', async () => {
    expect(await can()).toMatchObject({ viewClosedTickets: true, viewPastTickets: true });
    expect(ids((await history()).rows)).toEqual(ids([old, paid, voided]));
    expect(await recent()).toEqual(ids([old, paid, voided]));
  });

  it('son kapananlar her adisyonu satışının kayıtlı birimiyle verir; iadeyi buradan açan ekran birimi okur', async () => {
    const units = async () => Object.fromEntries((await k.W().get('/pos/tickets').query({ view: 'RECENT' }).expect(200)).body.map((t: any) => [t.id, t.currency]));
    expect(await units()).toMatchObject({ [old.id]: 'TRY', [paid.id]: 'TRY' });
    await k.db.query(`UPDATE sales SET currency = 'EUR' WHERE id = (SELECT sale_id FROM pos_tickets WHERE id = $1)`, [old.id]);
    expect(await units()).toMatchObject({ [old.id]: 'EUR', [paid.id]: 'TRY' });
    await k.db.query(`UPDATE sales SET currency = 'TRY' WHERE id = (SELECT sale_id FROM pos_tickets WHERE id = $1)`, [old.id]);
    const open = (await k.W().get('/pos/tickets').query({ view: 'OPEN' }).expect(200)).body.find((t: any) => t.id === live.id);
    expect(open).not.toHaveProperty('currency');
  });

  it('eski adisyon izni kapalıysa yalnız açık kasada kapananlar gelir, toplam da onlarındır', async () => {
    await deny('POS_VIEW_PAST_TICKETS');
    expect(await can()).toMatchObject({ viewClosedTickets: true, viewPastTickets: false });
    const h = await history();
    expect(ids(h.rows)).toEqual(ids([paid, voided]));
    expect(h).toMatchObject({ total: 2, summary: { paidCount: 1, total: paid.total } });
    expect(await recent()).toEqual(ids([paid, voided]));
    await k.W().get(`/pos/receipts/${paid.id}`).expect(200);
    expect((await k.W().get(`/pos/receipts/${old.id}`).expect(403)).body.code).toBe('POS_TICKET_CLOSED_HIDDEN');
    expect(ids((await history(k.M())).rows)).toHaveLength(3);
  });

  it('açık kasa yoksa süren iş gününün kapananları gelir', async () => {
    const sessions = (await k.db.query(`UPDATE pos_drawer_sessions SET closed_at = now() WHERE branch_id = $1 AND closed_at IS NULL RETURNING id`, [k.A.branchId])).rows.map((r) => r.id);
    const before = (await k.db.query(`SELECT closed_at FROM pos_tickets WHERE id = $1`, [old.id])).rows[0].closed_at;
    try {
      await k.db.query(`UPDATE pos_tickets SET closed_at = now() - interval '3 days' WHERE id = $1`, [old.id]);
      expect(ids((await history()).rows)).toEqual(ids([paid, voided]));
    } finally {
      await k.db.query(`UPDATE pos_tickets SET closed_at = $2 WHERE id = $1`, [old.id, before]);
      await k.db.query(`UPDATE pos_drawer_sessions SET closed_at = NULL WHERE id = ANY($1::uuid[])`, [sessions]);
    }
  });

  it('kapanan adisyon izni kapalıysa geçmiş boştur; açık adisyon ve ödeme alma sürer', async () => {
    await deny('POS_VIEW_CLOSED_TICKETS');
    expect(await can()).toMatchObject({ viewClosedTickets: false });
    expect(await history()).toMatchObject({ total: 0, rows: [], summary: { paidCount: 0, total: 0 } });
    expect(await recent()).toEqual([]);
    expect((await k.W().get('/pos/tickets/count').query({ view: 'RECENT' }).expect(200)).body).toEqual({ count: 0 });
    expect((await k.W().get(`/pos/receipts/${paid.id}`).expect(403)).body.code).toBe('POS_TICKET_CLOSED_HIDDEN');
    expect((await k.W().get('/pos/tickets').query({ view: 'OPEN' }).expect(200)).body.map((t: any) => t.id)).toEqual([live.id]);
    const done = (await k.kit.cmd(k.W(), live, { type: 'PAY', paymentMethodId: k.methods.cash.id })).ticket;
    expect(done.status).toBe('PAID');
    // Ödemesini alan kasa, sonucu görmek için adisyonu kimliğiyle okumayı sürdürür.
    await k.W().get(`/pos/tickets/${live.id}`).expect(200);
  });

  it('izinler geri verilince geçmiş yeniden gelir', async () => {
    await allow('POS_VIEW_PAST_TICKETS');
    await allow('POS_VIEW_CLOSED_TICKETS');
    expect(ids((await history()).rows)).toEqual(ids([old, paid, voided, live]));
  });
});
