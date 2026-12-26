/**
 * Vardiyanın kaynağı (elle, öneri, şablon, kopya, açık vardiya), hazırlayanı ve
 * yayınlayanı; görevin planlı ve gerçek süresi; görevlerin tarih aralığıyla okunması.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { addDays, localParts } from '../src/workforce/availability';
import { mondayOf } from '../src/workforce/shift-template';
import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';

interface Person {
  token: string;
  membershipId: string;
}
const TZ = 'Europe/Istanbul';
const at = (day: string, hm: string) => new Date(`${day}T${hm}:00+03:00`).toISOString();

describe('vardiya kaynağı ve görev takvimi', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let B: SignedUp;
  let kadikoyId: string;
  let mgr: Person;
  let kmgr: Person;
  let ayse: Person;
  let mehmet: Person;
  const week = (n: number) => addDays(mondayOf(localParts(new Date(), TZ).day), 7 * n);
  const api = (p: { token: string }, account: SignedUp = A) => as(app, p.token, account.accountId);

  async function invite(roleName: string, units: object[], name: string): Promise<Person> {
    const roles = await api(A).get('/roles').expect(200);
    const role = roles.body.find((r: any) => r.name === roleName);
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('kaynak'), roleId: role.id, units }).expect(201);
    const acc = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: name, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    return { token: acc.body.accessToken, membershipId: acc.body.membershipId };
  }
  const shiftsOf = async (p: { token: string }, weekStart: string, membershipId?: string) =>
    (await api(p).get(`/shifts?from=${at(weekStart, '00:00')}&to=${at(addDays(weekStart, 7), '00:00')}${membershipId ? `&membershipId=${membershipId}` : ''}`).expect(200)).body as any[];

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Kaynak Kafe');
    B = await signup(app, 'Kaynak Restoran');
    kadikoyId = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    mgr = await invite('Şube Müdürü', [{ branchId: A.branchId }], 'Müdür Merkez');
    kmgr = await invite('Şube Müdürü', [{ branchId: kadikoyId }], 'Müdür Kadıköy');
    ayse = await invite('Personel', [{ branchId: A.branchId }], 'Ayşe Yılmaz');
    mehmet = await invite('Personel', [{ branchId: A.branchId }], 'Mehmet Demir');
  });
  afterAll(async () => {
    await db.end();
    await app.close();
  });

  describe('vardiya kaynağı', () => {
    it('elle yazılan vardiya: hazırlayan ve yayınlayan aynı kişi; personel yalnız kaynağı görür', async () => {
      const w = week(1);
      const made = await api(mgr).post('/shifts').send({ branchId: A.branchId, membershipId: ayse.membershipId, startsAt: at(w, '09:00'), endsAt: at(w, '17:00') }).expect(201);
      expect(made.body).toMatchObject({ source: 'MANUAL', proposedByName: 'Müdür Merkez', approvedByName: 'Müdür Merkez' });
      const own = (await shiftsOf(ayse, w)).find((s) => s.id === made.body.id);
      expect(own.source).toBe('MANUAL');
      expect(own).not.toHaveProperty('proposedByName');
      // Saat düzeltmesi kaynağı değiştirmez.
      const edited = await api(A).patch(`/shifts/${made.body.id}`).send({ endsAt: at(w, '18:00') }).expect(200);
      expect(edited.body).toMatchObject({ source: 'MANUAL', proposedByName: 'Müdür Merkez' });
    });

    it('bu alanlardan önceki kayıtta üçü de boş döner', async () => {
      const w = week(1);
      const id = (await shiftsOf(mgr, w))[0].id;
      await db.query('UPDATE shifts SET source = NULL, proposed_by_id = NULL, approved_by_id = NULL WHERE id = $1', [id]);
      expect((await shiftsOf(mgr, w)).find((s) => s.id === id)).toMatchObject({ source: null, proposedByName: null, approvedByName: null });
    });

    it('hafta kopyası ve şablon; şablondan taslağa yazılıp başkasının onayladığı vardiya', async () => {
      await api(mgr).post('/shift-templates/copy-week/apply').send({ branchId: A.branchId, fromWeek: week(1), weekStart: week(2), mode: 'ADD' }).expect((r) => expect([200, 201]).toContain(r.status));
      expect((await shiftsOf(mgr, week(2))).map((s) => s.source)).toEqual(['COPY']);
      const t = await api(mgr)
        .post('/shift-templates')
        .send({ branchId: A.branchId, name: 'Kaynak', slots: [{ weekday: 2, start: '09:00', end: '17:00', membershipId: mehmet.membershipId }] })
        .expect(201);
      await api(mgr).post(`/shift-templates/${t.body.id}/apply`).send({ weekStart: week(2), mode: 'ADD' }).expect((r) => expect([200, 201]).toContain(r.status));
      expect((await shiftsOf(mgr, week(2), mehmet.membershipId)).map((s) => s.source)).toEqual(['TEMPLATE']);
      await api(mgr).post(`/shift-templates/${t.body.id}/apply`).send({ weekStart: week(3), mode: 'ADD', target: 'draft' }).expect((r) => expect([200, 201]).toContain(r.status));
      const range = { branchId: A.branchId, from: at(week(3), '00:00'), to: at(week(4), '00:00') };
      const drafts = await api(mgr).get(`/shift-drafts?branchId=${A.branchId}&from=${range.from}&to=${range.to}`).expect(200);
      expect(drafts.body.map((d: any) => d.source)).toEqual(['TEMPLATE']);
      await api(A).post('/shift-drafts/approve').send(range).expect((r) => expect([200, 201]).toContain(r.status));
      expect((await shiftsOf(mgr, week(3)))[0]).toMatchObject({ source: 'TEMPLATE', proposedByName: 'Müdür Merkez', approvedByName: 'Hesap Sahibi' });
    });

    it('plan önerisi ve açık vardiya: açık vardiyada başvuran hazırlayan sayılır', async () => {
      const w = week(4);
      await api(mgr)
        .post('/shift-suggestions/apply')
        .send({ branchId: A.branchId, weekStart: w, items: [{ membershipId: ayse.membershipId, startsAt: at(w, '09:00'), endsAt: at(w, '17:00') }] })
        .expect(201);
      expect((await shiftsOf(mgr, w, ayse.membershipId))[0]).toMatchObject({ source: 'SUGGESTION', proposedByName: 'Müdür Merkez' });
      const open = await api(mgr).post('/open-shifts').send({ branchId: A.branchId, startsAt: at(w, '09:00'), endsAt: at(w, '17:00') }).expect(201);
      const openId = open.body.id ?? open.body[0]?.id ?? open.body.items?.[0]?.id;
      await api(mehmet).post(`/open-shifts/${openId}/apply`).send({}).expect((r) => expect([200, 201]).toContain(r.status));
      const app1 = await db.query('SELECT id FROM open_shift_applications WHERE open_shift_id = $1', [openId]);
      await api(mgr).post(`/open-shifts/${openId}/select`).send({ applicationId: app1.rows[0].id }).expect((r) => expect([200, 201]).toContain(r.status));
      expect((await shiftsOf(mgr, w, mehmet.membershipId))[0]).toMatchObject({ source: 'OPEN_SHIFT', proposedByName: 'Mehmet Demir', approvedByName: 'Müdür Merkez' });
    });
  });

  describe('görevin planlı ve gerçek süresi', () => {
    const today = () => localParts(new Date(), TZ).day;
    const make = (body: object) => api(mgr).post('/tasks').send({ branchId: A.branchId, assigneeId: ayse.membershipId, title: 'Depo sayımı', ...body });

    it('başlatılır, bitirilir; gerçek süre planlananla karşılaştırılır; ikinci başlatma ilkini değiştirmez', async () => {
      const day = addDays(today(), 1);
      const task = await make({ plannedStartAt: at(day, '09:00'), dueAt: at(day, '10:30') }).expect(201);
      expect(task.body).toMatchObject({ plannedStartAt: at(day, '09:00'), dueAt: at(day, '10:30'), plannedMinutes: 90, startedAt: null, actualMinutes: null });
      const started = await api(ayse).post(`/tasks/${task.body.id}/start`).send({}).expect(200);
      expect(started.body).toMatchObject({ status: 'OPEN', startedByName: 'Ayşe Yılmaz' });
      const again = await api(mgr).post(`/tasks/${task.body.id}/start`).send({}).expect(200);
      expect(again.body).toMatchObject({ startedAt: started.body.startedAt, startedByName: 'Ayşe Yılmaz' });
      await db.query(`UPDATE tasks SET started_at = started_at - interval '40 minutes' WHERE id = $1`, [task.body.id]);
      const done = await api(ayse).post(`/tasks/${task.body.id}/complete`).send({ done: true }).expect(201);
      expect(done.body).toMatchObject({ status: 'DONE', plannedMinutes: 90, actualMinutes: 40, durationDifferenceMinutes: -50 });
      const late = await api(ayse).post(`/tasks/${task.body.id}/start`).send({}).expect(409);
      expect(late.body.code).toBe('TASK_DONE');
    });

    it('başlatılmadan bitirilen görev çalışır; başlatma geri alınabilir', async () => {
      const task = await make({ dueAt: at(addDays(today(), 1), '12:00') }).expect(201);
      expect(task.body).toMatchObject({ plannedStartAt: null, plannedMinutes: null });
      await api(ayse).post(`/tasks/${task.body.id}/start`).send({}).expect(200);
      expect((await api(ayse).post(`/tasks/${task.body.id}/start`).send({ started: false }).expect(200)).body.startedAt).toBeNull();
      const done = await api(ayse).post(`/tasks/${task.body.id}/complete`).send({ done: true }).expect(201);
      expect(done.body).toMatchObject({ status: 'DONE', startedAt: null, actualMinutes: null, durationDifferenceMinutes: null });
      expect(done.body.completedAt).toBeTruthy();
    });

    it('yetki: atanmamış kişi, başka şube müdürü ve başka hesap başlatamaz', async () => {
      const task = await make({}).expect(201);
      const url = `/tasks/${task.body.id}/start`;
      await api(mehmet).post(url).send({}).expect((r) => expect([403, 404]).toContain(r.status));
      await api(kmgr).post(url).send({}).expect(404);
      await api(B, B).post(url).send({}).expect(404);
      expect((await api(mgr).get(`/tasks/${task.body.id}`).expect(200)).body.startedAt).toBeNull();
    });

    it('planlanan başlama bitişten sonra olamaz; yalnız son zamanı gönderen eski ekran reddedilmez', async () => {
      const day = addDays(today(), 2);
      await make({ plannedStartAt: at(day, '11:00'), dueAt: at(day, '10:00') }).expect(400);
      const task = await make({ plannedStartAt: at(day, '14:00'), dueAt: at(day, '15:00') }).expect(201);
      const moved = await api(mgr).patch(`/tasks/${task.body.id}`).send({ dueAt: at(day, '10:00') }).expect(200);
      expect(moved.body).toMatchObject({ plannedStartAt: at(day, '09:00'), dueAt: at(day, '10:00'), plannedMinutes: 60 });
      await api(mgr).patch(`/tasks/${task.body.id}`).send({ plannedStartAt: at(day, '10:00') }).expect(400);
      expect((await api(mgr).patch(`/tasks/${task.body.id}`).send({ plannedStartAt: null }).expect(200)).body.plannedStartAt).toBeNull();
    });

    it('görevin adını değiştiren istek, aynı anda değişen son zamanı ve başlamayı eskisine döndürmez', async () => {
      const day = addDays(today(), 3);
      const task = await make({ plannedStartAt: at(day, '09:00'), dueAt: at(day, '10:00') }).expect(201);
      await db.query('BEGIN');
      await db.query(`UPDATE tasks SET planned_start_at = $2::timestamptz AT TIME ZONE 'UTC', due_at = $3::timestamptz AT TIME ZONE 'UTC' WHERE id = $1`, [task.body.id, at(day, '14:00'), at(day, '16:00')]);
      const rename = api(mgr).patch(`/tasks/${task.body.id}`).send({ title: 'Yeni ad' }).then((r) => r);
      await new Promise((r) => setTimeout(r, 700));
      await db.query('COMMIT');
      expect((await rename).status).toBe(200);
      expect((await api(mgr).get(`/tasks/${task.body.id}`).expect(200)).body).toMatchObject({ title: 'Yeni ad', plannedStartAt: at(day, '14:00'), dueAt: at(day, '16:00') });
    });
  });

  describe('görev takvimi', () => {
    it('tarih aralığı ve tek kişi süzgeci; gün şubenin saatine göre; kapsam dışı görünmez', async () => {
      const day = addDays(localParts(new Date(), TZ).day, 20);
      const add = (membershipId: string, title: string, start: string, end: string, branchId = A.branchId) =>
        api(A).post('/tasks').send({ branchId, assigneeId: membershipId, title, plannedStartAt: start, dueAt: end }).expect(201);
      // İstanbul 00:30, UTC'de bir önceki gündür.
      await add(ayse.membershipId, 'Gece', at(day, '00:30'), at(day, '02:00'));
      await add(ayse.membershipId, 'Ertesi', at(addDays(day, 1), '09:00'), at(addDays(day, 1), '10:00'));
      await add(ayse.membershipId, 'Dışarıda', at(addDays(day, 2), '00:00'), at(addDays(day, 2), '01:00'));
      await add(mehmet.membershipId, 'Başkası', at(day, '09:00'), at(day, '10:00'));
      const url = `/tasks/calendar?from=${day}&to=${addDays(day, 1)}`;
      const one = await api(mgr).get(`${url}&membershipId=${ayse.membershipId}`).expect(200);
      expect(one.body.items.map((t: any) => [t.day, t.title])).toEqual([[day, 'Gece'], [addDays(day, 1), 'Ertesi']]);
      expect(one.body).toMatchObject({ from: day, to: addDays(day, 1), truncated: false, summary: { total: 2, open: 2, inProgress: 0, done: 0, plannedMinutes: 150, actualMinutes: 0 } });
      expect((await api(mgr).get(url).expect(200)).body.items).toHaveLength(3);
      expect((await api(ayse).get(url).expect(200)).body.items.map((t: any) => t.title)).toEqual(['Gece', 'Ertesi']);
      expect((await api(ayse).get(`${url}&membershipId=${mehmet.membershipId}`).expect(200)).body.items).toEqual([]);
      expect((await api(kmgr).get(url).expect(200)).body.items).toEqual([]);
      expect((await api(B, B).get(`${url}&membershipId=${ayse.membershipId}`).expect(200)).body.items).toEqual([]);
    });

    it('bozuk ya da çok uzun aralık reddedilir', async () => {
      await api(mgr).get('/tasks/calendar?from=2027-03-02&to=2027-03-01').expect(400);
      await api(mgr).get('/tasks/calendar?from=2027-02-30&to=2027-03-01').expect(400);
      await api(mgr).get('/tasks/calendar?from=2027-01-01&to=2027-06-01').expect(400);
    });
  });
});
