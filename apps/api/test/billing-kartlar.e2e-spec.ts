/**
 * Abonelikte birden çok kart (docs/sozlesme/abonelik-kartlari.md): yeni kart
 * eskisini silmez, sahip hangi kartın kullanılacağını seçer. Sahte sağlayıcı.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { BillingNoticeService } from '../src/billing/billing-notice.service';
import { BillingService } from '../src/billing/billing.service';
import { FakePaymentProvider } from '../src/billing/payment-provider';
import { MemoryMailSender } from '../src/mail/mail';
import { PrivacyService } from '../src/privacy/privacy.service';
import { as, createTestApp, signup, SignedUp, testEnv, uniqueVkn } from './helpers';

describe('abonelikte kayıtlı kartlar', () => {
  let app: INestApplication;
  let db: Client;
  const payments = new FakePaymentProvider('succeed', 'kart-bildirim-sirri');
  const mail = new MemoryMailSender();
  const api = (u: SignedUp) => as(app, u.token, u.accountId);

  beforeAll(async () => {
    app = await createTestApp({ payments, mail });
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
  });
  afterAll(async () => {
    await db.end();
    await app.close();
  });
  beforeEach(() => {
    payments.cardLabel = 'Test kartı •••• 1111';
  });

  async function subscribed() {
    const u = await signup(app);
    await db.query(`UPDATE accounts SET trial_ends_at = now() - interval '1 minute' WHERE id = $1`, [u.accountId]);
    await api(u).put('/billing/profile').send({ partyType: 'CORPORATE', name: 'Kart Gıda', taxId: uniqueVkn(), taxOffice: 'Kadıköy', address: 'Örnek Sok. 1', city: 'İstanbul', email: 'fatura@ornek.test' }).expect(200);
    await api(u).post('/billing/checkout').send({ branches: 1, period: 'MONTHLY' }).expect(200);
    return u;
  }
  const add = async (u: SignedUp, last4: string) => {
    payments.cardLabel = `Test kartı •••• ${last4}`;
    return (await api(u).post('/billing/card').expect(200)).body;
  };
  const view = async (u: SignedUp) => (await api(u).get('/billing').expect(200)).body;
  const cards = async (u: SignedUp) => {
    const o = await view(u);
    return { used: o.subscription.paymentMethodLabel?.slice(-4) ?? null, other: o.cards.map((c: any) => c.label.slice(-4)).sort() };
  };
  const idOf = async (u: SignedUp, last4: string) => (await view(u)).cards.find((c: any) => c.label.endsWith(last4)).id as string;
  const refOf = async (u: SignedUp) => (await db.query('SELECT payment_method_ref AS r FROM subscriptions WHERE account_id = $1', [u.accountId])).rows[0].r as string;

  it('yeni kart kullanılır, eskisi saklanır; seçilen kart sonraki çekimde kullanılır', async () => {
    const u = await subscribed();
    const first = await refOf(u);
    expect(await cards(u)).toEqual({ used: '1111', other: [] });
    await add(u, '2222');
    expect(await cards(u)).toEqual({ used: '2222', other: ['1111'] });
    // Sağlayıcının kart anahtarı hiçbir yanıtta görünmez.
    expect(JSON.stringify(await view(u))).not.toContain('fake_pm_');

    const res = await api(u).post(`/billing/cards/${await idOf(u, '1111')}/default`).expect(200);
    expect(res.body).toEqual({ renewal: null });
    expect(await cards(u)).toEqual({ used: '1111', other: ['2222'] });
    expect(await refOf(u)).toBe(first);

    const charge = jest.spyOn(payments, 'chargeSaved');
    try {
      await api(u).post('/billing/branches').send({ branches: 2 }).expect(200);
      expect(charge.mock.calls.map((c) => c[0])).toEqual([first]);
    } finally {
      charge.mockRestore();
    }
  });

  it('bekleyen yenileme, seçilen kartla hemen denenir', async () => {
    const u = await subscribed();
    await add(u, '2222');
    await db.query(`UPDATE subscriptions SET current_period_start = now() - interval '31 days', current_period_end = now() - interval '1 hour' WHERE account_id = $1`, [u.accountId]);
    payments.nextOutcomes.push('fail');
    expect(await app.get(BillingService).renewAccount(u.accountId)).toBe('FAILED');
    // Az önce denendi: kart değişir, çekim bir dakika dolmadan yinelenmez.
    expect((await api(u).post(`/billing/cards/${await idOf(u, '1111')}/default`).expect(200)).body).toEqual({ renewal: 'SKIPPED' });
    await db.query(`UPDATE subscriptions SET last_renewal_attempt_at = now() - interval '2 minutes' WHERE account_id = $1`, [u.accountId]);
    payments.nextOutcomes.push('fail');
    expect((await api(u).post(`/billing/cards/${await idOf(u, '2222')}/default`).expect(200)).body).toEqual({ renewal: 'FAILED' });
    await db.query(`UPDATE subscriptions SET last_renewal_attempt_at = now() - interval '2 minutes' WHERE account_id = $1`, [u.accountId]);
    expect((await api(u).post(`/billing/cards/${await idOf(u, '1111')}/default`).expect(200)).body).toEqual({ renewal: 'RENEWED' });
    expect((await view(u)).subscription.status).toBe('ACTIVE');
  });

  it('kullanılmayan kart silinir, sağlayıcıdan da kalkar; süresi dolan kart seçilemez', async () => {
    const u = await subscribed();
    const first = await refOf(u);
    await add(u, '2222');
    const id = await idOf(u, '1111');
    await db.query(`UPDATE billing_cards SET expires_at = now() - interval '1 day' WHERE id = $1`, [id]);
    await api(u).post(`/billing/cards/${id}/default`).expect(400);
    expect(await cards(u)).toEqual({ used: '2222', other: ['1111'] });
    await api(u).delete(`/billing/cards/${id}`).expect(204);
    expect(payments.deletedMethods).toContain(first);
    expect(await cards(u)).toEqual({ used: '2222', other: [] });
    await api(u).delete(`/billing/cards/${id}`).expect(404);
    await api(u).post(`/billing/cards/${id}/default`).expect(404);
  });

  it('aynı kart yeniden girilirse iki kez görünmez', async () => {
    const u = await subscribed();
    const first = await refOf(u);
    await add(u, '2222');
    const again = jest.spyOn(payments, 'startCheckout').mockImplementation(async (req) => ({
      kind: 'completed' as const,
      result: { ok: true as const, providerRef: `ayni-${req.reference}`, paymentMethodRef: first, paymentMethodLabel: 'Test kartı •••• 1111' },
    }));
    try {
      await api(u).post('/billing/card').expect(200);
      expect(await cards(u)).toEqual({ used: '1111', other: ['2222'] });
      await api(u).post('/billing/card').expect(200);
      expect(await cards(u)).toEqual({ used: '1111', other: ['2222'] });
    } finally {
      again.mockRestore();
    }
  });

  it('en çok beş kart saklanır; sınırda ödeme sayfası açılmaz', async () => {
    const u = await subscribed();
    for (const n of ['2222', '3333', '4444', '5555']) await add(u, n);
    expect((await cards(u)).other).toHaveLength(4);
    const before = payments.charges.length;
    const res = await api(u).post('/billing/card').expect(400);
    expect(res.body.message).toContain('5 kart');
    expect(payments.charges).toHaveLength(before);
  });

  it('yeniden abone olunca eski kart saklanır, kart kaydedilmediyse hiçbiri kendiliğinden kullanılmaz', async () => {
    const u = await subscribed();
    await db.query(`UPDATE accounts SET access_ends_at = now() - interval '1 hour' WHERE id = $1`, [u.accountId]);
    const checkout = jest.spyOn(payments, 'startCheckout').mockImplementationOnce(async (req) => ({ kind: 'completed' as const, result: { ok: true as const, providerRef: `yeni-${req.reference}` } }));
    try {
      await api(u).post('/billing/checkout').send({ branches: 1, period: 'MONTHLY' }).expect(200);
    } finally {
      checkout.mockRestore();
    }
    expect(await cards(u)).toEqual({ used: null, other: ['1111'] });
    await api(u).post(`/billing/cards/${await idOf(u, '1111')}/default`).expect(200);
    expect(await cards(u)).toEqual({ used: '1111', other: [] });
  });

  it('başka hesabın kartı görünmez, seçilemez, silinemez; başka sağlayıcının kartı listelenmez', async () => {
    const u = await subscribed();
    await add(u, '2222');
    const id = await idOf(u, '1111');
    const other = await subscribed();
    await api(other).post(`/billing/cards/${id}/default`).expect(404);
    await api(other).delete(`/billing/cards/${id}`).expect(404);
    expect((await cards(other)).other).toEqual([]);
    await db.query(`UPDATE billing_cards SET provider = 'eski' WHERE id = $1`, [id]);
    expect((await cards(u)).other).toEqual([]);
    await api(u).post(`/billing/cards/${id}/default`).expect(404);
  });

  const overdue = (u: SignedUp) => db.query(`UPDATE subscriptions SET status = 'PAST_DUE', last_renewal_attempt_at = NULL, current_period_start = now() - interval '31 days', current_period_end = now() - interval '1 hour' WHERE account_id = $1`, [u.accountId]);
  const pick = async (u: SignedUp, last4: string) => (await api(u).post(`/billing/cards/${await idOf(u, last4)}/default`).expect(200)).body;
  const event = (u: SignedUp, providerRef: string) =>
    request(app.getHttpServer()).post('/billing/webhooks/fake').set('x-fake-signature', 'kart-bildirim-sirri').send({ accountId: u.accountId, providerRef, ok: true }).expect(200);

  it('kart seçilince açık kalan kart ekleme sayfası seçimi değiştiremez, bekleyen yenilemeyi de durdurmaz', async () => {
    const u = await subscribed();
    await add(u, '2222');
    await overdue(u);
    payments.nextOutcomes.push('redirect');
    const page = await add(u, '3333');
    const ref = new URL(page.redirectUrl).searchParams.get('test_odeme')!;
    expect(await pick(u, '1111')).toEqual({ renewal: 'RENEWED' });
    const charges = payments.charges.length;
    await overdue(u);
    await event(u, ref);
    // Kart değişmez, gecikmiş ödeme ondan çekilmez, doğrulama tutarı iade edilir.
    expect(await cards(u)).toEqual({ used: '1111', other: ['2222'] });
    expect(payments.charges).toHaveLength(charges);
    expect(payments.cancels).toContain(ref);
    expect((await view(u)).payments.find((p: any) => p.kind === 'CARD_UPDATE' && p.failureReason)).toMatchObject({ status: 'SUCCEEDED', failureReason: expect.stringContaining('başka bir kart seçildi'), refundedAt: expect.any(String) });
    // Seçimden sonra açılan yeni sayfa her zamanki gibi çalışır.
    payments.nextOutcomes.push('redirect');
    const next = await add(u, '4444');
    await event(u, new URL(next.redirectUrl).searchParams.get('test_odeme')!);
    expect((await cards(u)).used).toBe('4444');
  });

  it('sonucu belirsiz çekim ERROR döner; sonuç gelene kadar başka kart seçmek de yeni çekim açmaz', async () => {
    const u = await subscribed();
    await add(u, '2222');
    await overdue(u);
    const charge = jest.spyOn(payments, 'chargeSaved').mockRejectedValue(new Error('yanıt yok'));
    try {
      expect(await pick(u, '1111')).toEqual({ renewal: 'ERROR' });
      await db.query(`UPDATE subscriptions SET last_renewal_attempt_at = now() - interval '2 minutes' WHERE account_id = $1`, [u.accountId]);
      expect(await pick(u, '2222')).toEqual({ renewal: 'ERROR' });
      expect(charge).toHaveBeenCalledTimes(1);
    } finally {
      charge.mockRestore();
    }
  });

  it('makbuz, kart sonradan değişse de çekilen kartı yazar', async () => {
    const u = await subscribed();
    await add(u, '2222');
    await overdue(u);
    const charge = jest.spyOn(payments, 'chargeSaved').mockRejectedValue(new Error('yanıt yok'));
    await app.get(BillingService).renewAccount(u.accountId).catch(() => undefined);
    charge.mockRestore();
    await pick(u, '1111');
    const pending = (await db.query(`SELECT id FROM payments WHERE account_id = $1 AND status = 'PENDING'`, [u.accountId])).rows[0].id as string;
    await app.get(BillingService).settleSavedCharge(u.accountId, pending, { ok: true, providerRef: `gec-${pending}` });
    await db.query(`UPDATE billing_notices SET release_at = now() - interval '1 minute' WHERE account_id = $1`, [u.accountId]);
    await app.get(BillingNoticeService).sendPending(u.accountId);
    const receipts = mail.sent.filter((m) => m.to === u.email && m.text.includes('•••• '));
    expect(receipts.at(-1)!.text).toContain('•••• 2222');
  });

  it('abonelik bitince saklanan kartlar görünür ve silinir', async () => {
    const u = await subscribed();
    await add(u, '2222');
    await db.query(`UPDATE accounts SET access_ends_at = now() - interval '1 hour' WHERE id = $1`, [u.accountId]);
    expect((await cards(u)).other).toEqual(['1111']);
    await api(u).delete(`/billing/cards/${await idOf(u, '1111')}`).expect(204);
    expect((await cards(u)).other).toEqual([]);
  });

  it('hesap kalıcı silinince saklanan bütün kartlar sağlayıcıdan silinir', async () => {
    const u = await subscribed();
    const first = await refOf(u);
    await add(u, '2222');
    const second = await refOf(u);
    await db.query(`UPDATE accounts SET deletion_scheduled_for = now() - interval '1 minute' WHERE id = $1`, [u.accountId]);
    expect(await app.get(PrivacyService).purgeDueAccounts()).toContain(u.accountId);
    expect(payments.deletedMethods).toEqual(expect.arrayContaining([first, second]));
  });
});
