/**
 * Süresi dolan kasada kurye nakdi: ikinci bakış. Eşzamanlı istekler, kart ve
 * çevrimiçi ödeme, iade, ödeme düzeltmesi, yetki ve tekrar gelen istekler.
 * Kasa `pos-kurye-gun-sonu.e2e-spec.ts` içindeki gibi üç gün geriye taşınır.
 */
import { randomUUID } from 'node:crypto';

import type { INestApplication } from '@nestjs/common';
import { Client } from 'pg';

import { defaults } from '../src/pos/delivery/settings';
import { createTestApp, testEnv } from './helpers';
import { DeliveryKit, deliveryKit } from './pos-delivery-kit';

jest.setTimeout(240000);

const DAY = 24 * 3600_000;
type Terminal = DeliveryKit['t'];

describe('süresi dolan kasada kurye nakdi, zor durumlar', () => {
  let app: INestApplication;
  let db: Client;
  let a: DeliveryKit;
  let second: string;
  let where: { customerId: string; addressId: string };
  const root = '/pos/terminal/delivery';
  const day = (ago = 0) => new Date(Date.now() + 3 * 3600_000 - ago * DAY).toISOString().slice(0, 10);

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
  });
  afterAll(async () => { await db?.end(); await app?.close(); });

  beforeEach(async () => {
    a = await deliveryKit(app, 'Kurye günü');
    // Kesim saati 00.00: testin günü İstanbul takvim günüdür.
    await db.query(`UPDATE branches SET timezone='Europe/Istanbul', day_cutoff_hour=0 WHERE id=$1`, [a.branchId]);
    const other = await a.kit.invite('Şube Müdürü', [{ branchId: a.branchId }], 'İkinci Kurye');
    second = other.membershipId;
    await a.save('/settings', { ...defaults.branch, assign: true, couriers: [a.membershipId, second] });
    where = await a.address();
  });

  const login = async (deviceToken = a.terminal.deviceToken) => a.kit.terminal(deviceToken, await a.kit.login(deviceToken, a.membershipId, '8642'));
  const act = (id: string, action: string, extra: object = {}, status = 201, t: Terminal = a.t) => t.post(`${root}/orders/${id}`).send({ action, ...extra }).expect(status);
  const open = async (membershipId: string) => (await a.post('/shift/open', { membershipId })).body.id as string;
  const close = (membershipId: string, status = 201, t: Terminal = a.t) => t.post(root + '/shift/close').send({ membershipId }).expect(status);
  const road = async (shiftId: string, extra: object = {}) => {
    const { id } = (await a.post('/orders', a.order({ ...where, orderType: 'DELIVERY', ...extra }))).body;
    await act(id, 'approve', { minutes: 15 });
    await act(id, 'prepared');
    await act(id, 'call', { shiftId });
    await act(id, 'handover');
    return id as string;
  };
  /** Kasayı ve o güne ait her kaydı üç gün geriye taşır; kasa artık para almaz. */
  const expire = async () => {
    const back = `- interval '3 days'`;
    await db.query(`UPDATE pos_ticket_payments SET created_at=created_at ${back}, settled_at=settled_at ${back} WHERE ticket_id IN (SELECT id FROM pos_tickets WHERE branch_id=$1)`, [a.branchId]);
    await db.query(`UPDATE sales SET sold_at=sold_at ${back} WHERE branch_id=$1`, [a.branchId]);
    await db.query(`UPDATE pos_tickets SET opened_at=opened_at ${back}, closed_at=closed_at ${back}, business_date=business_date-3 WHERE branch_id=$1`, [a.branchId]);
    await db.query(`UPDATE pos_deliveries SET created_at=created_at ${back}, completed_at=completed_at ${back} WHERE branch_id=$1`, [a.branchId]);
    await db.query(`UPDATE pos_courier_shifts SET created_at=created_at ${back} WHERE branch_id=$1`, [a.branchId]);
    await db.query(`UPDATE pos_drawer_sessions SET business_date=business_date-3, opened_at=opened_at ${back} WHERE branch_id=$1 AND closed_at IS NULL`, [a.branchId]);
  };
  const end = async (t: Terminal, cash: number, status = 200) => {
    const { session } = (await t.get('/pos/day-end').expect(200)).body;
    return (await t.post('/pos/day-end').send({ sessionId: session.id, cash, banks: [], mobile: 0, carryOver: 0 }).expect(r => { if (r.status !== status) throw new Error(`Beklenen ${status}, gelen ${r.status}: ${JSON.stringify(r.body)}`); })).body;
  };
  const start = async (t: Terminal) => {
    const { id } = (await t.get('/pos/day-end').expect(200)).body;
    await t.post(`/pos/drawers/${id}/open`).send({ opening: 0 }).expect(200);
  };
  const courier = async (membershipId: string, t: Terminal = a.t) =>
    (await t.get(root).expect(200)).body.couriers.find((c: any) => c.membershipId === membershipId && !c.closedAt);
  const days = async () => (await db.query(`SELECT business_date::text AS day, sum(total)::int AS total FROM sales WHERE branch_id=$1 AND status='COMPLETED' GROUP BY 1 ORDER BY 1`, [a.branchId])).rows;
  const paid = async () => (await db.query(`SELECT count(*)::int AS n, sum(p.amount)::int AS total FROM pos_ticket_payments p JOIN pos_tickets t ON t.id=p.ticket_id
    WHERE t.branch_id=$1 AND p.status='SUCCESS'`, [a.branchId])).rows[0];
  const shifts = async (membershipId: string) => (await db.query(`SELECT id, cash, closed_at IS NOT NULL AS closed FROM pos_courier_shifts
    WHERE branch_id=$1 AND membership_id=$2 ORDER BY created_at`, [a.branchId, membershipId])).rows;

  const ticketOf = async (id: string) => (await db.query(`SELECT t.id, t.version, t.status, t.business_date::text AS day, d.shift_id AS shift FROM pos_deliveries d JOIN pos_tickets t ON t.id=d.ticket_id WHERE d.id=$1`, [id])).rows[0];
  const statuses = (answers: { status: number }[]) => answers.map(r => r.status).sort();
  /** Kurye vardiyalarındaki nakit, teslim edilen nakit paketlerin toplamıdır; hiçbir paket iki vardiyada değildir. */
  const balanced = async () => {
    const [row] = (await db.query(`SELECT
      (SELECT coalesce(sum(cash),0)::int FROM pos_courier_shifts WHERE branch_id=$1) AS held,
      (SELECT coalesce(sum(p.amount),0)::int FROM pos_ticket_payments p JOIN pos_deliveries d ON d.ticket_id=p.ticket_id
        WHERE d.branch_id=$1 AND d.shift_id IS NOT NULL AND p.kind='CASH' AND p.status='SUCCESS') AS paid,
      (SELECT count(*)::int FROM pos_deliveries d JOIN pos_courier_shifts c ON c.id=d.shift_id
        WHERE d.branch_id=$1 AND d.completed_at IS NULL AND c.closed_at IS NOT NULL) AS stray`, [a.branchId])).rows;
    expect(row).toEqual({ held: row.paid, paid: row.paid, stray: 0 });
    return row.paid as number;
  };

  it('kapıda kart ve çevrimiçi paket taşınınca kurye nakdine girmez, teslim edildiği güne yazılır', async () => {
    const shift = await open(a.membershipId);
    await act(await road(shift), 'deliver');
    const early = await road(shift, { paymentChannel: 'CARD' });
    const card = await road(shift, { paymentChannel: 'CARD' });
    const online = await road(shift, { paymentChannel: 'ONLINE', confirmedOnlineKurus: 10_000 });
    const cash = await road(shift);
    await expire();
    // Kart süresi dolan kasada da teslim edilir; eski güne değil bugüne yazılır.
    await act(early, 'deliver');
    expect(await ticketOf(early)).toMatchObject({ status: 'PAID', day: day() });
    expect((await close(a.membershipId)).body).toMatchObject({ cash: 10_000, movedDeliveries: 3 });
    expect(await end(a.t, 10_000)).toMatchObject({ totalDiff: 0, carriedTickets: 3, system: { cash: 10_000, courier: 10_000 }, z: { total: 10_000 } });
    // Yeni kasa açılmadan kartlı teslim bugüne yazılır, nakit bekler.
    let t = await login();
    await act(card, 'deliver', {}, 201, t);
    expect((await act(cash, 'deliver', {}, 409, t)).body).toMatchObject({ code: 'DRAWER_REQUIRED', reason: 'NOT_OPENED' });
    expect(await ticketOf(cash)).toMatchObject({ status: 'OPEN' });
    await start(t);
    await act(online, 'deliver', {}, 201, t);
    await act(cash, 'deliver', {}, 201, t);
    expect(await courier(a.membershipId, t)).toMatchObject({ active: 0, cash: 10_000 });
    expect(await balanced()).toBe(20_000);
    expect(await days()).toEqual([{ day: day(3), total: 10_000 }, { day: day(), total: 40_000 }]);
    await close(a.membershipId, 201, t);
    const { session } = (await t.get('/pos/day-end').expect(200)).body;
    const z = (await t.post('/pos/day-end').send({ sessionId: session.id, cash: 10_000, banks: [{ name: 'Örnek banka', amount: 20_000 }], mobile: 0, carryOver: 0 }).expect(200)).body;
    expect(z).toMatchObject({ totalDiff: 0, system: { cash: 10_000, card: 20_000, courier: 10_000 }, z: { total: 40_000 }, carriedTickets: 0 });
    expect(await paid()).toEqual({ n: 5, total: 50_000 });
    t = await login();
    expect((await t.get('/pos/day-end').expect(200)).body).toMatchObject({ closed: true });
  });

  it('taşınan pakete adisyon ekranından tahsilat, iade ya da ödeme silme yapılamaz; para bir kez kalır', async () => {
    const shift = await open(a.membershipId);
    await act(await road(shift), 'deliver');
    const id = await road(shift);
    await expire();
    await close(a.membershipId);
    await end(a.t, 10_000);
    const t = await login();
    await start(t);
    const send = async (body: object) => {
      const { id: ticketId, version } = await ticketOf(id);
      return (await t.post(`/pos/tickets/${ticketId}/commands`).send({ clientOpId: randomUUID(), version, ...body })).status;
    };
    const { methods } = (await a.api.get('/pos/payment-methods').query({ businessId: a.businessId }).expect(200)).body;
    const method = methods.find((m: { kind: string }) => m.kind === 'CASH');
    const desk = async (path: string, body: object) => (await a.api.post(`/pos-admin/tickets/${(await ticketOf(id)).id}/payments${path}`).send(body)).status;
    expect(await send({ type: 'PAY', paymentMethodId: method.id, amount: 10_000 })).toBe(409);
    expect(await desk('', { paymentMethodId: method.id })).toBe(409);
    expect(await send({ type: 'CANCEL_TICKET', reason: 'Ürün hatalı' })).toBe(409);
    await act(id, 'deliver', {}, 201, t);
    expect(await send({ type: 'REFUND', reason: 'Ürün hatalı' })).toBe(409);
    expect(await send({ type: 'REOPEN', reason: 'Ürün hatalı' })).toBe(409);
    const [payment] = (await db.query(`SELECT id FROM pos_ticket_payments WHERE ticket_id=$1`, [(await ticketOf(id)).id])).rows;
    expect(await desk(`/${payment.id}/void`, { reason: 'Ürün hatalı' })).toBe(409);
    await close(a.membershipId, 201, t);
    expect(await end(t, 10_000)).toMatchObject({ totalDiff: 0, system: { cash: 10_000, courier: 10_000, refund: 0 } });
    expect(await days()).toEqual([{ day: day(3), total: 10_000 }, { day: day(), total: 10_000 }]);
    expect(await balanced()).toBe(20_000);
  });

  it('henüz yola çıkmamış paket de taşınır; iptali para yazmaz, eski vardiyaya yeni paket verilmez', async () => {
    const shift = await open(a.membershipId);
    await act(await road(shift), 'deliver');
    const { id } = (await a.post('/orders', a.order({ ...where, orderType: 'DELIVERY' }))).body;
    for (const [step, extra] of [['approve', { minutes: 15 }], ['prepared', {}], ['call', { shiftId: shift }]] as const) await act(id, step, extra);
    const waiting = (await a.post('/orders', a.order({ ...where, orderType: 'DELIVERY' }))).body.id as string;
    await act(waiting, 'approve', { minutes: 15 });
    await act(waiting, 'prepared');
    await expire();
    expect((await close(a.membershipId)).body.movedDeliveries).toBe(1);
    await act(waiting, 'call', { shiftId: shift }, 400);
    const next = (await ticketOf(id)).shift;
    expect(next).not.toBe(shift);
    await act(waiting, 'call', { shiftId: next });
    expect(await end(a.t, 10_000)).toMatchObject({ carriedTickets: 2 });
    const t = await login();
    await start(t);
    await act(id, 'cancel', { reason: 'Müşteri vazgeçti' }, 201, t);
    await act(waiting, 'handover', {}, 201, t);
    await act(waiting, 'deliver', {}, 201, t);
    expect(await balanced()).toBe(20_000);
    expect(await days()).toEqual([{ day: day(3), total: 10_000 }, { day: day(), total: 10_000 }]);
  });

  it('devirden sonra ödeme düzeltmesi yalnız yeni vardiyanın nakdini değiştirir', async () => {
    const shift = await open(a.membershipId);
    const old = await road(shift);
    await act(old, 'deliver');
    const id = await road(shift);
    await expire();
    await close(a.membershipId);
    const fix = (order: string, paymentChannel: string, status: number) => a.api.post(`${a.panel}/history/${order}/payment`).send({ paymentChannel }).expect(status);
    await fix(old, 'CARD', 409);
    await end(a.t, 10_000);
    const t = await login();
    await start(t);
    await act(id, 'deliver', {}, 201, t);
    await fix(id, 'CARD', 200);
    expect((await shifts(a.membershipId)).map(s => [s.cash, s.closed])).toEqual([[10_000, true], [0, false]]);
    await fix(id, 'CASH', 200);
    await fix(old, 'CARD', 409);
    expect((await shifts(a.membershipId)).map(s => [s.cash, s.closed])).toEqual([[10_000, true], [10_000, false]]);
    expect(await balanced()).toBe(20_000);
  });

  it('yönetici olmayan kurye yalnız kendi nakdini devreder, başkasınınkine dokunamaz', async () => {
    await a.api.post('/roles').send({ name: 'Yalnız kurye', permissions: [{ permission: 'POS_SELL', scope: 'BRANCH' }] }).expect(201);
    const rider = await a.kit.invite('Yalnız kurye', [{ branchId: a.branchId }], 'Yalın Kurye');
    await a.api.put(`/pos/staff/${rider.membershipId}/pin`).send({ pin: '9753' }).expect(200);
    await a.save('/settings', { ...defaults.branch, assign: true, couriers: [a.membershipId, second, rider.membershipId] });
    const mine = await open(rider.membershipId), theirs = await open(second);
    for (const s of [mine, theirs]) { await act(await road(s), 'deliver'); await road(s); }
    await expire();
    const phone = await a.kit.pairedTerminal(a.owner, a.branchId, 'Kurye telefonu');
    const r = a.kit.terminal(phone.deviceToken, await a.kit.login(phone.deviceToken, rider.membershipId, '9753'));
    await close(second, 403, r);
    await close(a.membershipId, 403, r);
    await a.kit.terminal(phone.deviceToken).post(root + '/shift/close').send({ membershipId: rider.membershipId }).expect(401);
    expect(await shifts(second)).toEqual([{ id: theirs, cash: 10_000, closed: false }]);
    expect((await close(rider.membershipId, 201, r)).body).toMatchObject({ id: mine, cash: 10_000, movedDeliveries: 1 });
    // Başka hesabın kasası bu kuryenin vardiyasını göremez.
    const other = await deliveryKit(app, 'Komşu şube');
    await other.t.post(root + '/shift/close').send({ membershipId: second }).expect(409);
    expect(await shifts(second)).toEqual([{ id: theirs, cash: 10_000, closed: false }]);
  });

  it('gün sonu, devir ve teslim aynı anda gelirse nakit kaybolmaz ve kapanan güne sonradan yazılmaz', async () => {
    for (let round = 0; round < 4; round++) {
      if (round) {
        // Önceki turun günü bitti; her tur kendi gününde başlar.
        a = await deliveryKit(app, 'Kurye turu ' + round);
        await db.query(`UPDATE branches SET timezone='Europe/Istanbul', day_cutoff_hour=0 WHERE id=$1`, [a.branchId]);
        await a.save('/settings', { ...defaults.branch, assign: true, couriers: [a.membershipId] });
        where = await a.address();
      }
      const shift = await open(a.membershipId);
      await act(await road(shift), 'deliver');
      const cash = await road(shift), card = await road(shift, { paymentChannel: 'CARD' });
      await expire();
      const { session } = (await a.t.get('/pos/day-end').expect(200)).body;
      const z = () => a.t.post('/pos/day-end').send({ sessionId: session.id, cash: 10_000, banks: [], mobile: 0, carryOver: 0 });
      const step = (id: string) => a.t.post(`${root}/orders/${id}`).send({ action: 'deliver' });
      const shut = () => a.t.post(root + '/shift/close').send({ membershipId: a.membershipId });
      const [ends, closes, cashes, cards] = await Promise.all([
        Promise.all([z(), z()]), Promise.all([shut(), shut()]), Promise.all([step(cash), step(cash)]), Promise.all([step(card), step(card)]),
      ]);
      expect(statuses(closes)).toEqual([201, 409]);
      // Gün sonu terminalin oturumunu kapatır; arkadan gelen istek 401 alabilir ama nakit yazılamaz.
      expect(cashes.every(r => [401, 409].includes(r.status))).toBe(true);
      expect(cards.filter(r => r.status === 201).length).toBeLessThanOrEqual(1);
      expect([...ends, ...closes, ...cards].filter(r => r.status >= 500)).toEqual([]);
      let t = await login();
      if (!ends.some(r => r.status === 200)) { expect(await end(t, 10_000)).toMatchObject({ totalDiff: 0, z: { total: 10_000 } }); t = await login(); }
      await start(t);
      const again = await Promise.all([1, 2, 3, 4].map(() => t.post(`${root}/orders/${cash}`).send({ action: 'deliver' })));
      expect(statuses(again)).toEqual([201, 409, 409, 409]);
      if ((await ticketOf(card)).status === 'OPEN') await act(card, 'deliver', {}, 201, t);
      expect(await balanced()).toBe(20_000);
      expect(await days()).toEqual([{ day: day(3), total: 10_000 }, { day: day(), total: 20_000 }]);
    }
  });

  it('açık kasada son teslim ile vardiya kapanışı ve gün sonu yarışırsa nakit doğru vardiyada ve günde kalır', async () => {
    const shift = await open(a.membershipId);
    for (let round = 0; round < 5; round++) {
      const current = round ? await open(a.membershipId) : shift;
      const id = await road(current);
      const [delivered, closed] = await Promise.all([
        a.t.post(`${root}/orders/${id}`).send({ action: 'deliver' }), a.t.post(root + '/shift/close').send({ membershipId: a.membershipId }),
      ]);
      expect(delivered.status).toBe(201);
      expect([201, 409]).toContain(closed.status);
      if (closed.status === 201) expect(closed.body).toMatchObject({ cash: 10_000 });
      else await close(a.membershipId);
      expect(await balanced()).toBe((round + 1) * 10_000);
    }
    const last = await open(a.membershipId);
    const id = await road(last);
    const { session } = (await a.t.get('/pos/day-end').expect(200)).body;
    const [delivered, ended] = await Promise.all([
      a.t.post(`${root}/orders/${id}`).send({ action: 'deliver' }),
      a.t.post('/pos/day-end').send({ sessionId: session.id, cash: 60_000, banks: [], mobile: 0, carryOver: 0 }),
    ]);
    expect(delivered.status).toBe(201);
    expect(ended.status).toBe(409);
    await close(a.membershipId);
    expect(await end(a.t, 60_000)).toMatchObject({ totalDiff: 0, z: { total: 60_000 } });
  });

  it('kasa art arda iki kez unutulursa her gün kendi nakdini bir kez sayar', async () => {
    const shift = await open(a.membershipId);
    await act(await road(shift), 'deliver');
    const one = await road(shift), two = await road(shift);
    await expire();
    await close(a.membershipId);
    await end(a.t, 10_000);
    let t = await login();
    await start(t);
    await act(one, 'deliver', {}, 201, t);
    // İlk kapanış altı gün öncesine, süren kasa üç gün öncesine gider.
    await db.query(`UPDATE pos_drawer_sessions SET business_date=business_date-3, opened_at=opened_at-interval '3 days', closed_at=closed_at-interval '3 days', covers_until=covers_until-interval '3 days' WHERE branch_id=$1 AND closed_at IS NOT NULL`, [a.branchId]);
    for (const table of ['cash_closings', 'pos_day_closes', 'pos_drawer_days']) await db.query(`UPDATE ${table} SET business_date=business_date-3 WHERE branch_id=$1`, [a.branchId]);
    await expire();
    expect((await close(a.membershipId, 201, t)).body).toMatchObject({ cash: 10_000, movedDeliveries: 1 });
    expect(await end(t, 10_000)).toMatchObject({ totalDiff: 0, carriedTickets: 1, system: { cash: 10_000 }, z: { total: 10_000 } });
    t = await login();
    await start(t);
    await act(two, 'deliver', {}, 201, t);
    expect((await shifts(a.membershipId)).map(s => [s.cash, s.closed])).toEqual([[10_000, true], [10_000, true], [10_000, false]]);
    await close(a.membershipId, 201, t);
    expect(await end(t, 10_000)).toMatchObject({ totalDiff: 0, z: { total: 10_000 } });
    expect(await balanced()).toBe(30_000);
  });

  it('aynı sipariş kimliği devirden sonra yeniden gelirse ikinci sipariş açılmaz', async () => {
    const shift = await open(a.membershipId);
    await act(await road(shift), 'deliver');
    const order = a.order({ ...where, orderType: 'DELIVERY' });
    const { id } = (await a.post('/orders', order)).body;
    for (const [step, extra] of [['approve', { minutes: 15 }], ['prepared', {}], ['call', { shiftId: shift }], ['handover', {}]] as const) await act(id, step, extra);
    await expire();
    await close(a.membershipId);
    await end(a.t, 10_000);
    const t = await login();
    await start(t);
    await act(id, 'deliver', {}, 201, t);
    const repeat = await Promise.all([1, 2].map(() => t.post(root + '/orders').send(order)));
    expect(repeat.map(r => [r.status, r.body.id, r.body.duplicate])).toEqual([[201, id, true], [201, id, true]]);
    expect(await paid()).toEqual({ n: 2, total: 20_000 });
  });
});
