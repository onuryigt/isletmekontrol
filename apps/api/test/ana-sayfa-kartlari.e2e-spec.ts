/**
 * Ana sayfa kartları: her dönemde saatlik ciro (toplamı dönem cirosuna eşit),
 * dönemden bağımsız açık masa, tamamlanan görevin kişisi ve açıklaması,
 * moladaki kişinin süreyi aşıp aşmadığı; yetki kapsamı ve hesap ayrımı.
 */
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import request from 'supertest';

import { createTestApp, signup, SignedUp, testEnv } from './helpers';
import { Person, posKit } from './pos-helpers';

jest.setTimeout(120_000);
const DAY = 86_400_000;
const MIN = 60_000;
const istDay = (back: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() - back * DAY));
const ist = (day: string, hm: string) => new Date(`${day}T${hm}:00+03:00`).toISOString();
const sum = (rows: { net: number }[]) => rows.reduce((a, r) => a + r.net, 0);

describe('ana sayfa kartları', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let B: SignedUp;
  let second: string;
  let manager: Person;
  let far: Person;
  let staff: Person;
  const kit = posKit(() => app, () => A);
  const { api, invite, pairedTerminal, terminal, login } = kit;
  let n = 0;
  const push = async (account: SignedUp, branchId: string, sales: object[]) => {
    const src = await api(account, account).post('/sales-sources').send({ businessId: account.businessId, name: `Dış kasa ${++n}`, kind: 'API' }).expect(201);
    const key = await api(account, account).post(`/sales-sources/${src.body.id}/keys`).send({ branchId, name: 'Kasa' }).expect(201);
    await request(app.getHttpServer()).post('/integrations/sales').set('Authorization', `Bearer ${key.body.key}`)
      .send({ sales: sales.map((s) => ({ externalId: `s${++n}`, ...s })) }).expect(200);
  };
  const period = async (query: object, who: { token: string } = A, account = A) => (await api(who, account).get('/overview/period').query(query).expect(200)).body;
  const team = async (query: object = {}, who: { token: string } = A, account = A) => (await api(who, account).get('/overview/team').query(query).expect(200)).body;

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Kartlı Kafe');
    B = await signup(app, 'Komşu Kafe');
    for (const account of [A, B]) for (const m of ['SALES', 'POS']) await api(account, account).put(`/modules/${m}`).send({ enabled: true }).expect(200);
    second = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    manager = await invite('Şube Müdürü', [{ branchId: A.branchId }], 'Mine Müdür');
    far = await invite('Şube Müdürü', [{ branchId: second }], 'Kaan Kadıköy');
    staff = await invite('Personel', [{ branchId: A.branchId }], 'Ali Garson');
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  describe('saatlik ciro ve açık masa', () => {
    beforeAll(async () => {
      await push(A, A.branchId, [
        { soldAt: ist(istDay(2), '09:15'), total: 100 },
        { soldAt: ist(istDay(3), '09:45'), total: 50.55 },
        { soldAt: ist(istDay(3), '13:20'), total: 20, type: 'RETURN' },
        { soldAt: ist(istDay(3), '14:00'), total: 999, status: 'CANCELLED' },
        { soldAt: ist(istDay(20), '23:59'), total: 70 },
        { soldAt: ist(istDay(9), '09:00'), total: 40 },
        { soldAt: new Date(Date.now() - 2 * MIN).toISOString(), total: 12.34 },
      ]);
      await push(A, second, [{ soldAt: ist(istDay(2), '13:30'), total: 30 }]);
      await push(B, B.branchId, [{ soldAt: ist(istDay(2), '09:30'), total: 5000 }]);
    });

    it.each(['today', 'yesterday', 'last7', 'last30', 'thisMonth'])('%s: saatlerin toplamı dönem cirosuna ve önceki döneme eşittir', async (preset) => {
      const { sales } = await period({ preset });
      expect(sales.hourly).toHaveLength(24);
      expect(sales.hourly.map((h: { hour: number }) => h.hour)).toEqual(Array.from({ length: 24 }, (_, h) => h));
      expect(sum(sales.hourly)).toBe(sales.total.net);
      expect(sales.hourly.reduce((a: number, h: { previousNet: number }) => a + h.previousNet, 0)).toBe(sales.total.previousNet);
      expect(sales.hourly.reduce((a: number, h: { receipts: number }) => a + h.receipts, 0)).toBe(sales.total.receipts);
    });

    it('7 günde saatler şubenin saatiyledir; iade düşer, iptal girmez, başka hesap karışmaz', async () => {
      const q = { preset: 'custom', from: istDay(6), to: istDay(1) };
      const { hourly, total } = (await period(q)).sales;
      expect(total.net).toBe(16_055);
      expect(hourly[9]).toMatchObject({ net: 15_055, receipts: 2, previousNet: 4_000 });
      expect(hourly[13]).toMatchObject({ net: 1_000, receipts: 1 });
      expect(hourly[14]).toMatchObject({ net: 0, receipts: 0 });
      expect((await period({ ...q, branchId: second })).sales.hourly[13].net).toBe(3_000);
      expect((await period(q, manager)).sales.hourly[13].net).toBe(-2_000);
      // Saat dilimi başka olan şubenin satışı kendi saatine düşer.
      await db.query(`UPDATE branches SET timezone = 'Asia/Dubai' WHERE id = $1`, [second]);
      const mixed = (await period(q)).sales;
      await db.query('UPDATE branches SET timezone = NULL WHERE id = $1', [second]);
      expect([mixed.hourly[13].net, mixed.hourly[14].net]).toEqual([-2_000, 3_000]);
      expect(sum(mixed.hourly)).toBe(mixed.total.net);
    });

    it('açık masa anlıktır: her dönemde aynı sayı; şube, hesap ve kapanış izlenir', async () => {
      const none = { tables: 0, tickets: 0 };
      expect((await period({ preset: 'last30' })).openNow).toEqual(none);
      await api(A).put(`/pos/staff/${manager.membershipId}/pin`).send({ pin: '1357' }).expect(200);
      const { deviceToken } = await pairedTerminal(A, A.branchId, 'Kasa');
      const w = terminal(deviceToken, await login(deviceToken, manager.membershipId, '1357'));
      const area = (await api(A).post('/pos/areas').send({ branchId: A.branchId, name: 'Salon' }).expect(201)).body;
      const table = (name: string, x: number) => ({ name, shape: 'RECT', x, y: 0, w: 1, h: 1, rotation: 0, seats: 4 });
      const { tables } = (await api(A).put(`/pos/areas/${area.id}/layout`).send({ layoutVersion: 1, tables: [table('Masa 1', 0), table('Masa 2', 1)], fixtures: [] }).expect(200)).body;
      const open = async (tableId?: string) => (await w.post('/pos/tickets').send({ clientOpId: randomUUID(), ...(tableId ? { tableId } : {}) }).expect(200)).body.ticket.id as string;
      const ids = [await open(tables[0].id), await open(), await open(tables[1].id), await open()];
      // Aynı masada ikinci adisyon.
      await db.query('UPDATE pos_tickets SET table_id = $2 WHERE id = $1', [ids[1], tables[0].id]);
      // Dünden açık kalan masa da şu an açıktır.
      await db.query(`UPDATE pos_tickets SET opened_at = opened_at - interval '1 day' WHERE id = $1`, [ids[2]]);
      // Dış kasanın masasındaki iki açık fiş tek masadır.
      await push(A, second, [
        { soldAt: ist(istDay(1), '22:00'), total: 10, status: 'OPEN', table: 'B1' },
        { soldAt: ist(istDay(1), '22:05'), total: 10, status: 'OPEN', table: 'B1' },
      ]);
      for (const preset of ['today', 'yesterday', 'last7', 'last30', 'lastMonth']) expect((await period({ preset })).openNow).toEqual({ tables: 3, tickets: 6 });
      expect((await period({ preset: 'last7' }, manager)).openNow).toEqual({ tables: 2, tickets: 4 });
      expect((await period({ preset: 'last7' }, far)).openNow).toEqual({ tables: 1, tickets: 2 });
      expect((await period({ preset: 'last7' }, B, B)).openNow).toEqual(none);
      await api(staff).get('/overview/period').expect(403);
      await db.query(`UPDATE pos_tickets SET status = 'CANCELLED', closed_at = now() WHERE id = ANY($1)`, [ids]);
      expect((await period({ preset: 'last7' }, manager)).openNow).toEqual(none);
    });
  });

  describe('ekip kartı', () => {
    it('tamamlanan görev kişiyi, zamanı ve açıklamayı taşır; en son biten üsttedir', async () => {
      const task = async (title: string, branchId = A.branchId) => (await api(A).post('/tasks').send({ branchId, title, dueAt: ist(istDay(0), '12:00') }).expect(201)).body.id as string;
      const [first, last, , other] = [await task('Vitrini sil'), await task('Dolap ısısı'), await task('Açık kalan'), await task('Teras', second)];
      await api(staff).post(`/tasks/${first}/complete`).send({ done: true }).expect(201);
      await api(manager).post(`/tasks/${last}/complete`).send({ done: true, note: 'Dolap 4 derece' }).expect(201);
      await api(far).post(`/tasks/${other}/complete`).send({ done: true }).expect(201);
      const { tasks } = await team({ branchId: A.branchId });
      expect(tasks).toMatchObject({ total: 3, done: 2, open: 1 });
      expect(tasks.completed).toEqual([
        { id: last, title: 'Dolap ısısı', branchName: expect.any(String), completedAt: expect.any(String), completedByName: 'Mine Müdür', note: 'Dolap 4 derece' },
        { id: first, title: 'Vitrini sil', branchName: expect.any(String), completedAt: expect.any(String), completedByName: 'Ali Garson', note: null },
      ]);
      expect((await team({}, manager)).tasks.completed.map((t: { id: string }) => t.id)).toEqual([last, first]);
      expect((await team({}, far)).tasks.completed.map((t: { id: string }) => t.id)).toEqual([other]);
      expect((await team({}, staff)).tasks).toBeNull();
      expect((await team({}, B, B)).tasks.completed).toEqual([]);
      await api(B, B).get('/overview/team').query({ branchId: A.branchId }).expect(404);
    });

    it('gece yarısından önce başlayan vardiyaya gece yarısından sonra gelen kişi "gelmedi" görünmez', async () => {
      const [day, next] = [istDay(6), istDay(5)];
      await api(A).post('/shifts').send({ branchId: second, membershipId: far.membershipId, startsAt: ist(day, '23:50'), endsAt: ist(next, '04:00'), allowWarnings: true, allowUnavailable: true }).expect(201);
      await api(A).post('/attendance').send({ membershipId: far.membershipId, branchId: second, clockInAt: ist(next, '00:10'), clockOutAt: ist(next, '03:50') }).expect(201);
      const { shifts } = await team({ day });
      expect(shifts).toHaveLength(1);
      expect(shifts[0]).toMatchObject({ state: 'DONE', firstClockIn: ist(next, '00:10'), lastClockOut: ist(next, '03:50') });
      // Raporun son günü o vardiyanın günüyse giriş raporun dışında kalır ama vardiyaya sayılır.
      const report = (await api(A).get('/reports/punctuality').query({ from: day, to: day }).expect(200)).body;
      expect(report.rows).toEqual([expect.objectContaining({ membershipId: far.membershipId, shifts: 1, late: 1, lateMinutes: 20, absent: 0 })]);
    });

    it('moladaki kişi süreyi aşıp aşmadığını taşır; süresi içindeki ve biten mola aşılmaz', async () => {
      const now = Date.now();
      await api(A).post('/shifts').send({ branchId: A.branchId, membershipId: staff.membershipId, startsAt: new Date(now - 90 * MIN).toISOString(), endsAt: new Date(now + 60 * MIN).toISOString(), allowWarnings: true, allowUnavailable: true }).expect(201);
      const clock = async (p: Person, branchId: string) => (await api(A).post('/attendance').send({ membershipId: p.membershipId, branchId, clockInAt: new Date(now - 80 * MIN).toISOString() }).expect(201)).body.id as string;
      const pause = async (record: string, p: Person, minutes: number, limit: number) => (await db.query(
        `INSERT INTO attendance_breaks (id, account_id, attendance_record_id, membership_id, started_at, limit_minutes, updated_at)
         VALUES (gen_random_uuid(), $1, $2, $3, now() - make_interval(mins => $4), $5, now()) RETURNING id`, [A.accountId, record, p.membershipId, minutes, limit])).rows[0].id as string;
      // Plan ve giriş gece yarısının iki yanına düşebilir: planlı kişi vardiyanın, plansız kişi girişin gününde görünür.
      const dayOf = (back: number) => ({ day: new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul' }).format(new Date(now - back * MIN)) });
      const planned = await pause(await clock(staff, A.branchId), staff, 40, 15);
      const free = await pause(await clock(manager, A.branchId), manager, 10, 15);
      const rows = async (who: { token: string } = A) => { return { shift: (await team(dayOf(90), who)).shifts[0], extra: (await team(dayOf(80), who)).unplanned?.find((u: { membershipId: string }) => u.membershipId === manager.membershipId) }; };
      let r = await rows();
      expect(r.shift).toMatchObject({ state: 'ON_BREAK', break: { startedAt: expect.any(String), limitMinutes: 15, over: true } });
      expect(r.shift.break.overMinutes).toBeGreaterThanOrEqual(24);
      expect(r.extra).toMatchObject({ onBreak: true, break: { limitMinutes: 15, over: false, overMinutes: 0 } });
      await db.query('UPDATE attendance_breaks SET limit_minutes = 60 WHERE id = $1', [planned]);
      await db.query('UPDATE attendance_breaks SET ended_at = now() WHERE id = $1', [free]);
      r = await rows();
      expect(r.shift.break).toMatchObject({ limitMinutes: 60, over: false, overMinutes: 0 });
      expect(r.extra).toMatchObject({ onBreak: false, break: null });
      // Giriş-çıkış yetkisi olmayan plan görür, mola görmez.
      await api(A).post('/roles').send({ name: 'Plan gören', permissions: [{ permission: 'SHIFT_VIEW', scope: 'BRANCH' }] }).expect(201);
      const planner = await invite('Plan gören', [{ branchId: A.branchId }], 'Pelin Plan');
      r = await rows(planner);
      expect(r.shift).toMatchObject({ state: 'PLANNED', break: null });
      expect(r.extra).toBeUndefined();
    });
  });
});
