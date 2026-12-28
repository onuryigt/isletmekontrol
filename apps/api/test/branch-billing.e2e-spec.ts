/** Şube kullanım tercihleri abonelik bedelini değiştirmez. Gerçek ödeme sağlayıcısı kullanılmaz. */
import type { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import { BillingService } from '../src/billing/billing.service';
import { FakePaymentProvider } from '../src/billing/payment-provider';
import { as, createTestApp, signup as baseSignup, setBusinessModel, testEnv, uniqueVkn } from './helpers';

// Şube ayarları tek işletmeli hesapta kapalı; bu testler çok şubeli hesapla çalışır.
const signup = async (...args: Parameters<typeof baseSignup>) => {
  const who = await baseSignup(...args);
  await setBusinessModel(who.accountId, 'MULTI_BRANCH');
  return who;
};

describe('30 şubelik abonelik', () => {
  let app: INestApplication;
  let db: Client;
  beforeAll(async () => {
    app = await createTestApp({ payments: new FakePaymentProvider('succeed', 'test-bildirim-sirri') });
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
  });
  afterAll(async () => { await db.end(); await app.close(); });

  it('her modül 30 şubeden hesaplanır, şubedeki kapatma yenileme tutarını düşürmez', async () => {
    const owner = await signup(app, 'Zincir Kafe');
    const api = as(app, owner.token, owner.accountId);
    await api.put('/billing/profile').send({
      partyType: 'CORPORATE', name: 'Zincir Gıda Ltd.', taxId: uniqueVkn(), taxOffice: 'Konak',
      address: 'Örnek Mah. Test Sok. No 1', city: 'İzmir', email: 'zincir@example.test',
    }).expect(200);
    const prices = { BONUS: 19_000, POS_HUB: 39_000, STOCK: 36_000, API_ACCESS: 19_000 };
    const modules = Object.keys(prices);
    const basket = { branches: 30, period: 'MONTHLY', modules };
    const baseMonthlyNetKurus = 9 * 79_000 + 21 * 59_000;
    const monthlyNetKurus = baseMonthlyNetKurus + 30 * (19_000 + 39_000 + 36_000 + 19_000);
    const totalKurus = monthlyNetKurus * 1.2;
    const quote = await api.get('/billing/quote?branches=30&period=MONTHLY&modules=' + modules.join(',')).expect(200);
    expect(quote.body).toMatchObject({ branches: 30, baseMonthlyNetKurus, monthlyNetKurus, totalKurus });
    for (const [key, price] of Object.entries(prices)) {
      expect(quote.body.moduleLines).toContainEqual(expect.objectContaining({
        key, perBranchMonthlyKurus: price, monthlyNetKurus: 30 * price,
      }));
    }
    const checkout = { ...basket, expectedTotalKurus: totalKurus };
    await api.post('/billing/checkout').send({
      ...checkout, allocations: [{ key: 'STOCK', branchIds: [owner.branchId] }],
    }).expect(400);
    expect((await api.get('/billing').expect(200)).body).toMatchObject({ subscription: null, payments: [] });
    const payment = await api.post('/billing/checkout').send(checkout).expect(200);
    expect(payment.body.status).toBe('ACTIVE');

    const seeded = await db.query<{id: string}>(`
      INSERT INTO branches(id,account_id,business_id,name,updated_at)
      SELECT gen_random_uuid(),$1::uuid,$2::uuid,'Şube '||n,now() FROM generate_series(2,30) n RETURNING id`,
      [owner.accountId, owner.businessId]);
    const policy = '/modules/branches/' + owner.branchId + '/policy';
    await api.put(policy).send({ revision: 0, blocked: ['STOCK'] }).expect(200);
    const check = async (kind: string) => {
      const state = (await api.get('/billing').expect(200)).body;
      expect(state.branches).toEqual({ active: 30, limit: 30 });
      expect(state.subscription.modules).toEqual(modules);
      expect(state.payments[0]).toMatchObject({ totalKurus, kind });
      expect(state.renewal).toMatchObject({ branches: 30, totalKurus, monthlyNetKurus });
      expect(state.renewal.moduleLines).toContainEqual(expect.objectContaining({ key: 'STOCK', monthlyNetKurus: 30 * prices.STOCK }));
      const local = (await api.get(policy).expect(200)).body;
      expect(local.modules).toContainEqual(expect.objectContaining({ key: 'STOCK', accountEnabled: true, enabled: false, blocked: true }));
      const neighbor = (await api.get('/modules/branches/' + seeded.rows[0].id + '/runtime').expect(200)).body;
      expect(neighbor.modules.STOCK).toBe(true);
    };
    await check('NEW');
    await db.query(`UPDATE subscriptions SET current_period_start=now()-interval '31 days',
      current_period_end=now()-interval '1 hour' WHERE account_id=$1`, [owner.accountId]);
    await db.query("UPDATE accounts SET trial_ends_at=now()-interval '40 days' WHERE id=$1", [owner.accountId]);
    expect(await app.get(BillingService).renewAccount(owner.accountId)).toBe('RENEWED');
    await check('RENEWAL');
  });
});
