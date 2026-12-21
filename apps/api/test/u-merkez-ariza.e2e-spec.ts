/**
 * u-merkez F12: yerel kasa ajanı "koptu" olunca kendiliğinden açılan arıza
 * kaydı, sinyal dönünce kapanması ve kesinti süresi, şube bazında arıza özeti.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { PosSyncService } from '../src/pos-hub/pos-sync.service';
import { as, createTestApp, signup, SignedUp, testEnv } from './helpers';

describe('ajan arıza kaydı ve şube arıza özeti', () => {
  let app: INestApplication;
  let db: Client;
  let sync: PosSyncService;
  let A: SignedUp;
  let B: SignedUp;
  let agentKey: string;
  let agentSourceId: string;
  const api = (p: { token: string }, account = A) => as(app, p.token, account.accountId);
  const http = () => request(app.getHttpServer());
  const beat = (instanceId = 'kasa-pc-ariza') =>
    http().post('/integrations/sales/heartbeat').set('Authorization', `Bearer ${agentKey}`).send({ instanceId, name: 'Kasa bilgisayarı', hostname: 'KASA-PC' }).expect(200);
  const silence = (minutes: number) =>
    db.query(`UPDATE pos_agents SET last_heartbeat_at = (now() AT TIME ZONE 'UTC') - make_interval(mins => $2) WHERE source_id = $1`, [agentSourceId, minutes]);

  beforeAll(async () => {
    app = await createTestApp();
    sync = app.get(PosSyncService);
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Arıza Kafe');
    B = await signup(app, 'Başka Arıza');
    for (const acc of [A, B]) {
      await api(acc, acc).put('/modules/SALES').send({ enabled: true }).expect(200);
      await api(acc, acc).put('/modules/POS_HUB').send({ enabled: true }).expect(200);
    }
    const res = await api(A).post('/pos-hub/agents/setup').send({ businessId: A.businessId, branchId: A.branchId, adapter: 'ornek' }).expect(201);
    agentKey = res.body.config.anahtar;
    agentSourceId = res.body.sourceId;
    await beat();
  });
  afterAll(async () => {
    await db.end();
    await app.close();
  });

  it('ajan koptu olunca arıza kendiliğinden açılır; ikinci denetimde ikinci arıza açılmaz', async () => {
    expect((await api(A).get('/pos-hub/faults').expect(200)).body.items).toEqual([]);
    await silence(45);
    expect((await sync.checkAccount(A.accountId)).agentsDown).toBe(1);
    await sync.checkAccount(A.accountId);
    const body = (await api(A).get('/pos-hub/faults').expect(200)).body;
    expect(body.items).toHaveLength(1);
    expect(body.items[0]).toMatchObject({ branchId: A.branchId, agentName: 'Kasa bilgisayarı', hostname: 'KASA-PC', closedAt: null, closeReason: null });
    expect(body.items[0].minutes).toBeGreaterThanOrEqual(44);
    expect(body.branches).toEqual([expect.objectContaining({ branchId: A.branchId, count: 1, open: 1, avgMinutes: null })]);
  });

  it('sinyal dönünce arıza kapanır ve kesinti süresi ölçülür; özet kapanış süresini verir', async () => {
    await beat();
    const body = (await api(A).get('/pos-hub/faults').expect(200)).body;
    expect(body.items[0]).toMatchObject({ closeReason: 'RECOVERED', closeLabel: 'Ajan yeniden bağlandı' });
    expect(body.items[0].minutes).toBeGreaterThanOrEqual(44);
    expect(body.items[0].minutes).toBeLessThan(50);
    expect(body.branches[0]).toMatchObject({ count: 1, open: 0, avgMinutes: body.items[0].minutes, totalMinutes: body.items[0].minutes });
    // İkinci kesinti: yeni arıza; özet iki arızayı sayar.
    await silence(90);
    await sync.checkAccount(A.accountId);
    const two = (await api(A).get('/pos-hub/faults').expect(200)).body;
    expect(two.branches[0]).toMatchObject({ count: 2, open: 1 });
    expect(two.branches[0].longestMinutes).toBeGreaterThanOrEqual(89);
  });

  it('ajan listeden kaldırılınca açık arıza "kaldırıldı" diye kapanır, kayıt kalır', async () => {
    const agents = (await api(A).get('/pos-hub/agents').expect(200)).body;
    await api(A).delete(`/pos-hub/agents/${agents[0].id}`).expect(200);
    const body = (await api(A).get('/pos-hub/faults').expect(200)).body;
    expect(body.items).toHaveLength(2);
    expect(body.items[0]).toMatchObject({ closeReason: 'REMOVED', agentId: null, agentName: 'Kasa bilgisayarı' });
    expect(body.branches[0]).toMatchObject({ count: 2, open: 0 });
  });

  it('süzgeç, doğrulama ve hesap ayrımı', async () => {
    await api(A).get('/pos-hub/faults?from=2027-02-01T00:00:00Z&to=2027-01-01T00:00:00Z').expect(400);
    await api(A).get('/pos-hub/faults?from=2020-01-01T00:00:00Z&to=2027-01-01T00:00:00Z').expect(400);
    await api(A).get('/pos-hub/faults?branchId=yanlis').expect(400);
    expect((await api(A).get(`/pos-hub/faults?branchId=${B.branchId}`).expect(200)).body.items).toEqual([]);
    expect((await api(B, B).get('/pos-hub/faults').expect(200)).body).toMatchObject({ items: [], branches: [] });
    // Doğrudan veritabanında da hesap ayrımı: arıza satırı A hesabına yazılmış.
    const rows = await db.query('SELECT DISTINCT account_id FROM pos_agent_faults WHERE source_id = $1', [agentSourceId]);
    expect(rows.rows).toEqual([{ account_id: A.accountId }]);
  });
});
