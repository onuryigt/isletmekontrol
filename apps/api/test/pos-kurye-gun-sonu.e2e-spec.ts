/**
 * Süresi dolan kasada kurye nakdi (docs/pos-8.md "Gece yarısından sonra nakit").
 * Para gerçek akışla alınır, sonra kasa üç gün geriye taşınır: nakit kapısı
 * veritabanının saatine bakar, o saat sahte olamaz.
 */
import type { INestApplication } from '@nestjs/common';
import { Client } from 'pg';

import { defaults } from '../src/pos/delivery/settings';
import { createTestApp, testEnv } from './helpers';
import { DeliveryKit, deliveryKit } from './pos-delivery-kit';

jest.setTimeout(240000);

const DAY = 24 * 3600_000;
type Terminal = DeliveryKit['t'];

describe('süresi dolan kasada kurye nakdi', () => {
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
  const carrierRoad = async () => {
    await a.platform({ platform: 'MAXIJETT' });
    const { id } = (await a.post('/orders', a.order({ ...where, orderType: 'DELIVERY', courier: 'MAXIJETT' }))).body;
    for (const step of ['approve', 'prepared', 'call', 'handover']) await act(id, step);
    return id as string;
  };
  const platformRoad = async () => {
    await a.platform();
    const { id } = (await a.post('/pull', a.order({ platform: 'GETIR', externalId: 'yolda', courier: 'PLATFORM', orderType: 'DELIVERY' }))).body;
    await act(id, 'approve', { minutes: 15 });
    await act(id, 'prepared');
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
    return (await t.post('/pos/day-end').send({ sessionId: session.id, cash, banks: [], mobile: 0, carryOver: 0 }).expect(status)).body;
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

  it('toplanan nakit devredilir, yoldaki paketler taşınır ve teslim edildiği güne bir kez yazılır', async () => {
    const mine = await open(a.membershipId);
    const theirs = await open(second);
    await act(await road(mine), 'deliver');
    await act(await road(theirs), 'deliver');
    const cash = await road(mine);
    const arrived = await road(mine);
    await act(arrived, 'arrive');
    const own = await road(theirs);
    const carrier = await carrierRoad();
    const platform = await platformRoad();

    // Süresi dolmamış kasada kural aynı: teslimat sürerken vardiya kapanmaz.
    expect(await courier(a.membershipId)).toMatchObject({ active: 2, cash: 10_000, canHandOver: false });
    await close(a.membershipId, 409);

    await expire();
    for (const id of [cash, carrier, platform]) {
      expect((await act(id, 'deliver', {}, 409)).body).toMatchObject({ code: 'DRAWER_REQUIRED', reason: 'EXPIRED', businessDate: day(3) });
    }
    expect((await end(a.t, 20_000, 409)).code).toBe('COURIER_CASH_PENDING');

    // Devir öteki terminalden yapılır; ikinci basış yeni bir şey devretmez.
    const till = await a.kit.pairedTerminal(a.owner, a.branchId, 'Kasa 2');
    const two = await login(till.deviceToken);
    expect(await courier(a.membershipId, two)).toMatchObject({ active: 2, cash: 10_000, canHandOver: true });
    expect((await close(a.membershipId, 201, two)).body).toMatchObject({ id: mine, cash: 10_000, movedDeliveries: 2 });
    await close(a.membershipId, 409);
    expect(await courier(a.membershipId)).toMatchObject({ active: 2, cash: 0, canHandOver: false });
    expect((await shifts(a.membershipId)).map(s => [s.cash, s.closed])).toEqual([[10_000, true], [0, false]]);

    // Parasını devretmeyen ikinci kurye gün sonunu hâlâ durdurur.
    expect((await end(a.t, 20_000, 409)).code).toBe('COURIER_CASH_PENDING');
    await close(second);
    expect(await end(a.t, 20_000)).toMatchObject({ totalDiff: 0, carriedTickets: 5, system: { cash: 20_000, courier: 20_000 }, z: { total: 20_000 } });

    // Kasa kapalıyken teslim yazılmaz; yeni kasa açılınca yazılır.
    let t = await login();
    expect((await act(cash, 'deliver', {}, 409, t)).body).toMatchObject({ code: 'DRAWER_REQUIRED', reason: 'NOT_OPENED' });
    await start(t);
    await act(cash, 'deliver', {}, 201, t);
    await act(cash, 'deliver', {}, 409, t);
    for (const id of [arrived, own, carrier, platform]) await act(id, 'deliver', {}, 201, t);
    expect(await courier(a.membershipId, t)).toMatchObject({ active: 0, cash: 20_000, canHandOver: true });
    expect(await courier(second, t)).toMatchObject({ active: 0, cash: 10_000 });
    expect(await days()).toEqual([{ day: day(3), total: 20_000 }, { day: day(), total: 50_000 }]);
    expect(await paid()).toEqual({ n: 7, total: 70_000 });

    expect((await end(t, 50_000, 409)).code).toBe('COURIER_CASH_PENDING');
    expect((await close(a.membershipId, 201, t)).body).toMatchObject({ cash: 20_000 });
    expect((await close(second, 201, t)).body).toMatchObject({ cash: 10_000 });
    await close(second, 409, t);
    // Dış kuryelerin nakdi vardiyaya bağlı değildir; kasada bir kez sayılır.
    expect(await end(t, 50_000)).toMatchObject({ totalDiff: 0, carriedTickets: 0, system: { cash: 50_000, courier: 30_000 }, z: { total: 50_000 } });
    t = await login();
    expect((await t.get('/pos/day-end').expect(200)).body).toMatchObject({ closed: true });
    expect(await days()).toEqual([{ day: day(3), total: 20_000 }, { day: day(), total: 50_000 }]);
  });

  it('aynı anda gelen devir istekleri nakdi bir kez devreder', async () => {
    const shift = await open(a.membershipId);
    await act(await road(shift), 'deliver');
    const id = await road(shift);
    await expire();
    const answers = await Promise.all(Array.from({ length: 4 }, () => a.t.post(root + '/shift/close').send({ membershipId: a.membershipId })));
    expect(answers.map(r => r.status).sort()).toEqual([201, 409, 409, 409]);
    const rows = await shifts(a.membershipId);
    expect(rows.map(s => [s.cash, s.closed])).toEqual([[10_000, true], [0, false]]);
    expect((await db.query('SELECT shift_id FROM pos_deliveries WHERE id=$1', [id])).rows).toEqual([{ shift_id: rows[1].id }]);
  });

  describe('ekranda onaylanan vardiya ve tutar', () => {
    const send = (body: object, status: number, t: Terminal = a.t) => t.post(root + '/shift/close').send({ membershipId: a.membershipId, ...body }).expect(status);
    const closedAt = async (id: string) => (await db.query(`SELECT closed_at, cash FROM pos_courier_shifts WHERE id=$1`, [id])).rows[0];

    it('tutar ya da vardiya değiştiyse kapatmaz; güncel onayla kapatır', async () => {
      const shift = await open(a.membershipId);
      await act(await road(shift), 'deliver');
      const seen = (await courier(a.membershipId)).cash as number;
      expect(seen).toBeGreaterThan(0);
      await act(await road(shift), 'deliver');
      const late = (await send({ shiftId: shift, expectedCash: seen }, 409)).body;
      expect(late.code).toBe('POS_COURIER_SHIFT_CHANGED');
      expect(late).not.toHaveProperty('shift');
      const theirs = await open(second);
      expect((await send({ shiftId: theirs, expectedCash: 0 }, 409)).body.code).toBe('POS_COURIER_SHIFT_CHANGED');
      expect((await closedAt(shift)).closed_at).toBeNull();
      expect((await closedAt(theirs)).closed_at).toBeNull();
      await send({ shiftId: 'olmaz' }, 400);
      await send({ shiftId: shift, expectedCash: -1 }, 400);
      const { cash } = await courier(a.membershipId);
      expect((await send({ shiftId: shift, expectedCash: cash }, 201)).body).toMatchObject({ id: shift, cash });
    });

    it('yinelenen istek aynı kapanışı döner, sonradan açılan vardiyaya dokunmaz', async () => {
      const shift = await open(a.membershipId);
      await act(await road(shift), 'deliver');
      const { cash } = await courier(a.membershipId);
      const answers = await Promise.all([1, 2, 3].map(() => send({ shiftId: shift, expectedCash: cash }, 201)));
      expect(answers.filter((r) => !r.body.alreadyClosed)).toHaveLength(1);
      const first = (await closedAt(shift)).closed_at;
      const next = await open(a.membershipId);
      const again = (await send({ shiftId: shift, expectedCash: cash }, 201)).body;
      expect(again).toMatchObject({ id: shift, cash, alreadyClosed: true });
      expect((await closedAt(shift)).closed_at).toEqual(first);
      expect((await closedAt(next)).closed_at).toBeNull();
      expect((await send({ shiftId: shift, expectedCash: cash + 1 }, 409)).body.code).toBe('POS_COURIER_SHIFT_CHANGED');
    });

    it('süresi dolan kasada yoldaki paketle devir yinelenirse taşınan yeni vardiya açık kalır', async () => {
      const shift = await open(a.membershipId);
      await act(await road(shift), 'deliver');
      await road(shift);
      await expire();
      const { cash } = await courier(a.membershipId);
      expect((await send({ shiftId: shift, expectedCash: cash }, 201)).body).toMatchObject({ id: shift, cash, movedDeliveries: 1 });
      expect((await send({ shiftId: shift, expectedCash: cash }, 201)).body).toMatchObject({ id: shift, alreadyClosed: true });
      expect(await courier(a.membershipId)).toMatchObject({ cash: 0, active: 1 });
    });

    it('onay, süren teslimatla yarışınca görülmeyen nakit devralınmaz', async () => {
      const shift = await open(a.membershipId);
      await act(await road(shift), 'deliver');
      const { cash } = await courier(a.membershipId);
      const last = await road(shift);
      const [done, handed] = await Promise.all([
        a.t.post(`${root}/orders/${last}`).send({ action: 'deliver' }),
        a.t.post(root + '/shift/close').send({ membershipId: a.membershipId, shiftId: shift, expectedCash: cash }),
      ]);
      expect(done.status).toBe(201);
      expect(handed.status).toBe(409);
      expect((await courier(a.membershipId)).cash).toBeGreaterThan(cash);
    });
  });

  it('süresi dolan kasaya devredilen nakit raporda o kasanın gününde görünür, yeni güne eklenmez', async () => {
    const handed = async (t: Terminal) => {
      const { totals, rows } = (await t.get('/pos/reports/x?scope=branch').expect(200)).body.couriers;
      expect(rows[0]).toMatchObject({ cash: totals.cash, cashOnHand: totals.cashOnHand, cashHandedOver: totals.cashHandedOver });
      return [totals.cash, totals.cashOnHand, totals.cashHandedOver];
    };
    const shift = await open(a.membershipId);
    await act(await road(shift), 'deliver');
    const id = await road(shift);
    await expire();
    expect(await handed(a.t)).toEqual([10_000, 10_000, 0]);
    await close(a.membershipId);
    expect(await handed(a.t)).toEqual([10_000, 0, 10_000]);
    await end(a.t, 10_000);

    const t = await login();
    await start(t);
    await act(id, 'deliver', {}, 201, t);
    expect(await handed(t)).toEqual([10_000, 10_000, 0]);
    await close(a.membershipId, 201, t);
    expect(await handed(t)).toEqual([10_000, 0, 10_000]);
    // Kapanan kasanın günü panelde de kendi devrini gösterir.
    const [first] = (await db.query(`SELECT id, business_date::text AS day FROM pos_drawer_sessions WHERE branch_id=$1 ORDER BY business_date`, [a.branchId])).rows;
    expect(first.day).toBe(day(3));
    const past = (await a.api.get(`/pos-admin/drawers/${a.branchId}?from=${day(3)}T00:00&to=${day(1)}T00:00`).expect(200)).body.stats.couriers;
    expect(past.totals).toMatchObject({ cash: 10_000, cashHandedOver: 10_000 });
  });

  it('nakdi olmayan kurye gün sonunu durdurmaz; vardiyası ve paketi yeni güne geçer', async () => {
    const shift = await open(a.membershipId);
    const id = await road(shift);
    await expire();
    expect(await courier(a.membershipId)).toMatchObject({ active: 1, cash: 0, canHandOver: false });
    await close(a.membershipId, 409);
    expect(await end(a.t, 0)).toMatchObject({ totalDiff: 0, carriedTickets: 1, z: { total: 0 } });
    const t = await login();
    await start(t);
    await act(id, 'deliver', {}, 201, t);
    expect(await shifts(a.membershipId)).toEqual([{ id: shift, cash: 10_000, closed: false }]);
    expect(await days()).toEqual([{ day: day(), total: 10_000 }]);
  });

  it('taşınan paket teslim edilemezse satış ve nakit yazılmaz', async () => {
    const shift = await open(a.membershipId);
    await act(await road(shift), 'deliver');
    const id = await road(shift);
    await expire();
    await close(a.membershipId);
    await end(a.t, 10_000);
    const t = await login();
    await start(t);
    await act(id, 'fail', { reason: 'Müşteri adreste yok' }, 201, t);
    expect((await close(a.membershipId, 201, t)).body).toMatchObject({ cash: 0 });
    expect(await end(t, 0)).toMatchObject({ totalDiff: 0, z: { total: 0 } });
    expect(await days()).toEqual([{ day: day(3), total: 10_000 }]);
  });
});
