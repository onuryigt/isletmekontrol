/**
 * Vardiya, giriş-çıkış, görev, izin ve parola sıfırlama: gerçek PostgreSQL
 * ve kısıtlı uygulama rolüyle uçtan uca. Kapsam kuralları ve hesaplar arası
 * ayrım her işlev için ayrıca denenir.
 */
import { INestApplication } from '@nestjs/common';
import request from 'supertest';

import { MemoryMailSender } from '../src/mail/mail';
import { as, createTestApp, signup, SignedUp, uniqueEmail } from './helpers';

const DAY = 86_400_000;
/** Bugünden n gün sonra, verilen UTC saatinde. */
const at = (days: number, hour: number) => {
  const d = new Date(Date.now() + days * DAY);
  d.setUTCHours(hour, 0, 0, 0);
  return d.toISOString();
};
const dayOf = (days: number) => new Date(Date.now() + days * DAY).toISOString().slice(0, 10);

// Kadıköy şubesinin konumu ve ondan uzak/yakın noktalar.
const KADIKOY = { latitude: 40.9903, longitude: 29.0287 };
const NEAR = { latitude: 40.9906, longitude: 29.0287 }; // ≈ 33 m
const FAR = { latitude: 41.0003, longitude: 29.0287 }; // ≈ 1,1 km

interface Person {
  token: string;
  email: string;
  membershipId: string;
}

