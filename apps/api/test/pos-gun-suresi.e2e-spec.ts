/**
 * Gün sonunun açık adisyon süresi ve onaylanan çevrimdışı kuyruk listesi
 * (docs/pos-8.md "Açık adisyonun devri", "Görülen kuyruk"). Süre sonraki iş
 * gününün sonudur: dünün günü bekler, evvelsi günün günü adisyonu devreder.
 */
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { addDays } from '../src/common/clock';
import { testEnv } from './helpers';
import { istDay } from './pos5-kit';
import { Till, tillKit } from './pos-kasa-gun-kit';

jest.setTimeout(240000);

const TABLES = ['cash_closings', 'pos_day_closes', 'pos_drawer_days', 'pos_cash_movements', 'pos_print_jobs'];
/** Gün sonunun yazdığı her tablo; reddedilen istekten sonra aynı kalmalıdır. */
const written = async (k: Till) => [
  ...await Promise.all(TABLES.map(async t => (await k.rows(`SELECT id FROM ${t} WHERE branch_id = $1 ORDER BY id`)).map(r => r.id))),
  await k.rows('SELECT id, closed_at, covers_until, counted, carry_over, snapshot FROM pos_drawer_sessions WHERE branch_id = $1 ORDER BY id'),
];
const refused = async (k: Till, run: () => Promise<any>) => {
  const before = await written(k);
  const body = await run();
  expect(await written(k)).toEqual(before);
  return body;
};
const ticketStatus = async (k: Till, id: string) => (await k.db.query('SELECT status FROM pos_tickets WHERE id = $1', [id])).rows[0].status;
const form = async (k: Till, businessDate: string) => (await k.kit.api(k.A).get('/finance/closings/form').query({ branchId: k.A.branchId, businessDate }).expect(200)).body.closing;

