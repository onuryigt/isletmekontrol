/** Kasa ile günün ayrıldığı testlerin ortak adımları. */
import { randomUUID } from 'node:crypto';
import { Pos5, pos5Setup } from './pos5-kit';

export type Till = Awaited<ReturnType<typeof tillKit>>;
export async function tillKit(name: string, modules: string[] = [], connections?: number) {
  const k: Pos5 = await pos5Setup(name, modules, false, connections);
  const { kit, A, db, methods, items } = k;
  const staff = { M: k.M(), W: k.W() };
  /** Kasa kapanınca cihazın oturumu biter; testler yeniden giriş yapar. */
  const login = async () => {
    staff.M = kit.terminal(k.deviceToken, await kit.login(k.deviceToken, k.manager.membershipId, '8642'));
    staff.W = kit.terminal(k.deviceToken, await kit.login(k.deviceToken, k.cashier.membershipId, '1357'));
  };
  const M = () => staff.M, W = () => staff.W;
  const state = async () => (await M().get('/pos/day-end').expect(200)).body;
  const { id: drawerId } = await state();
  const open = async (opening = 0, status = 200) => (await M().post(`/pos/drawers/${drawerId}/open`).send({ opening }).expect(status)).body;
  const pay = async (t: any, method: { id: string }, extra: object = {}, status = 200) => {
    const body = await kit.cmd(M(), t, { type: 'PAY', paymentMethodId: method.id, ...extra }, status);
    return status === 200 ? body.ticket : body;
  };
  const sell = async (item: string, method = methods.cash, extra: object = {}) => pay(await k.ticketWith(M(), [[item, 1]]), method, extra);
  const count = async (sessionId: string, body: object, status = 200) => {
    const res = await M().post(`/pos/drawers/${drawerId}/close`).send({ sessionId, cash: 0, banks: [], mobile: 0, carryOver: 0, ...body });
    if (res.status !== status) throw new Error(`Beklenen ${status}, gelen ${res.status}: ${JSON.stringify(res.body)}`);
    if (status === 200) await login();
    return res.body;
  };
  const finish = async (body: object = {}, status = 200) => {
    const res = await M().post('/pos/day-end/finish').send(body);
    if (res.status !== status) throw new Error(`Beklenen ${status}, gelen ${res.status}: ${JSON.stringify(res.body)}`);
    // Bugünün günü bitince girişler de biter; unutulan gün bitince sürer.
    if (status === 200 && !('businessDate' in body)) await login();
    return res.body;
  };
  const rows = async (sql: string, extra: unknown[] = []) => (await db.query(sql, [A.branchId, ...extra])).rows;
  const payment = async (ticketId: string) => (await db.query('SELECT * FROM pos_ticket_payments WHERE ticket_id = $1 ORDER BY created_at DESC LIMIT 1', [ticketId])).rows[0];
  const panelPay = async (item = items.cay, method = methods.card) => {
    const t = await k.ticketWith(M(), [[item, 1]]);
    await kit.api(A).post(`/pos-admin/tickets/${t.id}/payments`).send({ paymentMethodId: method.id }).expect(r => { if (r.status >= 300) throw new Error(JSON.stringify(r.body)); });
    return t;
  };
  /** Kuyruktan gelen satış: cihaz saatiyle `at` anında alınmış nakit. */
  const offlineSale = async (item: string, amount: number, at: Date) => {
    const id = randomUUID(), clientAt = at.toISOString();
    const command = (version: number, body: object) => ({ kind: 'COMMAND', ticketId: id, body: { clientOpId: randomUUID(), version, offline: true, clientAt, ...body } });
    const res = await M().post('/pos/replay').send({ ops: [{ kind: 'OPEN', body: { clientOpId: randomUUID(), id, offline: true, clientAt, tempNumber: 1 } },
      command(1, { type: 'ADD_ITEM', menuItemId: item }), command(2, { type: 'PAY', paymentMethodId: methods.cash.id, mode: 'AMOUNT', amount, tendered: amount, expectedRemaining: amount })] }).expect(200);
    return { id, results: res.body.results as any[] };
  };
  /** Şubenin bütün kayıtlarını bir gün geriye alır: dün unutulan kasa. */
  const dayBack = async () => {
    const back = (table: string, columns: string[], where = 'branch_id = $1') =>
      db.query(`UPDATE ${table} SET ${columns.map(c => `${c} = ${c} - interval '1 day'`).join(', ')} WHERE ${where}`, [A.branchId]);
    // Değişmez kayıtların tarihi yalnız testte, tetikleyiciler kapalıyken geri alınır.
    await db.query('SET session_replication_role = replica');
    await back('pos_drawer_sessions', ['business_date', 'opened_at', 'closed_at']);
    await back('pos_drawer_days', ['business_date', 'closed_at']);
    await back('pos_ticket_payments', ['created_at', 'settled_at'], 'ticket_id IN (SELECT id FROM pos_tickets WHERE branch_id = $1)');
    await back('pos_tickets', ['opened_at', 'closed_at', 'business_date']);
    await back('pos_refunds', ['created_at']);
    await back('pos_account_entries', ['created_at', 'business_date']);
    await back('sales', ['sold_at', 'business_date']);
    await back('expenses', ['business_date']);
    await back('cash_closings', ['business_date']);
    await back('pos_day_closes', ['business_date']);
    await back('pos_cash_movements', ['created_at']);
    await db.query('SET session_replication_role = DEFAULT');
  };
  return { ...k, k, M, W, login, state, drawerId, open, pay, sell, count, finish, rows, payment, panelPay, offlineSale, dayBack };
}
