import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { Client } from 'pg';
import { FakePaymentProvider } from '../src/billing/payment-provider';
import { totpCode } from '../src/platform/totp';
import { as, createTestApp, signup, testEnv, uniqueVkn } from './helpers';

const cli = require('../scripts/platform-admin.js');
const code = () => randomUUID().replaceAll('-', '').toUpperCase();

describe('İlk abonelik kuponu', () => {
  let app: INestApplication;
  const payments = new FakePaymentProvider('succeed', 'test-bildirim-sirri');
  beforeAll(async () => { app = await createTestApp({ payments }); });
  afterAll(async () => { await app?.close(); });

  async function platform(role: string) {
    const who = await signup(app);
    await cli.run(testEnv().ownerUrl, { command: 'ekle', email: who.email, role }, () => undefined);
    const api = as(app, who.token);
    const setup = await api.post('/platform/2fa/setup').send({ password: 'parola-12345' }).expect(200);
    const session = await api.post('/platform/2fa/confirm').send({ code: totpCode(setup.body.secret, new Date()) }).expect(200);
    return (r: request.Test) => r.set('Authorization', 'Bearer ' + who.token).set('X-Platform-Session', session.body.platformSession);
  }

  it('yalnız şirket yöneticisi düzenler, şube indirimi bir modül bedelini etkiler ve yenilemeye taşınmaz', async () => {
    const admin = await platform('yonetici');
    const support = await platform('destek');
    const owner = await signup(app);
    const foreign = await signup(app);
    const api = as(app, owner.token, owner.accountId);
    const other = as(app, foreign.token, foreign.accountId);
    const path = '/platform/accounts/' + owner.accountId + '/coupons';
    const server = app.getHttpServer();
    const draft = { code: code(), module: 'STOCK', branchId: owner.branchId, percent: 25, expiresAt: new Date(Date.now() + 86400000).toISOString() };
    const create = (body: object) => admin(request(server).post(path)).send(body);
    await api.get(path).expect(403);
    await support(request(server).get(path)).expect(403);
    await support(request(server).post(path)).send(draft).expect(403);
    for (const patch of [{ allAccounts: true }, { branchId: foreign.branchId }, { module: undefined },
      { module: 'POS' }, { percent: 100 }, { expiresAt: '2020-01-01T00:00:00Z' }]) {
      await create({ ...draft, ...patch }).expect(400);
    }
    const issued = (await create(draft).expect(201)).body.item;
    expect(issued).toMatchObject({ code: draft.code, accountId: owner.accountId, branchId: owner.branchId });
    await create({ ...draft, code: draft.code.toLowerCase() }).expect(409);
    const listing = (await admin(request(server).get(path)).expect(200)).body;
    expect(listing.items).toContainEqual(issued);
    expect(listing.branches.some((b: { id: string }) => b.id === owner.branchId)).toBe(true);
    const order = { branches: 2, period: 'MONTHLY', modules: ['BONUS', 'STOCK'], couponCode: draft.code.toLowerCase() };
    const preview = '/billing/discount-quote';
    await other.post(preview).send(order).expect(400);
    await api.post(preview).send({ ...order, modules: ['BONUS'] }).expect(400);
    const global = (await create({ ...draft, allAccounts: true, branchId: undefined, code: code() }).expect(201)).body.item;
    await other.post(preview).send({ ...order, couponCode: global.code }).expect(200);
    await admin(request(server).delete(path + '/' + global.id)).expect(200);
    await other.post(preview).send({ ...order, couponCode: global.code }).expect(400);
    const q = (await api.post(preview).send(order).expect(200)).body;
    expect(q.discountKurus).toBe(9000);
    expect(q.totalKurus).toBe(Math.round((q.monthlyNetKurus - 9000) * 1.2));
    await api.put('/billing/profile').send({
      partyType: 'CORPORATE', name: 'Örnek Gıda Ltd.', taxId: uniqueVkn(), taxOffice: 'Kadıköy',
      address: 'Örnek Mah. Deneme Sok. No: 1', city: 'İstanbul', email: 'fatura@ornek.test',
    }).expect(200);
    const checkout = '/billing/checkout';
    await api.post(checkout).send({ ...order, expectedTotalKurus: q.totalKurus + 1 }).expect(409);
    payments.nextOutcomes.push('fail');
    const purchase = { ...order, expectedTotalKurus: q.totalKurus };
    await api.post(checkout).send(purchase).expect(402);
    await api.post(checkout).send(purchase).expect(200);
    await api.post(preview).send(order).expect(400);
    const billing = (await api.get('/billing').expect(200)).body;
    expect(billing.payments).toContainEqual(expect.objectContaining({
      status: 'SUCCEEDED', couponCode: draft.code, discountKurus: 9000, totalKurus: q.totalKurus,
    }));
    expect(billing.renewal.totalKurus).toBe(Math.round(q.monthlyNetKurus * 1.2));
    const db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    try {
      const logs = await db.query("SELECT action FROM platform_audit_logs WHERE account_id=$1 AND action LIKE 'coupon.%'", [owner.accountId]);
      expect(logs.rows.map(r => r.action)).toEqual(expect.arrayContaining(['coupon.created', 'coupon.listed']));
    } finally { await db.end(); }
  });
});