describe('Günün süresi dolunca açık adisyon devredilir', () => {
  let k: Till, open: any;
  const yesterday = addDays(istDay(), -1), older = addDays(istDay(), -2);
  beforeAll(async () => { k = await tillKit('Süresi dolan gün', ['FINANCE']); });
  afterAll(async () => k?.close());

  it('süre dolmadan açık adisyon engeldir; kasanın ne zaman sayıldığı süreyi kısaltmaz', async () => {
    const { id } = await k.open(1000);
    await k.sell(k.items.kebap);
    open = await k.pay(await k.k.ticketWith(k.M(), [[k.items.cay, 1]]), k.methods.cash, { mode: 'AMOUNT', amount: 500 });
    await k.dayBack();
    // Kasa bugün sayıldı: para aralığı sayım anında biter, günün süresi bugünün sonudur.
    const counted = await k.count(id, { cash: 31500, endDay: false });
    expect(counted).toMatchObject({ dayEnded: false, totalDiff: 0 });
    expect(counted).not.toHaveProperty('carriedTickets');
    const [till] = await k.rows('SELECT covers_until < now() AS over FROM pos_drawer_sessions WHERE branch_id = $1');
    expect(till.over).toBe(true);
    expect(await k.state()).toMatchObject({ unfinishedDays: [yesterday], carryOpenTicketDays: [], carriesOpenTickets: false });
    const body = await refused(k, () => k.finish({ businessDate: yesterday }, 409));
    expect(body).toMatchObject({ code: 'OPEN_TICKETS' });
    expect(body).not.toHaveProperty('carriedTickets');
  });

  it('süre dolunca liste günü gösterir, açık adisyon olmasa da; öteki engeller kalır', async () => {
    await k.dayBack();
    expect(await k.state()).toMatchObject({ unfinishedDays: [older], carryOpenTicketDays: [older], carriesOpenTickets: false });
    await k.db.query(`UPDATE pos_tickets SET status = 'CANCELLED' WHERE id = $1`, [open.id]);
    expect(await k.state()).toMatchObject({ carryOpenTicketDays: [older] });
    await k.db.query('SET session_replication_role = replica');
    await k.db.query(`UPDATE pos_tickets SET status = 'OPEN' WHERE id = $1`, [open.id]);
    await k.db.query('SET session_replication_role = DEFAULT');

    // Ekran listeyi okuduktan sonra sonucu belirsiz kalan ödeme: karar kayıt anında yeniden verilir.
    const pending = randomUUID();
    await k.db.query(`INSERT INTO pos_ticket_payments(id, account_id, ticket_id, kind, name, amount, taken_by_name, status, source)
      VALUES ($1, $2, $3, 'CARD', 'Kart', 100, 'Mine Müdür', 'PENDING', 'DEVICE')`, [pending, k.A.accountId, open.id]);
    expect((await refused(k, () => k.finish({ businessDate: older }, 409))).code).toBe('PENDING_PAYMENTS');
    await k.db.query('DELETE FROM pos_ticket_payments WHERE id = $1', [pending]);

    // O günün başka bir açılışı hâlâ açık: iki kasalı gün biri sayılmadan bitmez.
    const [{ id }] = await k.rows(`INSERT INTO pos_drawer_sessions(id, account_id, branch_id, drawer_id, terminal_id, business_date, cashier_id, cashier, opened_by, opening, opened_at)
      SELECT gen_random_uuid(), account_id, branch_id, drawer_id, terminal_id, business_date, cashier_id, 'Ayşe', 'Ayşe', 0, opened_at + interval '1 minute' FROM pos_drawer_sessions WHERE branch_id = $1 RETURNING id`);
    expect(await k.state()).toMatchObject({ session: { id }, finishBlock: 'TILLS_OPEN', carriesOpenTickets: true, unfinishedDays: [], carryOpenTicketDays: [] });
    expect((await refused(k, () => k.finish({ businessDate: older }, 409))).code).toBe('TILLS_OPEN');
    await k.db.query('DELETE FROM pos_drawer_sessions WHERE id = $1', [id]);
  });

  it('gün biter, adisyon açık kalır ve ödenen kısmı günler arası tahsilattır', async () => {
    const end = await k.finish({ businessDate: older });
    expect(end).toMatchObject({ dayEnded: true, carriedTickets: 1, totalDiff: 0, dayDifference: 0, z: { total: 30000 } });
    expect(await ticketStatus(k, open.id)).toBe('OPEN');
    expect(await k.state()).toMatchObject({ unfinishedDays: [], carryOpenTicketDays: [] });
    const c = await form(k, older);
    expect(c).toMatchObject({ totalDiff: 0, carriedCollections: { total: 500, open: 500 } });
    expect(c.declaredTotal).toBe(c.system.total + c.carriedCollections.total + c.totalDiff);
    const [z] = await k.rows(`SELECT detail FROM pos_cash_movements WHERE branch_id = $1 AND kind = 'Z'`);
    expect(z.detail.carriedTickets).toEqual([open.id]);

    // Adisyon bugün kapanır, bugünün günü onu ve dünden devreden tahsilatı birlikte sayar.
    const { id } = await k.open(0);
    open = await k.pay(open, k.methods.cash);
    expect(open.status).toBe('PAID');
    expect(await k.count(id, { cash: 1500, endDay: true })).toMatchObject({ dayEnded: true, carriedTickets: 0, totalDiff: 0, dayDifference: 0, z: { total: 2000 } });
    const today = await form(k, istDay());
    expect(today).toMatchObject({ totalDiff: 0, carriedCollections: { total: -500, earlier: 500 } });
    expect(today.declaredTotal).toBe(today.system.total + today.carriedCollections.total + today.totalDiff);
  });
});

describe('Sayım ve gün sonu tek istekte', () => {
  let k: Till;
  beforeAll(async () => { k = await tillKit('Tek adımda devir'); });
  afterAll(async () => k?.close());

  it('kasanın süresi dolmadan açık adisyon durdurur, dolunca devredilir', async () => {
    const { id } = await k.open(0);
    const t = await k.k.ticketWith(k.M(), [[k.items.cay, 1]]);
    await k.dayBack();
    expect(await k.state()).toMatchObject({ carriesOpenTickets: false, session: { id, overdue: true } });
    expect((await refused(k, () => k.count(id, { endDay: true }, 409))).code).toBe('OPEN_TICKETS');
    await k.dayBack();
    expect(await k.state()).toMatchObject({ carriesOpenTickets: true });
    expect(await k.count(id, { endDay: true })).toMatchObject({ dayEnded: true, carriedTickets: 1 });
    expect(await ticketStatus(k, t.id)).toBe('OPEN');
  });
});

