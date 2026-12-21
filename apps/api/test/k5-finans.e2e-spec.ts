/**
 * k5-finans (kapanış turu): B13 vade hatırlatmasında takılan/başarısız
 * gönderimin yeniden denenmesi (çift gönderim olmadan) ve A13 personel
 * ödemesinde banka hesabı, liste süzgeçleri, dışa aktarım ve ekstre eşlemesi.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { FinanceControlsService } from '../src/finance/controls/controls.service';
import { MailMessage, MailSender } from '../src/mail/mail';
import { MemorySmsSender } from '../src/phone/sms';
import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';

jest.setTimeout(120_000);

const TZ = 'Europe/Istanbul';
const istDay = () => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

/** Açılıp kapatılabilen, gönderimi biraz geciktiren e-posta göndericisi. */
class FlakyMail implements MailSender {
  readonly driver = 'memory';
  readonly sent: MailMessage[] = [];
  fail = false;
  async send(message: MailMessage) {
    await new Promise((r) => setTimeout(r, 30));
    if (this.fail) throw new Error('SMTP kapalı');
    this.sent.push(message);
  }
}

describe('k5-finans', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let B: SignedUp;
  let staff: { token: string; membershipId: string };
  const mail = new FlakyMail();
  const sms = new MemorySmsSender();
  const api = (x: { token: string }, acc: SignedUp = A) => as(app, x.token, acc.accountId);

  beforeAll(async () => {
    app = await createTestApp({ mail, sms });
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Kapanış Finans');
    B = await signup(app, 'Komşu Finans');
    for (const x of [A, B]) await api(x, x).put('/modules/FINANCE').send({ enabled: true }).expect(200);
    const roles = await api(A).get('/roles').expect(200);
    const roleId = roles.body.find((r: any) => r.name === 'İşletme Yöneticisi').id;
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('k5f'), roleId, units: [{ businessId: A.businessId }] }).expect(201);
    const acc = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: 'Kasiyer Deniz', password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    staff = { token: acc.body.accessToken, membershipId: acc.body.membershipId };
  });
  afterAll(async () => {
    await db.end();
    await app.close();
  });

  describe('B13 takılı ve başarısız gönderim', () => {
    let svc: FinanceControlsService;
    let customer: string;
    const sendRow = async () => (await db.query(`SELECT id, status, attempts, error FROM ledger_due_reminder_sends WHERE account_id = $1 AND party_id = $2`, [A.accountId, customer])).rows[0];
    const age = (id: string, minutes: number, extra = '') => db.query(`UPDATE ledger_due_reminder_sends SET last_attempt_at = now() - ($2 || ' minutes')::interval ${extra} WHERE id = $1`, [id, String(minutes)]);

    beforeAll(async () => {
      svc = app.get(FinanceControlsService);
      await api(A).put('/finance/control-settings').send({ businessId: A.businessId, dueReminderEmail: true }).expect(200);
      customer = (await api(A).post('/finance/parties').send({ businessId: A.businessId, name: 'Müşteri Cem', isCustomer: true, email: 'cem@musteri.test' }).expect(201)).body.id;
      await api(A).post(`/finance/parties/${customer}/payment-promises`).send({ side: 'RECEIVABLE', promiseDate: istDay(), amount: 42_000 }).expect(201);
    });

    it('başarısız gönderim artan aralıkla en çok 3 kez kendiliğinden denenir; deneme sayısı listede', async () => {
      mail.fail = true;
      await svc.runDueReminders();
      let row = await sendRow();
      expect(row).toMatchObject({ status: 'FAILED', attempts: 1, error: 'SMTP kapalı' });

      // Aralık dolmadan yeniden denenmez.
      await svc.runDueReminders();
      expect((await sendRow()).attempts).toBe(1);

      // 1. denemeden 15 dk sonra 2. deneme.
      await age(row.id, 16);
      await svc.runDueReminders();
      row = await sendRow();
      expect(row).toMatchObject({ status: 'FAILED', attempts: 2 });

      // 2. denemeden sonra aralık 30 dk: 16 dk yetmez.
      await age(row.id, 16);
      await svc.runDueReminders();
      expect((await sendRow()).attempts).toBe(2);
      await age(row.id, 31);
      await svc.runDueReminders();
      row = await sendRow();
      expect(row).toMatchObject({ status: 'FAILED', attempts: 3 });

      // Sınır doldu: kendiliğinden denenmez.
      await age(row.id, 600);
      await svc.runDueReminders();
      expect((await sendRow()).attempts).toBe(3);

      const list = (await api(A).get('/finance/due-reminder-sends').query({ businessId: A.businessId, partyId: customer }).expect(200)).body;
      expect(list.canManage).toBe(true);
      expect(list.items[0]).toMatchObject({ status: 'FAILED', attempts: 3, maxAttempts: 3, nextRetryAt: null, canRetry: true });
    });

    it('yetkili kişi "Yeniden dene" ile gönderir; başka hesap göremez; gönderilmişi yeniden denemez', async () => {
      const row = await sendRow();
      await api(B, B).post(`/finance/due-reminder-sends/${row.id}/retry`).expect(404);
      mail.fail = false;
      const before = mail.sent.length;
      const res = (await api(A).post(`/finance/due-reminder-sends/${row.id}/retry`).expect(200)).body;
      expect(res).toMatchObject({ status: 'SENT', attempts: 4, canRetry: false });
      expect(mail.sent.length).toBe(before + 1);
      expect(mail.sent[mail.sent.length - 1].to).toBe('cem@musteri.test');
      await api(A).post(`/finance/due-reminder-sends/${row.id}/retry`).expect(409);
      const log = await db.query(`SELECT count(*)::int AS n FROM audit_logs WHERE account_id = $1 AND action = 'finance.due_reminder_retried'`, [A.accountId]);
      expect(log.rows[0].n).toBe(1);
    });

    it('süreç düşüp PENDING kalan gönderim 15 dk sonra bir kez yeniden gider', async () => {
      const row = await sendRow();
      await db.query(`UPDATE ledger_due_reminder_sends SET status = 'PENDING', sent_at = NULL, attempts = 1 WHERE id = $1`, [row.id]);
      await age(row.id, 5);
      const before = mail.sent.length;
      await svc.runDueReminders();
      expect(mail.sent.length).toBe(before); // henüz takılı sayılmaz
      await api(A).post(`/finance/due-reminder-sends/${row.id}/retry`).expect(409); // sürüyor
      await age(row.id, 16);
      await svc.runDueReminders();
      expect(mail.sent.length).toBe(before + 1);
      expect(await sendRow()).toMatchObject({ status: 'SENT', attempts: 2 });
    });

    it('çift gönderim yok: eşzamanlı iki tur ve eşzamanlı iki "Yeniden dene" tek gönderim yapar', async () => {
      const row = await sendRow();
      await db.query(`UPDATE ledger_due_reminder_sends SET status = 'FAILED', attempts = 1, sent_at = NULL WHERE id = $1`, [row.id]);
      await age(row.id, 20);
      let before = mail.sent.length;
      await Promise.all([svc.runDueReminders(), svc.runDueReminders(), svc.runDueReminders()]);
      expect(mail.sent.length).toBe(before + 1);
      expect(await sendRow()).toMatchObject({ status: 'SENT', attempts: 2 });

      await db.query(`UPDATE ledger_due_reminder_sends SET status = 'FAILED', attempts = 3, sent_at = NULL WHERE id = $1`, [row.id]);
      before = mail.sent.length;
      const results = await Promise.all([1, 2].map(() => api(A).post(`/finance/due-reminder-sends/${row.id}/retry`)));
      expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
      expect(mail.sent.length).toBe(before + 1);
      expect(await sendRow()).toMatchObject({ status: 'SENT', attempts: 4 });
    });

    it('vadesi geçen ya da cari kapattıysa yeniden gönderilmez (gerekçe kayda düşer)', async () => {
      const row = await sendRow();
      await api(A).put(`/finance/parties/${customer}/due-reminder`).send({ noDueReminder: true }).expect(200);
      await db.query(`UPDATE ledger_due_reminder_sends SET status = 'FAILED', attempts = 1, sent_at = NULL WHERE id = $1`, [row.id]);
      await age(row.id, 20);
      const before = mail.sent.length;
      await svc.runDueReminders();
      expect(mail.sent.length).toBe(before);
      expect(await sendRow()).toMatchObject({ status: 'FAILED', attempts: 2, error: 'Cari hatırlatma almak istemiyor.' });
    });
  });

  describe('A13 personel ödemesi banka hesabı', () => {
    let bankId: string;
    let otherBank: string;
    let entryId: string;

    beforeAll(async () => {
      bankId = (await api(A).post('/finance/bank-accounts').send({ branchId: A.branchId, name: 'Maaş hesabı', bankName: 'Ziraat' }).expect(201)).body.id;
      otherBank = (await api(B, B).post('/finance/bank-accounts').send({ branchId: B.branchId, name: 'Komşu hesap' }).expect(201)).body.id;
    });

    it('havale ödemesinde hazine banka hesabı seçilir; yanlış kullanım reddedilir', async () => {
      const opts = (await api(A).get('/staff-payments/bank-accounts').expect(200)).body.items;
      expect(opts.map((o: any) => o.id)).toContain(bankId);
      expect(opts.map((o: any) => o.id)).not.toContain(otherBank);

      const base = { membershipId: staff.membershipId, kind: 'PAYMENT', category: 'SALARY', amount: 1_500_000, entryDate: istDay() };
      await api(A).post('/staff-payments').send({ ...base, method: 'CASH', bankAccountId: bankId }).expect(400);
      await api(A).post('/staff-payments').send({ ...base, kind: 'ACCRUAL', bankAccountId: bankId }).expect(400);
      await api(A).post('/staff-payments').send({ ...base, method: 'BANK_TRANSFER', bankAccountId: otherBank }).expect(400);
      const created = (await api(A).post('/staff-payments').send({ ...base, method: 'BANK_TRANSFER', bankAccountId: bankId }).expect(201)).body;
      expect(created).toMatchObject({ bankAccountId: bankId, bankAccountName: 'Maaş hesabı', bankLineId: null });
      entryId = created.id;
      // Hesapsız havale ve nakit ödeme de girilebilir (alan isteğe bağlı).
      await api(A).post('/staff-payments').send({ ...base, amount: 50_000, category: 'ADVANCE', method: 'BANK_TRANSFER' }).expect(201);
      await api(A).post('/staff-payments').send({ ...base, amount: 20_000, category: 'TRAVEL', method: 'CASH' }).expect(201);

      // Ödeme şekli nakde dönünce hesap kendiliğinden düşer.
      const tmp = (await api(A).post('/staff-payments').send({ ...base, amount: 7_000, method: 'BANK_TRANSFER', bankAccountId: bankId }).expect(201)).body;
      const patched = (await api(A).patch(`/staff-payments/${tmp.id}`).send({ method: 'CASH' }).expect(200)).body;
      expect(patched.bankAccountId).toBeNull();
      await api(A).delete(`/staff-payments/${tmp.id}`).expect(204);
    });

    it('liste tür + ödeme şekli + hesap süzgeci ve dışa aktarım', async () => {
      const byBank = (await api(A).get('/staff-payments').query({ bankAccountId: bankId }).expect(200)).body;
      expect(byBank.items.map((x: any) => x.id)).toEqual([entryId]);
      const salaryTransfer = (await api(A).get('/staff-payments').query({ category: 'SALARY', method: 'BANK_TRANSFER', kind: 'PAYMENT' }).expect(200)).body;
      expect(salaryTransfer.items.map((x: any) => x.id)).toEqual([entryId]);
      const cash = (await api(A).get('/staff-payments').query({ method: 'CASH' }).expect(200)).body;
      expect(cash.items.every((x: any) => x.method === 'CASH')).toBe(true);
      const csv = await api(A).get('/staff-payments').query({ bankAccountId: bankId, format: 'csv' }).expect(200);
      expect(csv.headers['content-type']).toContain('text/csv');
      expect(csv.text).toContain('Hesap');
      expect(csv.text).toContain('Maaş hesabı');
      const xlsx = await api(A).get('/staff-payments').query({ method: 'BANK_TRANSFER', format: 'xlsx' }).buffer(true).expect(200);
      expect(xlsx.headers['content-type']).toContain('spreadsheetml');
    });

    it('ekstre satırı ödemeye eşlenir (yeni hareket yok); eşliyken değiştirilemez/silinemez; geri alınınca serbest', async () => {
      await api(A).post(`/finance/bank-accounts/${bankId}/imports`).send({ fileName: 'ekstre.csv', rows: [
        { date: istDay(), description: 'MAAS DENIZ', amount: -1_500_000 },
        { date: istDay(), description: 'MAAS DENIZ TEKRAR', amount: -1_500_000 },
      ] }).expect(201);
      const lines = (await api(A).get('/finance/bank-lines').query({ bankAccountId: bankId, status: 'OPEN' }).expect(200)).body;
      const items: any[] = Array.isArray(lines) ? lines : lines.items;
      const [l1, l2] = items.sort((a, b) => a.description.localeCompare(b.description));

      const unmatched = (await api(A).get('/staff-payments').query({ bankUnmatched: true }).expect(200)).body;
      expect(unmatched.items.map((x: any) => x.id)).toContain(entryId);

      const matched = (await api(A).post(`/finance/bank-lines/${l1.id}/match`).send({ kind: 'STAFF', staffEntryId: entryId }).expect(200)).body;
      expect(matched.match).toMatchObject({ kind: 'STAFF', staffEntryId: entryId });
      expect(matched.match.staffLabel).toContain('Kasiyer Deniz');
      // Aynı ödeme ikinci satıra eşlenmez.
      await api(A).post(`/finance/bank-lines/${l2.id}/match`).send({ kind: 'STAFF', staffEntryId: entryId }).expect(409);
      // Hareket ayrıca yazılmaz: satır sayısı değişmez.
      const count = await db.query(`SELECT count(*)::int AS n FROM bank_statement_lines WHERE bank_account_id = $1`, [bankId]);
      expect(count.rows[0].n).toBe(2);

      const after = (await api(A).get('/staff-payments').query({ bankUnmatched: true }).expect(200)).body;
      expect(after.items.map((x: any) => x.id)).not.toContain(entryId);
      const listed = (await api(A).get('/staff-payments').query({ bankAccountId: bankId }).expect(200)).body.items[0];
      expect(listed.bankLineId).toBe(l1.id);

      const put = await api(A).patch(`/staff-payments/${entryId}`).send({ amount: 1_400_000 }).expect(409);
      expect(put.body.code).toBe('STAFF_PAYMENT_BANK_MATCHED');
      await api(A).delete(`/staff-payments/${entryId}`).expect(409);
      // Açıklama değiştirmek serbest.
      await api(A).patch(`/staff-payments/${entryId}`).send({ description: 'Aralık maaşı' }).expect(200);

      await api(A).post(`/finance/bank-lines/${l1.id}/unmatch`).send({ reason: 'Yanlış satır' }).expect(200);
      await api(A).delete(`/staff-payments/${entryId}`).expect(204);
    });

    it('tutarı tutmayan ya da başka hesaptan yapılmış ödeme eşlenmez', async () => {
      const lines = (await api(A).get('/finance/bank-lines').query({ bankAccountId: bankId, status: 'OPEN' }).expect(200)).body;
      const items: any[] = Array.isArray(lines) ? lines : lines.items;
      const line = items[0];
      const wrong = (await api(A).post('/staff-payments').send({ membershipId: staff.membershipId, kind: 'PAYMENT', category: 'SALARY', amount: 999, entryDate: istDay(), method: 'BANK_TRANSFER' }).expect(201)).body;
      await api(A).post(`/finance/bank-lines/${line.id}/match`).send({ kind: 'STAFF', staffEntryId: wrong.id }).expect(400);
      const second = (await api(A).post('/finance/bank-accounts').send({ branchId: A.branchId, name: 'İkinci hesap' }).expect(201)).body.id;
      const other = (await api(A).post('/staff-payments').send({ membershipId: staff.membershipId, kind: 'PAYMENT', category: 'SALARY', amount: Math.abs(line.amount), entryDate: istDay(), method: 'BANK_TRANSFER', bankAccountId: second }).expect(201)).body;
      await api(A).post(`/finance/bank-lines/${line.id}/match`).send({ kind: 'STAFF', staffEntryId: other.id }).expect(400);
      // Hesapsız havale ödemesi eşlenince hesap ödemeye yazılır.
      const free = (await api(A).post('/staff-payments').send({ membershipId: staff.membershipId, kind: 'PAYMENT', category: 'BONUS', amount: Math.abs(line.amount), entryDate: istDay(), method: 'BANK_TRANSFER' }).expect(201)).body;
      await api(A).post(`/finance/bank-lines/${line.id}/match`).send({ kind: 'STAFF', staffEntryId: free.id }).expect(200);
      const row = await db.query(`SELECT bank_account_id FROM staff_ledger_entries WHERE id = $1`, [free.id]);
      expect(row.rows[0].bank_account_id).toBe(bankId);
    });
  });
});
