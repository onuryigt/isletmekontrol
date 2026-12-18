/**
 * Abonelik e-postaları ve e-Arşiv/e-Fatura kesimi: makbuz, ödeme
 * alınamadı, deneme bitiyor, salt okunur oldu, kart süresi; fatura
 * kesimi, tekrar deneme ve tekil gönderim. Sahte ödeme ve fatura
 * sağlayıcısı, bellekteki e-posta göndericisi kullanılır.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';

import { BillingNoticeService } from '../src/billing/billing-notice.service';
import { BillingService } from '../src/billing/billing.service';
import { FakeInvoiceProvider, InvoiceProviderError } from '../src/billing/invoice-provider';
import { FakePaymentProvider } from '../src/billing/payment-provider';
import { MemoryMailSender } from '../src/mail/mail';
import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail, uniqueVkn } from './helpers';

const DAY = 86_400_000;
const TZ = 'Europe/Istanbul';

describe('abonelik e-postaları ve fatura', () => {
  let app: INestApplication;
  let payments: FakePaymentProvider;
  let invoices: FakeInvoiceProvider;
  let mail: MemoryMailSender;
  let billing: BillingService;
  let notices: BillingNoticeService;
  let db: Client;

  beforeAll(async () => {
    payments = new FakePaymentProvider('succeed', 'test-bildirim-sirri');
    invoices = new FakeInvoiceProvider();
    mail = new MemoryMailSender();
    app = await createTestApp({ payments, invoices, mail });
    billing = app.get(BillingService);
    notices = app.get(BillingNoticeService);
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
  });
  afterAll(async () => {
    await db.end();
    await app.close();
  });

  const api = (u: SignedUp) => as(app, u.token, u.accountId);
  // Kayıtta giden doğrulama e-postası sayılmaz.
  const mailsTo = (to: string) => mail.sent.filter((m) => m.to === to && !m.subject.startsWith('E-posta doğrulama'));
  const bell = async (u: SignedUp) => (await api(u).get('/notifications').expect(200)).body.items.map((n: any) => n.kind);

  async function subscribe(u: SignedUp, profile: Record<string, unknown> = {}) {
    const billingEmail = uniqueEmail('fatura');
    await api(u)
      .put('/billing/profile')
      .send({
        partyType: 'INDIVIDUAL',
        name: 'Ayşe Yılmaz',
        taxId: '10000000146',
        address: 'Örnek Mah. No: 1',
        city: 'Manisa',
        email: billingEmail,
        ...profile,
      })
      .expect(200);
    await api(u).post('/billing/checkout').send({ branches: 1, period: 'MONTHLY' }).expect(200);
    return billingEmail;
  }

  async function invoiceRows(u: SignedUp) {
    const r = await db.query(
      `SELECT i.status, i.document_type, i.number, i.attempts, i.next_attempt_at, i.last_error FROM invoices i WHERE i.account_id = $1 ORDER BY i.created_at`,
      [u.accountId],
    );
    return r.rows;
  }

  it('ödeme alınınca e-Arşiv fatura kesilir ve makbuz sahibe ve fatura adresine bir kez gider', async () => {
    const u = await signup(app);
    const billingEmail = await subscribe(u);

    const rows = await invoiceRows(u);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: 'ISSUED', document_type: 'E_ARSIV' });
    expect(rows[0].number).toMatch(/^TST\d{4}\d{9}$/);
    const draft = invoices.issued.find((d) => d.buyer.email === billingEmail)!;
    expect(draft.internetSale).toMatchObject({ paymentAgent: 'Test ödeme sağlayıcısı', paymentMethod: 'KREDIKARTI/BANKAKARTI' });
    expect(draft.buyer).toMatchObject({ firstName: 'Ayşe', familyName: 'Yılmaz' });

    for (const to of [u.email, billingEmail]) {
      const m = mailsTo(to);
      expect(m).toHaveLength(1);
      expect(m[0].subject).toMatch(/^\[TEST\] Ödemeniz alındı: /);
      expect(m[0].text).toContain(`e-Arşiv fatura kesildi: ${rows[0].number}`);
    }
    // Makbuz zil bildirimi oluşturmaz.
    expect(await bell(u)).not.toContain('BILLING_PAYMENT_FAILED');

    const o = await api(u).get('/billing').expect(200);
    expect(o.body.payments[0].invoice).toMatchObject({ status: 'ISSUED', number: rows[0].number, documentType: 'E_ARSIV' });
    expect(o.body.subscription.paymentMethodExpiresAt).toBe('2030-12-31T20:59:59.000Z');

    // Zamanlayıcı tekrar çalışsa da ikinci kez gitmez.
    await notices.runAll();
    expect(mailsTo(u.email)).toHaveLength(1);
  });

  it('alıcı e-Fatura kullanıcısıysa e-Fatura keser', async () => {
    const u = await signup(app);
    const vkn = uniqueVkn();
    invoices.eInvoiceTaxIds.add(vkn);
    await subscribe(u, { partyType: 'CORPORATE', name: 'Deneme Gıda Ltd. Şti.', taxId: vkn, taxOffice: 'Kadıköy' });
    const rows = await invoiceRows(u);
    expect(rows[0]).toMatchObject({ status: 'ISSUED', document_type: 'E_FATURA' });
    expect(rows[0].number).toMatch(/^TSF/);
    expect(mailsTo(u.email)[0].text).toContain('e-Fatura kesildi');
  });

  it('entegratör geçici hata verirse fatura sonra tekrar denenir; makbuz beklemeden gider', async () => {
    const u = await signup(app);
    invoices.nextErrors.push(new InvoiceProviderError('Entegratör bakımda', true));
    await subscribe(u);
    let rows = await invoiceRows(u);
    expect(rows[0]).toMatchObject({ status: 'FAILED', attempts: 1, last_error: 'Entegratör bakımda' });
    expect(mailsTo(u.email)[0].text).toContain('Faturanız hazırlanıyor');

    // Bekleme süresi dolmadan denenmez.
    await notices.runAll(new Date());
    expect((await invoiceRows(u))[0].status).toBe('FAILED');

    const later = new Date(rows[0].next_attempt_at.getTime() + 60_000);
    await notices.runAll(later);
    rows = await invoiceRows(u);
    expect(rows[0]).toMatchObject({ status: 'ISSUED', attempts: 2 });
    // Makbuz yeniden gönderilmez.
    expect(mailsTo(u.email)).toHaveLength(1);
  });

  it('yenileme ödemesi alınamazsa bir kez e-posta ve zil bildirimi gider, tekrar denemeler sessizdir', async () => {
    const u = await signup(app);
    await subscribe(u);
    await db.query(
      `UPDATE subscriptions SET current_period_start = now() - interval '31 days', current_period_end = now() - interval '1 hour' WHERE account_id = $1`,
      [u.accountId],
    );
    await db.query(`UPDATE accounts SET access_ends_at = now() + interval '3 days' WHERE id = $1`, [u.accountId]);

    payments.nextOutcomes.push('fail');
    expect(await billing.renewAccount(u.accountId)).toBe('FAILED');
    const failed = mailsTo(u.email).filter((m) => m.subject === 'Abonelik ödemesi alınamadı');
    expect(failed).toHaveLength(1);
    expect(failed[0].text).toContain('her 12 saatte');
    expect(await bell(u)).toContain('BILLING_PAYMENT_FAILED');

    await db.query(`UPDATE subscriptions SET last_renewal_attempt_at = now() - interval '13 hours' WHERE account_id = $1`, [u.accountId]);
    payments.nextOutcomes.push('fail');
    expect(await billing.renewAccount(u.accountId)).toBe('FAILED');
    expect(mailsTo(u.email).filter((m) => m.subject === 'Abonelik ödemesi alınamadı')).toHaveLength(1);

    // Ödeme sonunda alınınca makbuz gider.
    await db.query(`UPDATE subscriptions SET last_renewal_attempt_at = now() - interval '13 hours' WHERE account_id = $1`, [u.accountId]);
    expect(await billing.renewAccount(u.accountId)).toBe('RENEWED');
    expect(mailsTo(u.email).filter((m) => m.subject.includes('Ödemeniz alındı'))).toHaveLength(2);
  });

  it('denemenin bitmesine 3 gün kala hatırlatır, deneme bitince salt okunur olduğunu söyler', async () => {
    const u = await signup(app);
    // Tam 48 saat sınırını sabit saatli notices.spec.ts sınar. PostgreSQL ve
    // uygulama saatleri arasındaki milisaniye farkı burada günü değiştirmesin.
    await db.query(`UPDATE accounts SET trial_ends_at = now() + interval '47 hours' WHERE id = $1`, [u.accountId]);
    await notices.runAll();
    await notices.runAll();
    let m = mailsTo(u.email);
    expect(m.map((x) => x.subject)).toEqual(['Deneme süreniz 2 gün içinde bitiyor']);
    expect(m[0].text).toContain('/panel/abonelik');
    expect(await bell(u)).toContain('BILLING_TRIAL_ENDING');

    await db.query(`UPDATE accounts SET trial_ends_at = now() - interval '1 hour' WHERE id = $1`, [u.accountId]);
    await notices.runAll();
    m = mailsTo(u.email);
    expect(m.map((x) => x.subject)).toEqual(['Deneme süreniz 2 gün içinde bitiyor', 'Hesabınız salt okunur oldu']);
    expect(m[1].text).toContain('Deneme süreniz bitti.');
    expect(await bell(u)).toContain('BILLING_ACCESS_ENDED');
  });

  it('e-postası doğrulanmamış sahibe göndermez', async () => {
    const u = await signup(app, 'Deneme Kafe', undefined, { verified: false });
    await db.query(`UPDATE accounts SET trial_ends_at = now() + interval '1 day' WHERE id = $1`, [u.accountId]);
    await notices.runAll();
    expect(mailsTo(u.email).filter((m) => m.subject.startsWith('Deneme'))).toHaveLength(0);
    const r = await db.query(`SELECT sent_at, recipient_count FROM billing_notices WHERE account_id = $1`, [u.accountId]);
    expect(r.rows).toEqual([expect.objectContaining({ recipient_count: 0 })]);
  });

  it('zamanlanmış e-postalar sahibin sessiz saatlerinde bekletilir', async () => {
    const u = await signup(app);
    const hm = (d: Date) => new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d);
    const now = new Date();
    await api(u)
      .put('/notifications/preferences')
      .send({ quietHours: { enabled: true, start: hm(new Date(now.getTime() - 3_600_000)), end: hm(new Date(now.getTime() + 2 * 3_600_000)), timeZone: TZ, mode: 'SKIP' } })
      .expect(200);
    await db.query(`UPDATE accounts SET trial_ends_at = now() + interval '2 days' WHERE id = $1`, [u.accountId]);
    await notices.runAll(now);
    expect(mailsTo(u.email)).toHaveLength(0);
    const r = await db.query(`SELECT release_at, sent_at FROM billing_notices WHERE account_id = $1`, [u.accountId]);
    expect(r.rows[0].sent_at).toBeNull();
    expect(r.rows[0].release_at.getTime()).toBeGreaterThan(now.getTime() + 60 * 60_000);

    await notices.runAll(new Date(r.rows[0].release_at.getTime() + 60_000));
    expect(mailsTo(u.email)).toHaveLength(1);
  });

  it('kayıtlı kartın süresi 30 gün içinde doluyorsa bir kez uyarır', async () => {
    const u = await signup(app);
    const expires = new Date(Date.now() + 20 * DAY);
    payments.cardExpiresAt = expires;
    try {
      await subscribe(u);
    } finally {
      payments.cardExpiresAt = new Date('2030-12-31T20:59:59.000Z');
    }
    // Deneme bitmeden abone olunca hesap etkin.
    await notices.runAll();
    await notices.runAll();
    const m = mailsTo(u.email).filter((x) => x.subject === 'Kayıtlı kartınızın süresi doluyor');
    expect(m).toHaveLength(1);
    expect(m[0].text).toContain('Test kartı •••• 4242');
    expect(await bell(u)).toContain('BILLING_CARD_EXPIRING');
  });

  it('gönderilemeyen e-posta 30 dakika sonra tekrar denenir', async () => {
    const u = await signup(app);
    const original = mail.send.bind(mail);
    mail.send = async () => {
      throw new Error('SMTP kapalı');
    };
    try {
      await db.query(`UPDATE accounts SET trial_ends_at = now() + interval '2 days' WHERE id = $1`, [u.accountId]);
      await notices.runAll();
    } finally {
      mail.send = original;
    }
    let r = await db.query(`SELECT sent_at, attempts, last_error, release_at FROM billing_notices WHERE account_id = $1`, [u.accountId]);
    expect(r.rows[0]).toMatchObject({ sent_at: null, attempts: 1, last_error: 'SMTP kapalı' });
    await notices.runAll();
    expect(mailsTo(u.email)).toHaveLength(0);
    await notices.runAll(new Date(r.rows[0].release_at.getTime() + 60_000));
    expect(mailsTo(u.email)).toHaveLength(1);
    r = await db.query(`SELECT attempts, recipient_count FROM billing_notices WHERE account_id = $1`, [u.accountId]);
    expect(r.rows[0]).toMatchObject({ attempts: 2, recipient_count: 1 });
  });
});
