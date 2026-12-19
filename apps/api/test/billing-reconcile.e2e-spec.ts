/**
 * Kayıtlı karttan çekimi sonuçsuz kalan ödemeler: sağlayıcı sorgusuyla
 * otomatik kapanma ve platform yöneticisinin elle sonuçlandırması.
 * Gerçek para çekilmez: sahte ödeme sağlayıcısı kullanılır.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { BillingService } from '../src/billing/billing.service';
import { FakePaymentProvider } from '../src/billing/payment-provider';
import { totpCode } from '../src/platform/totp';
import { as, createTestApp, signup, SignedUp, testEnv, uniqueVkn } from './helpers';

// Sunucu betiği (CommonJS).
// eslint-disable-next-line @typescript-eslint/no-require-imports
const platformAdminCli = require('../scripts/platform-admin.js') as {
  run: (url: string, opts: { command: string; email?: string; role: string }, out?: (s: string) => void) => Promise<unknown>;
};

const PROFILE = {
  partyType: 'CORPORATE',
  name: 'Deneme Gıda Ltd. Şti.',
  taxOffice: 'Kadıköy',
  address: 'Örnek Mah. Deneme Sok. No: 1',
  city: 'İstanbul',
  email: 'fatura@ornek.test',
};
const LATER = 11 * 60_000;

describe('sonuçsuz kalan abonelik ödemesi', () => {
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

  const api = (u: SignedUp) => as(app, u.token, u.accountId);

  /** Ücretli abonelik açar (1 şube, aylık). */
  async function subscribe(name?: string) {
    const u = await signup(app, name);
    await db.query(`UPDATE accounts SET trial_ends_at = now() - interval '1 minute' WHERE id = $1`, [u.accountId]);
    await api(u).put('/billing/profile').send({ ...PROFILE, taxId: uniqueVkn() }).expect(200);
    await api(u).post('/billing/checkout').send({ branches: 1, period: 'MONTHLY' }).expect(200);
    return u;
  }

  /** Şube artışı çekimini yanıtsız bırakır; bekleyen ödemenin kimliğini döner. */
  async function stuckUpgrade(u: SignedUp) {
    const spy = jest.spyOn(payments, 'chargeSaved').mockRejectedValueOnce(new Error('zaman aşımı'));
    try {
      await api(u).post('/billing/branches').send({ branches: 2 }).expect(503);
    } finally {
      spy.mockRestore();
    }
    const r = await db.query(`SELECT id FROM payments WHERE account_id = $1 AND status = 'PENDING'`, [u.accountId]);
    expect(r.rows).toHaveLength(1);
    return r.rows[0].id as string;
  }

  /** Yenileme çekimini yanıtsız bırakır. */
  async function stuckRenewal(u: SignedUp) {
    const end = new Date((await api(u).get('/billing').expect(200)).body.subscription.currentPeriodEnd);
    const spy = jest.spyOn(payments, 'chargeSaved').mockRejectedValueOnce(new Error('zaman aşımı'));
    try {
      await expect(billing.renewAccount(u.accountId, end)).rejects.toThrow();
    } finally {
      spy.mockRestore();
    }
    const r = await db.query(`SELECT id FROM payments WHERE account_id = $1 AND status = 'PENDING'`, [u.accountId]);
    expect(r.rows).toHaveLength(1);
    return { id: r.rows[0].id as string, end };
  }

  const status = async (id: string) => (await db.query(`SELECT status, provider_ref, failure_reason FROM payments WHERE id = $1`, [id])).rows[0];

  it('sağlayıcı sonucu bilmiyorsa ya da süre dolmadıysa kayıt beklemede kalır ve yeni çekim açılmaz', async () => {
    const u = await subscribe();
    const id = await stuckUpgrade(u);
    payments.lookups.set(id, { ok: true, providerRef: 'fake_erken' });
    // Çekim isteği henüz sürüyor olabilir: 10 dakikadan önce sorulmaz.
    expect(await billing.reconcileStuckPayments(new Date())).not.toHaveProperty(id);
    payments.lookups.delete(id);
    const charges = payments.charges.length;
    expect((await billing.reconcileStuckPayments(new Date(Date.now() + LATER)))[id]).toBe('UNKNOWN');
    expect((await status(id)).status).toBe('PENDING');
    expect(payments.charges).toHaveLength(charges);
    await api(u).post('/billing/branches').send({ branches: 2 }).expect(409);
  });

  it('sağlayıcı çekildi derse şube artışı uygulanır, fatura kaydı açılır ve ikinci kez işlenmez', async () => {
    const u = await subscribe();
    const id = await stuckUpgrade(u);
    payments.lookups.set(id, { ok: true, providerRef: 'fake_sonradan_1' });
    const charges = payments.charges.length;
    const now = new Date(Date.now() + LATER);
    expect((await billing.reconcileStuckPayments(now))[id]).toBe('SUCCEEDED');
    expect(await status(id)).toMatchObject({ status: 'SUCCEEDED', provider_ref: 'fake_sonradan_1' });
    const state = (await api(u).get('/billing').expect(200)).body;
    expect(state.subscription.branchLimit).toBe(2);
    expect(payments.charges).toHaveLength(charges);
    const inv = await db.query(`SELECT count(*)::int AS n FROM invoices WHERE payment_id = $1`, [id]);
    expect(inv.rows[0].n).toBe(1);
    expect(await billing.reconcileStuckPayments(now)).not.toHaveProperty(id);
    // Engel kalktı: yeni değişiklik yapılabilir.
    await api(u).post('/billing/branches').send({ branches: 3 }).expect(200);
  });

  it('sağlayıcı çekilmedi derse ödeme başarısız kapanır ve müşteri yeniden deneyebilir', async () => {
    const u = await subscribe();
    const id = await stuckUpgrade(u);
    payments.lookups.set(id, { ok: false, providerRef: 'fake_red_1', reason: 'Kart reddedildi.' });
    expect((await billing.reconcileStuckPayments(new Date(Date.now() + LATER)))[id]).toBe('FAILED');
    expect(await status(id)).toMatchObject({ status: 'FAILED', failure_reason: 'Kart reddedildi.' });
    expect((await api(u).get('/billing').expect(200)).body.subscription.branchLimit).toBe(1);
    await api(u).post('/billing/branches').send({ branches: 2 }).expect(200);
    expect((await api(u).get('/billing').expect(200)).body.subscription.branchLimit).toBe(2);
  });

  it('sonuçsuz yenileme çekildiyse dönem uzar; çekilmediyse sonraki tur yeniden dener', async () => {
    const paid = await subscribe();
    const a = await stuckRenewal(paid);
    expect(await billing.renewAccount(paid.accountId, new Date(a.end.getTime() + LATER))).toBe('SKIPPED');
    payments.lookups.set(a.id, { ok: true, providerRef: 'fake_yenileme_1' });
    expect((await billing.reconcileStuckPayments(new Date(a.end.getTime() + LATER)))[a.id]).toBe('SUCCEEDED');
    const after = (await api(paid).get('/billing').expect(200)).body.subscription;
    expect(new Date(after.currentPeriodStart).getTime()).toBe(a.end.getTime());
    expect(new Date(after.currentPeriodEnd).getTime()).toBeGreaterThan(a.end.getTime());
    expect(after.status).toBe('ACTIVE');

    const unpaid = await subscribe();
    const b = await stuckRenewal(unpaid);
    payments.lookups.set(b.id, { ok: false, providerRef: 'fake_red_2', reason: 'Yetersiz bakiye.' });
    const now = new Date(b.end.getTime() + LATER);
    expect((await billing.reconcileStuckPayments(now))[b.id]).toBe('FAILED');
    // "Son deneme" zamanı temizlendi: yenileme beklemeden yeniden çeker.
    expect(await billing.renewAccount(unpaid.accountId, now)).toBe('RENEWED');
  });

  describe('platform yöneticisi elle sonuçlandırır', () => {
    let admin: SignedUp;
    let support: SignedUp;
    let adminSession: string;
    let supportSession: string;

    const pf = (who: SignedUp, session?: string) => {
      const wrap = (r: request.Test) => {
        r.set('Authorization', `Bearer ${who.token}`);
        if (session) r.set('X-Platform-Session', session);
        return r;
      };
      return { post: (url: string) => wrap(request(app.getHttpServer()).post(url)) };
    };
    async function enroll(who: SignedUp) {
      const setup = await pf(who).post('/platform/2fa/setup').send({ password: 'parola-12345' }).expect(200);
      const res = await pf(who).post('/platform/2fa/confirm').send({ code: totpCode(setup.body.secret, new Date()) }).expect(200);
      return res.body.platformSession as string;
    }

    beforeAll(async () => {
      admin = await signup(app, 'Platform Ofisi');
      support = await signup(app, 'Destek Ofisi');
      const quiet = () => undefined;
      await platformAdminCli.run(testEnv().ownerUrl, { command: 'ekle', email: admin.email, role: 'yonetici' }, quiet);
      await platformAdminCli.run(testEnv().ownerUrl, { command: 'ekle', email: support.email, role: 'destek' }, quiet);
      adminSession = await enroll(admin);
      supportSession = await enroll(support);
    });

    it('yalnız yönetici, gerekçe ve sağlayıcı numarasıyla; başka hesabın altından erişilemez', async () => {
      const u = await subscribe();
      const other = await subscribe();
      const id = await stuckUpgrade(u);
      const url = (accountId: string) => `/platform/accounts/${accountId}/payments/${id}/settle`;
      const ok = { outcome: 'SUCCEEDED', providerPaymentId: 'iyz-12345', reason: 'Sağlayıcı panelinde çekim görüldü' };

      await pf(u).post(url(u.accountId)).send(ok).expect(403);
      await pf(support, supportSession).post(url(u.accountId)).send(ok).expect(403);
      await pf(admin, adminSession).post(url(u.accountId)).send({ ...ok, reason: 'kısa' }).expect(400);
      await pf(admin, adminSession).post(url(u.accountId)).send({ outcome: 'SUCCEEDED', reason: ok.reason }).expect(400);
      await pf(admin, adminSession).post(url(other.accountId)).send(ok).expect(404);
      expect((await status(id)).status).toBe('PENDING');

      const res = await pf(admin, adminSession).post(url(u.accountId)).send(ok).expect(200);
      expect(res.body).toEqual({ status: 'SUCCEEDED' });
      expect(await status(id)).toMatchObject({ status: 'SUCCEEDED', provider_ref: 'iyz-12345' });
      expect((await api(u).get('/billing').expect(200)).body.subscription.branchLimit).toBe(2);
      // İkinci kez sonuçlandırılamaz.
      await pf(admin, adminSession).post(url(u.accountId)).send({ outcome: 'FAILED', reason: ok.reason }).expect(409);

      const log = await db.query(`SELECT action, reason, meta FROM platform_audit_logs WHERE target_id = $1`, [id]);
      expect(log.rows).toHaveLength(1);
      expect(log.rows[0]).toMatchObject({ action: 'payment.settled', reason: ok.reason });
      expect(log.rows[0].meta).toMatchObject({ outcome: 'SUCCEEDED', kind: 'UPGRADE', providerPaymentId: 'iyz-12345' });
      const tenantLog = await db.query(`SELECT count(*)::int AS n FROM audit_logs WHERE account_id = $1 AND action = 'platform.payment_settled'`, [u.accountId]);
      expect(tenantLog.rows[0].n).toBe(1);
    });

    it('çekilmedi olarak işaretlenen ödeme engeli kaldırır; ödeme sayfası ödemeleri bu yolla kapatılamaz', async () => {
      const u = await subscribe();
      const id = await stuckUpgrade(u);
      const res = await pf(admin, adminSession)
        .post(`/platform/accounts/${u.accountId}/payments/${id}/settle`)
        .send({ outcome: 'FAILED', reason: 'Sağlayıcı panelinde çekim yok' })
        .expect(200);
      expect(res.body).toEqual({ status: 'FAILED' });
      expect((await api(u).get('/billing').expect(200)).body.subscription.branchLimit).toBe(1);
      await api(u).post('/billing/branches').send({ branches: 2 }).expect(200);

      const first = await db.query(`SELECT id FROM payments WHERE account_id = $1 AND kind = 'NEW'`, [u.accountId]);
      await pf(admin, adminSession)
        .post(`/platform/accounts/${u.accountId}/payments/${first.rows[0].id}/settle`)
        .send({ outcome: 'FAILED', reason: 'Sağlayıcı panelinde çekim yok' })
        .expect(409);
    });
  });
});
