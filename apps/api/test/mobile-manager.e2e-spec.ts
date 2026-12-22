/**
 * Telefon uygulamasındaki yönetici ekranlarının kullandığı uçlar (21. aşama):
 * yetkili şubeler, bekleyen izinler, ekip görevleri, günlük satış özeti ve
 * bildirimin ilgili kayda götüren bilgisi. Personel bu uçlardan bir şey
 * göremez.
 */
import { INestApplication } from '@nestjs/common';
import request from 'supertest';

import { MemoryChannel } from '../src/notifications/channels';
import { as, createTestApp, signup, SignedUp, uniqueEmail } from './helpers';

const DAY = 86_400_000;
const dayOf = (days: number) => new Date(Date.now() + days * DAY).toISOString().slice(0, 10);
const flush = () => new Promise((r) => setTimeout(r, 50));

interface Person {
  token: string;
  membershipId: string;
}

describe('telefonda yönetici ekranları', () => {
  let app: INestApplication;
  const channel = new MemoryChannel();
  let A: SignedUp;
  let B: SignedUp;
  let kadikoyId: string;
  let staff: Person;
  let staff2: Person;
  let mgr: Person;
  let lead: Person;

  const api = (p: { token: string }, account = A) => as(app, p.token, account.accountId);

  async function invite(roleName: string, units: object[]): Promise<Person> {
    const roles = await api(A).get('/roles').expect(200);
    const role = roles.body.find((r: any) => r.name === roleName);
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('mobil'), roleId: role.id, units }).expect(201);
    const acc = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: `${roleName} Kişi`, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    return { token: acc.body.accessToken, membershipId: acc.body.membershipId };
  }

  beforeAll(async () => {
    app = await createTestApp({ notificationChannels: [channel] });
    A = await signup(app, 'Mobil Kafe');
    B = await signup(app, 'Başka Kafe');
    kadikoyId = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    staff = await invite('Personel', [{ branchId: A.branchId }]);
    staff2 = await invite('Personel', [{ branchId: kadikoyId }]);
    mgr = await invite('Şube Müdürü', [{ branchId: A.branchId }]);
    lead = await invite('Vardiya Sorumlusu', [{ branchId: kadikoyId }]);
  });
  afterAll(() => app.close());

  describe('GET /me/branches', () => {
    const ids = (body: any[]) => body.map((b) => b.id).sort();

    it('hesap sahibi bütün aktif şubelerde görev açabilir', async () => {
      const res = await api(A).get('/me/branches?permission=TASK_MANAGE').expect(200);
      expect(ids(res.body)).toEqual([A.branchId, kadikoyId].sort());
      expect(res.body[0]).toEqual({ id: expect.any(String), name: expect.any(String), businessId: A.businessId, businessName: 'Mobil Kafe', timezone: 'Europe/Istanbul' });
    });

    it('şubenin kendi saat dilimi işletmeninkinin önüne geçer', async () => {
      await api(A).patch('/branches/' + kadikoyId).send({ timezone: 'Europe/Berlin' }).expect(200);
      const zones = async () => Object.fromEntries((await api(A).get('/me/branches?permission=TASK_MANAGE').expect(200)).body.map((b: any) => [b.id, b.timezone]));
      expect(await zones()).toEqual({ [A.branchId]: 'Europe/Istanbul', [kadikoyId]: 'Europe/Berlin' });
      await api(A).patch('/branches/' + kadikoyId).send({ timezone: null }).expect(200);
      expect((await zones())[kadikoyId]).toBe('Europe/Istanbul');
    });

    it('şube müdürü ve vardiya sorumlusu yalnızca kendi şubelerini alır', async () => {
      expect(ids((await api(mgr).get('/me/branches?permission=TASK_MANAGE').expect(200)).body)).toEqual([A.branchId]);
      expect(ids((await api(mgr).get('/me/branches?permission=SALES_VIEW').expect(200)).body)).toEqual([A.branchId]);
      expect(ids((await api(lead).get('/me/branches?permission=TASK_MANAGE').expect(200)).body)).toEqual([kadikoyId]);
      // Vardiya sorumlusu izin onaylayamaz.
      expect((await api(lead).get('/me/branches?permission=LEAVE_APPROVE').expect(200)).body).toEqual([]);
    });

    it('personel yönetim izniyle şube göremez; kendi kapsamı da şube saymaz', async () => {
      expect((await api(staff).get('/me/branches?permission=TASK_MANAGE').expect(200)).body).toEqual([]);
      expect((await api(staff).get('/me/branches?permission=TASK_VIEW').expect(200)).body).toEqual([]);
    });

    it('arşivlenen şube listeden çıkar, başka hesabın şubesi hiç gelmez', async () => {
      const temp = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Geçici' }).expect(201)).body.id;
      expect(ids((await api(A).get('/me/branches?permission=TASK_MANAGE').expect(200)).body)).toContain(temp);
      await api(A).post(`/branches/${temp}/archive`).expect((r) => expect([200, 201]).toContain(r.status));
      expect(ids((await api(A).get('/me/branches?permission=TASK_MANAGE').expect(200)).body)).not.toContain(temp);
      expect(ids((await api(B, B).get('/me/branches?permission=TASK_MANAGE').expect(200)).body)).toEqual([B.branchId]);
    });

    it('izin adı zorunlu ve bilinen bir izin olmalı', async () => {
      await api(A).get('/me/branches').expect(400);
      await api(A).get('/me/branches?permission=HER_SEY').expect(400);
    });
  });

  describe('bekleyen izinler', () => {
    it('müdür kendi şubesindeki bekleyenleri görür, onaylar ya da notla reddeder', async () => {
      const l1 = (await api(staff).post('/leaves').send({ type: 'ANNUAL', startDate: dayOf(20), endDate: dayOf(21) }).expect(201)).body;
      const l2 = (await api(staff).post('/leaves').send({ type: 'EXCUSE', startDate: dayOf(25), endDate: dayOf(25) }).expect(201)).body;
      const other = (await api(staff2).post('/leaves').send({ type: 'SICK', startDate: dayOf(20), endDate: dayOf(20) }).expect(201)).body;

      const pending = (await api(mgr).get('/leaves?status=PENDING').expect(200)).body;
      const pendingIds = pending.map((l: any) => l.id);
      expect(pendingIds).toEqual(expect.arrayContaining([l1.id, l2.id]));
      expect(pendingIds).not.toContain(other.id);
      expect(pending.find((l: any) => l.id === l1.id)).toMatchObject({ personName: 'Personel Kişi', days: 2, canDecide: true });

      await api(mgr).post(`/leaves/${l1.id}/decide`).send({ decision: 'APPROVED' }).expect(201);
      const rejected = await api(mgr).post(`/leaves/${l2.id}/decide`).send({ decision: 'REJECTED', note: 'O gün sayım var' }).expect(201);
      expect(rejected.body).toMatchObject({ status: 'REJECTED', decisionNote: 'O gün sayım var' });
      // Başka şubenin talebine karar veremez; karar verilmiş talep yeniden karara açılmaz.
      await api(mgr).post(`/leaves/${other.id}/decide`).send({ decision: 'APPROVED' }).expect((r) => expect([403, 404]).toContain(r.status));
      await api(mgr).post(`/leaves/${l1.id}/decide`).send({ decision: 'REJECTED' }).expect((r) => expect(r.status).toBeGreaterThanOrEqual(400));
      expect((await api(mgr).get('/leaves?status=PENDING').expect(200)).body.map((l: any) => l.id)).not.toContain(l1.id);
    });

    it('personel izin listesini göremez ve karar veremez', async () => {
      await api(staff).get('/leaves?status=PENDING').expect(403);
      const mine = (await api(staff2).post('/leaves').send({ type: 'ANNUAL', startDate: dayOf(40), endDate: dayOf(40) }).expect(201)).body;
      await api(staff).post(`/leaves/${mine.id}/decide`).send({ decision: 'APPROVED' }).expect(403);
    });
  });

  describe('ekip görevleri', () => {
    it('müdür şubesinin personelini görür, görev atar ve takip eder', async () => {
      const people = (await api(mgr).get(`/branches/${A.branchId}/staff`).expect(200)).body;
      expect(people.map((p: any) => p.membershipId)).toEqual(expect.arrayContaining([staff.membershipId, mgr.membershipId]));
      expect(people.map((p: any) => p.membershipId)).not.toContain(staff2.membershipId);

      const due = new Date(Date.now() + DAY).toISOString();
      const task = (
        await api(mgr)
          .post('/tasks')
          .send({ branchId: A.branchId, title: 'Vitrin temizliği', assigneeId: staff.membershipId, dueAt: due, checklist: ['Camlar', 'Raflar'] })
          .expect(201)
      ).body;
      expect(task).toMatchObject({ assigneeName: 'Personel Kişi', canManage: true, status: 'OPEN' });

      const open = (await api(mgr).get(`/tasks?status=OPEN&branchId=${A.branchId}`).expect(200)).body;
      expect(open.map((t: any) => t.id)).toContain(task.id);

      await api(staff).post(`/tasks/${task.id}/complete`).send({ done: true }).expect(201);
      const done = (await api(mgr).get('/tasks?status=DONE').expect(200)).body.find((t: any) => t.id === task.id);
      expect(done).toMatchObject({ status: 'DONE', completedByName: 'Personel Kişi' });
    });

    it('başka şubede görev açamaz; personel görev açamaz', async () => {
      await api(mgr).post('/tasks').send({ branchId: kadikoyId, title: 'Yetkisiz' }).expect(403);
      await api(staff).post('/tasks').send({ branchId: A.branchId, title: 'Kendime' }).expect(403);
      await api(staff).get(`/branches/${A.branchId}/staff`).expect(403);
    });
  });

  describe('günlük satış özeti', () => {
    it('müdür şubesinin günlük özetini alır; personel alamaz', async () => {
      const res = await api(mgr).get(`/overview/daily?branchId=${A.branchId}`).expect(200);
      expect(res.body).toMatchObject({ isToday: true, sales: { total: { day: { net: 0 } } } });
      expect(res.body.sales.branches.map((b: any) => b.id)).toEqual([A.branchId]);
      await api(mgr).get(`/overview/daily?branchId=${kadikoyId}`).expect(403);
      await api(staff).get('/overview/daily').expect(403);
    });
  });

  describe('bildirimden ilgili ekrana', () => {
    it('telefon bildirimi izin talebinin kimliğini taşır', async () => {
      channel.sent.length = 0;
      const leave = (await api(staff).post('/leaves').send({ type: 'ANNUAL', startDate: dayOf(60), endDate: dayOf(60) }).expect(201)).body;
      await flush();
      const toMgr = channel.sent.find((n) => n.membershipId === mgr.membershipId && n.kind === 'LEAVE_REQUESTED');
      expect(toMgr).toMatchObject({ entityType: 'LEAVE', entityId: leave.id });
    });

    it('görev tamamlandı bildirimi görevin kimliğini taşır', async () => {
      const task = (await api(mgr).post('/tasks').send({ branchId: A.branchId, title: 'Sayım', assigneeId: staff.membershipId }).expect(201)).body;
      channel.sent.length = 0;
      await api(staff).post(`/tasks/${task.id}/complete`).send({ done: true }).expect(201);
      await flush();
      expect(channel.sent.find((n) => n.kind === 'TASK_COMPLETED')).toMatchObject({ membershipId: mgr.membershipId, entityType: 'TASK', entityId: task.id });
    });
  });
});
