/**
 * Kapanış turu (k-egitim): eğitim modülü, prim paylaşımı ve vardiya listesi PDF'i.
 *
 * - Eğitim: kurs taslağı, ders ve soru, yayın; personel dersleri bitirir,
 *   sınava girer (cevaplar ancak geçince ya da hak bitince görünür),
 *   sertifika alır; yönetici numarayla doğrular, iptal eder, rapor indirir.
 *   Başka hesap göremez.
 * - Prim paylaşımı: giriş-çıkış süresine göre dağıtım, en az süre eşiği,
 *   elle çıkarma, kuruş kalanı, personel ödemelerine aktarma ve geri alma.
 * - Vardiya listesi sunucuda PDF olarak iner.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';

const DAY = 86_400_000;
const today = new Date();
today.setUTCHours(0, 0, 0, 0);
const day = (n: number) => new Date(today.getTime() + n * DAY).toISOString().slice(0, 10);
const at = (n: number, hour: number) => new Date(today.getTime() + n * DAY + hour * 3_600_000).toISOString();

interface Person {
  token: string;
  membershipId: string;
}

const binary = (res: request.Response, cb: (err: Error | null, body: Buffer) => void) => {
  const chunks: Buffer[] = [];
  res.on('data', (c: Buffer) => chunks.push(c));
  res.on('end', () => cb(null, Buffer.concat(chunks)));
};

describe('kapanış turu: eğitim, prim paylaşımı, vardiya PDF', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let B: SignedUp;
  let s1: Person;
  let s2: Person;
  let s3: Person;

  const api = (p: { token: string }, account = A) => as(app, p.token, account.accountId);

  async function invite(name: string, roleName = 'Personel'): Promise<Person> {
    const roles = await api(A).get('/roles').expect(200);
    const role = roles.body.find((r: any) => r.name === roleName);
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('egt'), roleId: role.id, units: [{ branchId: A.branchId }] }).expect(201);
    const acc = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: name, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    return { token: acc.body.accessToken, membershipId: acc.body.membershipId };
  }

  async function worked(m: Person, n: number, inHour: number, outHour: number, breakMin = 0) {
    const r = await db.query(
      `INSERT INTO attendance_records (id, account_id, branch_id, membership_id, clock_in_at, clock_out_at, updated_at)
       VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, now()) RETURNING id`,
      [A.accountId, A.branchId, m.membershipId, at(n, inHour), at(n, outHour)],
    );
    if (breakMin) {
      await db.query(
        `INSERT INTO attendance_breaks (id, account_id, attendance_record_id, membership_id, started_at, ended_at, limit_minutes, updated_at)
         VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, 60, now())`,
        [A.accountId, r.rows[0].id, m.membershipId, at(n, inHour + 2), new Date(new Date(at(n, inHour + 2)).getTime() + breakMin * 60_000).toISOString()],
      );
    }
  }

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Eğitim Kafe');
    B = await signup(app, 'Başka Hesap');
    s1 = await invite('Ayşe Eğitim');
    s2 = await invite('Burak Eğitim');
    s3 = await invite('Cem Eğitim');
    await api(A).put('/modules/BONUS').send({ enabled: true }).expect(200);
  });
  afterAll(async () => {
    await db.end();
    await app.close();
  });

  describe('eğitim', () => {
    let courseId: string;
    let lessonIds: string[];
    let certId: string;
    let certNumber: string;

    it('taslak kurs: ders ve soru eklenir; boş kurs yayınlanamaz', async () => {
      const c = await api(A)
        .post('/training/courses')
        .send({ title: 'Gıda hijyeni', description: 'Temel kurallar', passScore: 100, maxAttempts: 2, dueDays: 7, certificateValidDays: 365, audience: { all: true } })
        .expect(201);
      courseId = c.body.id;
      await api(A).post(`/training/courses/${courseId}/publish`).expect(400);
      const l1 = await api(A).post(`/training/courses/${courseId}/lessons`).send({ title: 'El yıkama', kind: 'TEXT', body: 'En az 20 saniye.', minutes: 5 }).expect(201);
      const l2 = await api(A).post(`/training/courses/${courseId}/lessons`).send({ title: 'Kaynak', kind: 'LINK', url: 'https://ornek.com/hijyen', minutes: 3 }).expect(201);
      await api(A).post(`/training/courses/${courseId}/lessons`).send({ title: 'Kötü', kind: 'LINK', url: 'javascript:alert(1)' }).expect(400);
      lessonIds = [l1.body.id, l2.body.id];
      await api(A)
        .put(`/training/courses/${courseId}/questions`)
        .send({
          questions: [
            { text: 'El kaç saniye yıkanır?', options: ['5', '20'], correctIndex: 1, explanation: 'En az 20 saniye.' },
            { text: 'Eldiven ne zaman değişir?', options: ['Her iş değişiminde', 'Günde bir'], correctIndex: 0 },
          ],
        })
        .expect(200);
      // Personel taslak kursu görmez.
      const my = await api(s1).get('/training/my').expect(200);
      expect(my.body.courses.find((x: any) => x.id === courseId)).toBeUndefined();
      const pub = await api(A).post(`/training/courses/${courseId}/publish`).expect(200);
      expect(pub.body.assigned).toBeGreaterThanOrEqual(3);
    });

    it('personel dersleri bitirmeden sınava giremez; sınav sorularında doğru şık yok', async () => {
      const my = await api(s1).get('/training/my').expect(200);
      expect(my.body.courses.find((x: any) => x.id === courseId)?.state).toBe('NOT_STARTED');
      await api(s1).post(`/training/my/${courseId}/quiz`).send({ answers: [1, 0] }).expect(409);
      await api(s1).post(`/training/my/${courseId}/lessons/${lessonIds[0]}/done`).expect(200);
      const mid = await api(s1).get(`/training/my/${courseId}`).expect(200);
      expect(mid.body.state).toBe('IN_PROGRESS');
      expect(mid.body.quiz).toBeNull();
      await api(s1).post(`/training/my/${courseId}/lessons/${lessonIds[1]}/done`).expect(200);
      const d = await api(s1).get(`/training/my/${courseId}`).expect(200);
      expect(d.body.state).toBe('QUIZ');
      expect(d.body.quiz).toHaveLength(2);
      expect(JSON.stringify(d.body.quiz)).not.toContain('correctIndex');
    });

    it('yanlış cevapta doğru şık gizli; doğru cevapta sertifika verilir', async () => {
      const bad = await api(s1).post(`/training/my/${courseId}/quiz`).send({ answers: [0, 0] }).expect(200);
      expect(bad.body.passed).toBe(false);
      expect(bad.body.attemptsLeft).toBe(1);
      expect(bad.body.results.every((r: any) => r.correctIndex === null)).toBe(true);
      const ok = await api(s1).post(`/training/my/${courseId}/quiz`).send({ answers: [1, 0] }).expect(200);
      expect(ok.body.passed).toBe(true);
      expect(ok.body.results[0].correctIndex).toBe(1);
      expect(ok.body.certificate.number).toMatch(/^EGT-\d{4}-[A-Z0-9]{8}$/);
      certId = ok.body.certificate.id;
      certNumber = ok.body.certificate.number;
      const my = await api(s1).get('/training/my').expect(200);
      expect(my.body.courses.find((x: any) => x.id === courseId)?.state).toBe('COMPLETED');
    });

    it('iki hakkını yanlış kullanan kişi kalır; yönetici hakkı yeniler', async () => {
      for (const id of lessonIds) await api(s2).post(`/training/my/${courseId}/lessons/${id}/done`).expect(200);
      await api(s2).post(`/training/my/${courseId}/quiz`).send({ answers: [0, 1] }).expect(200);
      const last = await api(s2).post(`/training/my/${courseId}/quiz`).send({ answers: [0, null] }).expect(200);
      expect(last.body.attemptsLeft).toBe(0);
      // Hak bitince doğru şıklar gösterilir.
      expect(last.body.results[0].correctIndex).toBe(1);
      await api(s2).post(`/training/my/${courseId}/quiz`).send({ answers: [1, 0] }).expect(409);
      await api(s1).post(`/training/courses/${courseId}/people/${s2.membershipId}/reset-attempts`).expect(403);
      await api(A).post(`/training/courses/${courseId}/people/${s2.membershipId}/reset-attempts`).expect(200);
      const again = await api(s2).post(`/training/my/${courseId}/quiz`).send({ answers: [1, 0] }).expect(200);
      expect(again.body.passed).toBe(true);
    });

    it('sertifika PDF: sahibi ve yönetici indirir, başka personel indiremez', async () => {
      const own = await api(s1).get(`/training/my/certificates/${certId}/pdf`).buffer(true).parse(binary).expect(200);
      expect(own.headers['content-type']).toContain('application/pdf');
      expect((own.body as Buffer).subarray(0, 4).toString()).toBe('%PDF');
      await api(s3).get(`/training/my/certificates/${certId}/pdf`).expect(404);
      await api(A).get(`/training/certificates/${certId}/pdf`).buffer(true).parse(binary).expect(200);
    });

    it('numarayla doğrulama; başka hesap aynı numarayı bulamaz; iptal edilen geçersiz görünür', async () => {
      const v = await api(A).get(`/training/certificates/verify?number=${certNumber}`).expect(200);
      expect(v.body.valid).toBe(true);
      expect(v.body.personName).toBe('Ayşe Eğitim');
      expect(v.body.verification).toMatch(/^[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}$/);
      await api(B, B).get(`/training/certificates/verify?number=${certNumber}`).expect(404);
      await api(s1).get(`/training/certificates/verify?number=${certNumber}`).expect(403);
      await api(A).post(`/training/certificates/${certId}/revoke`).expect(200);
      const after = await api(A).get(`/training/certificates/verify?number=${certNumber}`).expect(200);
      expect(after.body.valid).toBe(false);
      expect(after.body.validity).toBe('İptal edildi');
      // İptal sonrası kişi eğitimi yeniden tamamlamalı.
      const d = await api(s1).get(`/training/my/${courseId}`).expect(200);
      expect(d.body.state).not.toBe('COMPLETED');
    });

    it('tamamlama raporu: kurs ve kişi satırları, CSV ve PDF', async () => {
      const r = await api(A).get(`/training/report?courseId=${courseId}`).expect(200);
      const course = r.body.courses.find((c: any) => c.id === courseId);
      expect(course).toBeDefined();
      const names = r.body.people.map((p: any) => p.name ?? p.personName);
      expect(names).toEqual(expect.arrayContaining(['Burak Eğitim', 'Cem Eğitim']));
      const csv = await api(A).get(`/training/report?courseId=${courseId}&format=csv`).expect(200);
      expect(csv.headers['content-type']).toContain('text/csv');
      expect(csv.text).toContain('Burak Eğitim');
      const pdf = await api(A).get(`/training/report?format=pdf`).buffer(true).parse(binary).expect(200);
      expect((pdf.body as Buffer).subarray(0, 4).toString()).toBe('%PDF');
      await api(s1).get('/training/report').expect(403);
    });

    it('başka hesap kursu göremez, yayınlanmış kurs silinemez', async () => {
      await api(B, B).get(`/training/courses/${courseId}`).expect(404);
      const list = await api(B, B).get('/training/courses').expect(200);
      expect(list.body.find((c: any) => c.id === courseId)).toBeUndefined();
      await api(A).delete(`/training/courses/${courseId}`).expect(409);
    });
  });

  describe('prim paylaşımı', () => {
    let shareId: string;

    beforeAll(async () => {
      // Ayşe 2 gün × 8 saat (30 dk mola), Burak 1 gün × 8 saat, Cem 1 saat.
      await worked(s1, -3, 9, 17, 30);
      await worked(s1, -2, 9, 17, 30);
      await worked(s2, -2, 9, 17);
      await worked(s3, -1, 9, 10);
    });

    it('saate göre dağıtır; en az süre eşiğinin altı pay almaz; toplam havuza eşit', async () => {
      const r = await api(A)
        .post('/bonus/shares')
        .send({ businessId: A.businessId, branchId: A.branchId, name: 'Ekim bahşiş havuzu', periodStart: day(-5), periodEnd: day(0), poolAmount: 100_001, method: 'HOURS', minMinutes: 120 })
        .expect(201);
      shareId = r.body.id;
      const by = (id: string) => r.body.lines.find((l: any) => l.membershipId === id);
      expect(by(s1.membershipId).minutes).toBe(900);
      expect(by(s2.membershipId).minutes).toBe(480);
      expect(by(s3.membershipId).amount).toBe(0);
      expect(by(s3.membershipId).skippedReason).toBe('En az süreyi doldurmadı');
      expect(r.body.totals.distributed).toBe(100_001);
      expect(by(s1.membershipId).amount + by(s2.membershipId).amount).toBe(100_001);
      // Sahip paya girmez: yalnız üç personel listelenir.
      expect(r.body.lines).toHaveLength(3);
    });

    it('elle çıkarma payı diğerlerine bırakır; eşit kurala geçilebilir', async () => {
      const r = await api(A).put(`/bonus/shares/${shareId}/lines`).send({ lines: [{ membershipId: s2.membershipId, excluded: true }] }).expect(200);
      expect(r.body.lines.find((l: any) => l.membershipId === s1.membershipId).amount).toBe(100_001);
      const u = await api(A).put(`/bonus/shares/${shareId}`).send({ method: 'EQUAL', minMinutes: 0 }).expect(200);
      // Burak elle çıkarılmış kalır; Ayşe ve Cem eşit bölüşür (kalan kuruş birine).
      const amounts = u.body.lines.filter((l: any) => l.amount > 0).map((l: any) => l.amount).sort();
      expect(amounts).toEqual([50_000, 50_001]);
    });

    it('elle yüzde toplamı 100 değilse aktarılamaz', async () => {
      await api(A).put(`/bonus/shares/${shareId}`).send({ method: 'MANUAL' }).expect(200);
      await api(A)
        .put(`/bonus/shares/${shareId}/lines`)
        .send({ lines: [{ membershipId: s1.membershipId, manualPercent: 60 }, { membershipId: s3.membershipId, manualPercent: 30 }] })
        .expect(200);
      await api(A).post(`/bonus/shares/${shareId}/finalize`).expect(400);
      const ok = await api(A).put(`/bonus/shares/${shareId}/lines`).send({ lines: [{ membershipId: s3.membershipId, manualPercent: 40 }] }).expect(200);
      expect(ok.body.totals.percentTotal).toBe(100);
      expect(ok.body.lines.find((l: any) => l.membershipId === s1.membershipId).amount).toBe(60_001);
    });

    it('aktarım personel ödemelerine hak ediş yazar; geri alınca silinir; aktarılmış paylaşım değişmez', async () => {
      const f = await api(A).post(`/bonus/shares/${shareId}/finalize`).expect(200);
      expect(f.body.status).toBe('FINAL');
      const rows = await db.query(`SELECT membership_id, amount, kind, category, deleted_at FROM staff_ledger_entries WHERE account_id = $1 AND source_key LIKE 'bshare:%'`, [A.accountId]);
      expect(rows.rows.map((r) => Number(r.amount)).sort((a, b) => a - b)).toEqual([40_000, 60_001]);
      expect(rows.rows.every((r) => r.kind === 'ACCRUAL' && r.category === 'BONUS' && r.deleted_at === null)).toBe(true);
      await api(A).put(`/bonus/shares/${shareId}`).send({ poolAmount: 5 }).expect(409);
      await api(A).delete(`/bonus/shares/${shareId}`).expect(409);
      await api(A).post(`/bonus/shares/${shareId}/reopen`).expect(200);
      const after = await db.query(`SELECT count(*)::int AS n FROM staff_ledger_entries WHERE account_id = $1 AND source_key LIKE 'bshare:%' AND deleted_at IS NULL`, [A.accountId]);
      expect(after.rows[0].n).toBe(0);
      // Yeniden aktarım aynı kayıtları canlandırır (çift kayıt yok).
      await api(A).post(`/bonus/shares/${shareId}/finalize`).expect(200);
      const again = await db.query(`SELECT count(*)::int AS n FROM staff_ledger_entries WHERE account_id = $1 AND source_key LIKE 'bshare:%'`, [A.accountId]);
      expect(again.rows[0].n).toBe(2);
    });

    it('aktarılan kayıt defterde "Prim paylaşımı" etiketli ve kilitli; düzeltme yalnız geri alıp yeniden aktararak', async () => {
      const e = await db.query(`SELECT id, membership_id FROM staff_ledger_entries WHERE account_id = $1 AND source_key LIKE 'bshare:%' AND deleted_at IS NULL LIMIT 1`, [A.accountId]);
      const id = e.rows[0].id;
      const put = await api(A).patch(`/staff-payments/${id}`).send({ amount: 1 }).expect(409);
      expect(put.body.code).toBe('BONUS_SHARE_LOCKED');
      await api(A).delete(`/staff-payments/${id}`).expect(409);
      const list = await api(A).get('/staff-payments').query({ membershipId: e.rows[0].membership_id }).expect(200);
      const row = list.body.items.find((x: any) => x.id === id);
      expect(row).toMatchObject({ source: 'BONUS_SHARE', locked: true, canManage: false });
      // Geri alınan kayıt silinenlerden elle geri getirilemez.
      await api(A).post(`/bonus/shares/${shareId}/reopen`).expect(200);
      await api(A).post(`/staff-payments/${id}/restore`).expect(409);
      await api(A).post(`/bonus/shares/${shareId}/finalize`).expect(200);
      const amt = await db.query(`SELECT amount, deleted_at FROM staff_ledger_entries WHERE id = $1`, [id]);
      expect(amt.rows[0].deleted_at).toBeNull();
    });

    it('yetkisiz personel ve başka hesap erişemez; liste özet verir', async () => {
      await api(s1).get('/bonus/shares').expect(403);
      await api(s1).post('/bonus/shares').send({ businessId: A.businessId, name: 'x', periodStart: day(-1), periodEnd: day(0), poolAmount: 100, method: 'EQUAL' }).expect(403);
      await api(B, B).put('/modules/BONUS').send({ enabled: true }).expect(200);
      await api(B, B).get(`/bonus/shares/${shareId}`).expect(404);
      await api(B, B)
        .post('/bonus/shares')
        .send({ businessId: A.businessId, name: 'Sızma', periodStart: day(-1), periodEnd: day(0), poolAmount: 100, method: 'EQUAL' })
        .expect(404);
      const list = await api(A).get('/bonus/shares').expect(200);
      const row = list.body.find((s: any) => s.id === shareId);
      expect(row.status).toBe('FINAL');
      expect(row.distributed).toBe(100_001);
    });

    it('dönem 93 günü aşamaz; bitiş başlangıçtan önce olamaz', async () => {
      const base = { businessId: A.businessId, name: 'Uzun', poolAmount: 100, method: 'EQUAL' };
      await api(A).post('/bonus/shares').send({ ...base, periodStart: day(-200), periodEnd: day(0) }).expect(400);
      await api(A).post('/bonus/shares').send({ ...base, periodStart: day(0), periodEnd: day(-1) }).expect(400);
    });
  });

  describe('vardiya listesi PDF', () => {
    beforeAll(async () => {
      await db.query(
        `INSERT INTO shifts (id, account_id, branch_id, membership_id, starts_at, ends_at, created_by_id, updated_at)
         VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $3, now())`,
        [A.accountId, A.branchId, s1.membershipId, at(1, 9), at(1, 17)],
      );
    });

    it('sunucuda PDF üretir; haftalık ve imzalı seçenek kabul edilir', async () => {
      const r = await api(A).get(`/shift-list?from=${day(0)}&to=${day(13)}&format=pdf&weekly=true&signatures=true`).buffer(true).parse(binary).expect(200);
      expect(r.headers['content-type']).toContain('application/pdf');
      expect(r.headers['content-disposition']).toMatch(/vardiya-listesi-.*\.pdf/);
      expect((r.body as Buffer).subarray(0, 4).toString()).toBe('%PDF');
      await api(A).get(`/shift-list?from=${day(0)}&to=${day(1)}&format=pdf&weekly=evet`).expect(400);
    });
  });
});