describe('Onaylanan kuyruk listesi', () => {
  let k: Till, terminalId: string;
  beforeAll(async () => {
    k = await tillKit('Kuyruklu gün');
    [{ id: terminalId }] = await k.rows('SELECT id FROM pos_terminals WHERE branch_id = $1');
  });
  afterAll(async () => k?.close());
  const report = (payments: number, paymentTotal: number) => k.M().post('/pos/terminal/queue-status').send({ pending: payments, payments, paymentTotal, oldestAt: payments ? new Date().toISOString() : null }).expect(200);
  const seen = (payments: number, amount: number, id = terminalId) => ({ terminalId: id, payments, amount });
  const queues = [{ terminalId: expect.any(String), name: expect.any(String), payments: 2, amount: 5000 }];

  it('kasa sayımı görülmemiş cihazda ve değişen sayı ya da tutarda durur, hiçbir şey yazılmaz', async () => {
    const { id } = await k.open(0);
    await report(2, 5000);
    const input = { endDay: false, offlineQueueAck: true };
    for (const list of [[], [seen(1, 5000)], [seen(2, 4000)], [seen(2, 5000, randomUUID())]]) {
      expect(await refused(k, () => k.count(id, { ...input, offlineQueueSeen: list }, 409))).toMatchObject({ code: 'POS_OFFLINE_QUEUE_CHANGED', message: expect.stringContaining('değişti'), queues });
    }
    expect((await k.count(id, { ...input, endDay: true, offlineQueueSeen: [] }, 409)).code).toBe('POS_OFFLINE_QUEUE_CHANGED');
    // Liste tutsa da onay ayrıca istenir; bilinmeyen alan reddedilir.
    expect((await k.count(id, { endDay: false, offlineQueueSeen: [seen(2, 5000)] }, 409)).code).toBe('POS_OFFLINE_QUEUE');
    await k.count(id, { ...input, offlineQueueSeen: [{ ...seen(2, 5000), name: 'Kasa' }] }, 400);
    // Kuyruğu bu arada boşalan cihaz engel olmaz.
    await k.count(id, { ...input, offlineQueueSeen: [seen(2, 5000), seen(3, 100, randomUUID())] });
  });

  it('gün sonunda da aynıdır; kuyruk boşaldıysa eski liste geçer', async () => {
    expect(await refused(k, () => k.finish({ offlineQueueAck: true, offlineQueueSeen: [seen(2, 4999)] }, 409))).toMatchObject({ code: 'POS_OFFLINE_QUEUE_CHANGED', queues });
    expect((await refused(k, () => k.finish({}, 409))).code).toBe('POS_OFFLINE_QUEUE');
    await report(0, 0);
    expect(await k.finish({ offlineQueueSeen: [seen(2, 5000)] })).toMatchObject({ dayEnded: true });
  });
});

