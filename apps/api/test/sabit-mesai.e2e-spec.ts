/**
 * Sabit haftalık mesai: haftada bir vardiya ve görev; izin, haftalık izin günü,
 * çakışma ve elle değişiklik korunur; zamanlayıcı kaç kez çalışırsa çalışsın
 * ikinci kayıt oluşmaz.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { addDays, localParts } from '../src/workforce/availability';
import { FixedShiftsService } from '../src/workforce/fixed-shifts.service';
import { mondayOf } from '../src/workforce/shift-template';
import { TaskRecurrenceScheduler } from '../src/workforce/task-recurrence.scheduler';
import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';

interface Person {
  token: string;
  membershipId: string;
}
const TZ = 'Europe/Istanbul';
const at = (day: string, hm: string) => new Date(`${day}T${hm}:00+03:00`);

describe('sabit haftalık mesai', () => {
  let app: INestApplication;
  let db: Client;
  let service: FixedShiftsService;
  let A: SignedUp;
  let B: SignedUp;
  let kadikoyId: string;
  let mgr: Person;
  let kmgr: Person;
  // Satır gelecek haftadan başlar: test haftanın hangi günü koşarsa koşsun tek hafta oluşur.
  const next = addDays(mondayOf(localParts(new Date(), TZ).day), 7);
  const after = addDays(next, 7);
  /** Zamanlayıcının bir hafta sonraki çalışması. */
  const nextWeekRun = at(next, '00:05');

  const api = (p: { token: string }, account: SignedUp = A) => as(app, p.token, account.accountId);
  async function invite(roleName: string, units: object[], name: string): Promise<Person> {
    const roles = await api(A).get('/roles').expect(200);
    const role = roles.body.find((r: any) => r.name === roleName);
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('sabit'), roleId: role.id, units }).expect(201);
    const acc = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: name, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    return { token: acc.body.accessToken, membershipId: acc.body.membershipId };
  }
  let n = 0;
  const staff = (branchId = A.branchId) => invite('Personel', [{ branchId }], `Personel ${++n}`);
  const add = (p: Person, body: object = {}, by: { token: string } = mgr) =>
    api(by).post('/fixed-shifts').send({ branchId: A.branchId, membershipId: p.membershipId, weekdays: [2], start: '09:00', end: '17:00', startsOn: next, ...body });
  const rowsOf = async (p: Person, by: { token: string } = mgr) => (await api(by).get(`/fixed-shifts?membershipId=${p.membershipId}`).expect(200)).body.items as any[];
  const shiftsOf = async (p: Person) =>
    (await api(A).get(`/shifts?from=${at(next, '00:00').toISOString()}&to=${at(addDays(next, 21), '00:00').toISOString()}&membershipId=${p.membershipId}`).expect(200)).body as any[];
  const tasksOf = async (p: Person) => (await api(A).get(`/tasks/calendar?from=${next}&to=${addDays(next, 20)}&membershipId=${p.membershipId}`).expect(200)).body.items as any[];
  const run = (now = new Date()) => service.generateAccount(A.accountId, now);

  beforeAll(async () => {
    app = await createTestApp();
    service = app.get(FixedShiftsService);
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Sabit Kafe');
    B = await signup(app, 'Sabit Restoran');
    kadikoyId = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    mgr = await invite('Şube Müdürü', [{ branchId: A.branchId }], 'Müdür Merkez');
    kmgr = await invite('Şube Müdürü', [{ branchId: kadikoyId }], 'Müdür Kadıköy');
  });
  afterAll(async () => {
    await db.end();
    await app.close();
  });

  it('haftada bir vardiya ve görev oluşur; zamanlayıcı yinelense ve aynı anda koşsa da ikincisi oluşmaz', async () => {
    const p = await staff();
    const made = (await add(p, { weekdays: [4, 2, 2], note: 'Açılış', taskTitle: 'Vitrin düzeni' }).expect(201)).body;
    expect(made.created).toEqual({ shifts: 2, tasks: 2 });
    expect(made.items.map((i: any) => i.weekday)).toEqual([2, 4]);
    expect(made.items[0]).toMatchObject({ start: '09:00', end: '17:00', overnight: false, minutes: 480, createsShift: true, taskTitle: 'Vitrin düzeni', startsOn: next, endsOn: null, paused: false, canManage: true });
    expect(made.items[0].weeks).toEqual([expect.objectContaining({ weekStart: next, status: 'CREATED', reasons: [], shiftId: expect.any(String), taskId: expect.any(String) })]);

    const scheduler = app.get(TaskRecurrenceScheduler);
    await Promise.all([scheduler.tick(), run(), run(), service.generateDue()]);
    await scheduler.tick();
    const shifts = await shiftsOf(p);
    expect(shifts.map((s) => s.startsAt)).toEqual([at(addDays(next, 1), '09:00').toISOString(), at(addDays(next, 3), '09:00').toISOString()]);
    expect(shifts[0]).toMatchObject({ source: 'FIXED', note: 'Açılış', proposedByName: 'Müdür Merkez', approvedByName: null });
    const tasks = await tasksOf(p);
    expect(tasks.map((t) => [t.day, t.title, t.plannedMinutes, t.startedAt])).toEqual([
      [addDays(next, 1), 'Vitrin düzeni', 480, null],
      [addDays(next, 3), 'Vitrin düzeni', 480, null],
    ]);
    // Sonraki hafta: iki sunucu aynı anda.
    await Promise.all([run(nextWeekRun), run(nextWeekRun)]);
    await run(nextWeekRun);
    expect(await shiftsOf(p)).toHaveLength(4);
    expect(await tasksOf(p)).toHaveLength(4);
  });

  it('kişi vardiya bildirimini bir kez alır', async () => {
    const p = await staff();
    await add(p, { weekdays: [1, 2, 3, 4], taskTitle: 'Kasa sayımı' }).expect(201);
    const rows = (await api(p).get('/notifications').expect(200)).body;
    const items = (rows.items ?? rows) as any[];
    expect(items.filter((x) => x.kind === 'SHIFT_ASSIGNED').map((x) => x.title)).toEqual(['4 yeni vardiya']);
    expect(items.filter((x) => x.kind === 'TASK_ASSIGNED').map((x) => x.title)).toEqual(['4 yeni görev']);
  });

  it('elle değiştirilen ve silinen vardiya ezilmez, yeniden oluşmaz', async () => {
    const p = await staff();
    await add(p, { weekdays: [2, 4] }).expect(201);
    const [first, second] = await shiftsOf(p);
    await api(mgr).patch(`/shifts/${first.id}`).send({ startsAt: at(addDays(next, 2), '12:00').toISOString(), endsAt: at(addDays(next, 2), '18:00').toISOString() }).expect(200);
    await api(mgr).delete(`/shifts/${second.id}`).expect((r) => expect([200, 204]).toContain(r.status));
    await run();
    await run();
    const left = await shiftsOf(p);
    expect(left.map((s) => [s.id, s.startsAt, s.source])).toEqual([[first.id, at(addDays(next, 2), '12:00').toISOString(), 'FIXED']]);
    expect((await rowsOf(p)).map((r) => r.weeks[0].status)).toEqual(['CREATED', 'REMOVED']);
  });

  it('izinliye ve haftalık izin gününe yazılmaz; engel kalkınca bir kez yazılır', async () => {
    const p = await staff();
    const tue = addDays(next, 1);
    const thu = addDays(next, 3);
    const leave = (await api(p).post('/leaves').send({ startDate: tue, endDate: tue, type: 'ANNUAL' }).expect(201)).body;
    await db.query(`UPDATE leave_requests SET status = 'APPROVED' WHERE id = $1`, [leave.id]);
    const off = await db.query(
      `INSERT INTO weekly_off_days (id, account_id, membership_id, day) VALUES (gen_random_uuid(), $1, $2, $3::date) RETURNING id`,
      [A.accountId, p.membershipId, thu],
    );
    const made = (await add(p, { weekdays: [2, 4], taskTitle: 'Depo sayımı' }).expect(201)).body;
    expect(made.created).toEqual({ shifts: 0, tasks: 0 });
    expect(made.items.map((i: any) => [i.weeks[0].status, i.weeks[0].reasons])).toEqual([['SKIPPED', ['LEAVE']], ['SKIPPED', ['OFF_DAY']]]);
    await run();
    expect(await shiftsOf(p)).toEqual([]);

    await db.query(`UPDATE leave_requests SET status = 'CANCELLED' WHERE id = $1`, [leave.id]);
    await db.query(`DELETE FROM weekly_off_days WHERE id = $1`, [off.rows[0].id]);
    await Promise.all([run(), run()]);
    expect(await shiftsOf(p)).toHaveLength(2);
    expect(await tasksOf(p)).toHaveLength(2);
  });

  it('çakışan vardiyanın üstüne yazılmaz; kişi aynı şubede çalışıyorsa görev yine açılır', async () => {
    const p = await staff();
    const tue = addDays(next, 1);
    const manual = (await api(mgr).post('/shifts').send({ branchId: A.branchId, membershipId: p.membershipId, startsAt: at(tue, '12:00').toISOString(), endsAt: at(tue, '20:00').toISOString() }).expect(201)).body;
    const made = (await add(p, { taskTitle: 'Bar düzeni' }).expect(201)).body;
    expect(made.created).toEqual({ shifts: 0, tasks: 1 });
    expect(made.items[0].weeks[0]).toMatchObject({ status: 'CREATED', shiftId: null, reasons: ['OVERLAP'] });
    // Çakışan vardiya silinse bile o haftanın kararı değişmez: yöneticinin boşalttığı gün dolmaz.
    await api(mgr).delete(`/shifts/${manual.id}`).expect((r) => expect([200, 204]).toContain(r.status));
    await run();
    expect(await shiftsOf(p)).toEqual([]);
    expect(await tasksOf(p)).toHaveLength(1);
  });

  it('aynı saatlerde taslak varken beklenir, taslak kalkınca oluşur', async () => {
    const p = await staff();
    const tue = addDays(next, 1);
    const draft = (await api(mgr).post('/shift-drafts').send({ branchId: A.branchId, membershipId: p.membershipId, startsAt: at(tue, '10:00').toISOString(), endsAt: at(tue, '15:00').toISOString() }).expect(201)).body;
    const made = (await add(p).expect(201)).body;
    expect(made.created).toEqual({ shifts: 0, tasks: 0 });
    expect(made.items[0].weeks).toEqual([]);
    await api(mgr).delete(`/shift-drafts/${draft.id}`).expect((r) => expect([200, 204]).toContain(r.status));
    await run();
    expect(await shiftsOf(p)).toHaveLength(1);
  });

  it('satır değişince oluşmuş hafta kalır; istenirse yalnız dokunulmamış kayıtlar yenilenir', async () => {
    const p = await staff();
    const row = (await add(p, { taskTitle: 'Sevkiyat' }).expect(201)).body.items[0];
    const kept = (await api(mgr).patch(`/fixed-shifts/${row.id}`).send({ weekday: 3, start: '10:00', end: '16:00' }).expect(200)).body;
    expect(kept).toMatchObject({ created: { shifts: 0, tasks: 0 }, removed: 0, kept: 0, item: { weekday: 3, start: '10:00', end: '16:00' } });
    expect((await shiftsOf(p)).map((s) => s.startsAt)).toEqual([at(addDays(next, 1), '09:00').toISOString()]);

    const moved = (await api(mgr).patch(`/fixed-shifts/${row.id}`).send({ applyToUpcoming: true }).expect(200)).body;
    expect(moved).toMatchObject({ created: { shifts: 1, tasks: 1 }, removed: 1, kept: 0 });
    const [shift] = await shiftsOf(p);
    expect(shift.startsAt).toBe(at(addDays(next, 2), '10:00').toISOString());
    expect(await tasksOf(p)).toHaveLength(1);

    // Başlatılmış görev: haftanın vardiyası ve görevi olduğu gibi kalır.
    await api(p).post(`/tasks/${(await tasksOf(p))[0].id}/start`).send({}).expect(200);
    const locked = (await api(mgr).patch(`/fixed-shifts/${row.id}`).send({ start: '11:00', applyToUpcoming: true }).expect(200)).body;
    expect(locked).toMatchObject({ created: { shifts: 0, tasks: 0 }, removed: 0, kept: 1 });
    expect((await shiftsOf(p)).map((s) => s.id)).toEqual([shift.id]);
  });

  it('elle düzenlenen görev yenilemede ve silmede kaybolmaz', async () => {
    const edits: object[] = [{ description: 'Arka depo dahil' }, { photoRequired: true }, { noteRequired: true }, { urgent: true }, { checklist: [{ text: 'Raflar' }] }];
    for (const edit of edits) {
      const p = await staff();
      const row = (await add(p, { taskTitle: 'Depo düzeni', taskDescription: 'Ön depo' }).expect(201)).body.items[0];
      const id = (await tasksOf(p))[0].id;
      await api(mgr).patch(`/tasks/${id}`).send(edit).expect(200);
      expect((await api(mgr).patch(`/fixed-shifts/${row.id}`).send({ start: '10:00', applyToUpcoming: true }).expect(200)).body).toMatchObject({ removed: 0, kept: 1 });
      expect((await tasksOf(p)).map((t) => t.id)).toEqual([id]);
      expect((await api(mgr).delete(`/fixed-shifts/${row.id}?removeUpcoming=true`).expect(200)).body).toMatchObject({ removed: 0, kept: 1 });
      expect((await tasksOf(p)).map((t) => t.id)).toEqual([id]);
    }
    // Satırın açıklaması sonradan değişmişse oluşmuş görev elle değişmiş sayılmaz.
    const q = await staff();
    const row = (await add(q, { taskTitle: 'Depo düzeni', taskDescription: 'Ön depo' }).expect(201)).body.items[0];
    await api(mgr).patch(`/fixed-shifts/${row.id}`).send({ taskDescription: 'İki depo' }).expect(200);
    expect((await api(mgr).patch(`/fixed-shifts/${row.id}`).send({ applyToUpcoming: true }).expect(200)).body).toMatchObject({ removed: 1, kept: 0 });
    expect((await tasksOf(q)).map((t) => t.description)).toEqual(['İki depo']);
  });

  it('aynı anda elle yazılan vardiya ile sabit mesai üst üste binmez', async () => {
    const tue = addDays(next, 1);
    for (let i = 0; i < 12; i++) {
      const p = await staff();
      const [fixed, manual] = await Promise.all([
        add(p),
        api(mgr).post('/shifts').send({ branchId: A.branchId, membershipId: p.membershipId, startsAt: at(tue, '12:00').toISOString(), endsAt: at(tue, '20:00').toISOString() }),
      ]);
      expect(fixed.status).toBe(201);
      expect([201, 400, 409]).toContain(manual.status);
      expect(await shiftsOf(p)).toHaveLength(1);
    }
  });

  it('yenileme sırasında elle değiştirilen vardiya ve başlatılan görev silinmez', async () => {
    const p = await staff();
    const row = (await add(p, { taskTitle: 'Sayım' }).expect(201)).body.items[0];
    const [shift] = await shiftsOf(p);
    const [task] = await tasksOf(p);
    for (const sql of [`UPDATE shifts SET note = 'Elle' WHERE id = '${shift.id}'`, `UPDATE tasks SET started_at = now() WHERE id = '${task.id}'`]) {
      await db.query('BEGIN');
      await db.query(sql);
      const pending = api(mgr).patch(`/fixed-shifts/${row.id}`).send({ start: '10:00', applyToUpcoming: true }).then((r) => r);
      await new Promise((r) => setTimeout(r, 700));
      await db.query('COMMIT');
      const res = await pending;
      expect([res.status, res.body.removed, res.body.kept]).toEqual([200, 0, 1]);
      expect(await shiftsOf(p)).toHaveLength(1);
      expect(await tasksOf(p)).toHaveLength(1);
      await db.query(`UPDATE shifts SET note = NULL WHERE id = $1`, [shift.id]);
    }
  });

  it('izin aynı anda atanırsa izinli güne vardiya kalmaz', async () => {
    const tue = addDays(next, 1);
    for (let i = 0; i < 10; i++) {
      const p = await staff();
      const [, leave] = await Promise.all([
        add(p).expect(201),
        api(A).post('/leaves/assign').send({ membershipId: p.membershipId, type: 'ANNUAL', startDate: tue, endDate: tue, shifts: 'remove' }),
      ]);
      expect([leave.status, leave.body.message]).toEqual([201, undefined]);
      await run();
      expect(await shiftsOf(p)).toEqual([]);
    }
  });

  it('arşivlenen istasyon vardiyaya yazılmaz', async () => {
    const p = await staff();
    const station = (await db.query(`INSERT INTO stations (id, account_id, business_id, name, updated_at) VALUES (gen_random_uuid(), $1, $2, 'Eski bar', now()) RETURNING id`, [A.accountId, A.businessId])).rows[0].id;
    await add(p, { stationId: station }).expect(201);
    await db.query(`UPDATE stations SET archived_at = now() WHERE id = $1`, [station]);
    await run(nextWeekRun);
    expect((await shiftsOf(p)).map((s) => s.stationId)).toEqual([station, null]);
    await add(p, { weekdays: [5], stationId: station }).expect(400);
  });

  it('kişinin istasyonu dışındaki sabit mesai yazılır, nedeni uyarı olarak görünür', async () => {
    const p = await staff();
    const station = async (name: string) => (await api(A).post('/planning/stations').send({ businessId: A.businessId, name }).expect(201)).body.id;
    const [bar, ocak] = [await station('Kahve barı'), await station('Ocak')];
    await api(A).put(`/planning/limits/people/${p.membershipId}`).send({ stationIds: [bar] }).expect(200);
    const week = async (body: object) => (await add(p, body).expect(201)).body.items[0].weeks[0];
    expect(await week({ weekdays: [2], stationId: ocak })).toMatchObject({ status: 'CREATED', reasons: ['STATION'], shiftId: expect.any(String) });
    expect(await week({ weekdays: [3], stationId: bar })).toMatchObject({ status: 'CREATED', reasons: [] });
  });

  it('görevleri göremeyen kişiye sabit mesaideki görev adı ve açıklaması dönmez', async () => {
    const p = await staff();
    const viewer = await staff();
    await add(p, { taskTitle: 'Kasa farkı incelemesi', taskDescription: 'Gizli ayrıntı' }).expect(201);
    const roleId = (await db.query(`INSERT INTO roles (id, account_id, name, updated_at) VALUES (gen_random_uuid(), $1, 'Vardiya izleyen', now()) RETURNING id`, [A.accountId])).rows[0].id;
    await db.query(`INSERT INTO role_permissions (id, role_id, permission, scope, account_id) VALUES (gen_random_uuid(), $1, 'SHIFT_VIEW', 'BRANCH', $2)`, [roleId, A.accountId]);
    await db.query(`UPDATE memberships SET role_id = $2 WHERE id = $1`, [viewer.membershipId, roleId]);
    const [seen] = await rowsOf(p, viewer);
    expect(seen).toMatchObject({ weekday: 2, taskTitle: null, taskDescription: null, canManage: false });
    expect(seen.weeks[0].taskId).toBeNull();
    // Kişinin kendisi görür.
    expect((await rowsOf(p, p))[0]).toMatchObject({ taskTitle: 'Kasa farkı incelemesi', taskDescription: 'Gizli ayrıntı' });
  });

  it('duraklatılan satır üretmez, sürdürülünce kaldığı yerden devam eder; silinen satırın kayıtları istenirse gider', async () => {
    const p = await staff();
    const row = (await add(p).expect(201)).body.items[0];
    await api(mgr).patch(`/fixed-shifts/${row.id}`).send({ paused: true }).expect(200);
    await run(nextWeekRun);
    expect(await shiftsOf(p)).toHaveLength(1);
    await api(mgr).patch(`/fixed-shifts/${row.id}`).send({ paused: false }).expect(200);
    await run(nextWeekRun);
    expect(await shiftsOf(p)).toHaveLength(2);
    expect((await api(mgr).delete(`/fixed-shifts/${row.id}`).expect(200)).body).toEqual({ deleted: true, removed: 0, kept: 0 });
    expect(await shiftsOf(p)).toHaveLength(2);

    const q = await staff();
    const other = (await add(q, { taskTitle: 'Temizlik' }).expect(201)).body.items[0];
    expect((await api(mgr).delete(`/fixed-shifts/${other.id}?removeUpcoming=true`).expect(200)).body).toEqual({ deleted: true, removed: 1, kept: 0 });
    expect(await shiftsOf(q)).toEqual([]);
    expect(await tasksOf(q)).toEqual([]);
    await api(mgr).patch(`/fixed-shifts/${other.id}`).send({ start: '10:00' }).expect(404);
  });

  it('silinip yeniden yazılan satır vardiyayı ve görevi ikinci kez açmaz', async () => {
    const p = await staff();
    const row = (await add(p, { taskTitle: 'Açılış listesi' }).expect(201)).body.items[0];
    await api(mgr).delete(`/fixed-shifts/${row.id}`).expect(200);
    await add(p, { taskTitle: 'Açılış listesi' }).expect(201);
    expect(await shiftsOf(p)).toHaveLength(1);
    expect(await tasksOf(p)).toHaveLength(1);
  });

  it('ayrılan, mesaisi kapanan kişiye ve arşivlenen şubeye yazılmaz; geri dönünce oluşur', async () => {
    const p = await staff();
    await add(p).expect(201);
    const setEnabled = (on: boolean) => db.query(`UPDATE memberships SET shift_enabled = $2 WHERE id = $1`, [p.membershipId, on]);
    const setStatus = (s: string) => db.query(`UPDATE memberships SET status = $2 WHERE id = $1`, [p.membershipId, s]);
    await setEnabled(false);
    await run(nextWeekRun);
    expect((await rowsOf(p))[0].personActive).toBe(false);
    await setEnabled(true);
    await setStatus('DISABLED');
    await run(nextWeekRun);
    await setStatus('ACTIVE');
    await db.query(`UPDATE branches SET archived_at = now() WHERE id = $1`, [A.branchId]);
    await run(nextWeekRun);
    await db.query(`UPDATE branches SET archived_at = NULL WHERE id = $1`, [A.branchId]);
    expect(await shiftsOf(p)).toHaveLength(1);
    await run(nextWeekRun);
    expect(await shiftsOf(p)).toHaveLength(2);
  });

  it('bitiş günü aşılmaz, gece yarısını geçen satır ertesi gün biter', async () => {
    const p = await staff();
    const row = (await add(p, { start: '22:00', end: '06:00', endsOn: addDays(next, 1) }).expect(201)).body.items[0];
    expect(row).toMatchObject({ overnight: true, minutes: 480 });
    await run(nextWeekRun);
    expect((await shiftsOf(p)).map((s) => [s.startsAt, s.endsAt])).toEqual([[at(addDays(next, 1), '22:00').toISOString(), at(addDays(next, 2), '06:00').toISOString()]]);
    expect(after > next).toBe(true);
  });

  it('yalnız görev açan satır vardiya yazmaz', async () => {
    const p = await staff();
    const made = (await add(p, { createsShift: false, taskTitle: 'Haftalık rapor', start: '10:00', end: '11:00' }).expect(201)).body;
    expect(made.created).toEqual({ shifts: 0, tasks: 1 });
    expect(await shiftsOf(p)).toEqual([]);
    await add(p, { createsShift: false }).expect(400);
    // Aynı saate vardiya satırı eklenebilir, aynı görev ikinci kez eklenemez.
    await add(p).expect(201);
    await add(p, { createsShift: false, taskTitle: 'Haftalık rapor', start: '10:00', end: '11:00' }).expect(409);
  });

  it('geçersiz giriş ve çakışan satır reddedilir, hiçbir satır yazılmaz', async () => {
    const p = await staff();
    const outsider = await staff(kadikoyId);
    await add(p, { weekdays: [] }).expect(400);
    await add(p, { weekdays: [8] }).expect(400);
    await add(p, { start: '25:00' }).expect(400);
    await add(p, { startsOn: '2027-02-31' }).expect(400);
    await add(p, { startsOn: '2020-01-01' }).expect(400);
    await add(p, { endsOn: addDays(next, -1) }).expect(400);
    await add(outsider).expect(400);
    expect(await rowsOf(p)).toEqual([]);
    // Günlerden biri çakışırsa hiçbiri yazılmaz; pazar gecesi pazartesi sabahına taşar.
    await add(p, { weekdays: [6] }).expect(201);
    const clash = await add(p, { weekdays: [4, 6], start: '16:00', end: '20:00' });
    expect([clash.status, clash.body.code]).toEqual([409, 'FIXED_SHIFT_OVERLAP']);
    expect(await rowsOf(p)).toHaveLength(1);
    await add(p, { weekdays: [7], start: '22:00', end: '06:00' }).expect(201);
    expect((await add(p, { weekdays: [1], start: '05:00', end: '10:00' })).body.code).toBe('FIXED_SHIFT_OVERLAP');
    // Aynı anda iki istek: biri yazar.
    const both = await Promise.all([add(p, { weekdays: [3] }), add(p, { weekdays: [3] })]);
    expect(both.map((r) => r.status).sort()).toEqual([201, 409]);
  });

  it('yetki: kişi yalnız kendi satırlarını okur, başka şubenin müdürü ve başka hesap erişemez', async () => {
    const p = await staff();
    const q = await staff();
    const row = (await add(p, { taskTitle: 'Servis' }).expect(201)).body.items[0];
    await add(q).expect(201);
    const own = (await api(p).get('/fixed-shifts').expect(200)).body.items;
    expect(own.map((r: any) => [r.id, r.canManage])).toEqual([[row.id, false]]);
    expect(await rowsOf(q, p)).toEqual([]);
    expect(await rowsOf(p, kmgr)).toEqual([]);
    expect((await api(B, B).get('/fixed-shifts').expect(200)).body.items).toEqual([]);

    await add(p, { weekdays: [5] }, p).expect(403);
    await api(p).patch(`/fixed-shifts/${row.id}`).send({ start: '10:00' }).expect(403);
    await api(p).delete(`/fixed-shifts/${row.id}`).expect(403);
    await add(p, { weekdays: [5] }, kmgr).expect(403);
    await api(kmgr).patch(`/fixed-shifts/${row.id}`).send({ start: '10:00' }).expect(404);
    await api(kmgr).delete(`/fixed-shifts/${row.id}`).expect(404);
    await api(B, B).patch(`/fixed-shifts/${row.id}`).send({ start: '10:00' }).expect(404);
    await api(B, B).delete(`/fixed-shifts/${row.id}?removeUpcoming=true`).expect(404);
    await api(B, B).post('/fixed-shifts').send({ branchId: B.branchId, membershipId: p.membershipId, weekdays: [1], start: '09:00', end: '17:00' }).expect(404);
    expect(await shiftsOf(p)).toHaveLength(1);
  });

  it('kişinin ve hesabın veri dökümünde sabit mesai yer alır, başka hesabınkinde almaz', async () => {
    const p = await staff();
    const row = (await add(p, { note: 'Açılış' }).expect(201)).body.items[0];
    const mine = (await as(app, p.token).get('/me/export').expect(200)).body.accounts[0].fixedShifts;
    expect(mine).toEqual([expect.objectContaining({ weekday: 2, startMinute: 540, endMinute: 1020, note: 'Açılış' })]);
    const all = (await api(A).get('/account/export').expect(200)).body.fixedShifts as any[];
    expect(all.filter((r) => r.membershipId === p.membershipId).map((r) => r.id)).toEqual([row.id]);
    expect((await api(B, B).get('/account/export').expect(200)).body.fixedShifts).toEqual([]);
  });

  it('görev verme yetkisi olmayan planlamacı görevli satır yazamaz', async () => {
    const p = await staff();
    const planner = await staff();
    const role = (await api(A).get('/roles').expect(200)).body.find((r: any) => r.name === 'Personel');
    const own = await db.query(`SELECT gen_random_uuid() AS id`);
    await db.query(`INSERT INTO roles (id, account_id, name, updated_at) VALUES ($1, $2, 'Planlamacı', now())`, [own.rows[0].id, A.accountId]);
    await db.query(`INSERT INTO role_permissions (id, role_id, permission, scope, account_id) SELECT gen_random_uuid(), $1, permission, scope, account_id FROM role_permissions WHERE role_id = $2 AND permission <> 'SHIFT_VIEW'`, [own.rows[0].id, role.id]);
    for (const x of ['SHIFT_VIEW', 'SHIFT_MANAGE']) await db.query(`INSERT INTO role_permissions (id, role_id, permission, scope, account_id) VALUES (gen_random_uuid(), $1, $2, 'BRANCH', $3)`, [own.rows[0].id, x, A.accountId]);
    await db.query(`UPDATE memberships SET role_id = $2 WHERE id = $1`, [planner.membershipId, own.rows[0].id]);
    await add(p, { taskTitle: 'Servis' }, planner).expect(403);
    const plain = (await add(p, {}, planner).expect(201)).body.items[0];
    await api(planner).patch(`/fixed-shifts/${plain.id}`).send({ taskTitle: 'Servis' }).expect(403);
    const withTask = (await add(p, { weekdays: [5], taskTitle: 'Servis' }).expect(201)).body.items[0];
    await api(planner).delete(`/fixed-shifts/${withTask.id}`).expect(403);
  });
});
