import type { INestApplication } from '@nestjs/common';
import { performance } from 'node:perf_hooks';
import { Client } from 'pg';
import { MODULE_KEYS } from '../src/modules/modules';
import { as, createTestApp, signup as baseSignup, setBusinessModel, testEnv } from './helpers';
import { posKit } from './pos-helpers';

// Şube ayarları tek işletmeli hesapta kapalı; bu testler çok şubeli hesapla çalışır.
const signup = async (...args: Parameters<typeof baseSignup>) => {
  const who = await baseSignup(...args);
  await setBusinessModel(who.accountId, 'MULTI_BRANCH');
  return who;
};

// Intentionally opt-in. This measures the actual Nest request, authentication,
// tenant filtering and JSON response under the restricted application role.
const bench = process.env.BENCH_BRANCH_RUNTIME === '1' ? describe : describe.skip;
const runtime = (id: string) => '/modules/branches/' + id + '/runtime';
const policy = (id: string) => '/modules/branches/' + id + '/policy';
const N = 1000;
const samples = 120;
const warmups = 10;

bench('Şube modülleri ölçek ölçümü', () => {
  let app: INestApplication;
  let db: Client;
  beforeAll(async () => {
    const { ownerUrl } = testEnv();
    const local = new URL(ownerUrl);
    if (!['localhost', '127.0.0.1', '[::1]'].includes(local.hostname) || local.pathname !== '/isletme_test') {
      throw new Error('Yalnızca geçici, yerel isletme_test veritabanı kullanılabilir.');
    }
    app = await createTestApp();
    db = new Client({ connectionString: ownerUrl });
    await db.connect();
  });
  afterAll(async () => { await db?.end(); await app?.close(); });

  it('1.000 şubede devralınan, seyrek ve yoğun politikalar ile gerçek yetki denetimi', async () => {
    const owner = await signup(app, 'Ölçek');
    const { accountId, businessId, branchId } = owner;
    const api = as(app, owner.token, accountId);
    const other = await signup(app, 'Yalıtım');
    for (const key of ['POS', 'POS_HUB', 'AI']) {
      await api.put('/modules/' + key).send({ enabled: true }).expect(200);
    }
    // Only fixtures use the test database owner. Runtime measurements never do.
    const seeded = await db.query<{ id: string }>(`
      INSERT INTO branches(id,account_id,business_id,name,updated_at)
      SELECT gen_random_uuid(),$1::uuid,$2::uuid,'Test '||i,now()
      FROM generate_series(1,$3::int) i RETURNING id`, [accountId, businessId, N - 1]);
    const ids = [branchId, ...seeded.rows.map(r => r.id)];
    expect(ids).toHaveLength(N);
    const kit = posKit(() => app, () => owner);
    const restricted = kit.api(await kit.invite('Şube Müdürü', [{ branchId }], 'Şube Yetkilisi'));
    await db.query('ANALYZE branches');
    const results: object[] = [];
    for (const policies of [0, 100, N]) {
      // Distribute policies across the whole tenant. In the dense case half
      // have the maximum permitted list and half suppress just AI.
      if (policies) {
        await db.query(`
          INSERT INTO branch_module_policies(account_id,branch_id,blocked,revision)
          SELECT $1::uuid,t.id,CASE WHEN (t.n - 1) % 2 = 0 THEN $3::text[] ELSE ARRAY['AI'] END,1
          FROM unnest($2::uuid[]) WITH ORDINALITY AS t(id,n)
          WHERE (t.n - 1) % $4::int = 0
          ON CONFLICT(account_id,branch_id) DO UPDATE SET blocked = EXCLUDED.blocked,revision=branch_module_policies.revision+1`,
        [accountId, ids, MODULE_KEYS, N / policies]);
      }
      await db.query('ANALYZE branch_module_policies');
      const actual = await db.query('SELECT count(*)::int AS n FROM branch_module_policies WHERE account_id=$1', [accountId]);
      expect(actual.rows[0].n).toBe(policies);
      const timings: number[] = [];
      for (let i = 0; i < warmups + samples; i++) {
        // Step 137 is coprime to 1000. Identical sequence in all three phases.
        const index = (137 * i) % N;
        const id = ids[index];
        const started = performance.now();
        const { body } = await api.get(runtime(id)).expect(200);
        const elapsed = performance.now() - started;
        if (i >= warmups) timings.push(elapsed);
        const overridden = policies > 0 && index % (N / policies) === 0;
        const selling = !(overridden && index % 2 === 0);
        expect(body).toMatchObject({
          accountId, businessId, branchId: id, schemaVersion: 1,
          modules: { SALES: selling, POS_HUB: selling, POS: selling, AI: !overridden },
          capabilities: { sell: selling, pay: selling, manage: selling, setupAi: !overridden },
        });
      }
      timings.sort((a, b) => a - b);
      const ms = (n: number) => Number(n.toFixed(2));
      results.push({
        policies, samples: timings.length,
        medianMs: ms((timings[samples / 2 - 1] + timings[samples / 2]) / 2),
        p95Ms: ms(timings[Math.ceil(samples * 0.95) - 1]),
      });
    }
    // Dense policy scenario. Each wave contains three pairs of neighbouring
    // terminals, an unrelated account and one deliberately forbidden read.
    const parallel = 8;
    const warmWaves = 2;
    const waves = 30;
    const otherApi = as(app, other.token, other.accountId);
    const durations: number[] = [];
    const waveDurations: number[] = [];
    const counts = { allDisabled: 0, posEnabled: 0, otherTenant: 0, outsideScope: 0, outsideTenant: 0 };
    for (let wave = 0; wave < warmWaves + waves; wave++) {
      const offset = (wave * 6) % N;
      const start = performance.now();
      const responses = await Promise.all(Array.from({ length: parallel }, async (_, lane) => {
        const second = lane === 6;
        const denied = lane === 7;
        const forbidden = denied && wave % 2 === 0;
        const client = second ? otherApi : forbidden ? restricted : api;
        const id = second || (denied && !forbidden) ? other.branchId : ids[(offset + lane) % N];
        const begin = performance.now();
        const response = await client.get(runtime(id)).expect(forbidden ? 403 : denied ? 404 : 200);
        return { lane, id, second, denied, forbidden, response, elapsed: performance.now() - begin };
      }));
      const measured = wave >= warmWaves;
      if (measured) waveDurations.push(performance.now() - start);
      for (const { lane, id, second, denied, forbidden, response, elapsed } of responses) {
        if (denied) {
          for (const key of ['accountId', 'businessId', 'branchId', 'modules', 'capabilities', 'surfaces']) {
            expect(response.body).not.toHaveProperty(key);
          }
          if (measured) counts[forbidden ? 'outsideScope' : 'outsideTenant']++;
          continue;
        }
        const selling = !second && lane % 2 === 1;
        const sales = selling || second;
        expect(response.body).toMatchObject({
          schemaVersion: 1, accountId: second ? other.accountId : accountId,
          businessId: second ? other.businessId : businessId, branchId: id,
          modules: { SALES: sales, POS: selling, POS_HUB: selling, AI: false },
          capabilities: { sell: selling, pay: selling, reports: sales, manage: selling, deliver: false, setupAi: false },
          surfaces: selling ? ['owner', 'waiter', 'cashier'] : second ? ['owner'] : [],
          revision: expect.stringMatching(/^[a-f0-9]{64}$/),
        });
        if (measured) {
          durations.push(elapsed);
          counts[second ? 'otherTenant' : selling ? 'posEnabled' : 'allDisabled']++;
        }
      }
    }
    expect(counts).toEqual({ allDisabled: 90, posEnabled: 90, otherTenant: 30, outsideScope: 15, outsideTenant: 15 });
    function stats(values: number[]) {
      const sorted = [...values].sort((a,b) => a-b);
      const ms = (n: number) => Number(n.toFixed(2));
      return {
        n: sorted.length,
        medianMs: ms((sorted[sorted.length/2 - 1] + sorted[sorted.length/2]) / 2),
        p95Ms: ms(sorted[Math.ceil(sorted.length * 0.95) - 1]),
        maxMs: ms(sorted[sorted.length - 1]),
      };
    }
    const concurrent = {
      parallel, warmWaves, waves, counts, successful: stats(durations), wave: stats(waveDurations),
      requestsPerSecond: Number((parallel * waves * 1000 / waveDurations.reduce((a,b) => a + b, 0)).toFixed(2)),
    };
    await restricted.get(runtime(branchId)).expect(200);
    await restricted.get(runtime(ids[1])).expect(403);
    await api.get(runtime(other.branchId)).expect(404);
    await as(app, other.token, other.accountId).get(runtime(branchId)).expect(404);
    const target = policy(ids[1]);
    const { revision } = (await api.get(target).expect(200)).body;
    await api.put(target).send({ revision, blocked: Array(N).fill('POS') }).expect(400);
    await api.put(target).send({ revision, blocked: [...MODULE_KEYS, 'UNSUPPORTED'] }).expect(400);
    await api.put(target).send({ revision, blocked: MODULE_KEYS }).expect(200);
    expect((await api.get(runtime(ids[1])).expect(200)).body.capabilities.sell).toBe(false);
    expect((await api.get(runtime(ids[3])).expect(200)).body.capabilities.sell).toBe(true);
    const postgres = (await db.query('SHOW server_version')).rows[0].server_version;
    console.info('BRANCH_RUNTIME_BENCH', JSON.stringify({
      postgres, node: process.version, branches: N, maxKeys: MODULE_KEYS.length, concurrency: 1, warmups, results, concurrent,
    }));
  }, 180_000);
});
