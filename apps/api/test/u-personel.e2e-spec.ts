/**
 * Üstünlük turu (u-personel):
 *
 * - P6: davet bağlantısı açılınca "görüldü" damgası ve sayacı; bekleyen
 *   davetler listesinde görünür.
 * - P10: vardiya listesini personele gönderme: kişiye yalnız kendi satırı,
 *   PDF ekli e-posta ve uygulama içi bildirim; yetkisiz gönderemez.
 * - P19: günlük anket (denetim formunda "günlük anket"): yalnız evet/hayır
 *   sorusu, personel günde bir kez doldurur, tarih başına yüzde özeti.
 * - Eğitim: oturum takvim dosyası (.ics), bir gün önce hatırlatma (bir kez),
 *   ihtiyaçtan doğrudan oturum açma.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { MemoryMailSender } from '../src/mail/mail';
import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';

interface Person {
  token: string;
  email: string;
  membershipId: string;
}

const DAY = 86_400_000;
const dayStr = (t: number) => new Date(t).toISOString().slice(0, 10);

describe('üstünlük turu: personel', () => {
  let app: INestApplication;
  let db: Client;
  const mail = new MemoryMailSender();
  let A: SignedUp;
  let B: SignedUp;
  let s1: Person;
  let s2: Person;

  const server = () => app.getHttpServer();
  const api = (p: { token: string }, account = A) => as(app, p.token, account.accountId);

  async function roleId(name: string) {
    const roles = await api(A).get('/roles').expect(200);
    return roles.body.find((r: any) => r.name === name).id as string;
  }

  async function invite(name: string): Promise<Person> {
    const email = uniqueEmail('upersonel');
    const inv = await api(A).post('/invitations').send({ email, roleId: await roleId('Personel'), units: [{ branchId: A.branchId }] }).expect(201);
    const acc = await request(server())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: name, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    return { token: acc.body.accessToken, email, membershipId: acc.body.membershipId };
  }

  beforeAll(async () => {
    app = await createTestApp({ mail });
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Üstün Kafe');
    B = await signup(app, 'Başka Kafe');
    s1 = await invite('Ayşe Üstün');
    s2 = await invite('Burak Üstün');
  });
  afterAll(async () => {
    await db.end();
    await app.close();
  });

  describe('P6 davet görüldü', () => {
    it('bağlantı açılınca ilk/son açılış ve sayaç yazılır; geçersiz bağlantı damga atmaz', async () => {
      const email = uniqueEmail('gorulen');
      const inv = await api(A).post('/invitations').send({ email, roleId: await roleId('Personel'), units: [{ branchId: A.branchId }] }).expect(201);
      const row = () => api(A).get('/invitations').expect(200).then((r) => r.body.find((x: any) => x.email === email));
      expect(await row()).toMatchObject({ openCount: 0, firstOpenedAt: null, lastOpenedAt: null });
      await request(server()).get('/invitations/preview').query({ token: inv.body.token }).expect(200);
      const first = await row();
      expect(first.openCount).toBe(1);
      expect(first.firstOpenedAt).toBeTruthy();
      await request(server()).get('/invitations/preview').query({ token: inv.body.token }).expect(200);
      const second = await row();
      expect(second.openCount).toBe(2);
      expect(second.firstOpenedAt).toBe(first.firstOpenedAt);
      expect(new Date(second.lastOpenedAt).getTime()).toBeGreaterThanOrEqual(new Date(first.lastOpenedAt).getTime());
      // Bozuk gizli değerle açılış sayılmaz.
      const forged = inv.body.token.slice(0, -2) + (inv.body.token.endsWith('aa') ? 'bb' : 'aa');
      await request(server()).get('/invitations/preview').query({ token: forged }).expect(404);
      expect((await row()).openCount).toBe(2);
    });
  });

  describe('P10 vardiya listesini gönderme', () => {
    const start = Date.now() + 2 * DAY;
    const from = dayStr(Date.now() - DAY);
    const to = dayStr(Date.now() + 6 * DAY);

    beforeAll(async () => {
      const at = (h: number) => new Date(Date.parse(`${dayStr(start)}T00:00:00Z`) + h * 3_600_000).toISOString();
      await api(A).post('/shifts').send({ branchId: A.branchId, membershipId: s1.membershipId, startsAt: at(6), endsAt: at(14) }).expect(201);
      await api(A).post('/shifts').send({ branchId: A.branchId, membershipId: s2.membershipId, startsAt: at(8), endsAt: at(16) }).expect(201);
    });

    it('personel gönderemez; başka hesabın şubesi bulunamaz', async () => {
      await api(s1).post('/shift-list/send').send({ from, to, branchId: A.branchId }).expect(403);
      await api(A).post('/shift-list/send').send({ from, to, branchId: B.branchId }).expect(404);
    });

    it('her kişiye kendi satırı PDF ekli e-postayla ve bildirimle gider', async () => {
      mail.sent.length = 0;
      const r = await api(A).post('/shift-list/send').send({ from, to, branchId: A.branchId, note: 'Panoya da astık' }).expect(200);
      expect(r.body).toMatchObject({ people: 2, emailed: 2, notified: 2, noEmail: [], failed: [] });
      const toS1 = mail.sent.find((m) => m.to === s1.email)!;
      expect(toS1.subject).toMatch(/^Vardiya listeniz: /);
      expect(toS1.text).toContain('Panoya da astık');
      expect(toS1.text).toContain('1 vardiya');
      expect(toS1.attachments?.[0]).toMatchObject({ contentType: 'application/pdf' });
      expect(toS1.attachments![0].content.subarray(0, 5).toString()).toBe('%PDF-');
      // Kişi yalnız kendi adını görür: diğer personelin adı e-postada yok.
      expect(toS1.text).not.toContain('Burak');
      const n = await db.query(`SELECT count(*)::int AS n FROM notifications WHERE account_id = $1 AND membership_id = $2 AND kind = 'SHIFT_LIST_SENT'`, [A.accountId, s1.membershipId]);
      expect(n.rows[0].n).toBe(1);
      const a = await db.query(`SELECT count(*)::int AS n FROM audit_logs WHERE account_id = $1 AND action = 'shift_list.sent'`, [A.accountId]);
      expect(a.rows[0].n).toBe(1);
    });

    it('seçilen kişilere gönderilebilir; dönemde vardiya yoksa 400', async () => {
      mail.sent.length = 0;
      const r = await api(A).post('/shift-list/send').send({ from, to, branchId: A.branchId, membershipIds: [s2.membershipId] }).expect(200);
      expect(r.body.people).toBe(1);
      expect(mail.sent.map((m) => m.to)).toEqual([s2.email]);
      const past = dayStr(Date.now() - 60 * DAY);
      await api(A).post('/shift-list/send').send({ from: past, to: past, branchId: A.branchId }).expect(400);
    });
  });

  describe('P19 günlük anket', () => {
    let formId: string;
    let qYes: string;
    let qNo: string;

    beforeAll(async () => {
      const make = async (body: object) => (await api(A).post('/inspections/questions').send(body).expect(201)).body.id as string;
      qYes = await make({ text: 'Üniformam temiz mi?', weight: 3 });
      qNo = await make({ text: 'Bonem takılı mı?' });
      const scale = await make({ text: 'Mutfak düzeni puanı', answerType: 'SCALE' });
      // Evet/hayır dışı soru günlük ankete giremez.
      await api(A).post('/inspections/forms').send({ name: 'Vardiya başı', questionIds: [qYes, scale], dailySurvey: true }).expect(400);
      const f = await api(A).post('/inspections/forms').send({ name: 'Vardiya başı', questionIds: [qYes, qNo], dailySurvey: true }).expect(201);
      expect(f.body.dailySurvey).toBe(true);
      formId = f.body.id;
    });

    it('personel bugünkü anketi görür, eksik yanıtla gönderemez, günde bir kez doldurur', async () => {
      const my = (await api(s1).get('/inspection-surveys/my').expect(200)).body.items;
      const item = my.find((x: any) => x.formId === formId);
      expect(item).toMatchObject({ branchId: A.branchId, answered: false });
      expect(item.questions.map((q: any) => q.id)).toEqual([qYes, qNo]);
      await api(s1).post('/inspection-surveys/my').send({ formId, branchId: A.branchId, answers: [{ questionId: qYes, yes: true }] }).expect(400);
      const ok = await api(s1)
        .post('/inspection-surveys/my')
        .send({ formId, branchId: A.branchId, answers: [{ questionId: qYes, yes: true }, { questionId: qNo, yes: false }] })
        .expect(201);
      expect(ok.body).toMatchObject({ yesCount: 1, total: 2, no: ['Bonem takılı mı?'] });
      await api(s1)
        .post('/inspection-surveys/my')
        .send({ formId, branchId: A.branchId, answers: [{ questionId: qYes, yes: true }, { questionId: qNo, yes: true }] })
        .expect(409);
      const again = (await api(s1).get('/inspection-surveys/my').expect(200)).body.items.find((x: any) => x.formId === formId);
      expect(again).toMatchObject({ answered: true, yesCount: 1, total: 2 });
      // Çalışmadığı şube ve başka hesap.
      await api(s2).post('/inspection-surveys/my').send({ formId, branchId: B.branchId, answers: [{ questionId: qYes, yes: true }, { questionId: qNo, yes: true }] }).expect(403);
    });

    it('yönetici tarih başına evet yüzdesini, soru ve kişi kırılımını görür; personel göremez', async () => {
      await api(s2)
        .post('/inspection-surveys/my')
        .send({ formId, branchId: A.branchId, answers: [{ questionId: qYes, yes: true }, { questionId: qNo, yes: true }] })
        .expect(201);
      const today = dayStr(Date.now());
      const from = dayStr(Date.now() - 2 * DAY);
      const to = dayStr(Date.now() + 2 * DAY);
      await api(s1).get('/inspection-surveys/summary').query({ formId, from, to }).expect(403);
      const s = (await api(A).get('/inspection-surveys/summary').query({ formId, from, to }).expect(200)).body;
      // Düz yüzde 3/4; ağırlıklı (Üniforma 3, Bone 1): (3+3+1)/8 (kapatma turu, P19).
      expect(s.totals).toEqual({ responses: 2, yesPct: 75, weightedYesPct: 87.5 });
      // Gün, şubenin yerel günüdür; UTC ile en çok bir gün kayabilir.
      const answered = s.days.filter((d: any) => d.responses > 0);
      expect(answered).toHaveLength(1);
      expect([dayStr(Date.now() - DAY), today, dayStr(Date.now() + DAY)]).toContain(answered[0].day);
      expect(answered[0]).toMatchObject({ responses: 2, yesPct: 75, weightedYesPct: 87.5, noCount: 1 });
      expect(s.questions[0]).toMatchObject({ questionId: qNo, no: 1, yesPct: 50, weight: 1 });
      expect(s.questions[1]).toMatchObject({ questionId: qYes, weight: 3 });
      // Ağırlık gönderim anında yanıta yazılır: soru ağırlığı sonradan değişse de geçmiş yüzde oynamaz.
      await api(A).patch(`/inspections/questions/${qYes}`).send({ text: 'Üniformam temiz mi?', weight: 10 }).expect(200);
      const later = (await api(A).get('/inspection-surveys/summary').query({ formId, from, to }).expect(200)).body;
      expect(later.totals.weightedYesPct).toBe(87.5);
      expect(s.people.map((p: any) => p.personName)).toEqual(['Ayşe Üstün', 'Burak Üstün']);
      expect(s.responses.find((r: any) => r.personName === 'Ayşe Üstün').no).toEqual(['Bonem takılı mı?']);
      await api(A).get('/inspection-surveys/summary').query({ formId, from: '2026-01-01', to: '2026-12-31' }).expect(400);
      await api(B, B).get('/inspection-surveys/summary').query({ formId, from, to }).expect(404);
    });
  });

  describe('eğitim: takvim daveti, hatırlatma, ihtiyaçtan oturum', () => {
    let sessionId: string;

    it('ihtiyaçtan oturum açılır: ihtiyaç bağlanır, ihtiyacın kişisi davet edilir', async () => {
      const need = await api(A).post('/training-needs').send({ membershipId: s1.membershipId, subject: 'Alerjen bilgisi', reason: 'Müşteri sorusunu yanıtlayamadı' }).expect(201);
      await api(s1)
        .post('/training-sessions')
        .send({ needId: need.body.id, location: 'Salon', trainerName: 'Şef', startsAt: new Date(Date.now() + 30 * 3_600_000).toISOString(), endsAt: new Date(Date.now() + 31 * 3_600_000).toISOString() })
        .expect(403);
      const c = await api(A)
        .post('/training-sessions')
        .send({ needId: need.body.id, location: 'Salon', trainerName: 'Şef', branchId: A.branchId, startsAt: new Date(Date.now() + 30 * 3_600_000).toISOString(), endsAt: new Date(Date.now() + 31 * 3_600_000).toISOString() })
        .expect(201);
      sessionId = c.body.id;
      const d = await api(A).get(`/training-sessions/${sessionId}`).expect(200);
      expect(d.body.title).toBe('Alerjen bilgisi');
      const n = await db.query(`SELECT session_id, status FROM training_needs WHERE id = $1`, [need.body.id]);
      expect(n.rows[0]).toEqual({ session_id: sessionId, status: 'PLANNED' });
      const mine = (await api(s1).get('/training-sessions/my').expect(200)).body.items;
      expect(mine.map((x: any) => x.id)).toContain(sessionId);
    });

    it('takvim dosyası: davetli ve yönetici indirir, başkası bulamaz', async () => {
      const r = await api(s1).get(`/training-sessions/my/${sessionId}/ics`).expect(200);
      expect(r.headers['content-type']).toMatch(/^text\/calendar/);
      expect(r.text).toContain('BEGIN:VCALENDAR');
      expect(r.text).toContain(`UID:${sessionId}@egitim-oturumu`);
      expect(r.text).toContain('TRIGGER:-P1D');
      expect(r.text).toContain('LOCATION:Salon');
      await api(A).get(`/training-sessions/${sessionId}/ics`).expect(200);
      await api(s2).get(`/training-sessions/my/${sessionId}/ics`).expect(404);
      await api(B, B).get(`/training-sessions/${sessionId}/ics`).expect(404);
    });

    it('bir gün önce hatırlatma bir kez gider; yeni açılmış oturuma gitmez', async () => {
      const svc = app.get((await import('../src/training/training-sessions.service')).TrainingSessionService);
      const count = async (m = s1.membershipId) => (await db.query(`SELECT count(*)::int AS n FROM notifications WHERE account_id = $1 AND membership_id = $2 AND title LIKE 'Yarın eğitim:%'`, [A.accountId, m])).rows[0].n;
      // 30 saat sonra başlayan oturum henüz 24 saat penceresinde değil.
      await svc.sendReminders(new Date());
      expect(await count()).toBe(0);
      // Pencereye girince bir kez gider; sonraki çalışmada tekrar gitmez.
      const r = await svc.sendReminders(new Date(Date.now() + 7 * 3_600_000));
      expect(r.people).toBeGreaterThanOrEqual(1);
      expect(await count()).toBe(1);
      await svc.sendReminders(new Date(Date.now() + 8 * 3_600_000));
      expect(await count()).toBe(1);
      // 24 saatten kısa süre kala açılan oturum: davet bildirimi taze, hatırlatma gitmez.
      const fresh = await api(A)
        .post('/training-sessions')
        .send({ title: 'Kasa tekrarı', location: 'Kasa', trainerName: 'Müdür', branchId: A.branchId, membershipIds: [s2.membershipId], startsAt: new Date(Date.now() + 5 * 3_600_000).toISOString(), endsAt: new Date(Date.now() + 6 * 3_600_000).toISOString() })
        .expect(201);
      await svc.sendReminders(new Date());
      expect(await count(s2.membershipId)).toBe(0);
      const freshRow = await db.query(`SELECT reminder_sent_at FROM training_sessions WHERE id = $1`, [fresh.body.id]);
      expect(freshRow.rows[0].reminder_sent_at).toBeNull();
      // Reddeden hatırlatma almaz.
      const other = await api(A)
        .post('/training-sessions')
        .send({ title: 'Hijyen tekrarı', location: 'Mutfak', trainerName: 'Şef', branchId: A.branchId, membershipIds: [s2.membershipId], startsAt: new Date(Date.now() + 30 * 3_600_000).toISOString(), endsAt: new Date(Date.now() + 31 * 3_600_000).toISOString() })
        .expect(201);
      await api(s2).post(`/training-sessions/my/${other.body.id}/respond`).send({ answer: 'DECLINE', reason: 'İzinliyim' }).expect(200);
      await svc.sendReminders(new Date(Date.now() + 7 * 3_600_000));
      const s2n = await db.query(`SELECT count(*)::int AS n FROM notifications WHERE account_id = $1 AND membership_id = $2 AND title LIKE 'Yarın eğitim:%'`, [A.accountId, s2.membershipId]);
      expect(s2n.rows[0].n).toBe(0);
      const stamped = await db.query(`SELECT reminder_sent_at IS NOT NULL AS sent FROM training_sessions WHERE id = $1`, [other.body.id]);
      expect(stamped.rows[0].sent).toBe(true);
    });
  });
});
