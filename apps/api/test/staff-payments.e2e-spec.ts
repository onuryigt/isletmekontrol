/**
 * Personel ödemeleri, tahmini maaş ve PDF çıktıları (46. aşama): hak ediş
 * ve ödeme defteri, filtreler, bakiye, belgeler, silme ve geri alma; prim
 * "ödendi" işaretinden hak ediş; puantajdan tahmini maaş ve hak edişe
 * çevirme; PDF uçları; yetki kapsamı ve hesaplar arası ayrım.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail, secretScan } from './helpers';
import { pdfText } from './pdf-metin';

const DAY = 86_400_000;
const today = new Date();
today.setUTCHours(0, 0, 0, 0);
const iso = (d: Date) => d.toISOString().slice(0, 10);
const rel = (n: number) => iso(new Date(today.getTime() + n * DAY));

/** Hesap ayı: iki ay önce (geçmişte kalmış, tam bir ay). */
const monthStart = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - 2, 1));
const MONTH = iso(monthStart).slice(0, 7);
const DAYS_IN_MONTH = new Date(Date.UTC(monthStart.getUTCFullYear(), monthStart.getUTCMonth() + 1, 0)).getUTCDate();
const monthDay = (n: number) => iso(new Date(monthStart.getTime() + (n - 1) * DAY));
/** Ayın ilk pazartesisi (1–7). */
const firstMonday = (() => {
  for (let i = 1; i <= 7; i++) if (new Date(`${monthDay(i)}T00:00:00Z`).getUTCDay() === 1) return i;
  return 1;
})();
/** Ayın n. günü, UTC saat (İstanbul = UTC+3). */
const at = (n: number, hour: number) => new Date(monthStart.getTime() + (n - 1) * DAY + hour * 3_600_000).toISOString();

interface Person {
  token: string;
  membershipId: string;
}

function binaryParser(res: any, cb: (err: Error | null, body: Buffer) => void) {
  const chunks: Buffer[] = [];
  res.on('data', (c: Buffer) => chunks.push(c));
  res.on('end', () => cb(null, Buffer.concat(chunks)));
}

