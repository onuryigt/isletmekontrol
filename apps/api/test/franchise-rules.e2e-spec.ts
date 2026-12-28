import type { INestApplication } from '@nestjs/common';
import { Client } from 'pg';

import { PrismaService } from '../src/db/prisma.service';
import { franchiseRulesBatch } from '../src/modules/franchise.controller';
import { FakePaymentProvider } from '../src/billing/payment-provider';
import { as, createTestApp, signup as baseSignup, setBusinessModel, testEnv, uniqueVkn } from './helpers';
import { posKit } from './pos-helpers';

// Franchise uçları yalnız franchise hesapta açık.
const signup = async (...args: Parameters<typeof baseSignup>) => {
  const who = await baseSignup(...args);
  await setBusinessModel(who.accountId, 'FRANCHISE');
  return who;
};

const root = '/modules/franchise';
const edit = root + '/POS';
const branch = (id: string) => root + '?branchId=' + id;
const denied = { payer: 'MASTER', allowed: false, approvalRequired: true };
const allowed = { payer: 'BRANCH', allowed: true, approvalRequired: false };
const pos = (res: { body: { items: { key: string }[] } }) => res.body.items.find(m => m.key === 'POS');

describe('Franchise modül önerileri', () => {
  let app: INestApplication;
  beforeAll(async () => { app = await createTestApp({ payments: new FakePaymentProvider('succeed', 'test-bildirim-sirri') }); });
  afterAll(async () => app.close());

  it('şube varsayılanı devralır, istisna ve sıfırlama kayıtları ödeme veya çalışma yetkisi oluşturmaz', async () => {
    const o = await signup(app, undefined, undefined, { salesModule: false });
    const api = as(app, o.token, o.accountId);
    // Yeni hesapta satış ekranı açık gelir; burada öneri kayıtlarının kapalı modülü açmadığı sınanır.
    await api.put('/modules/POS').send({ enabled: false }).expect(200);
    const branchId = o.branchId;
    const sibling = (await api.post('/branches').send({ businessId: o.businessId, name: 'İkinci şube' }).expect(201)).body.id;
    const start = await api.get(root).expect(200);
    expect(start.body).toMatchObject({ branchId: null, simulation: true, canCheckout: true });
    expect(pos(start)).toMatchObject({
      revision: 0, defaultConfigured: false, override: null, preview: { decision: 'AWAIT_PAYMENT', entitled: false },
    });
    const saved = await api.put(edit).send({ revision: 0, rule: denied }).expect(200);
    expect(pos(saved)).toMatchObject({ defaultConfigured: true, default: denied, revision: 1 });
    const local = await api.get(branch(branchId)).expect(200);
    expect(pos(local)).toMatchObject({ default: denied, revision: 0, defaultRevision: 1, preview: { decision: 'DENY' } });
    const dto = { branchId, revision: 0, rule: allowed };
    const results = await Promise.all([api.put(edit).send(dto), api.put(edit).send(dto)]);
    expect(results.map(r => r.status).sort()).toEqual([200, 409]);
    expect(pos(await api.get(branch(branchId)).expect(200))).toMatchObject({
      revision: 1, override: allowed, preview: { decision: 'AWAIT_PAYMENT', payer: 'BRANCH', entitled: false },
    });
    expect(pos(await api.get(branch(sibling)).expect(200))).toMatchObject({ revision: 0, override: null, preview: { decision: 'DENY' } });
    const rules = await app.get(PrismaService).run({ accountId: o.accountId, userId: o.userId },
      tx => franchiseRulesBatch(tx, o.accountId, [branchId.toUpperCase(), branchId, sibling]));
    expect(rules.size).toBe(2);
    expect(rules.get(branchId)?.POS).toEqual(allowed);
    expect(rules.get(sibling)?.POS).toEqual(denied);
    const revert = { branchId, revision: 1, rule: null };
    await api.put(edit).send({ ...revert, expectedDefaultRevision: null }).expect(400);
    await api.put(edit).send({ ...revert, expectedDefaultRevision: 0 }).expect(409);
    const reset = await api.put(edit).send({ ...revert, expectedDefaultRevision: 1 }).expect(200);
    expect(pos(reset)).toMatchObject({ revision: 2, override: null, preview: { decision: 'DENY' } });
    await api.put(edit).send(dto).expect(409);
    const clear = await api.put(edit).send({ revision: 1, rule: null }).expect(200);
    expect(pos(clear)).toMatchObject({ revision: 2, defaultConfigured: false });
    expect((await api.get('/billing').expect(200)).body).toMatchObject({ subscription: null, payments: [] });
    expect((await api.get('/modules/branches/' + branchId + '/runtime')).body.modules.POS).toBe(false);
    const db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    try {
      const logs = await db.query("SELECT meta FROM audit_logs WHERE account_id=$1 AND action='module.franchise_policy'", [o.accountId]);
      expect(logs.rowCount).toBe(4);
      expect(logs.rows.every(r => r.meta.simulation === true && r.meta.key === 'POS')).toBe(true);
    } finally { await db.end(); }
  });

  it('hesaplar, üyeler ve veri tabanı rolleri ayrıdır, istemcinin yetki ve ödeme iddiası reddedilir', async () => {
    const owner = await signup(app);
    const other = await signup(app);
    const kit = posKit(() => app, () => owner);
    const api = kit.api(owner);
    const staff = kit.api(await kit.invite('Şube Müdürü', [{ branchId: owner.branchId }], 'Kısıtlı'));
    await staff.get(root).expect(403);
    await staff.put(edit).send({ revision: 0, rule: allowed }).expect(403);
    await api.get(branch(other.branchId)).expect(404);
    await api.put(edit).send({ branchId: other.branchId, revision: 0, rule: allowed }).expect(404);
    await api.put(root + '/UNKNOWN').send({ revision: 0, rule: denied }).expect(404);
    for (const data of [{ rule: { ...allowed, entitled: true } }, { rule: { ...allowed, payer: 'ADMIN' } },
      { rule: [] }, { rule: { allowed: true } }, { rule: allowed, branchId: null }, { rule: allowed, accountId: other.accountId },
      { rule: allowed, isOwner: true }, { rule: allowed, revision: -1 }, {}]) {
      await api.put(edit).send({ revision: 0, ...data }).expect(400);
    }
    await api.put(edit).send({ revision: 0, rule: denied }).expect(200);
    expect(pos(await kit.api(other, other).get(root).expect(200))).toMatchObject({ defaultConfigured: false });
    const db = new Client({ connectionString: testEnv().appUrl });
    await db.connect();
    try {
      await db.query('BEGIN');
      await db.query("SELECT set_config('app.account_id',$1,true),set_config('app.user_id',$2,true)", [other.accountId, other.userId]);
      expect((await db.query('SELECT * FROM franchise_module_rules WHERE account_id=$1', [owner.accountId])).rowCount).toBe(0);
      await expect(db.query('DELETE FROM franchise_module_rules')).rejects.toMatchObject({ code: '42501' });
      await db.query('ROLLBACK');
    } finally { await db.end(); }
  });

  it('aktif deneme modülünü satın alınmış saymaz, yalnız doğrulanmış abonelik önizlemeyi değiştirir', async () => {
    const o = await signup(app);
    const api = as(app, o.token, o.accountId);
    await api.put('/modules/POS').send({ enabled: true }).expect(200);
    expect(pos(await api.get(root))).toMatchObject({ preview: { decision: 'AWAIT_PAYMENT', entitled: false } });
    await api.put('/billing/profile').send({
      partyType: 'CORPORATE', name: 'Test Gıda Ltd.', taxId: uniqueVkn(), taxOffice: 'Konak',
      address: 'Örnek Mah. Test Sok. No 1', city: 'İzmir', email: 'test@example.test',
    }).expect(200);
    await api.post('/billing/checkout').send({ branches: 1, period: 'MONTHLY', modules: ['SALES', 'POS'] }).expect(200);
    expect(pos(await api.get(branch(o.branchId)))).toMatchObject({ preview: { decision: 'ALLOW', entitled: true } });
    const changed = await api.put(edit).send({ revision: 0, rule: denied }).expect(200);
    expect(pos(changed)).toMatchObject({ preview: { decision: 'DENY', entitled: false } });
    expect((await api.get('/modules/branches/' + o.branchId + '/runtime')).body.modules.POS).toBe(true);
    expect((await api.get('/billing').expect(200)).body.payments).toHaveLength(1);
  });
});
