import type { INestApplication } from '@nestjs/common';
import { Client } from 'pg';

import { MARKET_INTEGRATIONS } from '../src/modules/market';
import { as, createTestApp, signup as baseSignup, setBusinessModel, testEnv } from './helpers';
import { posKit } from './pos-helpers';

// Şube ayarları tek işletmeli hesapta kapalı; bu testler çok şubeli hesapla çalışır.
const signup = async (...args: Parameters<typeof baseSignup>) => {
  const who = await baseSignup(...args);
  await setBusinessModel(who.accountId, 'MULTI_BRANCH');
  return who;
};

const endpoint = (branchId: string) => '/modules/branches/' + branchId + '/market/installations';
const release = MARKET_INTEGRATIONS.find(i => i.key === 'ANDROID_CALLER_ID')!;
const install = { action: 'install', version: release.version, revision: 0 };

describe('Şube market kurulumları', () => {
  let app: INestApplication;
  beforeAll(async () => { app = await createTestApp(); });
  afterAll(async () => app.close());

  it('katalog ve şube izinlerini uygular, yarışan düzenlemelerde yalnız birini kaydeder', async () => {
    const o = await signup(app, undefined, undefined, { salesModule: false });
    const other = await signup(app);
    const api = as(app, o.token, o.accountId);
    const sibling = (await api.post('/branches').send({ businessId: o.businessId, name: 'İkinci' }).expect(201)).body.id;
    const url = endpoint(o.branchId);
    const item = url + '/' + release.key;
    const kit = posKit(() => app, () => o);
    const staff = kit.api(await kit.invite('Şube Müdürü', [{ branchId: o.branchId }], 'Deneme Müdürü'));
    await api.put('/modules/POS').send({ enabled: false }).expect(200);
    await staff.get(url).expect(403);
    await staff.put(item).send(install).expect(403);
    await api.get(endpoint(other.branchId)).expect(404);
    await api.put(endpoint(other.branchId) + '/' + release.key).send(install).expect(404);
    await api.put(url + '/POS').send(install).expect(404);
    await api.put(item).send(install).expect(403);
    for (const key of ['SALES', 'POS']) await api.put('/modules/' + key).send({ enabled: true }).expect(200);
    const blocked = MARKET_INTEGRATIONS.find(i => i.status === 'unverified')!;
    await api.put(url + '/' + blocked.key).send({ ...install, version: blocked.version }).expect(403);
    for (const body of [{ ...install, version: 'https://example.invalid' }, { ...install, command: 'test' },
      { ...install, revision: -1 }, { ...install, action: 'remove' }, { ...install, version: null }]) {
      await api.put(item).send(body).expect(400);
    }
    await api.put(item).send({ ...install, version: '9.99.999' }).expect(409);
    expect((await api.get(url)).body).toEqual({ branchId: o.branchId, items: [] });
    const results = await Promise.all([api.put(item).send(install), api.put(item).send(install)]);
    expect(results.map(r => r.status).sort()).toEqual([200, 409]);
    expect((await api.get(url)).body.items).toEqual([{
      key: release.key, version: release.version, previousVersion: null, enabled: true, revision: 1, updatedAt: expect.any(String),
    }]);
    expect((await api.get(endpoint(sibling))).body.items).toEqual([]);
    const policy = '/modules/branches/' + o.branchId + '/policy';
    await api.put(policy).send({ blocked: ['SALES'], revision: 0 }).expect(200);
    await api.put(item).send({ action: 'pause', revision: 1 }).expect(200);
    await api.put(item).send({ action: 'resume', revision: 2 }).expect(403);
    await api.put(policy).send({ blocked: [], revision: 1 }).expect(200);
    await api.put(item).send({ action: 'resume', revision: 1 }).expect(409);
    await api.put(item).send({ action: 'resume', revision: 2 }).expect(200);
    const db = new Client({ connectionString: testEnv().appUrl });
    await db.connect();
    try {
      await db.query('BEGIN');
      await db.query("SELECT set_config('app.account_id',$1,true),set_config('app.user_id',$2,true)", [other.accountId, other.userId]);
      expect((await db.query('SELECT * FROM market_installations WHERE account_id=$1', [o.accountId])).rowCount).toBe(0);
      await expect(db.query('DELETE FROM market_installations')).rejects.toMatchObject({ code: '42501' });
      await db.query('ROLLBACK');
    } finally { await db.end(); }
  });

  it('durdurulan eski kurulumu günceller ve sadece kayıtlı önceki sürüme döner', async () => {
    const o = await signup(app);
    const api = as(app, o.token, o.accountId);
    await api.put('/modules/POS').send({ enabled: true }).expect(200);
    const db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    try {
      await db.query(`INSERT INTO market_installations(account_id, branch_id, integration_key, version, enabled, revision)
        VALUES($1, $2, $3, '0.9.0', false, 1)`, [o.accountId, o.branchId, release.key]);
      const path = endpoint(o.branchId) + '/' + release.key;
      const update = { action: 'upgrade', revision: 1, version: release.version };
      const results = await Promise.all([api.put(path).send(update), api.put(path).send(update)]);
      expect(results.map(r => r.status).sort()).toEqual([200, 409]);
      expect(results.find(r => r.status === 200)!.body.items[0]).toMatchObject({
        version: release.version, previousVersion: '0.9.0', enabled: false, revision: 2,
      });
      await api.put(path).send({ ...update, revision: 2 }).expect(409);
      await api.put(path).send({ action: 'rollback', revision: 2, version: '0.8.0' }).expect(400);
      const restored = await api.put(path).send({ action: 'rollback', revision: 2 }).expect(200);
      expect(restored.body.items[0]).toMatchObject({ version: '0.9.0', previousVersion: null, revision: 3, enabled: false });
      await api.put(path).send({ action: 'rollback', revision: 3 }).expect(409);
      const { rows } = await db.query(`SELECT meta FROM audit_logs WHERE account_id=$1 AND entity_id=$2
        AND action='module.market_install' ORDER BY meta->>'revision'`, [o.accountId, o.branchId]);
      expect(rows.map(r => r.meta.operation)).toEqual(['upgrade', 'rollback']);
    } finally { await db.end(); }
  });
});
