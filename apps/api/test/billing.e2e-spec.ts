/**
 * Abonelik: deneme, şube sınırı, süre bitince salt okunur, test
 * sağlayıcısıyla ödeme, şube/dönem değişikliği, iptal ve yenileme.
 * Gerçek para çekilmez: sahte ödeme sağlayıcısı kullanılır.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { BillingService } from '../src/billing/billing.service';
import { type CheckoutRequest, FakePaymentProvider } from '../src/billing/payment-provider';
import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail, uniquePhone, uniqueVkn } from './helpers';

const PROFILE = {
  partyType: 'CORPORATE',
  name: 'Deneme Gıda Ltd. Şti.',
  taxId: '1234567890',
  taxOffice: 'Kadıköy',
  address: 'Örnek Mah. Deneme Sok. No: 1',
  city: 'İstanbul',
  email: 'fatura@ornek.test',
};

describe('abonelik', () => {
  let app: INestApplication;
  let payments: FakePaymentProvider;
  let billing: BillingService;
  let db: Client;

  beforeAll(async () => {
    payments = new FakePaymentProvider('succeed', 'test-bildirim-sirri');
    app = await createTestApp({ payments });
    billing = app.get(BillingService);
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
  });
  afterAll(async () => {
    await db.end();
    await app.close();
  });

  const server = () => app.getHttpServer();
  const api = (u: SignedUp) => as(app, u.token, u.accountId);

  /** Fatura kaydı açılan ödemeler (sürücü "log": kayıt açılır, elle kesilir). */
  async function invoiced(u: SignedUp): Promise<{ kind: string; totalKurus: number; status: string; buyer: any }[]> {
    const r = await db.query(
      `SELECT p.kind, i.total_kurus, i.status, i.buyer FROM invoices i JOIN payments p ON p.id = i.payment_id WHERE i.account_id = $1 ORDER BY i.created_at`,
      [u.accountId],
    );
    return r.rows.map((x) => ({ kind: x.kind, totalKurus: x.total_kurus, status: x.status, buyer: x.buyer }));
  }

  async function endTrial(u: SignedUp) {
    await db.query(`UPDATE accounts SET trial_ends_at = now() - interval '1 minute' WHERE id = $1`, [u.accountId]);
  }

  async function addBranches(u: SignedUp, n: number) {
    const ids: string[] = [];
    for (let i = 0; i < n; i++) {
      const res = await api(u).post('/branches').send({ businessId: u.businessId, name: `Şube ${i + 2}` }).expect(201);
      ids.push(res.body.id);
    }
    return ids;
  }

  async function invite(owner: SignedUp, templateKey: string) {
    const roles = await api(owner).get('/roles').expect(200);
    const role = roles.body.find((r: any) => r.templateKey === templateKey);
    const inv = await api(owner).post('/invitations').send({ email: uniqueEmail('ekip'), roleId: role.id, units: [] }).expect(201);
    const acc = await request(server())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: 'Ekip Kişi', password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    return { ...owner, token: acc.body.accessToken as string };
  }

  describe('herkese açık', () => {
    it('fiyatlar ve fiyat hesabı', async () => {
      const plans = await request(server()).get('/billing/plans').expect(200);
      expect(plans.body).toMatchObject({ trialDays: 14, vatPercent: 20, yearlyFreeMonths: 2 });
      expect(plans.body.tiers.map((t: any) => t.monthlyPerBranchKurus)).toEqual([99_000, 79_000, 59_000]);
      const q = await request(server()).get('/billing/quote?branches=3&period=YEARLY').expect(200);
      expect(q.body).toMatchObject({ netKurus: 3 * 79_000 * 10, totalKurus: 3 * 79_000 * 10 * 1.2 });
      await request(server()).get('/billing/quote?branches=0&period=MONTHLY').expect(400);
    });

    it('yasal metinler taslak olarak işaretli', async () => {
      const res = await request(server()).get('/legal').expect(200);
      expect(res.body.draft).toBe(true);
      expect(res.body.documents.map((d: any) => d.key).sort()).toEqual(['PRIVACY_NOTICE', 'TERMS']);
    });
  });

  describe('kayıt', () => {
    it('koşullar onaylanmadan kayıt olunamaz', async () => {
      const base = { fullName: 'Biri', email: uniqueEmail(), phone: uniquePhone(), password: 'parola-12345', businessName: 'X Kafe' };
      await request(server()).post('/auth/signup').send(base).expect(400);
      await request(server()).post('/auth/signup').send({ ...base, acceptTerms: true, acceptPrivacyNotice: false }).expect(400);
    });

    it('kabul edilen sürümler kaydedilir, 14 günlük deneme başlar', async () => {
      const u = await signup(app);
      const rows = await db.query(`SELECT document, version FROM legal_acceptances WHERE user_id = $1 ORDER BY document`, [u.userId]);
      expect(rows.rows.map((r) => r.document).sort()).toEqual(['PRIVACY_NOTICE', 'TERMS']);
      expect(rows.rows.every((r) => r.version.endsWith('taslak'))).toBe(true);
      const acc = await db.query(`SELECT status, trial_ends_at FROM accounts WHERE id = $1`, [u.accountId]);
      expect(acc.rows[0].status).toBe('TRIAL');
      const days = (new Date(acc.rows[0].trial_ends_at).getTime() - Date.now()) / 86_400_000;
      expect(days).toBeGreaterThan(13.9);
      expect(days).toBeLessThanOrEqual(14);
    });

    it('davetle yeni kullanıcı olurken de onay gerekir', async () => {
      const owner = await signup(app);
      const roles = await api(owner).get('/roles').expect(200);
      const role = roles.body.find((r: any) => r.templateKey === 'STAFF');
      const inv = await api(owner).post('/invitations').send({ email: uniqueEmail(), roleId: role.id, units: [] }).expect(201);
      await request(server())
        .post('/invitations/accept')
        .send({ token: inv.body.token, fullName: 'Ekip Kişi', password: 'parola-12345' })
        .expect(400);
    });
  });

  describe('yetki', () => {
    it('abonelik ekranı yalnızca hesap sahibine açık', async () => {
      const owner = await signup(app);
      const manager = await invite(owner, 'BUSINESS_MANAGER');
      await api(owner).get('/billing').expect(200);
      await api(manager).get('/billing').expect(403);
      await api(manager).put('/billing/profile').send(PROFILE).expect(403);
      await api(manager).post('/billing/checkout').send({ branches: 1, period: 'MONTHLY' }).expect(403);
    });

    it('abonelik bilgisi başka hesaptan görünmez', async () => {
      const A = await signup(app);
      const B = await signup(app);
      await api(A).put('/billing/profile').send({ ...PROFILE, taxId: uniqueVkn() }).expect(200);
      const b = await api(B).get('/billing').expect(200);
      expect(b.body.profile).toBeNull();
      await as(app, B.token, A.accountId).get('/billing').expect(403);
    });
  });

  describe('şube sınırı', () => {
    it('denemede en fazla 5 etkin şube; arşivlenen sayılmaz', async () => {
      const u = await signup(app);
      const ids = await addBranches(u, 4);
      const over = await api(u).post('/branches').send({ businessId: u.businessId, name: 'Fazla' }).expect(402);
      expect(over.body).toMatchObject({ code: 'BRANCH_LIMIT', limit: 5, active: 5 });

      await api(u).post(`/branches/${ids[0]}/archive`).expect(200);
      const archived = await api(u).get('/branches?archived=true').expect(200);
      expect(archived.body.map((b: any) => b.id)).toEqual([ids[0]]);
      await api(u).post('/branches').send({ businessId: u.businessId, name: 'Yeni' }).expect(201);
      await api(u).post(`/branches/${ids[0]}/restore`).expect(402);
    });

    it('son etkin şube arşivlenemez', async () => {
      const u = await signup(app);
      await api(u).post(`/branches/${u.branchId}/archive`).expect(409);
    });
  });

  describe('deneme bitince', () => {
    let u: SignedUp;
    beforeAll(async () => {
      u = await signup(app);
      await addBranches(u, 1);
      await endTrial(u);
    });

    it('hesap salt okunur olur: okuma serbest, yazma kapalı', async () => {
      const me = await api(u).get('/me/access').expect(200);
      expect(me.body.account).toMatchObject({ status: 'READ_ONLY', statusReason: 'TRIAL_ENDED' });
      const list = await as(app, u.token).get('/me').expect(200);
      expect(list.body.accounts[0]).toMatchObject({ status: 'READ_ONLY', statusReason: 'TRIAL_ENDED' });
      await api(u).get('/businesses').expect(200);
      const blocked = await api(u).post('/branches').send({ businessId: u.businessId, name: 'X' }).expect(403);
      expect(blocked.body).toMatchObject({ code: 'ACCOUNT_READ_ONLY', reason: 'TRIAL_ENDED' });
    });

    it('sahip fatura bilgisini girer; geçersiz kimlik numarası reddedilir', async () => {
      await api(u).post('/billing/checkout').send({ branches: 2, period: 'MONTHLY' }).expect(400);
      await api(u).put('/billing/profile').send({ ...PROFILE, partyType: 'INDIVIDUAL', taxId: '12345678901' }).expect(400);
      await api(u).put('/billing/profile').send({ ...PROFILE, taxOffice: undefined }).expect(400);
      await api(u).put('/billing/profile').send({ ...PROFILE, taxId: uniqueVkn() }).expect(200);
      await api(u).put('/billing/profile').send({ ...PROFILE, partyType: 'INDIVIDUAL', name: 'Ad Soyad', taxId: '10000000146' }).expect(200);
    });

    it('etkin şubeden az şube satın alınamaz; reddedilen ödeme aboneliği açmaz', async () => {
      await api(u).post('/billing/checkout').send({ branches: 1, period: 'MONTHLY' }).expect(400);
      payments.nextOutcomes.push('fail');
      const res = await api(u).post('/billing/checkout').send({ branches: 2, period: 'MONTHLY' }).expect(402);
      expect(res.body.code).toBe('PAYMENT_FAILED');
      const me = await api(u).get('/me/access').expect(200);
      expect(me.body.account.status).toBe('READ_ONLY');
    });

    it('ödeme alınınca abonelik başlar ve hesap açılır', async () => {
      const res = await api(u).post('/billing/checkout').send({ branches: 2, period: 'MONTHLY' }).expect(200);
      expect(res.body.status).toBe('ACTIVE');
      const me = await api(u).get('/me/access').expect(200);
      expect(me.body.account.status).toBe('ACTIVE');
      const o = await api(u).get('/billing').expect(200);
      expect(o.body.subscription).toMatchObject({ status: 'ACTIVE', period: 'MONTHLY', branchLimit: 2, paymentMethodLabel: 'Test kartı •••• 4242' });
      expect(o.body.branches).toEqual({ active: 2, limit: 2 });
      expect(o.body.provider).toEqual({ key: 'fake', enabled: true, testMode: true, cardUpdate: true, cardCheckKurus: 100, maxCards: 5 });
      // Başarılı ödeme için fatura kancası çalışır; reddedilen için çalışmaz.
      const inv = await invoiced(u);
      expect(inv.every((i) => i.status === 'MANUAL')).toBe(true);
      expect(inv.map((i) => [i.kind, i.totalKurus])).toEqual([['NEW', 189_600]]);
      expect(inv[0].buyer).toMatchObject({ name: 'Ad Soyad', taxId: '10000000146' });
      expect(o.body.payments.map((p: any) => [p.kind, p.status, p.totalKurus])).toEqual([
        ['NEW', 'SUCCEEDED', 189_600],
        ['NEW', 'FAILED', 189_600],
      ]);
      await api(u).post('/branches').send({ businessId: u.businessId, name: 'Üçüncü' }).expect(402);
      await api(u).post('/billing/checkout').send({ branches: 2, period: 'MONTHLY' }).expect(409);
    });

    it('şube artırma kalan süre için hemen çekilir; azaltma ve dönem değişikliği yenilemede geçerli', async () => {
      const up = await api(u).post('/billing/branches').send({ branches: 3 }).expect(200);
      expect(up.body.status).toBe('UPDATED');
      // 2 → 3 şube: aylık fark 79.000 kuruş; dönem yeni başladığı için neredeyse tamamı.
      expect(up.body.chargedKurus).toBeGreaterThan(94_000);
      expect(up.body.chargedKurus).toBeLessThanOrEqual(94_800);
      await api(u).post('/branches').send({ businessId: u.businessId, name: 'Üçüncü' }).expect(201);

      await api(u).post('/billing/branches').send({ branches: 2 }).expect(400); // 3 etkin şube var
      const branches = await api(u).get('/branches').expect(200);
      await api(u).post(`/branches/${branches.body[2].id}/archive`).expect(200);
      const down = await api(u).post('/billing/branches').send({ branches: 2 }).expect(200);
      expect(down.body.status).toBe('SCHEDULED');
      const period = await api(u).post('/billing/period').send({ period: 'YEARLY' }).expect(200);
      expect(period.body.status).toBe('SCHEDULED');
      const o = await api(u).get('/billing').expect(200);
      expect(o.body.subscription).toMatchObject({ branchLimit: 3, nextBranchLimit: 2, nextPeriod: 'YEARLY' });
      expect(o.body.renewal).toMatchObject({ branches: 2, period: 'YEARLY', totalKurus: 2 * 79_000 * 10 * 1.2 });
    });

    it('abonelikte eksik fatura bilgisi hangi alanların eksik olduğuyla yalnız hesap sahibine söylenir', async () => {
      const missing = async () => (await api(u).get('/me/access').expect(200)).body.account.billingMissing;
      const { rows: [row] } = await db.query('SELECT party_type, tax_id, tax_office, address FROM billing_profiles WHERE account_id = $1', [u.accountId]);
      expect(await missing()).toEqual([]);
      await db.query(`UPDATE billing_profiles SET party_type = 'CORPORATE', tax_id = '1234567890', tax_office = NULL, address = ' ' WHERE account_id = $1`, [u.accountId]);
      expect(await missing()).toEqual(['taxOffice', 'address']);
      await db.query('UPDATE subscriptions SET cancel_at_period_end = true WHERE account_id = $1', [u.accountId]);
      expect(await missing()).toEqual([]);
      await db.query('UPDATE subscriptions SET cancel_at_period_end = false WHERE account_id = $1', [u.accountId]);
      await db.query('UPDATE billing_profiles SET party_type = $2, tax_id = $3, tax_office = $4, address = $5 WHERE account_id = $1', [u.accountId, row.party_type, row.tax_id, row.tax_office, row.address]);
    });

    it('dönem bitince yenilenir; ödeme alınamazsa ek süre sonunda salt okunur', async () => {
      await db.query(
        `UPDATE subscriptions SET current_period_start = now() - interval '31 days', current_period_end = now() - interval '1 hour' WHERE account_id = $1`,
        [u.accountId],
      );
      const due = await billing.runDueRenewals();
      expect(due[u.accountId]).toBe('RENEWED');
      let o = await api(u).get('/billing').expect(200);
      expect(o.body.subscription).toMatchObject({ status: 'ACTIVE', period: 'YEARLY', branchLimit: 2, nextBranchLimit: null, nextPeriod: null });
      expect(o.body.payments[0]).toMatchObject({ kind: 'RENEWAL', status: 'SUCCEEDED', totalKurus: 1_896_000 });
      expect((await invoiced(u)).map((i) => i.kind)).toEqual(['NEW', 'UPGRADE', 'RENEWAL']);

      // Bir sonraki yenileme reddedilir.
      await db.query(
        `UPDATE subscriptions SET current_period_end = now() - interval '1 hour' WHERE account_id = $1`,
        [u.accountId],
      );
      await db.query(`UPDATE accounts SET access_ends_at = now() + interval '3 days' WHERE id = $1`, [u.accountId]);
      payments.nextOutcomes.push('fail');
      expect(await billing.renewAccount(u.accountId)).toBe('FAILED');
      o = await api(u).get('/billing').expect(200);
      expect(o.body.subscription.status).toBe('PAST_DUE');
      expect(o.body.account.status).toBe('ACTIVE'); // ek süre içinde
      // Panelin üstündeki uyarı için: yalnız hesap sahibine, son tarihiyle.
      const late = await api(u).get('/me/access').expect(200);
      expect(late.body.account.paymentDue).toEqual({ until: late.body.account.accessEndsAt });
      // Hemen tekrar denenmez.
      expect(await billing.renewAccount(u.accountId)).toBe('SKIPPED');

      await db.query(`UPDATE accounts SET access_ends_at = now() - interval '1 minute' WHERE id = $1`, [u.accountId]);
      const me = await api(u).get('/me/access').expect(200);
      expect(me.body.account).toMatchObject({ status: 'READ_ONLY', statusReason: 'SUBSCRIPTION_ENDED' });
      expect(me.body.account.paymentDue).toBeNull(); // salt okunur uyarısı zaten çıkar
      // Sahip yeniden abone olabilir.
      const again = await api(u).post('/billing/checkout').send({ branches: 2, period: 'MONTHLY' }).expect(200);
      expect(again.body.status).toBe('ACTIVE');
      o = await api(u).get('/billing').expect(200);
      expect(o.body.subscription).toMatchObject({ status: 'ACTIVE', period: 'MONTHLY', branchLimit: 2 });
    });
  });

  describe('iptal', () => {
    it('dönem sonuna kadar sürer, sonra salt okunur; dönem bitmeden geri alınabilir', async () => {
      const u = await signup(app);
      await api(u).put('/billing/profile').send({ ...PROFILE, taxId: uniqueVkn() }).expect(200);
      await api(u).post('/billing/cancel').expect(409); // ücretli abonelik yok
      await api(u).post('/billing/checkout').send({ branches: 1, period: 'MONTHLY' }).expect(200);
      // Deneme sürerken ödendi: ücretli dönem deneme bitince başlar.
      let o = await api(u).get('/billing').expect(200);
      const trialEnd = await db.query(`SELECT trial_ends_at FROM accounts WHERE id = $1`, [u.accountId]);
      expect(new Date(o.body.subscription.currentPeriodStart).getTime()).toBe(new Date(trialEnd.rows[0].trial_ends_at).getTime());

      const c = await api(u).post('/billing/cancel').expect(200);
      expect(c.body.status).toBe('CANCELED');
      o = await api(u).get('/billing').expect(200);
      expect(o.body.subscription.cancelAtPeriodEnd).toBe(true);
      expect(o.body.renewal).toBeNull();
      expect(new Date(o.body.account.accessEndsAt).getTime()).toBe(new Date(o.body.subscription.currentPeriodEnd).getTime());

      await api(u).post('/billing/resume').expect(200);
      o = await api(u).get('/billing').expect(200);
      expect(o.body.subscription).toMatchObject({ status: 'ACTIVE', cancelAtPeriodEnd: false });
    });
  });

  describe('sağlayıcı sayfasında ödeme (yönlendirme ve bildirim)', () => {
    it('sonucu belirsiz ilk ödeme 30 dakikayı geçse de ikinci çekim açmaz', async () => {
      const u = await signup(app);
      await endTrial(u);
      await api(u).put('/billing/profile').send({ ...PROFILE, taxId: uniqueVkn() }).expect(200);
      const purchase = { branches: 1, period: 'MONTHLY' };
      payments.nextOutcomes.push('redirect');
      const before = payments.charges.length;
      const page = await api(u).post('/billing/checkout').send(purchase).expect(200);
      const ref = new URL(page.body.redirectUrl).searchParams.get('test_odeme');
      await db.query("UPDATE payments SET created_at=now()-interval '35 minutes' WHERE account_id=$1", [u.accountId]);
      await api(u).post('/billing/checkout').send(purchase).expect(409);
      await api(u).post('/billing/checkout').send({ ...purchase, couponCode:'ABCD' }).expect(409);
      expect(payments.charges).toHaveLength(before + 1);
      await request(server()).post('/billing/webhooks/fake').set('x-fake-signature', 'test-bildirim-sirri')
        .send({ accountId: u.accountId, providerRef: ref, ok: true }).expect(200);
      const state = (await api(u).get('/billing').expect(200)).body;
      expect(state.payments).toHaveLength(1);
      expect(state.payments[0].status).toBe('SUCCEEDED');
    });

    it('geciken ödeme için tutarı doğrulamadan aboneliği açmaz, sonuç sorgusunda yeni çekim yapmaz', async () => {
      const u = await signup(app);
      await endTrial(u);
      await api(u).put('/billing/profile').send({ ...PROFILE, taxId: uniqueVkn() }).expect(200);
      const purchase = { branches: 1, period: 'MONTHLY' };
      const before = payments.charges.length;
      payments.nextOutcomes.push('redirect');
      const page = await api(u).post('/billing/checkout').send(purchase).expect(200);
      const providerRef = new URL(page.body.redirectUrl).searchParams.get('test_odeme')!;
      const { accountId, reference, totalKurus } = payments.charges[before].req;
      const event = { accountId, reference, providerRef, result: { ok: true as const, providerRef: 'test-' + reference } };
      jest.spyOn(payments, 'completeReturn').mockResolvedValueOnce({ ...event, amountKurus: totalKurus - 1 });
      try {
        const redirect = await request(server()).post('/billing/return/fake').send({}).expect(303);
        expect(redirect.headers.location).toContain('odeme=bekliyor');
      } finally {
        jest.restoreAllMocks();
      }
      const state = (await api(u).get('/billing').expect(200)).body;
      expect(state.subscription).toBeNull();
      expect(state.payments[0].status).toBe('PENDING');
      await db.query("UPDATE payments SET created_at=now()-interval '35 minutes' WHERE account_id=$1", [accountId]);
      const retrieveCheckout = jest.fn().mockResolvedValueOnce('PENDING').mockResolvedValueOnce({ ...event, amountKurus: totalKurus });
      Object.assign(payments, { retrieveCheckout });
      try {
        await api(u).post('/billing/checkout').send(purchase).expect(409);
        await api(u).post('/billing/checkout').send(purchase).expect(409);
        expect(retrieveCheckout).toHaveBeenCalledWith(providerRef);
        expect(payments.charges).toHaveLength(before + 1);
        const paid = (await api(u).get('/billing').expect(200)).body;
        expect(paid.payments[0]).toMatchObject({ status: 'SUCCEEDED', failureReason: null });
        expect(paid.subscription.status).toBe('ACTIVE');
      } finally {
        Reflect.deleteProperty(payments, 'retrieveCheckout');
      }
    });

    it('erken gelen başarılı bildirimin son referansı geç yönlendirmeyle değişmez', async () => {
      const u = await signup(app);
      await endTrial(u);
      await api(u).put('/billing/profile').send({ ...PROFILE, taxId: uniqueVkn() }).expect(200);
      const spy = jest.spyOn(payments, 'startCheckout').mockImplementationOnce(async req => {
        const notify = jest.spyOn(payments, 'parseEvent').mockResolvedValueOnce({
          accountId: req.accountId, reference: req.reference, providerRef: 'page-' + req.reference,
          amountKurus: req.totalKurus, result: { ok: true, providerRef: 'paid-' + req.reference },
        });
        try { await billing.handleEvent('fake', {}, {}); } finally { notify.mockRestore(); }
        return { kind: 'redirect', providerRef: 'page-' + req.reference, url: 'https://example.invalid' };
      });
      try {
        await api(u).post('/billing/checkout').send({ branches: 1, period: 'MONTHLY' }).expect(409);
        const payment = (await db.query('SELECT id,status,provider_ref FROM payments WHERE account_id=$1', [u.accountId])).rows[0];
        expect(payment.status).toBe('SUCCEEDED');
        expect(payment.provider_ref).toBe('paid-' + payment.id);
      } finally { spy.mockRestore(); }
    });

    it('kayıtlı kart çekimi doğrulanamadığında otomatik yenilemeyi ve yeni şube çekimini durdurur', async () => {
      const u = await signup(app);
      await endTrial(u);
      await api(u).put('/billing/profile').send({ ...PROFILE, taxId: uniqueVkn() }).expect(200);
      await api(u).post('/billing/checkout').send({ branches: 1, period: 'MONTHLY' }).expect(200);
      const spy = jest.spyOn(payments, 'chargeSaved').mockRejectedValueOnce(new Error('zaman aşımı'));
      try {
        await api(u).post('/billing/branches').send({ branches: 2 }).expect(503);
        await api(u).post('/billing/branches').send({ branches: 2 }).expect(409);
        const state = (await api(u).get('/billing').expect(200)).body;
        expect(state.payments[0]).toMatchObject({ status: 'PENDING', kind: 'UPGRADE' });
        expect(state.subscription.branchLimit).toBe(1);
        expect(await billing.renewAccount(u.accountId, new Date(state.subscription.currentPeriodEnd))).toBe('SKIPPED');
        expect(spy).toHaveBeenCalledTimes(1);
      } finally { spy.mockRestore(); }
    });

    it('sağlayıcı yanıtını beklerken aynı şube artışı ikinci ödeme açamaz', async () => {
      const u = await signup(app);
      await endTrial(u);
      await api(u).put('/billing/profile').send({ ...PROFILE, taxId: uniqueVkn() }).expect(200);
      await api(u).post('/billing/checkout').send({ branches: 1, period: 'MONTHLY' }).expect(200);
      const send = payments.chargeSaved.bind(payments);
      let start!: () => void;
      const started = new Promise<void>(resolve => { start = resolve; });
      let release!: () => void;
      const paused = new Promise<void>(resolve => { release = resolve; });
      const spy = jest.spyOn(payments, 'chargeSaved').mockImplementationOnce(async (method, req) => {
        start();
        await paused;
        return send(method, req);
      });
      const first = api(u).post('/billing/branches').send({ branches: 2 }).then(r => r.status);
      try {
        await Promise.race([started, first.then(status => { throw Error('İlk istek erken sonlandı ' + status); })]);
        await api(u).post('/billing/branches').send({ branches: 2 }).expect(409);
        expect(spy).toHaveBeenCalledTimes(1);
      } finally {
        release();
        spy.mockRestore();
        expect(await first).toBe(200);
      }
    });

    it('imzalı bildirim aboneliği açar; imzasız bildirim reddedilir', async () => {
      const u = await signup(app);
      await endTrial(u);
      await api(u).put('/billing/profile').send({ ...PROFILE, taxId: uniqueVkn() }).expect(200);
      payments.nextOutcomes.push('redirect');
      const res = await api(u).post('/billing/checkout').send({ branches: 1, period: 'MONTHLY' }).expect(200);
      expect(res.body.status).toBe('REDIRECT');
      const providerRef = new URL(res.body.redirectUrl).searchParams.get('test_odeme');
      expect(providerRef).toMatch(/^fake_/);
      await api(u).post('/billing/checkout').send({ branches: 1, period: 'MONTHLY' }).expect(409); // bekleyen ödeme var

      const body = { accountId: u.accountId, providerRef, ok: true };
      await request(server()).post('/billing/webhooks/fake').send(body).expect(400);
      await request(server()).post('/billing/webhooks/fake').set('x-fake-signature', 'yanlis').send(body).expect(400);
      await request(server()).post('/billing/webhooks/baska').set('x-fake-signature', 'test-bildirim-sirri').send(body).expect(404);
      await request(server()).post('/billing/webhooks/fake').set('x-fake-signature', 'test-bildirim-sirri').send(body).expect(200);
      // Aynı bildirim ikinci kez gelirse bir şey değişmez.
      await request(server()).post('/billing/webhooks/fake').set('x-fake-signature', 'test-bildirim-sirri').send(body).expect(200);

      const o = await api(u).get('/billing').expect(200);
      expect(o.body.account.status).toBe('ACTIVE');
      expect(o.body.payments).toHaveLength(1);
      expect(o.body.payments[0].status).toBe('SUCCEEDED');
    });
  });
  describe('kart değiştirme ve elle tekrar deneme', () => {
    async function subscribed() {
      const u = await signup(app);
      await endTrial(u);
      await api(u).put('/billing/profile').send({ ...PROFILE, taxId: uniqueVkn() }).expect(200);
      await api(u).post('/billing/checkout').send({ branches: 1, period: 'MONTHLY' }).expect(200);
      return u;
    }

    it('geç gelen eski kart sayfası yeni kartı değiştirmez, iki bildirimde tek iade yapar', async () => {
      const u = await subscribed();
      payments.nextOutcomes.push('redirect');
      const first = await api(u).post('/billing/card').expect(200);
      const ref = new URL(first.body.redirectUrl).searchParams.get('test_odeme')!;
      await db.query(`UPDATE payments SET created_at = now() - interval '31 minutes'
        WHERE account_id = $1 AND kind = 'CARD_UPDATE'`, [u.accountId]);
      await api(u).post('/billing/card').expect(200);
      const currentCard = async () => (await db.query('SELECT payment_method_ref FROM subscriptions WHERE account_id=$1', [u.accountId])).rows[0].payment_method_ref;
      const saved = await currentCard();
      expect(saved).toBeTruthy();
      for (const _ of [1, 2]) {
        const r = await request(server()).post('/billing/return/fake')
          .send({ accountId: u.accountId, providerRef: ref, ok: true, signature: 'test-bildirim-sirri' }).expect(303);
        expect(r.headers.location).toMatch(/odeme=basarisiz&islem=kart$/);
      }
      expect(await currentCard()).toBe(saved);
      expect(payments.cancels.filter(x => x === ref)).toHaveLength(1);
    });

    it('eski aboneliğin kayıtlı kartını yeni kart saklama izni olmadan kullanmaz', async () => {
      const u = await subscribed();
      await db.query(`UPDATE accounts SET access_ends_at=now() - interval '1 hour' WHERE id=$1`, [u.accountId]);
      const checkout = jest.spyOn(payments, 'startCheckout').mockImplementationOnce(async req =>
        ({ kind: 'completed' as const, result: { ok: true as const, providerRef: 'new-' + req.reference } }));
      try {
        await api(u).post('/billing/checkout').send({ branches: 1, period: 'MONTHLY' }).expect(200);
      } finally { checkout.mockRestore(); }
      const card = await db.query('SELECT payment_method_ref, payment_method_label, payment_method_expires_at FROM subscriptions WHERE account_id=$1', [u.accountId]);
      expect(card.rows[0]).toEqual({ payment_method_ref: null, payment_method_label: null, payment_method_expires_at: null });
    });

    it('başka sağlayıcının kayıtlı kartıyla şube farkı veya yenileme tahsil etmez', async () => {
      const u = await subscribed();
      await db.query("UPDATE subscriptions SET provider='old-provider' WHERE account_id=$1", [u.accountId]);
      const charge = jest.spyOn(payments, 'chargeSaved');
      try {
        await api(u).post('/billing/branches').send({ branches: 2 }).expect(400);
        const { subscription } = (await api(u).get('/billing').expect(200)).body;
        expect(subscription).toMatchObject({ paymentMethodLabel: null, paymentMethodExpiresAt: null });
        expect(await billing.renewAccount(u.accountId, new Date(subscription.currentPeriodEnd))).toBe('FAILED');
        expect(charge).not.toHaveBeenCalled();
      } finally { charge.mockRestore(); }
    });

    it.each(['succeed','fail'] as const)('yenileme devam ederken iptal kaybolmaz ve dönem değişikliği bekler (%s)', async outcome => {
      const u = await subscribed();
      await db.query(`UPDATE subscriptions SET current_period_start=now() - interval '31 days',
        current_period_end=now() - interval '1 hour' WHERE account_id=$1`, [u.accountId]);
      const send = payments.chargeSaved.bind(payments);
      payments.nextOutcomes.push(outcome);
      const charge = jest.spyOn(payments, 'chargeSaved').mockImplementationOnce(async (method, req) => {
        await api(u).post('/billing/period').send({ period: 'YEARLY' }).expect(409);
        await api(u).post('/billing/modules').send({ modules: [] }).expect(409);
        await api(u).post('/billing/cancel').expect(200);
        return send(method, req);
      });
      try {
        expect(await billing.renewAccount(u.accountId)).toBe(outcome === 'succeed' ? 'RENEWED' : 'FAILED');
        const state = (await api(u).get('/billing').expect(200)).body;
        expect(state.subscription).toMatchObject({ status:'CANCELED', cancelAtPeriodEnd:true });
        expect(state.account.accessEndsAt).toBe(state.subscription.currentPeriodEnd);
        expect(await billing.renewAccount(u.accountId, new Date(state.subscription.currentPeriodEnd))).toBe('SKIPPED');
        expect(charge).toHaveBeenCalledTimes(1);
      } finally { charge.mockRestore(); }
    });

    it.each(['suspended','closing'])('geciken ödeme bildirimi askıyı veya hesap kapatma talebini kaldırmaz (%s)', async state => {
      const u = await signup(app);
      await endTrial(u);
      await api(u).put('/billing/profile').send({ ...PROFILE, taxId: uniqueVkn() }).expect(200);
      payments.nextOutcomes.push('redirect');
      const page = await api(u).post('/billing/checkout').send({ branches: 1, period: 'MONTHLY' }).expect(200);
      const providerRef = new URL(page.body.redirectUrl).searchParams.get('test_odeme')!;
      if (state === 'suspended') await db.query("UPDATE accounts SET status='SUSPENDED' WHERE id=$1", [u.accountId]);
      else await db.query(`UPDATE accounts SET closure_requested_at=now(), deletion_scheduled_for=now() + interval '30 days' WHERE id=$1`, [u.accountId]);
      await request(server()).post('/billing/webhooks/fake').set('x-fake-signature', 'test-bildirim-sirri')
        .send({accountId:u.accountId,providerRef,ok:true}).expect(200);
      const result = (await db.query(`SELECT a.status AS account_status, s.status AS sub_status, s.cancel_at_period_end, s.current_period_end
        FROM accounts a JOIN subscriptions s ON s.account_id=a.id WHERE a.id=$1`, [u.accountId])).rows[0];
      if (state === 'suspended') expect(result.account_status).toBe('SUSPENDED');
      else expect(result).toMatchObject({sub_status:'CANCELED',cancel_at_period_end:true});
      expect(await billing.renewAccount(u.accountId, result.current_period_end)).toBe('SKIPPED');
    });

    it('kart doğrulama tutarı çekilir, kart değişir, tutar iade edilir; faturası kesilmez', async () => {
      const u = await subscribed();
      const before = (await api(u).get('/billing').expect(200)).body.subscription.paymentMethodLabel;
      expect(before).toBeTruthy();
      const res = await api(u).post('/billing/card').expect(200);
      expect(res.body.status).toBe('UPDATED');
      const o = await api(u).get('/billing').expect(200);
      expect(o.body.payments[0]).toMatchObject({ kind: 'CARD_UPDATE', status: 'SUCCEEDED', totalKurus: 100 });
      expect(o.body.payments[0].refundedAt).toBeTruthy();
      const ref = await db.query(`SELECT provider_ref FROM payments WHERE account_id = $1 AND kind = 'CARD_UPDATE'`, [u.accountId]);
      expect(payments.cancels).toContain(ref.rows[0].provider_ref);
      expect((await invoiced(u)).map((i) => i.kind)).toEqual(['NEW']);
      const audit = await db.query(`SELECT action FROM audit_logs WHERE account_id = $1 AND action LIKE 'billing.card%'`, [u.accountId]);
      expect(audit.rows).toHaveLength(1);
    });

    it.each([['app.roofpos.com', 'https://app.roofpos.com'], ['kasa.example.com', 'https://kasa.example.com'], ['app.roofpos.com.example.com', 'https://kasa.example.com']])(
      '%s adresinde başlayan ödeme, dönüş hangi adrese gelirse gelsin %s adresinde biter', async (host, base) => {
        const saved = process.env.APP_URL;
        process.env.APP_URL = 'https://kasa.example.com';
        try {
          const u = await subscribed();
          payments.nextOutcomes.push('redirect');
          const res = await request(server()).post('/billing/card').set('Host', host).set('Authorization', `Bearer ${u.token}`).set('X-Account-Id', u.accountId).expect(200);
          expect(res.body.redirectUrl).toMatch(new RegExp(`^${base}/panel/abonelik\\?`));
          // Sağlayıcı, ödeme başlarken verilen adrese döner.
          const callback = new URL((payments.charges.at(-1)!.req as CheckoutRequest).callbackUrl);
          const path = callback.pathname.replace(/^\/api/, '');
          const body = { accountId: u.accountId, providerRef: new URL(res.body.redirectUrl).searchParams.get('test_odeme'), ok: true, signature: 'test-bildirim-sirri' };
          const back = async (from: string, sent: object) => (await request(server()).post(path).set('Host', from).send(sent).expect(303)).headers.location;
          expect(await back('kasa.example.com', { ...body, signature: 'yanlis' })).toBe(`${base}/panel/abonelik?odeme=hata`);
          expect(await back('app.roofpos.com', { pending: true, signature: 'test-bildirim-sirri' })).toBe(`${base}/panel/abonelik?odeme=bekliyor`);
          expect(await back('kasa.example.com', body)).toBe(`${base}/panel/abonelik?odeme=basarili&islem=kart`);
          expect(await back('app.roofpos.com', body)).toBe(`${base}/panel/abonelik?odeme=basarili&islem=kart`);
          await request(server()).post(path.replace('fake', 'baska')).send(body).expect(404);
        } finally {
          if (saved === undefined) delete process.env.APP_URL;
          else process.env.APP_URL = saved;
        }
      });

    it('ödeme sayfasından dönüş sonucu doğrular ve abonelik sayfasına yönlendirir', async () => {
      const u = await subscribed();
      payments.nextOutcomes.push('redirect');
      const res = await api(u).post('/billing/card').expect(200);
      expect(res.body.status).toBe('REDIRECT');
      const providerRef = new URL(res.body.redirectUrl).searchParams.get('test_odeme');
      // Bekleyen ödeme varken ikinci kart değişikliği başlamaz.
      await api(u).post('/billing/card').expect(409);

      const body = { accountId: u.accountId, providerRef, ok: true, signature: 'test-bildirim-sirri' };
      const wrong = await request(server()).post('/billing/return/fake').type('form').send({ ...body, signature: 'yanlis' }).expect(303);
      expect(wrong.headers.location).toMatch(/\/panel\/abonelik\?odeme=hata$/);
      const pending = await request(server()).post('/billing/return/fake').send({ pending: true, signature: 'test-bildirim-sirri' }).expect(303);
      expect(pending.headers.location).toMatch(/odeme=bekliyor$/);
      await request(server()).post('/billing/return/baska').send(body).expect(404);

      const ok = await request(server()).post('/billing/return/fake').send(body).expect(303);
      expect(ok.headers.location).toMatch(/\/panel\/abonelik\?odeme=basarili&islem=kart$/);
      // Aynı dönüş ya da bildirim ikinci kez gelirse bir şey değişmez.
      await request(server()).post('/billing/return/fake').send(body).expect(303);
      await request(server()).post('/billing/webhooks/fake').set('x-fake-signature', 'test-bildirim-sirri').send(body).expect(200);
      const rows = await db.query(
        `SELECT status, refunded_at FROM payments WHERE account_id = $1 AND kind = 'CARD_UPDATE'`,
        [u.accountId],
      );
      expect(rows.rows).toHaveLength(1);
      expect(rows.rows[0].status).toBe('SUCCEEDED');
      expect(rows.rows[0].refunded_at).toBeTruthy();
      expect(payments.cancels.filter((r) => r === providerRef)).toHaveLength(1);
    });

    it('ödeme alınamayınca sahip yeni kartla ya da elle hemen tekrar deneyebilir', async () => {
      const u = await subscribed();
      await api(u).post('/billing/retry').expect(409); // bekleyen yenileme yok
      await db.query(
        `UPDATE subscriptions SET current_period_start = now() - interval '31 days', current_period_end = now() - interval '1 hour' WHERE account_id = $1`,
        [u.accountId],
      );
      payments.nextOutcomes.push('fail');
      expect(await billing.renewAccount(u.accountId)).toBe('FAILED');
      // Hemen elle denenemez (bir dakika beklenir).
      await api(u).post('/billing/retry').expect(409);
      await db.query(`UPDATE subscriptions SET last_renewal_attempt_at = now() - interval '2 minutes' WHERE account_id = $1`, [u.accountId]);
      payments.nextOutcomes.push('fail');
      const failed = await api(u).post('/billing/retry').expect(402);
      expect(failed.body.message).toBe('Test ödemesi reddedildi.');

      // Kart değişince bekleyen yenileme hemen denenir.
      await db.query(`UPDATE subscriptions SET last_renewal_attempt_at = now() - interval '2 minutes' WHERE account_id = $1`, [u.accountId]);
      await api(u).post('/billing/card').expect(200);
      const o = await api(u).get('/billing').expect(200);
      expect(o.body.subscription.status).toBe('ACTIVE');
      expect(o.body.payments.map((p: any) => [p.kind, p.status])).toEqual([
        ['RENEWAL', 'SUCCEEDED'],
        ['CARD_UPDATE', 'SUCCEEDED'],
        ['RENEWAL', 'FAILED'],
        ['RENEWAL', 'FAILED'],
        ['NEW', 'SUCCEEDED'],
      ]);
      expect((await invoiced(u)).map((i) => i.kind)).toEqual(['NEW', 'RENEWAL']);
    });

    it('kart değiştirme yalnızca ücretli abonelikte ve hesap sahibine açık', async () => {
      const u = await signup(app);
      await api(u).post('/billing/card').expect(409);
      await api(u).post('/billing/retry').expect(409);
      const staff = await invite(u, 'BUSINESS_MANAGER');
      await as(app, staff.token, u.accountId).post('/billing/card').expect(403);
    });
  });
});