describe('Gün sonu yarışları', () => {
  let k: Till, gate: Client;
  const older = addDays(istDay(), -2);
  beforeAll(async () => {
    k = await tillKit('Yarışan gün');
    gate = new Client({ connectionString: testEnv().ownerUrl });
    await gate.connect();
  });
  afterAll(async () => { await gate?.end(); await k?.close(); });
  const send = (path: string, body: object) => () => k.M().post(path).send(body).then(r => ({ status: r.status, body: r.body }));
  const finish = (extra: object = {}) => send('/pos/day-end/finish', { businessDate: older, ...extra });
  /** İstekler şubenin kasa kilidinde beklerken `change` işlenir; kilit bırakılınca karar yeni duruma göre verilir. */
  const waiting = async <T>(change: () => Promise<unknown>, ...jobs: (() => Promise<T>)[]) => {
    await gate.query('BEGIN');
    await gate.query(`SELECT pg_advisory_xact_lock(hashtextextended('pos-kasa:' || $1, 0))`, [k.A.branchId]);
    const settled = Promise.all(jobs.map(job => job()));
    settled.catch(() => {});
    try {
      const until = Date.now() + 8000;
      for (;;) {
        const { rows } = await k.db.query(`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`);
        if (rows[0].n >= jobs.length) break;
        if (Date.now() > until) throw new Error('İstekler kilide ulaşmadı.');
        await new Promise(r => setTimeout(r, 15));
      }
      await change();
    } finally { await gate.query('COMMIT'); }
    return settled;
  };
  const nothing = async () => {};
  /** Evvelsi günden kalan, sayılmış ama bitmemiş gün ve açık adisyonu. */
  const leftover = async () => {
    for (const t of ['pos_drawer_days', 'cash_closings', 'pos_day_closes']) await k.db.query(`DELETE FROM ${t} WHERE branch_id = $1`, [k.A.branchId]);
    await k.db.query('SET session_replication_role = replica');
    await k.db.query(`UPDATE pos_tickets SET status = 'CANCELLED', closed_at = now() WHERE branch_id = $1 AND status = 'OPEN'`, [k.A.branchId]);
    await k.db.query('DELETE FROM pos_cash_movements WHERE branch_id = $1', [k.A.branchId]);
    await k.db.query('DELETE FROM pos_drawer_sessions WHERE branch_id = $1', [k.A.branchId]);
    await k.db.query('SET session_replication_role = DEFAULT');
    await k.login();
    const { id } = await k.open(0);
    const t = await k.k.ticketWith(k.M(), [[k.items.cay, 1]]);
    await k.dayBack(); await k.dayBack();
    await k.count(id, { endDay: false });
    return t;
  };

  it('iki kişi aynı anda bitirir: biri geçer, öteki kapanmış günü görür', async () => {
    const t = await leftover();
    const ends = await waiting(nothing, finish(), finish());
    expect(ends.map(r => r.body.code ?? r.status).sort()).toEqual([200, 'DAY_CLOSED']);
    expect(ends.find(r => r.status === 200)!.body.carriedTickets).toBe(1);
    for (const table of ['pos_drawer_days', 'cash_closings', 'pos_day_closes']) expect(await k.rows(`SELECT 1 FROM ${table} WHERE branch_id = $1`)).toHaveLength(1);
    expect(await ticketStatus(k, t.id)).toBe('OPEN');
  });

  it('bitirme sürerken açılan adisyon ve başka günün kasası kaybolmaz, eski güne karışmaz', async () => {
    const t = await leftover();
    const [end, till, ticket] = await waiting(nothing, finish(), send(`/pos/drawers/${k.drawerId}/open`, { opening: 0 }), send('/pos/tickets', { clientOpId: randomUUID() }));
    expect([end.status, till.status, ticket.status]).toEqual([200, 200, 200]);
    expect(end.body).toMatchObject({ carriedTickets: 1, tills: [{ opening: 0 }] });
    expect(end.body.tills).toHaveLength(1);
    expect(await k.rows('SELECT business_date::text AS day FROM pos_drawer_sessions WHERE branch_id = $1 AND closed_at IS NULL')).toEqual([{ day: istDay() }]);
    expect(await ticketStatus(k, ticket.body.ticket?.id ?? ticket.body.id)).toBe('OPEN');
    expect(await ticketStatus(k, t.id)).toBe('OPEN');
  });

  it('bitirme beklerken o güne başka kasa ya da kesinleşmemiş ödeme gelirse hiçbir şey yazılmaz', async () => {
    const t = await leftover();
    const other = async () => {
      await k.rows(`INSERT INTO pos_drawer_sessions(id, account_id, branch_id, drawer_id, terminal_id, business_date, cashier_id, cashier, opened_by, opening, opened_at)
        SELECT gen_random_uuid(), account_id, branch_id, drawer_id, terminal_id, business_date, cashier_id, 'Ayşe', 'Ayşe', 0, opened_at + interval '1 minute' FROM pos_drawer_sessions WHERE branch_id = $1`);
    };
    const [end] = await waiting(other, finish());
    expect(end).toMatchObject({ status: 409, body: { code: 'TILLS_OPEN' } });
    await k.db.query('DELETE FROM pos_drawer_sessions WHERE branch_id = $1 AND closed_at IS NULL', [k.A.branchId]);
    const pending = () => k.db.query(`INSERT INTO pos_ticket_payments(id, account_id, ticket_id, kind, name, amount, taken_by_name, status, source)
      VALUES (gen_random_uuid(), $1, $2, 'CARD', 'Kart', 100, 'Mine Müdür', 'PENDING', 'DEVICE')`, [k.A.accountId, t.id]);
    // Bekleyen istek kilidin arkasında; ödeme satırı kapıyı beklemesin diye tetikleyicisiz yazılır.
    const [late] = await waiting(async () => { await k.db.query('SET session_replication_role = replica'); await pending(); await k.db.query('SET session_replication_role = DEFAULT'); }, finish());
    expect(late).toMatchObject({ status: 409, body: { code: 'PENDING_PAYMENTS' } });
    await k.db.query(`DELETE FROM pos_ticket_payments WHERE ticket_id = $1`, [t.id]);
    for (const table of ['pos_drawer_days', 'cash_closings', 'pos_day_closes']) expect(await k.rows(`SELECT 1 FROM ${table} WHERE branch_id = $1`)).toEqual([]);
    expect((await finish()()).status).toBe(200);
  });

  it('onaylanan kuyruk bitirme beklerken değişirse gün bitmez, güncel liste döner', async () => {
    await leftover();
    const [{ id: terminalId }] = await k.rows('SELECT id FROM pos_terminals WHERE branch_id = $1');
    const queue = (payments: number, amount: number) => k.db.query('UPDATE pos_terminals SET queue_payments = $2, queue_payment_total = $3 WHERE branch_id = $1', [k.A.branchId, payments, amount]);
    await queue(1, 1000);
    const ack = { offlineQueueAck: true, offlineQueueSeen: [{ terminalId, payments: 1, amount: 1000 }] };
    const [end] = await waiting(() => queue(2, 3000), finish(ack));
    expect(end).toMatchObject({ status: 409, body: { code: 'POS_OFFLINE_QUEUE_CHANGED', queues: [{ terminalId, payments: 2, amount: 3000 }] } });
    expect(await k.rows('SELECT 1 FROM pos_drawer_days WHERE branch_id = $1')).toEqual([]);
    const [done] = await waiting(() => queue(0, 0), finish({ offlineQueueAck: true, offlineQueueSeen: end.body.queues.map(({ terminalId: t, payments, amount }: any) => ({ terminalId: t, payments, amount })) }));
    expect(done.status).toBe(200);
  });

  it('devredilecek adisyon bitirme sırasında ödenirse para ve satış tek güne yazılır', async () => {
    const t = await leftover();
    await k.open(0);
    const [end, pay] = await waiting(nothing, finish(), send(`/pos/tickets/${t.id}/commands`, { clientOpId: randomUUID(), version: t.version, type: 'PAY', paymentMethodId: k.methods.cash.id }));
    expect([end.status, pay.status]).toEqual([200, 200]);
    expect(end.body.z.total).toBe(0);
    expect([0, 1]).toContain(end.body.carriedTickets);
    const sales = await k.rows('SELECT business_date::text AS day, total FROM sales WHERE branch_id = $1 AND status = \'COMPLETED\'');
    expect(sales).toEqual([{ day: istDay(), total: 2000 }]);
    const [row] = await k.rows('SELECT s.business_date::text AS day FROM pos_ticket_payments y JOIN pos_tickets t ON t.id = y.ticket_id JOIN pos_drawer_sessions s ON s.id = y.drawer_session_id WHERE t.branch_id = $1');
    expect(row.day).toBe(istDay());
  });
});
