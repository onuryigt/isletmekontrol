/**
 * Kapanış turu (k-egitim): yüz yüze eğitim oturumu ve eğitim ihtiyacı.
 *
 * - Oturum: davet, katılım yanıtı, kontenjan ve bekleme listesi (yer
 *   boşalınca sıradaki alınır), panelden ve telefondan kodla yoklama,
 *   bitirince katılana sertifika (kursa bağlıysa kurs da tamamlanır),
 *   oturum sonrası değerlendirme. Başka hesap ve yetkisiz personel göremez.
 * - İhtiyaç: personel kendisi açar, yönetici şikâyet kaydından açar, oturuma
 *   bağlar; oturum bitince karşılanır; şube özeti.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';

interface Person {
  token: string;
  membershipId: string;
}

const MIN = 60_000;
const from = (m: number) => new Date(Date.now() + m * MIN).toISOString();

describe('kapanış turu: eğitim oturumu ve eğitim ihtiyacı', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let B: SignedUp;
  let s1: Person;
  let s2: Person;
  let s3: Person;
  let sessionId: string;
  let code: string;

  const api = (p: { token: string }, account = A) => as(app, p.token, account.accountId);

  async function invite(name: string): Promise<Person> {
    const roles = await api(A).get('/roles').expect(200);
    const role = roles.body.find((r: any) => r.name === 'Personel');
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('oturum'), roleId: role.id, units: [{ branchId: A.branchId }] }).expect(201);
    const acc = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: name, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    return { token: acc.body.accessToken, membershipId: acc.body.membershipId };
  }

  const mine = async (p: Person, id: string) => (await api(p).get('/training-sessions/my').expect(200)).body.items.find((x: any) => x.id === id);

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Oturum Kafe');
    B = await signup(app, 'Başka Oturum');
    s1 = await invite('Ayşe Oturum');
    s2 = await invite('Burak Oturum');
    s3 = await invite('Cem Oturum');
  });
  afterAll(async () => {
    await db.end();
    await app.close();
  });

  describe('oturum', () => {
    it('yönetici oturum açar ve davet eder; personel açamaz; tarih denetlenir', async () => {
      const base = { title: 'Yangın tatbikatı', location: 'Depo önü', trainerName: 'İtfaiye Ali', capacity: 1, branchId: A.branchId };
      await api(s1).post('/training-sessions').send({ ...base, startsAt: from(-10), endsAt: from(50) }).expect(403);
      await api(A).post('/training-sessions').send({ ...base, startsAt: from(50), endsAt: from(-10) }).expect(400);
      await api(A).post('/training-sessions').send({ ...base, location: '', startsAt: from(-10), endsAt: from(50) }).expect(400);
      const c = await api(A)
        .post('/training-sessions')
        .send({ ...base, startsAt: from(-10), endsAt: from(50), membershipIds: [s1.membershipId, s2.membershipId, s3.membershipId] })
        .expect(201);
      sessionId = c.body.id;
      const d = await api(A).get(`/training-sessions/${sessionId}`).expect(200);
      expect(d.body.counts).toMatchObject({ invited: 3, pending: 3, accepted: 0 });
      expect(d.body.checkInCode).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
      code = d.body.checkInCode;
      const my = await mine(s1, sessionId);
      expect(my).toMatchObject({ rsvp: 'INVITED', canRespond: true, canCheckIn: true, title: 'Yangın tatbikatı' });
      // Bildirim gitti.
      const n = await db.query(`SELECT count(*)::int AS n FROM notifications WHERE account_id = $1 AND membership_id = $2 AND kind = 'TRAINING_SESSION'`, [A.accountId, s1.membershipId]);
      expect(n.rows[0].n).toBe(1);
    });

    it('arama oturum, eğitmen, yer, kurs ve katılımcı adında bulur; görülmeyen kişinin adı aranamaz', async () => {
      const find = async (q: string, p: { token: string } = A) => (await api(p).get('/training-sessions').query({ q }).expect(200)).body.items.map((x: any) => x.id);
      for (const q of ['yangin', 'İTFAİYE', 'depo', 'ayşe', 'BURAK otu']) expect({ q, found: await find(q) }).toEqual({ q, found: [sessionId] });
      expect(await find('Zeynep')).toEqual([]);
      expect(await find('%')).toEqual([]);
      // Oturumu başka bir katılımcı sayesinde gören kişi, göremediği katılımcıyı adından bulamaz.
      const { TrainingService } = await import('../src/training/training.service');
      const service = app.get(TrainingService), sees = service.sees.bind(service);
      const manage = jest.spyOn(app.get((await import('../src/training/training-sessions.service')).TrainingSessionService) as any, 'canManageSession').mockReturnValue(false);
      const spy = jest.spyOn(service, 'sees').mockImplementation((access, person) => person.membershipId !== s1.membershipId && sees(access, person));
      try {
        expect(await find('ayşe')).toEqual([]);
        expect(await find('burak')).toEqual([sessionId]);
      } finally { spy.mockRestore(); manage.mockRestore(); }
      await api(A).get('/training-sessions').query({ q: 'x'.repeat(101) }).expect(400);
    });

    it('kontenjan dolunca bekleme listesi; yer boşalınca sıradaki alınır', async () => {
      expect((await api(s1).post(`/training-sessions/my/${sessionId}/respond`).send({ answer: 'ACCEPT' }).expect(200)).body.rsvp).toBe('ACCEPTED');
      expect((await api(s2).post(`/training-sessions/my/${sessionId}/respond`).send({ answer: 'ACCEPT' }).expect(200)).body.rsvp).toBe('WAITLIST');
      expect((await mine(s2, sessionId)).waitlistPosition).toBe(1);
      await api(s3).post(`/training-sessions/my/${sessionId}/respond`).send({ answer: 'DECLINE', reason: 'İzinliyim' }).expect(200);
      // s1 vazgeçince s2 yer alır.
      await api(s1).post(`/training-sessions/my/${sessionId}/respond`).send({ answer: 'DECLINE' }).expect(200);
      expect((await mine(s2, sessionId)).rsvp).toBe('ACCEPTED');
      const d = await api(A).get(`/training-sessions/${sessionId}`).expect(200);
      expect(d.body.counts).toMatchObject({ accepted: 1, declined: 2, waitlist: 0 });
      expect(d.body.attendees.find((a: any) => a.membershipId === s3.membershipId).declineReason).toBe('İzinliyim');
      // Bekleme listesi kapalıyken dolu oturuma katılınamaz.
      await api(A).put(`/training-sessions/${sessionId}`).send({ waitlist: false }).expect(200);
      await api(s1).post(`/training-sessions/my/${sessionId}/respond`).send({ answer: 'ACCEPT' }).expect(409);
      await api(A).put(`/training-sessions/${sessionId}`).send({ waitlist: true }).expect(200);
    });

    it('telefondan kodla yoklama; yanlış kod reddedilir; panelden yoklama kontenjana bakar', async () => {
      await api(s2).post('/training-sessions/my/check-in').send({ code: 'ZZZZZZ' }).expect(400);
      const ok = await api(s2).post('/training-sessions/my/check-in').send({ code: code.toLowerCase().slice(0, 3) + '-' + code.slice(3) }).expect(200);
      expect(ok.body).toMatchObject({ sessionId, already: false });
      // Kontenjan 1 ve dolu: s1 panelden yoklamaya yazılamaz.
      await api(A).post(`/training-sessions/${sessionId}/check-in`).send({ membershipId: s1.membershipId, present: true }).expect(409);
      // Kontenjan katılanlardan aza indirilemez; artırılınca yazılır.
      await api(A).put(`/training-sessions/${sessionId}`).send({ capacity: 2 }).expect(200);
      await api(A).post(`/training-sessions/${sessionId}/check-in`).send({ membershipId: s1.membershipId, present: true }).expect(200);
      await api(A).put(`/training-sessions/${sessionId}`).send({ capacity: 1 }).expect(409);
      const d = await api(A).get(`/training-sessions/${sessionId}`).expect(200);
      expect(d.body.counts.attended).toBe(2);
      expect(d.body.attendees.find((a: any) => a.membershipId === s2.membershipId).checkInMethod).toBe('CODE');
      expect(d.body.attendees.find((a: any) => a.membershipId === s1.membershipId).checkInMethod).toBe('PANEL');
      // Katılmayan değerlendirme bırakamaz.
      await api(s3).post(`/training-sessions/my/${sessionId}/feedback`).send({ rating: 1 }).expect(409);
    });

    it('bitirince katılana sertifika; değerlendirme adsız özetlenir; bitmiş oturum değişmez', async () => {
      const c = await api(A).post(`/training-sessions/${sessionId}/close`).expect(200);
      expect(c.body).toMatchObject({ attended: 2, certificates: 2 });
      const my = await mine(s2, sessionId);
      expect(my.completedAt).toBeTruthy();
      expect(my.canRate).toBe(true);
      expect((await mine(s3, sessionId)).certificateId).toBeNull();
      const pdf = await api(s2).get(`/training/my/certificates/${my.certificateId}/pdf`).expect(200);
      expect(pdf.headers['content-type']).toContain('application/pdf');
      await api(s3).get(`/training/my/certificates/${my.certificateId}/pdf`).expect(404);
      const cert = await db.query(`SELECT number, course_id, session_id FROM training_certificates WHERE id = $1`, [my.certificateId]);
      expect(cert.rows[0]).toMatchObject({ course_id: null, session_id: sessionId });
      const v = await api(A).get(`/training/certificates/verify`).query({ number: cert.rows[0].number }).expect(200);
      expect(v.body).toMatchObject({ courseTitle: 'Yangın tatbikatı', valid: true });
      await api(s2).post(`/training-sessions/my/${sessionId}/feedback`).send({ rating: 5, comment: 'Çok faydalı' }).expect(200);
      await api(s1).post(`/training-sessions/my/${sessionId}/feedback`).send({ rating: 4 }).expect(200);
      const d = await api(A).get(`/training-sessions/${sessionId}`).expect(200);
      expect(d.body.status).toBe('DONE');
      expect(d.body.feedback).toMatchObject({ count: 2, average: 4.5, comments: ['Çok faydalı'] });
      expect(d.body.checkInCode).toBeNull();
      await api(A).put(`/training-sessions/${sessionId}`).send({ location: 'Salon' }).expect(409);
      await api(A).post(`/training-sessions/${sessionId}/check-in`).send({ membershipId: s3.membershipId, present: true }).expect(409);
    });

    it('kursa bağlı oturum kursu da tamamlatır; iptalde haber gider', async () => {
      const course = await api(A).post('/training/courses').send({ title: 'İlk yardım', audience: { all: true } }).expect(201);
      const s = await api(A)
        .post('/training-sessions')
        .send({ courseId: course.body.id, location: 'Toplantı odası', trainerName: 'Dr. Can', startsAt: from(-5), endsAt: from(55), membershipIds: [s3.membershipId] })
        .expect(201);
      const d = await api(A).get(`/training-sessions/${s.body.id}`).expect(200);
      expect(d.body).toMatchObject({ title: 'İlk yardım', courseTitle: 'İlk yardım', capacity: null });
      await api(A).post(`/training-sessions/${s.body.id}/check-in`).send({ membershipId: s3.membershipId, present: true }).expect(200);
      await api(A).post(`/training-sessions/${s.body.id}/close`).expect(200);
      const p = await db.query(`SELECT completed_at FROM training_progress WHERE course_id = $1 AND membership_id = $2`, [course.body.id, s3.membershipId]);
      expect(p.rows[0].completed_at).not.toBeNull();
      const cert = await db.query(`SELECT course_id, session_id FROM training_certificates WHERE course_id = $1 AND membership_id = $2`, [course.body.id, s3.membershipId]);
      expect(cert.rows[0]).toMatchObject({ course_id: course.body.id, session_id: s.body.id });

      const later = await api(A)
        .post('/training-sessions')
        .send({ title: 'Kasa eğitimi', location: 'Kasa', trainerName: 'Müdür', startsAt: from(60 * 24), endsAt: from(60 * 25), membershipIds: [s1.membershipId] })
        .expect(201);
      // Gelecekteki oturumda kodla yoklama açık değil; başlamadan bitirilemez.
      const code2 = (await api(A).get(`/training-sessions/${later.body.id}`).expect(200)).body.checkInCode;
      await api(s1).post('/training-sessions/my/check-in').send({ code: code2 }).expect(400);
      await api(A).post(`/training-sessions/${later.body.id}/close`).expect(409);
      await api(A).post(`/training-sessions/${later.body.id}/cancel`).send({ reason: 'Eğitmen hasta' }).expect(200);
      expect((await mine(s1, later.body.id)).status).toBe('CANCELLED');
    });

    it('başka hesap ve yetkisiz personel oturumu göremez', async () => {
      await api(B, B).get(`/training-sessions/${sessionId}`).expect(404);
      expect((await api(B, B).get('/training-sessions').expect(200)).body.items).toEqual([]);
      await api(s1).get('/training-sessions').expect(403);
      await api(s1).get(`/training-sessions/${sessionId}`).expect(403);
      await api(B, B).post(`/training-sessions/${sessionId}/close`).expect(404);
    });
  });

  describe('eğitim ihtiyacı', () => {
    let complaintId: string;
    let needId: string;

    it('personel kendi ihtiyacını açar; yönetici görür ve haber alır', async () => {
      const c = await api(s1).post('/training-needs/my').send({ subject: 'Kahve makinesi', reason: 'Yeni makineyi bilmiyorum.', priority: 'HIGH' }).expect(201);
      const my = await api(s1).get('/training-needs/my').expect(200);
      expect(my.body.items[0]).toMatchObject({ id: c.body.id, status: 'OPEN', branchId: A.branchId });
      await api(s1).get('/training-needs').expect(403);
      const list = await api(A).get('/training-needs').expect(200);
      expect(list.body.items.find((x: any) => x.id === c.body.id)).toMatchObject({ personName: 'Ayşe Oturum', priorityLabel: 'Yüksek', canManage: true });
      const n = await db.query(`SELECT count(*)::int AS n FROM notifications WHERE account_id = $1 AND kind = 'TRAINING_NEED'`, [A.accountId]);
      expect(n.rows[0].n).toBeGreaterThanOrEqual(1);
    });

    it('şikâyet kaydından ihtiyaç açılır; şube ve etiket kaynaktan gelir', async () => {
      const r = await db.query(
        `INSERT INTO pos_complaints (id, account_id, branch_id, number, source, summary, due_at) VALUES (gen_random_uuid(), $1, $2, 1, 'QR', 'Garson menüyü bilmiyordu', now()) RETURNING id`,
        [A.accountId, A.branchId],
      );
      complaintId = r.rows[0].id;
      const c = await api(A).post('/training-needs').send({ subject: 'Menü bilgisi', reason: 'Şikâyet geldi', sourceType: 'COMPLAINT', sourceId: complaintId }).expect(201);
      needId = c.body.id;
      const list = await api(A).get('/training-needs').query({ sourceId: complaintId }).expect(200);
      expect(list.body.items).toHaveLength(1);
      expect(list.body.items[0]).toMatchObject({ branchId: A.branchId, sourceType: 'COMPLAINT', sourceLabel: 'Şikâyet #1: Garson menüyü bilmiyordu' });
      await api(A).post('/training-needs').send({ subject: 'x yok', reason: 'tek', sourceType: 'COMPLAINT' }).expect(400);
      // Başka hesabın şikâyeti bulunamaz.
      await api(B, B).post('/training-needs').send({ subject: 'Sızma', reason: 'deneme', sourceType: 'COMPLAINT', sourceId: complaintId }).expect(400);
    });

    it('oturuma bağlanınca planlanır; oturum bitince karşılanır; şube özeti', async () => {
      const s = await api(A).post('/training-sessions').send({ title: 'Menü eğitimi', location: 'Salon', trainerName: 'Şef', startsAt: from(-5), endsAt: from(30), membershipIds: [s2.membershipId] }).expect(201);
      await api(A).put(`/training-needs/${needId}`).send({ sessionId: s.body.id }).expect(200);
      let list = await api(A).get('/training-needs').query({ sourceId: complaintId }).expect(200);
      expect(list.body.items[0]).toMatchObject({ status: 'PLANNED', sessionTitle: 'Menü eğitimi' });
      const sum = list.body.summary.find((x: any) => x.branchId === A.branchId);
      expect(sum.planned).toBe(1);
      await api(A).post(`/training-sessions/${s.body.id}/check-in`).send({ membershipId: s2.membershipId, present: true }).expect(200);
      await api(A).post(`/training-sessions/${s.body.id}/close`).expect(200);
      list = await api(A).get('/training-needs').query({ sourceId: complaintId }).expect(200);
      expect(list.body.items[0].status).toBe('DONE');
      const all = await api(A).get('/training-needs').expect(200);
      expect(all.body.summary.find((x: any) => x.branchId === A.branchId)).toMatchObject({ open: 1, done: 1, highOpen: 1 });
      await api(B, B).put(`/training-needs/${needId}`).send({ status: 'REJECTED' }).expect(404);
    });
  });
});
