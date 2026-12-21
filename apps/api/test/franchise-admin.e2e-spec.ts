import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import request from 'supertest';
import { FakePaymentProvider } from '../src/billing/payment-provider';
import { totpCode } from '../src/platform/totp';
import { as, createTestApp, signup as baseSignup, setBusinessModel, testEnv, type SignedUp } from './helpers';

// Franchise uçları yalnız franchise hesapta açık.
const signup = async (...args: Parameters<typeof baseSignup>) => {
  const who = await baseSignup(...args);
  await setBusinessModel(who.accountId, 'FRANCHISE');
  return who;
};

const cli = require('../scripts/platform-admin.js');

describe('Firma yönetimi • franchise kuralları', () => {
  let app: INestApplication;
  let owner: SignedUp;
  let other: SignedUp;
  let admin: Awaited<ReturnType<typeof platform>>;
  const payments = new FakePaymentProvider('succeed', 'test-bildirim-sirri');
  const path = (id: string) => '/platform/accounts/' + id + '/franchise';
  const reason = 'Şube sahibinin bildirdiği ödeme tercihi';
  const rule = { payer: 'BRANCH', approvalRequired: false, allowed: true };

  async function platform(role: string) {
    const who = await signup(app);
    await cli.run(testEnv().ownerUrl, { command: 'ekle', email: who.email, role }, () => undefined);
    const api = as(app, who.token);
    const setup = await api.post('/platform/2fa/setup').send({ password: 'parola-12345' }).expect(200);
    const session = await api.post('/platform/2fa/confirm').send({ code: totpCode(setup.body.secret, new Date()) }).expect(200);
    const wrap = (r: request.Test) => r.set('Authorization', 'Bearer ' + who.token)
      .set('X-Platform-Session', session.body.platformSession);
    return {
      userId: who.userId,
      read: (id: string) => wrap(request(app.getHttpServer()).get(path(id))),
      write: (id: string, body: object, key = 'POS') => wrap(request(app.getHttpServer()).put(path(id) + '/' + key)).send(body),
    };
  }

  beforeAll(async () => {
    app = await createTestApp({ payments });
    admin = await platform('yonetici');
    owner = await signup(app);
    other = await signup(app);
  });
  afterAll(async () => { await app?.close(); });

  it('hesap sahibi, destek veya operasyon görevlisi firma yöneticisinin uçlarını kullanamaz', async () => {
    const body = { rule, reason, revision: 0 };
    const customer = as(app, owner.token, owner.accountId);
    await customer.get(path(owner.accountId)).expect(403);
    await customer.put(path(owner.accountId) + '/POS').send(body).expect(403);
    for (const role of ['destek', 'operasyon']) {
      const actor = await platform(role);
      await actor.read(owner.accountId).expect(403);
      await actor.write(owner.accountId, body).expect(403);
    }
  });

  it('gerekçe, hesap, modül ve şube kapsamı geçersizse kayıt açmaz', async () => {
    const body = { revision: 0, rule, reason };
    for (const invalid of [undefined, ' '.repeat(15), '  çok kısa   ', 'a'.repeat(301)]) {
      await admin.write(other.accountId, { ...body, reason: invalid }).expect(400);
    }
    await admin.write(other.accountId, { ...body, branchId: owner.branchId }).expect(404);
    await admin.write(other.accountId, { ...body, entitled: true }).expect(400);
    await admin.write(other.accountId, body, 'UNKNOWN').expect(404);
    await admin.write(randomUUID(), body).expect(404);
    await admin.read(randomUUID()).expect(404);
    const list = (await admin.read(other.accountId).expect('Cache-Control', /no-store/).expect(200)).body;
    expect(list.rules).toEqual([]);
    expect(list.branches).toEqual([expect.objectContaining({ id: other.branchId })]);
  });

  it('merkez ve şube sürümlerini ayırır, eski yazmayı reddeder ve ödeme olmadan hak açmaz', async () => {
    const { accountId, branchId } = owner;
    const customer = as(app, owner.token, accountId);
    const before = (await customer.get('/modules').expect(200)).body;
    const central = { payer: 'MASTER', approvalRequired: true, allowed: true };
    const scope = { branchId, revision: 0, reason: '  ' + reason + '  ', rule };
    await admin.write(accountId, { revision: 0, rule: central, reason }).expect(200, { revision: 1 });
    await admin.write(accountId, scope).expect('Cache-Control', /no-store/).expect(200, { revision: 1 });
    await admin.write(accountId, { ...scope, rule: central }).expect(409);
    const listing = (await admin.read(accountId).expect(200)).body;
    expect(listing.modules).toContainEqual(expect.objectContaining({ key: 'POS' }));
    expect(listing.branches).toEqual([expect.objectContaining({ id: branchId })]);
    expect(listing.rules).toHaveLength(2);
    expect(listing.rules).toEqual(expect.arrayContaining([
      expect.objectContaining({ module: 'POS', branchId: null, revision: 1, ...central }),
      expect.objectContaining({ module: 'POS', branchId, revision: 1, ...rule }),
    ]));
    expect((await admin.read(other.accountId).expect(200)).body.rules).toEqual([]);
    const preview = async () => (await customer.get('/modules/franchise?branchId=' + branchId).expect(200)).body.items;
    expect(await preview()).toContainEqual(expect.objectContaining({
      key: 'POS', override: rule, revision: 1,
      preview: expect.objectContaining({ payer: 'BRANCH', decision: 'AWAIT_PAYMENT', entitled: false }),
    }));

    await admin.write(accountId, { ...scope, rule: null, revision: 1, expectedDefaultRevision: 0 }).expect(409);
    await admin.write(accountId, { ...scope, rule: null, revision: 1 }).expect(200, { revision: 2 });
    await admin.write(accountId, scope).expect(409);
    await admin.write(accountId, { ...scope, revision: 1 }).expect(409);
    expect(await preview()).toContainEqual(expect.objectContaining({
      key: 'POS', override: null, revision: 2, default: central,
      preview: expect.objectContaining({ payer: 'MASTER', entitled: false }),
    }));
    expect((await customer.get('/modules').expect(200)).body).toEqual(before);
    expect(payments.charges).toHaveLength(0);

    const db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    try {
      const records = await db.query(`SELECT
        (SELECT count(*)::int FROM subscriptions WHERE account_id=$1) AS subscriptions,
        (SELECT count(*)::int FROM payments WHERE account_id=$1) AS payments`, [accountId]);
      expect(records.rows[0]).toEqual({ subscriptions: 0, payments: 0 });
      const logs = await db.query(`SELECT actor_user_id, action, target_type, target_id, reason, meta
        FROM platform_audit_logs WHERE account_id=$1 AND action LIKE 'franchise.%'`, [accountId]);
      expect(logs.rows).toContainEqual(expect.objectContaining({ actor_user_id: admin.userId, action: 'franchise.viewed' }));
      const updates = logs.rows.filter(row => row.action === 'franchise.updated');
      expect(updates).toHaveLength(3);
      expect(updates).toEqual(expect.arrayContaining([
        expect.objectContaining({ actor_user_id: admin.userId, target_type: 'account', target_id: accountId,
          reason, meta: expect.objectContaining({ key: 'POS', rule: central, revision: 1 }) }),
        expect.objectContaining({ actor_user_id: admin.userId, target_type: 'branch', target_id: branchId,
          reason, meta: expect.objectContaining({ key: 'POS', previous: null, rule, revision: 1 }) }),
        expect.objectContaining({ actor_user_id: admin.userId, target_type: 'branch', target_id: branchId,
          reason, meta: expect.objectContaining({ key: 'POS', previous: expect.objectContaining({ payer: 'BRANCH' }), rule: null, revision: 2 }) }),
      ]));
    } finally { await db.end(); }
  });
});