describe('personel işlevleri', () => {
  let app: INestApplication;
  const mail = new MemoryMailSender();
  let A: SignedUp;
  let B: SignedUp;
  let kadikoyId: string;
  let s1: Person; // Merkez personeli
  let s2: Person; // Kadıköy personeli
  let mgr: Person; // Merkez şube müdürü
  let ownerMembershipId: string;

  const server = () => app.getHttpServer();
  const api = (p: { token: string }, account = A) => as(app, p.token, account.accountId);

  async function invite(roleName: string, units: object[]): Promise<Person> {
    const roles = await api(A).get('/roles').expect(200);
    const role = roles.body.find((r: any) => r.name === roleName);
    const email = uniqueEmail('personel');
    const inv = await api(A).post('/invitations').send({ email, roleId: role.id, units }).expect(201);
    const acc = await request(server())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: `${roleName} Kişi`, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    return { token: acc.body.accessToken, email, membershipId: acc.body.membershipId };
  }

  beforeAll(async () => {
    app = await createTestApp({ mail });
    A = await signup(app, 'A Kafe');
    B = await signup(app, 'B Restoran');
    const branch = await api(A)
      .post('/branches')
      .send({ businessId: A.businessId, name: 'Kadıköy', ...KADIKOY, geofenceRadiusM: 100 })
      .expect(201);
    kadikoyId = branch.body.id;
    s1 = await invite('Personel', [{ branchId: A.branchId }]);
    s2 = await invite('Personel', [{ branchId: kadikoyId }]);
    mgr = await invite('Şube Müdürü', [{ branchId: A.branchId }]);
    const access = await api(A).get('/me/access').expect(200);
    ownerMembershipId = access.body.membershipId;
  });
  afterAll(() => app.close());

  describe('vardiya', () => {
    let s1ShiftId: string;

    it('şube müdürü kendi şubesindeki personele vardiya yazar', async () => {
      const res = await api(mgr)
        .post('/shifts')
        .send({ branchId: A.branchId, membershipId: s1.membershipId, startsAt: at(2, 9), endsAt: at(2, 17), note: 'Açılış' })
        .expect(201);
      expect(res.body).toMatchObject({ branchName: 'Merkez', personName: 'Personel Kişi', note: 'Açılış' });
      s1ShiftId = res.body.id;
    });

    it('başka şubeye ya da orada çalışmayan kişiye vardiya yazılamaz', async () => {
      await api(mgr)
        .post('/shifts')
        .send({ branchId: kadikoyId, membershipId: s2.membershipId, startsAt: at(2, 9), endsAt: at(2, 17) })
        .expect(403);
      const res = await api(A)
        .post('/shifts')
        .send({ branchId: kadikoyId, membershipId: s1.membershipId, startsAt: at(2, 9), endsAt: at(2, 17) })
        .expect(400);
      expect(res.body.message).toContain('çalışmıyor');
    });

    it('çakışan ya da ters saatli vardiya reddedilir', async () => {
      await api(mgr)
        .post('/shifts')
        .send({ branchId: A.branchId, membershipId: s1.membershipId, startsAt: at(2, 16), endsAt: at(2, 20) })
        .expect(409);
      await api(mgr)
        .post('/shifts')
        .send({ branchId: A.branchId, membershipId: s1.membershipId, startsAt: at(3, 17), endsAt: at(3, 9) })
        .expect(400);
    });

    it('personel yalnızca kendi vardiyasını görür ve vardiya yazamaz', async () => {
      await api(A)
        .post('/shifts')
        .send({ branchId: kadikoyId, membershipId: s2.membershipId, startsAt: at(2, 9), endsAt: at(2, 17) })
        .expect(201);
      const mine = await api(s1).get('/shifts').expect(200);
      expect(mine.body.map((s: any) => s.id)).toEqual([s1ShiftId]);
      await api(s1)
        .post('/shifts')
        .send({ branchId: A.branchId, membershipId: s1.membershipId, startsAt: at(4, 9), endsAt: at(4, 17) })
        .expect(403);
      // Müdür Kadıköy'deki vardiyayı görmez.
      const managerView = await api(mgr).get('/shifts').expect(200);
      expect(managerView.body.every((s: any) => s.branchId === A.branchId)).toBe(true);
    });

    it('vardiya güncellenir ve silinir; başka hesap göremez', async () => {
      const upd = await api(mgr).patch(`/shifts/${s1ShiftId}`).send({ endsAt: at(2, 18) }).expect(200);
      expect(upd.body.endsAt).toBe(at(2, 18));
      await api(B, B).patch(`/shifts/${s1ShiftId}`).send({ endsAt: at(2, 19) }).expect(404);
      const bList = await api(B, B).get('/shifts').expect(200);
      expect(bList.body).toEqual([]);
      const temp = await api(mgr)
        .post('/shifts')
        .send({ branchId: A.branchId, membershipId: s1.membershipId, startsAt: at(8, 9), endsAt: at(8, 12) })
        .expect(201);
      await api(mgr).delete(`/shifts/${temp.body.id}`).expect(200);
    });
  });

  describe('giriş-çıkış', () => {
    let s1RecordId: string;
    let s2RecordId: string;

    it('personel ekranı çalıştığı şubeyi ve yaklaşan vardiyasını verir', async () => {
      const me = await api(s1).get('/attendance/me').expect(200);
      expect(me.body.open).toBeNull();
      expect(me.body.branches).toEqual([
        expect.objectContaining({ id: A.branchId, name: 'Merkez', requiresLocation: false }),
      ]);
      expect(me.body.upcomingShifts.length).toBeGreaterThan(0);
    });

    it('konum çemberi olmayan şubede giriş ve çıkış', async () => {
      const inRes = await api(s1).post('/attendance/clock-in').send({}).expect(201);
      expect(inRes.body).toMatchObject({ branchId: A.branchId, source: 'SELF', clockOutAt: null });
      s1RecordId = inRes.body.id;
      const again = await api(s1).post('/attendance/clock-in').send({}).expect(409);
      expect(again.body.message).toContain('Zaten giriş');
      const out = await api(s1).post('/attendance/clock-out').send({}).expect(201);
      expect(out.body.clockOutAt).not.toBeNull();
      await api(s1).post('/attendance/clock-out').send({}).expect(409);
    });

    it('konum çemberi olan şubede konumsuz ya da uzaktan giriş reddedilir', async () => {
      const noLoc = await api(s2).post('/attendance/clock-in').send({}).expect(400);
      expect(noLoc.body.message).toContain('konum');
      const far = await api(s2).post('/attendance/clock-in').send({ ...FAR, accuracyM: 20 }).expect(400);
      expect(far.body.message).toContain('uzaktasınız');
      const near = await api(s2).post('/attendance/clock-in').send({ ...NEAR, accuracyM: 20 }).expect(201);
      expect(near.body.branchId).toBe(kadikoyId);
      expect(near.body.clockInDistanceM).toBeLessThan(100);
      s2RecordId = near.body.id;
      // Çıkışta konum zorunlu değil.
      await api(s2).post('/attendance/clock-out').send({}).expect(201);
    });

    it('çalışmadığı şubede giriş yapılamaz', async () => {
      await api(s1).post('/attendance/clock-in').send({ branchId: kadikoyId, ...NEAR }).expect(400);
    });

    it('personel yalnızca kendi kayıtlarını, müdür şubesininkileri görür', async () => {
      const mine = await api(s1).get('/attendance').expect(200);
      expect(mine.body.map((r: any) => r.membershipId)).toEqual([s1.membershipId]);
      const managerView = await api(mgr).get('/attendance').expect(200);
      const ids = managerView.body.map((r: any) => r.id);
      expect(ids).toContain(s1RecordId);
      expect(ids).not.toContain(s2RecordId);
      const bView = await api(B, B).get('/attendance').expect(200);
      expect(bView.body).toEqual([]);
    });

    it('müdür kaydı düzeltir; kendi kaydına ve başka şubeye dokunamaz', async () => {
      const fixed = await api(mgr)
        .patch(`/attendance/${s1RecordId}`)
        .send({ clockInAt: at(-1, 8), clockOutAt: at(-1, 16), note: 'Unutmuş', reason: 'Çıkışı unutmuş' })
        .expect(200);
      expect(fixed.body).toMatchObject({ edited: true, note: 'Unutmuş' });
      await api(mgr).patch(`/attendance/${s2RecordId}`).send({ note: 'x' }).expect(403);
      await api(mgr)
        .post('/attendance')
        .send({ membershipId: mgr.membershipId, branchId: A.branchId, clockInAt: at(-2, 8), clockOutAt: at(-2, 16) })
        .expect(403);
      const added = await api(mgr)
        .post('/attendance')
        .send({ membershipId: s1.membershipId, branchId: A.branchId, clockInAt: at(-3, 8), clockOutAt: at(-3, 16) })
        .expect(201);
      expect(added.body.source).toBe('MANAGER');
      // Aynı saatlere ikinci kayıt çakışır.
      await api(mgr)
        .post('/attendance')
        .send({ membershipId: s1.membershipId, branchId: A.branchId, clockInAt: at(-3, 10), clockOutAt: at(-3, 12) })
        .expect(409);
      await api(mgr).delete(`/attendance/${added.body.id}`).expect(400);
      await api(mgr).delete(`/attendance/${added.body.id}`).send({ reason: 'Yanlış kişiye eklendi' }).expect(200);
      await api(s1).patch(`/attendance/${s1RecordId}`).send({ note: 'x' }).expect(403);
    });
  });

  describe('görevler', () => {
    let openTaskId: string;
    let mgrTaskId: string;

    it('müdür şubesine kontrol listeli görev açar; personel görür', async () => {
      const res = await api(mgr)
        .post('/tasks')
        .send({ branchId: A.branchId, title: 'Kapanış temizliği', checklist: ['Yerler', 'Tezgâh'], dueAt: at(1, 20) })
        .expect(201);
      expect(res.body).toMatchObject({ status: 'OPEN', assigneeId: null, canManage: true });
      // 43. aşama: maddeler kimlik, fotoğraf zorunluluğu, not ve işaretleyen bilgisiyle döner.
      const item = (text: string) => ({ id: expect.any(String), text, done: false, photoRequired: false, note: null, doneAt: null, doneByName: null, photoCount: 0 });
      expect(res.body.checklist).toEqual([item('Yerler'), item('Tezgâh')]);
      openTaskId = res.body.id;
      const s1View = await api(s1).get('/tasks').expect(200);
      expect(s1View.body).toEqual([expect.objectContaining({ id: openTaskId, canComplete: true, canManage: false })]);
      const s2View = await api(s2).get('/tasks').expect(200);
      expect(s2View.body).toEqual([]);
    });

    it('görev şubede çalışmayan kişiye atanamaz; personel görev açamaz', async () => {
      await api(mgr).post('/tasks').send({ branchId: A.branchId, title: 'Sayım', assigneeId: s2.membershipId }).expect(400);
      await api(s1).post('/tasks').send({ branchId: A.branchId, title: 'Sayım' }).expect(403);
      const assigned = await api(mgr)
        .post('/tasks')
        .send({ branchId: A.branchId, title: 'Sipariş ver', assigneeId: mgr.membershipId })
        .expect(201);
      mgrTaskId = assigned.body.id;
      // Başkasına atanmış görev personelde görünmez ve tamamlanamaz.
      const s1View = await api(s1).get('/tasks').expect(200);
      expect(s1View.body.map((t: any) => t.id)).not.toContain(mgrTaskId);
      await api(s1).post(`/tasks/${mgrTaskId}/complete`).send({ done: true }).expect(404);
    });

    it('personel kontrol listesini işaretler ve görevi tamamlar', async () => {
      const step = await api(s1).post(`/tasks/${openTaskId}/checklist/0`).send({ done: true }).expect(201);
      expect(step.body.checklist[0].done).toBe(true);
      await api(s1).post(`/tasks/${openTaskId}/checklist/5`).send({ done: true }).expect(400);
      const done = await api(s1).post(`/tasks/${openTaskId}/complete`).send({ done: true }).expect(201);
      expect(done.body).toMatchObject({ status: 'DONE', completedByName: 'Personel Kişi' });
      await api(s1).patch(`/tasks/${openTaskId}`).send({ title: 'Değişti' }).expect(403);
      const reopened = await api(mgr).post(`/tasks/${openTaskId}/complete`).send({ done: false }).expect(201);
      expect(reopened.body.status).toBe('OPEN');
    });

    it('hesap sahibi bütün şubelerin görevlerini görür (atanmamış ve başkasına atanmış)', async () => {
      // Önceden hesap genelinde yetkili kişiye yalnızca kendine atananlar dönüyordu.
      const kadikoyTask = await api(A).post('/tasks').send({ branchId: kadikoyId, title: 'Vitrin düzeni' }).expect(201);
      const ids = (await api(A).get('/tasks').expect(200)).body.map((t: any) => t.id);
      expect(ids).toEqual(expect.arrayContaining([openTaskId, mgrTaskId, kadikoyTask.body.id]));
      await api(A).delete(`/tasks/${kadikoyTask.body.id}`).expect(200);
    });

    it('başka hesap görevi göremez ve değiştiremez', async () => {
      await api(B, B).patch(`/tasks/${openTaskId}`).send({ title: 'Başka' }).expect(404);
      await api(B, B).post(`/tasks/${openTaskId}/complete`).send({ done: true }).expect(404);
      expect((await api(B, B).get('/tasks').expect(200)).body).toEqual([]);
      await api(mgr).delete(`/tasks/${mgrTaskId}`).expect(200);
    });
  });

  describe('izinler', () => {
    let s1LeaveId: string;
    let s2LeaveId: string;
    let mgrLeaveId: string;

    it('personel izin ister; çakışan ikinci talep reddedilir', async () => {
      const res = await api(s1)
        .post('/leaves')
        .send({ type: 'ANNUAL', startDate: dayOf(5), endDate: dayOf(6), note: 'Aile ziyareti' })
        .expect(201);
      expect(res.body).toMatchObject({ status: 'PENDING', days: 2, startDate: dayOf(5) });
      s1LeaveId = res.body.id;
      await api(s1).post('/leaves').send({ type: 'SICK', startDate: dayOf(6), endDate: dayOf(7) }).expect(409);
      await api(s1).post('/leaves').send({ type: 'ANNUAL', startDate: dayOf(9), endDate: dayOf(8) }).expect(400);
      const mine = await api(s1).get('/leaves/mine').expect(200);
      expect(mine.body.map((l: any) => l.id)).toEqual([s1LeaveId]);
      await api(s1).get('/leaves').expect(403);
      s2LeaveId = (await api(s2).post('/leaves').send({ type: 'ANNUAL', startDate: dayOf(5), endDate: dayOf(5) }).expect(201)).body.id;
    });

    it('müdür yalnızca kendi şubesindekileri görür; vardiya çakışmasını görür', async () => {
      await api(mgr)
        .post('/shifts')
        .send({ branchId: A.branchId, membershipId: s1.membershipId, startsAt: at(5, 9), endsAt: at(5, 17) })
        .expect(201);
      const list = await api(mgr).get('/leaves').expect(200);
      expect(list.body.map((l: any) => l.id)).toEqual([s1LeaveId]);
      expect(list.body[0]).toMatchObject({ shiftConflicts: 1, canDecide: true, personName: 'Personel Kişi' });
      await api(mgr).post(`/leaves/${s2LeaveId}/decide`).send({ decision: 'APPROVED' }).expect(404);
    });

    it('onaylanan izin günlerine vardiya yazılamaz', async () => {
      const ok = await api(mgr).post(`/leaves/${s1LeaveId}/decide`).send({ decision: 'APPROVED', note: 'İyi tatiller' }).expect(201);
      expect(ok.body).toMatchObject({ status: 'APPROVED', decisionNote: 'İyi tatiller' });
      await api(mgr).post(`/leaves/${s1LeaveId}/decide`).send({ decision: 'REJECTED' }).expect(409);
      const res = await api(mgr)
        .post('/shifts')
        .send({ branchId: A.branchId, membershipId: s1.membershipId, startsAt: at(6, 9), endsAt: at(6, 17) })
        .expect(409);
      expect(res.body.message).toContain('izin');
    });

    it('kimse kendi iznini onaylayamaz; hesap sahibi onaylar', async () => {
      mgrLeaveId = (await api(mgr).post('/leaves').send({ type: 'EXCUSE', startDate: dayOf(10), endDate: dayOf(10) }).expect(201)).body.id;
      const self = await api(mgr).post(`/leaves/${mgrLeaveId}/decide`).send({ decision: 'APPROVED' }).expect(403);
      expect(self.body.message).toContain('Kendi');
      await api(A).post(`/leaves/${mgrLeaveId}/decide`).send({ decision: 'REJECTED' }).expect(201);
      expect(ownerMembershipId).toBeTruthy();
    });

    it('yalnızca bekleyen talep geri çekilir; başka hesap göremez', async () => {
      await api(s1).post(`/leaves/${s1LeaveId}/cancel`).expect(409);
      const extra = await api(s1).post('/leaves').send({ type: 'OTHER', startDate: dayOf(20), endDate: dayOf(20) }).expect(201);
      const cancelled = await api(s1).post(`/leaves/${extra.body.id}/cancel`).expect(201);
      expect(cancelled.body.status).toBe('CANCELLED');
      await api(s2).post(`/leaves/${s1LeaveId}/cancel`).expect(404);
      expect((await api(B, B).get('/leaves').expect(200)).body).toEqual([]);
      await api(B, B).post(`/leaves/${s1LeaveId}/decide`).send({ decision: 'APPROVED' }).expect(404);
    });
  });

  describe('şube personeli listesi', () => {
    it('planlama yetkisi olan şubesindeki kişileri görür', async () => {
      const res = await api(mgr).get(`/branches/${A.branchId}/staff`).expect(200);
      const ids = res.body.map((p: any) => p.membershipId);
      expect(ids).toEqual(expect.arrayContaining([s1.membershipId, mgr.membershipId, ownerMembershipId]));
      expect(ids).not.toContain(s2.membershipId);
      await api(mgr).get(`/branches/${kadikoyId}/staff`).expect(403);
      await api(s1).get(`/branches/${A.branchId}/staff`).expect(403);
      await api(B, B).get(`/branches/${A.branchId}/staff`).expect(404);
    });
  });

  describe('parola sıfırlama', () => {
    const tokenFrom = (text: string) => /#([^\s]+)/.exec(text)![1];

    it('kayıtlı olmayan e-posta için de aynı yanıt döner, e-posta gitmez', async () => {
      const before = mail.sent.length;
      const res = await request(server()).post('/auth/password/forgot').send({ email: 'yok@ornek.test' }).expect(200);
      expect(res.body).toEqual({ ok: true });
      expect(mail.sent.length).toBe(before);
    });

    it('bağlantıyla parola değişir, eski oturum kapanır, bağlantı bir kez kullanılır', async () => {
      await request(server()).post('/auth/password/forgot').send({ email: s1.email.toUpperCase() }).expect(200);
      await new Promise((r) => setTimeout(r, 50));
      const message = mail.sent.filter((m) => m.to === s1.email).at(-1)!;
      expect(message.text).toContain('/sifre-yenile#');
      const token = tokenFrom(message.text);

      // Jetonların saniye çözünürlüğü yüzünden değişiklik yeni bir saniyeye düşsün.
      await new Promise((r) => setTimeout(r, 1100));
      await request(server()).post('/auth/password/reset').send({ token, password: 'kisa' }).expect(400);
      await request(server()).post('/auth/password/reset').send({ token, password: 'yeni-parola-123' }).expect(200);
      await request(server()).post('/auth/password/reset').send({ token, password: 'baska-parola-123' }).expect(400);

      await as(app, s1.token, A.accountId).get('/attendance/me').expect(401);
      await request(server()).post('/auth/login').send({ email: s1.email, password: 'parola-12345' }).expect(401);
      const login = await request(server()).post('/auth/login').send({ email: s1.email, password: 'yeni-parola-123' }).expect(200);
      await as(app, login.body.accessToken, A.accountId).get('/attendance/me').expect(200);
    });

    it('bozuk jeton reddedilir; kısa sürede en fazla 3 e-posta gider', async () => {
      await request(server()).post('/auth/password/reset').send({ token: 'bozuk', password: 'yeni-parola-123' }).expect(400);
      const before = mail.sent.filter((m) => m.to === s2.email).length;
      for (let i = 0; i < 4; i++) {
        await request(server()).post('/auth/password/forgot').send({ email: s2.email }).expect(200);
      }
      await new Promise((r) => setTimeout(r, 50));
      expect(mail.sent.filter((m) => m.to === s2.email).length - before).toBe(3);
    });
  });

  it('geçici vardiyada doğru şubeyi seçer, eski öneriyi ve uzak konumu reddeder, çıkışı açık kayıtta tutar',async()=>{
    const worker=await invite('Personel',[{businessId:A.businessId}]);
    const mine=async()=> (await api(worker).get('/attendance/me').expect(200)).body;
    expect((await mine()).suggestedBranchId).toBeNull();
    await api(worker).post('/attendance/clock-in').send({}).expect(400);
    const now=Date.now();
    const planned=await api(A).post('/shifts').send({
      branchId:kadikoyId, membershipId:worker.membershipId,
      startsAt:new Date(now-60000).toISOString(), endsAt:new Date(now+3600000).toISOString(),
    }).expect(201);
    expect((await mine()).suggestedBranchId).toBe(kadikoyId);
    const stale=await api(worker).post('/attendance/clock-in').send({branchId:A.branchId,automaticBranch:true}).expect(409);
    expect(stale.body.code).toBe('ATTENDANCE_BRANCH_CHANGED');
    await api(worker).post('/attendance/clock-in').send({...FAR,accuracyM:20}).expect(400);
    const entry=await api(worker).post('/attendance/clock-in').send({...NEAR,accuracyM:20}).expect(201);
    expect(entry.body.branchId).toBe(kadikoyId);
    await api(A).delete('/shifts/'+planned.body.id).expect(200);
    expect((await mine()).suggestedBranchId).toBe(kadikoyId);
    const exit=await api(worker).post('/attendance/clock-out').send({}).expect(201);
    expect(exit.body.branchId).toBe(kadikoyId);
  });
});