describe('personel ödemeleri ve tahmini maaş', () => {
  let app: INestApplication;
  let db: Client;
  let uploadDir: string;
  let A: SignedUp;
  let B: SignedUp;
  let kadikoyId: string;
  let ayse: Person;
  let burak: Person;
  let kmgrPay: Person;
  let bm: Person;
  let advanceId: string;

  const api = (p: { token: string }, account = A) => as(app, p.token, account.accountId);
  const auditCount = async (action: string) => (await db.query('SELECT count(*)::int AS n FROM audit_logs WHERE account_id = $1 AND action = $2', [A.accountId, action])).rows[0].n;

  async function invite(roleName: string, units: object[], name: string): Promise<Person> {
    const roles = await api(A).get('/roles').expect(200);
    const role = roles.body.find((r: any) => r.name === roleName);
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('odeme'), roleId: role.id, units }).expect(201);
    const acc = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: name, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    return { token: acc.body.accessToken, membershipId: acc.body.membershipId };
  }

  beforeAll(async () => {
    uploadDir = mkdtempSync(join(tmpdir(), 'personel-odeme-'));
    process.env.UPLOAD_DIR = uploadDir;
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Ödeme Kafe');
    B = await signup(app, 'Başka Kafe');
    kadikoyId = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    ayse = await invite('Personel', [{ branchId: A.branchId }], 'Ayşe Aylık');
    burak = await invite('Personel', [{ branchId: kadikoyId }], 'Burak Saatlik');
    bm = await invite('Şube Müdürü', [{ branchId: A.branchId }], 'Müdür Merkez');
    await api(A)
      .post('/roles')
      .send({
        name: 'Şube Ücret',
        permissions: [
          { permission: 'PAYROLL_VIEW', scope: 'BRANCH' },
          { permission: 'REPORT_VIEW', scope: 'BRANCH' },
        ],
      })
      .expect(201);
    kmgrPay = await invite('Şube Ücret', [{ branchId: kadikoyId }], 'Ücret Kadıköy');

    // Ücretler: Ayşe aylık (günlük pay 1.000 TL), Burak saatlik 200 TL.
    await api(A).post(`/payroll/members/${ayse.membershipId}/rates`).send({ payType: 'MONTHLY', amount: DAYS_IN_MONTH * 1000, effectiveFrom: monthDay(1) }).expect(201);
    await api(A).post(`/payroll/members/${burak.membershipId}/rates`).send({ payType: 'HOURLY', amount: 200, effectiveFrom: monthDay(1) }).expect(201);

    // Ayşe: ilk pazartesi 8 saat çalıştı, salı vardiyasına gelmedi.
    await api(A).post('/attendance').send({ membershipId: ayse.membershipId, branchId: A.branchId, clockInAt: at(firstMonday, 6), clockOutAt: at(firstMonday, 14) }).expect(201);
    await api(A).post('/shifts').send({ branchId: A.branchId, membershipId: ayse.membershipId, startsAt: at(firstMonday + 1, 6), endsAt: at(firstMonday + 1, 14) }).expect(201);
    // Burak: ilk pazartesi 8 saat; o haftanın pazarı (hafta tatili) ücretli sayılır.
    await api(A).post('/attendance').send({ membershipId: burak.membershipId, branchId: kadikoyId, clockInAt: at(firstMonday, 6), clockOutAt: at(firstMonday, 14) }).expect(201);
  });
  afterAll(async () => {
    await db.end();
    await app.close();
    delete process.env.UPLOAD_DIR;
    rmSync(uploadDir, { recursive: true, force: true });
  });

  describe('defter', () => {
    it('hak ediş ve ödeme girilir; toplamlar ve kalan', async () => {
      const acc = await api(A)
        .post('/staff-payments')
        .send({ membershipId: ayse.membershipId, kind: 'ACCRUAL', category: 'SALARY', amount: 3_000_000, entryDate: rel(-5), periodStart: monthDay(1), periodEnd: monthDay(DAYS_IN_MONTH), description: 'Maaş', method: 'CASH' })
        .expect(201);
      // Hak edişte ödeme şekli tutulmaz.
      expect(acc.body).toMatchObject({ kind: 'ACCRUAL', category: 'SALARY', amount: 3_000_000, method: null, bankName: null, source: 'MANUAL', periodStart: monthDay(1), canManage: true });
      const pay = await api(A)
        .post('/staff-payments')
        .send({ membershipId: ayse.membershipId, kind: 'PAYMENT', category: 'SALARY', amount: 2_000_000, entryDate: rel(-4), method: 'BANK_TRANSFER', bankName: 'Örnek Bank' })
        .expect(201);
      expect(pay.body).toMatchObject({ method: 'BANK_TRANSFER', bankName: 'Örnek Bank', createdByName: expect.any(String) });
      const adv = await api(A).post('/staff-payments').send({ membershipId: burak.membershipId, kind: 'PAYMENT', category: 'ADVANCE', amount: 50_000, entryDate: rel(-3), method: 'CASH' }).expect(201);
      advanceId = adv.body.id;

      const list = await api(A).get('/staff-payments').expect(200);
      expect(list.body.items).toHaveLength(3);
      expect(list.body.totals).toEqual({ accrued: 3_000_000, paid: 2_050_000, balance: 950_000, count: 3 });
      expect(list.body.byCategory).toEqual(expect.arrayContaining([{ category: 'SALARY', accrued: 3_000_000, paid: 2_000_000 }, { category: 'ADVANCE', accrued: 0, paid: 50_000 }]));
      expect(list.body.people.map((p: any) => p.personName)).toEqual(expect.arrayContaining(['Ayşe Aylık', 'Burak Saatlik']));
      // Tutar işlem kaydına yazılmaz.
      const log = await db.query(`SELECT meta FROM audit_logs WHERE account_id = $1 AND action = 'staff_payment.created'`, [A.accountId]);
      expect(log.rows).toHaveLength(3);
      expect(secretScan(log.rows)).not.toMatch(/3000000|2000000|50000/);
    });

    it('filtreler: kişi, tür, kalem, ödeme şekli, tarih, arama; sıralama', async () => {
      const ids = async (qs: string) => (await api(A).get(`/staff-payments?${qs}`).expect(200)).body.items.map((x: any) => x.category + ':' + x.kind);
      expect(await ids(`membershipId=${burak.membershipId}`)).toEqual(['ADVANCE:PAYMENT']);
      expect(await ids('kind=ACCRUAL')).toEqual(['SALARY:ACCRUAL']);
      expect(await ids('category=ADVANCE')).toEqual(['ADVANCE:PAYMENT']);
      expect(await ids('method=BANK_TRANSFER')).toEqual(['SALARY:PAYMENT']);
      expect(await ids(`from=${rel(-4)}&to=${rel(-4)}`)).toEqual(['SALARY:PAYMENT']);
      expect(await ids('q=örnek')).toEqual(['SALARY:PAYMENT']);
      expect(await ids('q=burak')).toEqual(['ADVANCE:PAYMENT']);
      const byAmount = (await api(A).get('/staff-payments?sort=amount&dir=asc').expect(200)).body.items.map((x: any) => x.amount);
      expect(byAmount).toEqual([50_000, 2_000_000, 3_000_000]);
      // Türe göre süzünce de hak ediş, ödeme ve kalan birlikte görünür.
      const paidOnly = await api(A).get('/staff-payments?kind=PAYMENT').expect(200);
      expect(paidOnly.body.totals).toMatchObject({ accrued: 3_000_000, paid: 2_050_000, count: 2 });
      // Kişi kapsamı süzgeci: Kadıköy'de çalışanlar.
      expect(await ids(`branchId=${kadikoyId}`)).toEqual(['ADVANCE:PAYMENT']);
      await api(A).get('/staff-payments?from=2026-13-01').expect(400);
      await api(A).get(`/staff-payments?from=${rel(0)}&to=${rel(-1)}`).expect(400);
    });

    it('doğrulama: tutar, dönem, kişi', async () => {
      const base = { membershipId: ayse.membershipId, kind: 'PAYMENT', category: 'OTHER', entryDate: rel(0) };
      await api(A).post('/staff-payments').send({ ...base, amount: 0 }).expect(400);
      await api(A).post('/staff-payments').send({ ...base, amount: 12.5 }).expect(400);
      await api(A).post('/staff-payments').send({ ...base, amount: 1_000_000_001 }).expect(400);
      const p1 = await api(A).post('/staff-payments').send({ ...base, amount: 100, periodStart: rel(0) }).expect(400);
      expect(p1.body.message).toMatch(/birlikte/);
      await api(A).post('/staff-payments').send({ ...base, amount: 100, periodStart: rel(0), periodEnd: rel(-1) }).expect(400);
      await api(A).post('/staff-payments').send({ ...base, amount: 100, category: 'MAAS' }).expect(400);
      await api(A).post('/staff-payments').send({ ...base, amount: 100, membershipId: '00000000-0000-4000-8000-000000000000' }).expect(404);
    });

    it('kişi bakiyeleri ve kişi özeti (banka bilgisi kişi kartından)', async () => {
      await api(A).put(`/personnel/people/${ayse.membershipId}/profile`).send({ bankName: 'Örnek Bank', salaryDay: 5 }).expect(200);
      const b = await api(A).get('/staff-payments/balances').expect(200);
      const row = (id: string) => b.body.rows.find((r: any) => r.membershipId === id);
      expect(row(ayse.membershipId)).toMatchObject({ accrued: 3_000_000, paid: 2_000_000, balance: 1_000_000, lastPaymentDate: rel(-4) });
      expect(row(burak.membershipId)).toMatchObject({ accrued: 0, paid: 50_000, balance: -50_000 });
      expect(b.body.totals).toEqual({ accrued: 3_000_000, paid: 2_050_000, balance: 950_000 });
      const upTo = await api(A).get(`/staff-payments/balances?to=${rel(-5)}`).expect(200);
      expect(upTo.body.rows.find((r: any) => r.membershipId === ayse.membershipId)).toMatchObject({ paid: 0, balance: 3_000_000 });

      const s = await api(A).get(`/staff-payments/people/${ayse.membershipId}`).expect(200);
      expect(s.body).toMatchObject({ personName: 'Ayşe Aylık', balance: 1_000_000, bankName: 'Örnek Bank', salaryDay: 5, payType: 'MONTHLY', canManage: true, lastPayment: { date: rel(-4), amount: 2_000_000, category: 'SALARY' } });
    });

    it('değiştirme, silme (silinenlerde görünür) ve geri alma', async () => {
      const upd = await api(A).patch(`/staff-payments/${advanceId}`).send({ amount: 60_000, description: 'Yol avansı' }).expect(200);
      expect(upd.body).toMatchObject({ amount: 60_000, description: 'Yol avansı', method: 'CASH', updatedByName: expect.any(String) });
      // Ödemeyi hak edişe çevirmek ödeme şeklini temizler.
      const kind = await api(A).patch(`/staff-payments/${advanceId}`).send({ kind: 'ACCRUAL', category: 'TRAVEL' }).expect(200);
      expect(kind.body).toMatchObject({ kind: 'ACCRUAL', category: 'TRAVEL', method: null });
      await api(A).patch(`/staff-payments/${advanceId}`).send({ kind: 'PAYMENT', category: 'ADVANCE', method: 'CASH' }).expect(200);

      await api(A).delete(`/staff-payments/${advanceId}`).expect(204);
      expect((await api(A).get('/staff-payments').expect(200)).body.items.map((x: any) => x.id)).not.toContain(advanceId);
      const deleted = await api(A).get('/staff-payments?deleted=true').expect(200);
      expect(deleted.body.items.map((x: any) => x.id)).toEqual([advanceId]);
      expect(deleted.body.items[0]).toMatchObject({ deletedByName: expect.any(String) });
      expect(deleted.body.items[0].deletedAt).toBeTruthy();
      // Silinmiş kayıt değişmez; bakiye ona göre.
      await api(A).patch(`/staff-payments/${advanceId}`).send({ amount: 1 }).expect(409);
      const bal = await api(A).get('/staff-payments/balances').expect(200);
      expect(bal.body.rows.find((r: any) => r.membershipId === burak.membershipId)).toMatchObject({ paid: 0, balance: 0 });

      const back = await api(A).post(`/staff-payments/${advanceId}/restore`).expect(201);
      expect(back.body).toMatchObject({ id: advanceId, deletedAt: null, amount: 60_000 });
      await api(A).post(`/staff-payments/${advanceId}/restore`).expect(409);
      expect(await auditCount('staff_payment.deleted')).toBe(1);
      expect(await auditCount('staff_payment.restored')).toBe(1);
    });

    it('belge: PDF ya da görsel eklenir, okunur, kaldırılır; en çok 3', async () => {
      await api(A).post(`/staff-payments/${advanceId}/documents`).attach('file', Buffer.from('merhaba'), 'not.txt').expect(400);
      const up = await api(A).post(`/staff-payments/${advanceId}/documents`).attach('file', Buffer.from('%PDF-1.4 dekont'), 'dekont.pdf').expect(201);
      expect(up.body).toMatchObject({ mimeType: 'application/pdf', sizeBytes: 15 });
      const file = await api(A).get(`/staff-payments/documents/${up.body.id}`).buffer(true).parse(binaryParser).expect(200);
      expect(file.headers['content-type']).toBe('application/pdf');
      expect((file.body as Buffer).toString()).toBe('%PDF-1.4 dekont');
      await api(A).post(`/staff-payments/${advanceId}/documents`).attach('file', Buffer.from('%PDF-1.4 iki'), 'b.pdf').expect(201);
      await api(A).post(`/staff-payments/${advanceId}/documents`).attach('file', Buffer.from('%PDF-1.4 üç'), 'c.pdf').expect(201);
      const fourth = await api(A).post(`/staff-payments/${advanceId}/documents`).attach('file', Buffer.from('%PDF-1.4 dört'), 'd.pdf').expect(400);
      expect(fourth.body.message).toMatch(/en fazla 3/);
      const list = await api(A).get(`/staff-payments?membershipId=${burak.membershipId}`).expect(200);
      expect(list.body.items[0].documents).toHaveLength(3);
      await api(A).delete(`/staff-payments/documents/${up.body.id}`).expect(204);
      await api(A).get(`/staff-payments/documents/${up.body.id}`).expect(404);
      // Dosya diskten de silinir; diğerleri hesabın klasöründe.
      const rows = await db.query('SELECT storage_key FROM staff_ledger_documents WHERE entry_id = $1', [advanceId]);
      expect(rows.rows).toHaveLength(2);
      expect(rows.rows[0].storage_key).toMatch(new RegExp(`^${A.accountId}/staff-payments/${advanceId}/`));
    });

    it('dışa aktarma: CSV ve Excel', async () => {
      const csv = await api(A).get('/staff-payments?format=csv').expect(200);
      expect(csv.headers['content-type']).toMatch(/text\/csv/);
      expect(csv.text).toContain('Tarih;Kişi;Tür;Kalem;Hak ediş (TL);Ödeme (TL)');
      expect(csv.text).toContain('Ayşe Aylık;Hak ediş;Maaş;30000;');
      const xlsx = await api(A).get('/staff-payments?format=xlsx').buffer(true).parse(binaryParser).expect(200);
      expect((xlsx.body as Buffer).subarray(0, 2).toString()).toBe('PK');
      expect(await auditCount('report.exported')).toBeGreaterThanOrEqual(2);
    });
  });

  describe('prim hak edişi', () => {
    it('prim "ödendi" işaretlenince hak ediş yazılır; geri alınınca silinir', async () => {
      await api(A).put('/modules/BONUS').send({ enabled: true }).expect(200);
      const src = await api(A).post('/sales-sources').send({ businessId: A.businessId, name: 'Kasa', kind: 'API' }).expect(201);
      const key = await api(A).post(`/sales-sources/${src.body.id}/keys`).send({ branchId: A.branchId, name: 'Kasa 1' }).expect(201);
      const soldAt = new Date(today.getTime() - 3 * DAY + 10 * 3_600_000).toISOString();
      await request(app.getHttpServer())
        .post('/integrations/sales')
        .set('Authorization', `Bearer ${key.body.key}`)
        .send({ sales: [{ externalId: 'p1', soldAt, total: 1000, items: [{ name: 'Latte', category: 'İçecek', quantity: 10, unitPrice: 100 }], payments: [{ method: 'Nakit', amount: 1000 }] }] })
        .expect(200);
      const plan = await api(A)
        .post('/bonus/plans')
        .send({ businessId: A.businessId, branchId: A.branchId, name: 'Geçen hafta ciro', kind: 'TARGET', attribution: 'BRANCH', period: 'CUSTOM', startsOn: rel(-10), endsOn: rel(-1), metric: 'REVENUE', tiers: [{ min: 0, rate: 10 }] })
        .expect(201);
      const results = await api(A).get(`/bonus/plans/${plan.body.id}/results`).expect(200);
      const m = results.body.members.find((x: any) => x.membershipId === ayse.membershipId);
      expect(m.amount).toBeGreaterThan(0);
      const paid = await api(A).post('/bonus/payouts').send({ planId: plan.body.id, membershipId: ayse.membershipId, periodStart: rel(-10) }).expect(201);

      const entries = async (deleted = false) => (await api(A).get(`/staff-payments?category=BONUS${deleted ? '&deleted=true' : ''}`).expect(200)).body.items;
      const [e] = await entries();
      expect(e).toMatchObject({ membershipId: ayse.membershipId, kind: 'ACCRUAL', category: 'BONUS', amount: paid.body.amount * 100, source: 'BONUS', description: 'Prim: Geçen hafta ciro', periodStart: rel(-10), periodEnd: rel(-1) });

      await api(A).delete(`/bonus/payouts/${paid.body.id}`).expect(204);
      expect(await entries()).toEqual([]);
      expect((await entries(true)).map((x: any) => x.id)).toEqual([e.id]);
      // Yeniden işaretlenince yeni bir hak ediş yazılır.
      await api(A).post('/bonus/payouts').send({ planId: plan.body.id, membershipId: ayse.membershipId, periodStart: rel(-10) }).expect(201);
      expect(await entries()).toHaveLength(1);
    });
  });

  describe('tahmini maaş', () => {
    it('aylık: günlük pay, devamsızlık kesintisi; saatlik: olağan süre ve ücretli hafta tatili', async () => {
      const r = await api(A).get(`/pay-estimates?month=${MONTH}`).expect(200);
      expect(r.body).toMatchObject({ from: monthDay(1), to: monthDay(DAYS_IN_MONTH), overtimeMode: 'APPROVED', canManage: true });
      const row = (id: string) => r.body.rows.find((x: any) => x.membershipId === id);
      const a = row(ayse.membershipId);
      expect(a.rate).toMatchObject({ payType: 'MONTHLY', amount: DAYS_IN_MONTH * 100_000 });
      expect(a.totals).toMatchObject({ workedDays: 1, absentDays: 1, base: DAYS_IN_MONTH * 100_000, absenceDeduction: 100_000, overtimePay: 0, total: (DAYS_IN_MONTH - 1) * 100_000 });
      expect(a.days).toBeUndefined();
      const b = row(burak.membershipId);
      // 8 saat × 200 TL + o haftanın hafta tatili (45 saat / 6 = 7,5 saat) × 200 TL.
      expect(b.totals).toMatchObject({ workedDays: 1, base: 160_000, paidHolidayDays: 1, paidHolidayPay: 150_000, total: 310_000 });
      // Ücret kaydı olmayan kişi fiyatlanmaz.
      expect(row(bm.membershipId)).toMatchObject({ rate: null, warnings: ['Ücret kaydı yok'] });
      expect(r.body.totals.total).toBe((DAYS_IN_MONTH - 1) * 100_000 + 310_000);
    });

    it('kişi dökümü: gün gün tutar ve dönem kayıtları', async () => {
      const r = await api(A).get(`/pay-estimates/${ayse.membershipId}?month=${MONTH}`).expect(200);
      expect(r.body.person.days).toHaveLength(DAYS_IN_MONTH);
      const tue = r.body.person.days.find((d: any) => d.day === monthDay(firstMonday + 1));
      expect(tue).toMatchObject({ status: 'ABSENT', base: 100_000, deduction: 100_000, total: 0, plannedMinutes: 480 });
      expect(tue.note).toMatch(/Devamsız/);
      expect(r.body.entries).toEqual([]);
    });

    it('hak ediş olarak ekleme: bir kez yazılır, silinen geri gelir', async () => {
      const first = await api(A).post('/pay-estimates/accrue').send({ month: MONTH }).expect(201);
      expect(first.body).toMatchObject({ created: 2, restored: 0 });
      expect(first.body.skipped).toEqual(expect.arrayContaining([expect.objectContaining({ membershipId: bm.membershipId, reason: 'Ücret kaydı yok' })]));
      const again = await api(A).post('/pay-estimates/accrue').send({ month: MONTH }).expect(201);
      expect(again.body.created).toBe(0);
      expect(again.body.skipped).toEqual(expect.arrayContaining([expect.objectContaining({ membershipId: ayse.membershipId, reason: 'Zaten eklenmiş' })]));

      const list = await api(A).get(`/staff-payments?membershipId=${ayse.membershipId}&from=${monthDay(1)}&to=${monthDay(DAYS_IN_MONTH)}`).expect(200);
      expect(list.body.items).toHaveLength(1);
      expect(list.body.items[0]).toMatchObject({ kind: 'ACCRUAL', category: 'SALARY', amount: (DAYS_IN_MONTH - 1) * 100_000, source: 'ESTIMATE', entryDate: monthDay(DAYS_IN_MONTH), periodStart: monthDay(1) });

      const est = await api(A).get(`/pay-estimates?month=${MONTH}`).expect(200);
      expect(est.body.rows.find((x: any) => x.membershipId === ayse.membershipId).ledger).toMatchObject({ accruedInPeriod: (DAYS_IN_MONTH - 1) * 100_000, estimateAccrued: true });

      await api(A).delete(`/staff-payments/${list.body.items[0].id}`).expect(204);
      const third = await api(A).post('/pay-estimates/accrue').send({ month: MONTH, membershipIds: [ayse.membershipId] }).expect(201);
      expect(third.body).toMatchObject({ created: 0, restored: 1 });
      await api(A).post('/pay-estimates/accrue').send({ month: MONTH, membershipIds: ['00000000-0000-4000-8000-000000000000'] }).expect(400);
      expect(await auditCount('pay_estimate.accrued')).toBe(3);
    });

    it('fazla mesai kaynağı seçilebilir; geçersiz değer 400', async () => {
      await api(A).get(`/pay-estimates?month=${MONTH}&overtimeMode=TIMESHEET`).expect(200);
      await api(A).get(`/pay-estimates?month=${MONTH}&overtimeMode=HEPSI`).expect(400);
      const csv = await api(A).get(`/pay-estimates?month=${MONTH}&format=csv`).expect(200);
      expect(csv.text).toContain('Tahmini toplam (TL)');
      expect(csv.text).toContain('Burak Saatlik;Saatlik;200;');
    });
  });

  describe('PDF çıktıları', () => {
    const pdf = async (path: string, p: { token: string } = A) => {
      const res = await api(p).get(path).buffer(true).parse(binaryParser).expect(200);
      expect(res.headers['content-type']).toBe('application/pdf');
      expect(res.headers['content-disposition']).toMatch(/attachment; filename=".+\.pdf"/);
      expect((res.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
      return res;
    };

    it('puantaj cetveli, maaş özeti, kişi dökümü, İK raporu', async () => {
      await pdf(`/timesheet?month=${MONTH}&format=pdf`);
      await pdf(`/pay-estimates?month=${MONTH}&format=pdf`);
      const person = await pdf(`/pay-estimates/${ayse.membershipId}?month=${MONTH}&format=pdf`);
      expect(person.headers['content-disposition']).toMatch(/maas-dokumu_ayse-aylik_/);
      await pdf(`/reports/hr?month=${MONTH}&format=pdf`);
      await pdf(`/reports/hr?month=${MONTH}&membershipId=${ayse.membershipId}&format=pdf`);
      // Belgeler Türkçedir: indiren kişinin ekran dili etiketlere karışmaz.
      for (const path of [`/pay-estimates?month=${MONTH}`, `/pay-estimates/${ayse.membershipId}?month=${MONTH}`, `/reports/hr?month=${MONTH}`]) {
        const [tr, en] = await Promise.all(['tr', 'en'].map((lang) => api(A).get(`${path}&format=pdf`).set('accept-language', lang).buffer(true).parse(binaryParser).expect(200)));
        const words = (b: Buffer) => pdfText(b).filter((l) => !/\d{2}:\d{2}/.test(l));
        expect(words(en.body)).toEqual(words(tr.body));
      }
      const log = await db.query(`SELECT entity_id FROM audit_logs WHERE account_id = $1 AND action = 'report.exported' AND entity_id LIKE '%pdf'`, [A.accountId]);
      expect(log.rows.map((r: any) => r.entity_id)).toEqual(expect.arrayContaining(['timesheet:pdf', 'pay-estimates:pdf', 'pay-estimate-person:pdf', 'hr:pdf']));
    });

    it('İK raporu: ücret bölümü yalnızca ücret yetkisiyle', async () => {
      const own = await api(A).get(`/reports/hr?month=${MONTH}`).expect(200);
      expect(own.body.totals).toMatchObject({ absentDays: 1, workedDays: 2 });
      expect(own.body.pay.rows.find((x: any) => x.membershipId === ayse.membershipId)).toMatchObject({ total: (DAYS_IN_MONTH - 1) * 100_000 });
      const mgr = await api(bm).get(`/reports/hr?month=${MONTH}`).expect(200);
      expect(mgr.body.pay).toBeNull();
      expect(mgr.body.rows.map((r: any) => r.personName)).not.toContain('Burak Saatlik');
      await pdf(`/reports/hr?month=${MONTH}&format=pdf`, bm);
    });
  });

  describe('yetki ve kapsam', () => {
    it('ücret yetkisi olmayan göremez ve giremez', async () => {
      await api(bm).get('/staff-payments').expect(403);
      await api(bm).get('/pay-estimates').expect(403);
      await api(bm).post('/staff-payments').send({ membershipId: ayse.membershipId, kind: 'PAYMENT', category: 'OTHER', amount: 100, entryDate: rel(0) }).expect(403);
      await api(ayse).get(`/staff-payments/people/${ayse.membershipId}`).expect(403);
      await api(bm).get(`/staff-payments/documents/${advanceId}`).expect(403);
    });

    it('şube kapsamlı ücret yetkilisi yalnızca kendi şubesindeki kişileri görür', async () => {
      const list = await api(kmgrPay).get('/staff-payments').expect(200);
      expect(new Set(list.body.items.map((x: any) => x.membershipId))).toEqual(new Set([burak.membershipId]));
      expect(list.body.canManage).toBe(false);
      expect(list.body.items.every((x: any) => x.canManage === false)).toBe(true);
      expect(list.body.people.map((p: any) => p.personName)).not.toContain('Ayşe Aylık');
      await api(kmgrPay).get(`/staff-payments?membershipId=${ayse.membershipId}`).expect(403);
      await api(kmgrPay).get(`/staff-payments?branchId=${A.branchId}`).expect(403);
      await api(kmgrPay).get(`/staff-payments/people/${ayse.membershipId}`).expect(403);
      await api(kmgrPay).get(`/staff-payments/people/${burak.membershipId}`).expect(200);
      // Ödeme girme yetkisi (PAYROLL_MANAGE) şube kapsamında verilemez; bu rolde yok.
      await api(kmgrPay).post('/staff-payments').send({ membershipId: burak.membershipId, kind: 'PAYMENT', category: 'TRAVEL', amount: 100, entryDate: rel(0) }).expect(403);
      await api(kmgrPay).patch(`/staff-payments/${advanceId}`).send({ amount: 1 }).expect(403);
      await api(kmgrPay).post('/pay-estimates/accrue').send({ month: MONTH }).expect(403);
      // Tahmin: yalnızca Kadıköy'deki kişiler; Merkez'in tahmini 403.
      const est = await api(kmgrPay).get(`/pay-estimates?month=${MONTH}`).expect(200);
      expect(est.body.rows.map((r: any) => r.membershipId)).not.toContain(ayse.membershipId);
      expect(est.body.rows.map((r: any) => r.membershipId)).toContain(burak.membershipId);
      await api(kmgrPay).get(`/pay-estimates?month=${MONTH}&branchId=${A.branchId}`).expect(403);
      await api(kmgrPay).get(`/pay-estimates/${ayse.membershipId}?month=${MONTH}`).expect(403);
    });

    it('hesap sahibi olmayan, ücret yetkili kişi kendi kaydına dokunamaz', async () => {
      await api(A)
        .post('/roles')
        .send({ name: 'Muhasebe Ödeme', permissions: [{ permission: 'PAYROLL_VIEW', scope: 'ACCOUNT' }, { permission: 'PAYROLL_MANAGE', scope: 'ACCOUNT' }] })
        .expect(201);
      const acct = await invite('Muhasebe Ödeme', [{ branchId: A.branchId }], 'Muhasebeci');
      await api(acct).post('/staff-payments').send({ membershipId: acct.membershipId, kind: 'ACCRUAL', category: 'BONUS', amount: 100, entryDate: rel(0) }).expect(403);
      const ok = await api(acct).post('/staff-payments').send({ membershipId: burak.membershipId, kind: 'PAYMENT', category: 'TRAVEL', amount: 100, entryDate: rel(0) }).expect(201);
      await api(acct).delete(`/staff-payments/${ok.body.id}`).expect(204);
    });

    it('kişi kartında "payments" sekmesi yalnızca ücret yetkisiyle', async () => {
      const own = await api(A).get(`/personnel/people/${ayse.membershipId}`).expect(200);
      expect(own.body.tabs.map((t: any) => t.key)).toContain('payments');
      const mgr = await api(bm).get(`/personnel/people/${ayse.membershipId}`).expect(200);
      expect(mgr.body.tabs.map((t: any) => t.key)).not.toContain('payments');
    });

    it('başka hesap birinci hesabın kayıtlarını göremez ve değiştiremez', async () => {
      const other = await api(B, B).get('/staff-payments').expect(200);
      expect(other.body.items).toEqual([]);
      expect(other.body.totals).toMatchObject({ accrued: 0, paid: 0 });
      await api(B, B).get(`/staff-payments?membershipId=${ayse.membershipId}`).expect(404);
      await api(B, B).get(`/staff-payments/people/${ayse.membershipId}`).expect(404);
      await api(B, B).patch(`/staff-payments/${advanceId}`).send({ amount: 1 }).expect(404);
      await api(B, B).delete(`/staff-payments/${advanceId}`).expect(404);
      await api(B, B).post(`/staff-payments/${advanceId}/restore`).expect(404);
      await api(B, B).post(`/staff-payments/${advanceId}/documents`).attach('file', Buffer.from('%PDF-1.4 x'), 'x.pdf').expect(404);
      const docId = (await db.query('SELECT id FROM staff_ledger_documents WHERE entry_id = $1 LIMIT 1', [advanceId])).rows[0].id;
      await api(B, B).get(`/staff-payments/documents/${docId}`).expect(404);
      await api(B, B).delete(`/staff-payments/documents/${docId}`).expect(404);
      await api(B, B).post('/staff-payments').send({ membershipId: ayse.membershipId, kind: 'PAYMENT', category: 'OTHER', amount: 100, entryDate: rel(0) }).expect(404);
      await api(B, B).get(`/pay-estimates/${ayse.membershipId}?month=${MONTH}`).expect(404);
      const est = await api(B, B).get(`/pay-estimates?month=${MONTH}`).expect(200);
      expect(est.body.rows.map((r: any) => r.membershipId)).not.toContain(ayse.membershipId);
      // Kayıt değişmedi.
      const still = await api(A).get(`/staff-payments?membershipId=${burak.membershipId}&category=ADVANCE`).expect(200);
      expect(still.body.items[0]).toMatchObject({ id: advanceId, amount: 60_000, deletedAt: null });
    });

    it('hesap dökümünde kayıtlar var, belge yolu yok', async () => {
      const exp = await api(A).get('/account/export').expect(200);
      expect(exp.body.staffLedgerEntries.length).toBeGreaterThanOrEqual(5);
      expect(exp.body.staffLedgerDocuments).toHaveLength(2);
      expect(exp.body.staffLedgerDocuments[0].storageKey).toBeUndefined();
    });
  });


  it('emeklilik, mesai, prim ve diğer kalemleri ayrı toplanır, süzülür, bakiyeye ve dosyaya girer', async () => {
    const kisi = await invite('Personel', [{ branchId: A.branchId }], 'Kalem Kişisi');
    const add = (kind: string, category: string, amount: number) =>
      api(A).post('/staff-payments').send({ membershipId: kisi.membershipId, kind, category, amount, entryDate: rel(-1), ...(kind === 'PAYMENT' ? { method: 'CASH' } : {}) }).expect(201);
    await add('ACCRUAL', 'PENSION', 40_000);
    await add('ACCRUAL', 'OVERTIME', 75_000);
    await add('ACCRUAL', 'BONUS', 20_000);
    await add('PAYMENT', 'OVERTIME', 25_000);
    await add('PAYMENT', 'OTHER', 10_000);
    const list = (await api(A).get(`/staff-payments?membershipId=${kisi.membershipId}`).expect(200)).body;
    expect(list.totals).toEqual({ accrued: 135_000, paid: 35_000, balance: 100_000, count: 5 });
    expect([...list.byCategory].sort((x: any, y: any) => x.category.localeCompare(y.category))).toEqual([
      { category: 'BONUS', accrued: 20_000, paid: 0 },
      { category: 'OTHER', accrued: 0, paid: 10_000 },
      { category: 'OVERTIME', accrued: 75_000, paid: 25_000 },
      { category: 'PENSION', accrued: 40_000, paid: 0 },
    ]);
    for (const [category, amounts] of [['PENSION', [40_000]], ['OVERTIME', [25_000, 75_000]], ['OTHER', [10_000]]] as const) {
      const rows = (await api(A).get(`/staff-payments?membershipId=${kisi.membershipId}&category=${category}&sort=amount&dir=asc`).expect(200)).body.items;
      expect(rows.map((r: any) => [r.category, r.amount])).toEqual(amounts.map((n) => [category, n]));
    }
    const balances = (await api(A).get('/staff-payments/balances').expect(200)).body.rows;
    expect(balances.find((r: any) => r.membershipId === kisi.membershipId)).toMatchObject({ accrued: 135_000, paid: 35_000, balance: 100_000 });
    const csv = (await api(A).get(`/staff-payments?membershipId=${kisi.membershipId}&format=csv`).expect(200)).text;
    for (const row of ['Kalem Kişisi;Hak ediş;BES;400;', 'Kalem Kişisi;Hak ediş;Fazla mesai;750;', 'Kalem Kişisi;Ödeme;Diğer;;100']) expect(csv).toContain(row);
  });
});
