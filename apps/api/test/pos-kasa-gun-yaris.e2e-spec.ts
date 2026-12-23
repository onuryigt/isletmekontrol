import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { testEnv } from './helpers';
import { Till, tillKit } from './pos-kasa-gun-kit';

jest.setTimeout(180000);

describe('Kasa ve gün yarışları', () => {
  let k: Till, gate: Client;
  beforeAll(async () => {
    k = await tillKit('Yarışan kasa');
    gate = new Client({ connectionString: testEnv().ownerUrl });
    await gate.connect();
  });
  afterAll(async () => { await gate?.end(); await k?.close(); });

  /** İstekler şubenin kasa kilidinde birikir, kilit bırakılınca birlikte yürür. */
  const together = async <T>(...jobs: (() => Promise<T>)[]) => {
    await gate.query('BEGIN');
    await gate.query(`SELECT pg_advisory_xact_lock(hashtextextended('pos-kasa:' || $1, 0))`, [k.A.branchId]);
    const running = jobs.map(job => job().then(value => value, error => { throw error; }));
    const settled = Promise.all(running);
    settled.catch(() => {});
    // Biri kilidi, öteki onun tuttuğu adisyonu bekleyebilir: bekleyen işlem sayılır.
    const until = Date.now() + 2000;
    while (Date.now() < until) {
      const { rows } = await gate.query(`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`);
      if (rows[0].n >= jobs.length) break;
      await new Promise(r => setTimeout(r, 15));
    }
    await gate.query('COMMIT');
    return settled;
  };
  const send = (path: string, body: object) => () => k.M().post(path).send(body).then(r => ({ status: r.status, body: r.body }));
  const command = (t: { id: string; version: number }, body: object) => send(`/pos/tickets/${t.id}/commands`, { clientOpId: randomUUID(), version: t.version, ...body });
  const closing = (sessionId: string, extra: object = {}) => send(`/pos/drawers/${k.drawerId}/close`, { sessionId, cash: 0, banks: [], mobile: 0, carryOver: 0, reason: 'Yarış', endDay: false, ...extra });
  const codes = (list: { status: number; body: any }[]) => list.map(r => r.body.code ?? r.status).sort();

  it('aynı anda iki açılıştan ve iki sayımdan yalnız biri geçer', async () => {
    const path = `/pos/drawers/${k.drawerId}/open`;
    const opens = await together(send(path, { opening: 0 }), send(path, { opening: 0 }));
    expect(codes(opens)).toEqual([200, 'ALREADY_OPEN']);
    const { id } = opens.find(r => r.status === 200)!.body;
    const counts = await together(closing(id), closing(id));
    await k.login();
    expect(counts.map(r => r.status).sort()).not.toContain(500);
    expect(counts.filter(r => r.status === 200)).toHaveLength(1);
  });

  it('sayımla yarışan nakit ödeme ya o sayıma girer ya da reddedilir', async () => {
    const seen = new Set<string>();
    for (let i = 0; i < 6; i++) {
      const { id } = await k.open(0);
      const t = await k.k.ticketWith(k.M(), [[k.items.cay, 1]]);
      const jobs = [command(t, { type: 'PAY', paymentMethodId: k.methods.cash.id }), closing(id)];
      const list = await together(...(i % 2 ? jobs : jobs.reverse()));
      await k.login();
      const [pay, end] = i % 2 ? list : [list[1], list[0]];
      expect(end.status).toBe(200);
      const [row] = await k.rows('SELECT y.drawer_session_id FROM pos_ticket_payments y JOIN pos_tickets t ON t.id = y.ticket_id WHERE t.branch_id = $1 AND t.id = $2', [t.id]);
      if (pay.status === 200) {
        expect(row.drawer_session_id).toBe(id);
        expect(end.body.system.cash).toBe(2000);
        seen.add('girdi');
      } else {
        expect(pay.body.code).toBe('DRAWER_REQUIRED');
        expect(row).toBeUndefined();
        expect(end.body.system.cash).toBe(0);
        seen.add('kaldı');
        await k.db.query(`UPDATE pos_tickets SET status = 'CANCELLED', closed_at = now() WHERE id = $1`, [t.id]);
      }
    }
    expect(seen.size).toBeGreaterThan(0);
  });

  it('sayımla yarışan ödeme silme karşılıklı beklemez; açılışa yazılmamış ödemede de', async () => {
    for (let i = 0; i < 6; i++) {
      const { id } = await k.open(0);
      let t = await k.k.ticketWith(k.M(), [[k.items.cay, 1]]);
      t = await k.pay(t, k.methods.cash, { mode: 'AMOUNT', amount: 500 });
      // Yayından önce alınmış ödeme açılışını sayım sırasında öğrenir.
      if (i % 2) await k.db.query('UPDATE pos_ticket_payments SET drawer_session_id = NULL, drawer_id = NULL WHERE ticket_id = $1', [t.id]);
      const [end, gone] = await together(closing(id), command(t, { type: 'PAYMENT_VOID', paymentId: t.payments[0].id, reason: 'Yanlış yöntem' }));
      await k.login();
      expect(end.status).toBe(200);
      expect(end.body.system.cash).toBe(gone.status === 200 ? 0 : 500);
      if (gone.status !== 200) expect(gone.body.code).toBe('TILL_CLOSED');
      await k.db.query(`UPDATE pos_tickets SET status = 'CANCELLED', closed_at = now() WHERE id = $1`, [t.id]);
    }
  });

  it('gün sonuyla yarışan açılış: ikisinden biri geçer', async () => {
    const path = `/pos/drawers/${k.drawerId}/open`;
    const [end, opened] = await together(send('/pos/day-end/finish', {}), send(path, { opening: 0 }));
    if (end.status === 200) expect(opened.body.code).toBe('DAY_CLOSED');
    else {
      expect(end.body.code).toBe('TILLS_OPEN');
      expect(opened.status).toBe(200);
      await k.count(opened.body.id, { endDay: false });
    }
    const days = await k.rows('SELECT id FROM pos_drawer_days WHERE branch_id = $1');
    expect(days).toHaveLength(end.status === 200 ? 1 : 0);
  });

  it('gün iki istekle bir kez kapanır, kapanışla yarışan satış kapanan güne yazılmaz', async () => {
    await k.db.query('DELETE FROM pos_drawer_days WHERE branch_id = $1', [k.A.branchId]);
    await k.db.query('DELETE FROM cash_closings WHERE branch_id = $1', [k.A.branchId]);
    await k.db.query('DELETE FROM pos_day_closes WHERE branch_id = $1', [k.A.branchId]);
    // Önceki deneme günü kapattıysa sayımlar yeniden gün bekler.
    await k.db.query(`UPDATE pos_drawer_sessions SET snapshot = snapshot - 'dayCloseId' WHERE branch_id = $1`, [k.A.branchId]);
    await k.login();
    const finish = send('/pos/day-end/finish', {});
    const sale = await together(finish, finish, send('/pos/tickets', { clientOpId: randomUUID() }));
    const [a, b, ticket] = sale;
    // Açılan adisyon önce yazıldıysa gün bekler, sonra geldiyse adisyon açılmaz.
    if (ticket.status === 200) {
      expect(codes([a, b])).toEqual(['OPEN_TICKETS', 'OPEN_TICKETS']);
      await k.db.query(`UPDATE pos_tickets SET status = 'CANCELLED', closed_at = now() WHERE branch_id = $1 AND status = 'OPEN'`, [k.A.branchId]);
      const ends = await together(finish, finish);
      expect(ends.filter(r => r.status === 200)).toHaveLength(1);
    } else {
      // Gün bitince cihazın girişi de biter: geç kalan istek ikisinden birini görür.
      const late = ['DAY_CLOSED', 'POS_SESSION_REQUIRED'];
      expect(late).toContain(ticket.body.code);
      expect([a, b].filter(r => r.status === 200)).toHaveLength(1);
      expect(late).toContain([a, b].find(r => r.status !== 200)!.body.code);
    }
    // Yeniden giriş yapılınca gün kuralı yine satışı ve ikinci gün sonunu durdurur.
    await k.login();
    expect((await send('/pos/tickets', { clientOpId: randomUUID() })()).body.code).toBe('DAY_CLOSED');
    expect((await send('/pos/day-end/finish', {})()).body.code).toBe('DAY_CLOSED');
    for (const table of ['pos_drawer_days', 'cash_closings', 'pos_day_closes']) expect(await k.rows(`SELECT 1 FROM ${table} WHERE branch_id = $1`)).toHaveLength(1);
  });
});
