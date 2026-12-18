import type { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { totpCode } from '../src/platform/totp';
import { as, createTestApp, signup, testEnv } from './helpers';
import { deliveryKit } from './pos-delivery-kit';

const cli = require('../scripts/platform-admin.js');

describe('Hesaba özel kasa sağlık bilgisi', () => {
  let app: INestApplication;
  const db = new Client({ connectionString: testEnv().ownerUrl });
  beforeAll(async () => { app = await createTestApp(); await db.connect(); });
  afterAll(async () => { await db.end(); await app.close(); });

  async function enroll(role: string) {
    const user = await signup(app, 'Firma');
    await cli.run(testEnv().ownerUrl, { command: 'ekle', email: user.email, role }, () => undefined);
    const api = as(app, user.token);
    const setup = await api.post('/platform/2fa/setup').send({ password: 'parola-12345' }).expect(200);
    const login = await api.post('/platform/2fa/confirm').send({ code: totpCode(setup.body.secret, new Date()) }).expect(200);
    return { api, get: (path: string) => api.get(path).set('X-Platform-Session', login.body.platformSession) };
  }

  it('sadece teknik destek ve sahip okuyabilir, hesaplar ayrılır, hassas alanlar dışarı çıkmaz', async () => {
    const kit = await deliveryKit(app);
    const other = await signup(app, 'Başka işletme');
    const { accountId, branchId, businessId, terminal } = kit;
    const path = '/platform/accounts/' + accountId + '/pos-health';
    const support = await enroll('destek');
    const admin = await enroll('yonetici');
    const ops = await enroll('operasyon');
    await kit.api.get(path).expect(403);
    await ops.get(path).expect(403);
    await support.api.get(path).expect(401);
    await support.get(path.replace(accountId, 'invalid')).expect(400);
    await support.get(path.replace(accountId, randomUUID())).expect(404);
    const initial = (await support.get(path).expect(200)).body.branches[0];
    expect(initial.terminals[0]).toMatchObject({ queue:null, releaseSeenAt: null, releaseVersion: null, releaseHealth: null, bridgeSeenAt: null });
    expect(initial.delivery.find((c: any) => c.platform === 'GETIR')).toMatchObject({ mode: 'unconfigured', lastOrderAt: null });
    expect(initial.field.find((r: any) => r.key === 'login')).toMatchObject({ status: 'pending', revision: 0, checkedAt: null });
    await db.query("INSERT INTO pos_field_checks (account_id,branch_id,task,status,revision) VALUES ($1,$2,'login','failed',1)", [accountId, branchId]);
    await kit.t.post('/pos/terminal/queue-status').send({ pending:5, payments:2, paymentTotal:12345678, oldestAt:new Date(Date.now()-60000).toISOString() }).expect(200);
    const printer = randomUUID();
    await db.query(`INSERT INTO pos_printers (id,account_id,business_id,branch_id,name,host,last_error,last_error_at,updated_at)
      VALUES ($1,$2,$3,$4,'private-device','private-host','private-error',now(),now())`, [printer, accountId, businessId, branchId]);
    await db.query(`INSERT INTO pos_print_jobs (id,account_id,branch_id,printer_id,kind,content,document,status,updated_at)
      SELECT gen_random_uuid(),$1::uuid,$2::uuid,$3::uuid,'TEST','private-content','{}'::jsonb,s,now()
      FROM unnest(ARRAY['PENDING','DISPATCHED','FAILED','PRINTED','CANCELLED']) s`, [accountId, branchId, printer]);
    await db.query(`INSERT INTO pos_caller_devices (id,account_id,branch_id,name,token_hash,paired_at,last_seen_at)
      VALUES (gen_random_uuid(),$1,$2,'private-caller','private-key',now(),now())`, [accountId, branchId]);
    const ticket = randomUUID();
    await db.query(`INSERT INTO pos_tickets (id,account_id,business_id,branch_id,number,opened_by_name,updated_at)
      VALUES ($1,$2,$3,$4,123,'private-staff',now())`, [ticket, accountId, businessId, branchId]);
    await db.query(`INSERT INTO pos_ticket_payments (id,account_id,ticket_id,kind,name,amount,taken_by_name,status)
      SELECT gen_random_uuid(),$1::uuid,$2::uuid,'CARD','private-card',130,'private-staff',s
      FROM unnest(ARRAY['SUCCESS','PENDING','PENDING_DEVICE_VOID']) s`, [accountId, ticket]);
    await db.query(`INSERT INTO pos_refunds (id,account_id,business_id,branch_id,ticket_id,seq,kind,lines,amount,payments,reason,by_name)
      VALUES (gen_random_uuid(),$1,$2,$3,$4,1,'FULL','[]',130,'[{"status":"PENDING"}]','private-refund','private-staff')`,
      [accountId, businessId, branchId, ticket]);
    await kit.platform({ remoteBranch: 'private-branch' });
    await request(app.getHttpServer()).post('/pos/terminal/rollout').set('Authorization', 'Bearer ' + terminal.deviceToken)
      .send({ version: 'pilot-3', health: 'error' }).expect(200);
    const response = await support.get(path).expect(200);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.body.branches).toHaveLength(1);
    const branch = response.body.branches[0];
    expect(branch).toMatchObject({ branchId, printBacklog: 2, printFailed: 1, paymentPending: 1, voidPending: 1, refundPending: 1 });
    expect(branch.field.find((r: any) => r.key === 'printer')).toMatchObject({ required: true, status: 'pending' });
    expect(branch.field.find((r: any) => r.key === 'login')).toMatchObject({ status: 'failed', revision: 1, checkedAt: expect.any(String) });
    expect(branch.printers).toEqual([{ id: printer, backlog: 2, failed: 1, lastPrintedAt: null, lastErrorAt: expect.any(String) }]);
    expect(branch.callers).toEqual([{ id: expect.any(String), pairedAt: expect.any(String), lastSeenAt: expect.any(String) }]);
    expect(branch.terminals[0]).toMatchObject({ id: terminal.id, releaseVersion: 'pilot-3', releaseHealth: 'error', releaseSeenAt: expect.any(String) });
    expect(branch.terminals[0].queue).toEqual({ pending:5,payments:2,reportedAt:expect.any(String),oldestAt:expect.any(String) });
    expect(branch.delivery.find((c: any) => c.platform === 'GETIR')).toMatchObject({ mode: 'demo' });
    for (const secret of ['private-', 'queuePaymentTotal', '12345678', 'deneme-anahtarı', 'tokenHash', kit.owner.email, terminal.deviceToken, ticket, other.branchId]) {
      expect(response.text).not.toContain(secret);
    }
    const isolated = (await admin.get(path.replace(accountId, other.accountId)).expect(200)).body.branches;
    expect(isolated).toHaveLength(1);
    expect(isolated[0]).toMatchObject({ branchId: other.branchId, terminals: [], callers: [], printers: [], paymentPending: 0, printBacklog: 0 });
    const audit = await admin.get('/platform/audit?action=pos_health.viewed&accountId=' + accountId).expect(200);
    expect(audit.body.items).toHaveLength(2);
  });

  it('yemek testlerinde yalnız seçili hesabın şube ve kanal bazlı özetini döndürür', async () => {
    const { accountId, branchId, businessId } = await deliveryKit(app);
    const other = await signup(app);
    const sibling = randomUUID();
    const support = await enroll('destek');
    await db.query(`INSERT INTO branches(id,account_id,business_id,name,updated_at)
      VALUES ($1,$2,$3,'İkinci',now())`, [sibling, accountId, businessId]);
    await db.query(`INSERT INTO pos_channel_labs(account_id,branch_id,platform,revision,checks,local_at,stage,stage_at)
      VALUES ($1,$2,'GETIR',1,'[{"key":"private-key","title":"private-title","passed":true}]',now(),'failed',now()),
             ($1,$3,'GETIR',2,'[{"passed":true},{"passed":false},{"passed":"true"}]',now(),'pending',NULL),
             ($1,$3,'MIGROS',1,'[{"passed":true}]',now()+interval '1 day','passed',now()+interval '1 day'),
             ($4,$5,'GETIR',3,'[{"passed":true}]',now(),'passed',now())`,
      [accountId, branchId, sibling, other.accountId, other.branchId]);
    const read = async (id: string) => (await support.get('/platform/accounts/' + id + '/pos-health').expect(200)).body.branches;
    const branches = await read(accountId);
    expect(branches).toHaveLength(2);
    const labs = (id: string) => branches.find((b: any) => b.branchId === id).channelLabs;
    expect(labs(branchId).map((l: any) => l.platform).sort()).toEqual(['GETIR', 'MIGROS', 'TRENDYOL', 'YEMEKSEPETI']);
    expect(labs(branchId)).toContainEqual({ platform: 'GETIR', total: 1, passed: 1, localAt: expect.any(String), stage: 'failed', stageAt: expect.any(String) });
    expect(labs(sibling)).toContainEqual({ platform: 'GETIR', total: 3, passed: 1, localAt: expect.any(String), stage: 'pending', stageAt: null });
    for (const id of [branchId, sibling]) {
      expect(labs(id)).toContainEqual({ platform: 'MIGROS', total: 0, passed: 0, localAt: null, stage: 'pending', stageAt: null });
    }
    expect(JSON.stringify(branches)).not.toContain('private-');
    expect(JSON.stringify(branches)).not.toContain(other.branchId);
    const original = process.env;
    try {
      process.env = { ...original, POS_DEMO: 'local' };
      expect((await read(other.accountId))[0].channelLabs).toContainEqual(expect.objectContaining({
        platform: 'GETIR', passed: 1, stage: 'pending', stageAt: null,
      }));
      expect((await read(accountId)).find((b: any) => b.branchId === branchId).channelLabs)
        .toContainEqual(expect.objectContaining({ platform: 'GETIR', stage: 'failed' }));
    } finally { process.env = original; }
    expect((await read(other.accountId))[0].channelLabs).toContainEqual(expect.objectContaining({ platform: 'GETIR', stage: 'passed' }));
  });

  it('Market duraklaması telefon siparişini kapatmaz, yeniden eşleşen cihaz eski sağlık verisini taşımaz', async () => {
    const kit = await deliveryKit(app);
    const support = await enroll('destek');
    const { branchId, accountId, terminal } = kit;
    const read = async () => (await support.get('/platform/accounts/' + accountId + '/pos-health').expect(200)).body.branches[0];
    await kit.platform();
    expect(await read()).toMatchObject({
      posEnabled: true, phoneOrders: true, callerEnabled: true, callerPaused: false, qrPaused: false,
    });
    await db.query(`INSERT INTO market_installations(account_id,branch_id,integration_key,version,enabled,revision)
      VALUES ($1,$2,'ANDROID_CALLER_ID','1.0.0',false,2),($1,$2,'QR_MENU','1.0.0',false,2)`, [accountId, branchId]);
    await db.query(`UPDATE pos_terminals SET paired_at=now()-interval '5 min',last_seen_at=now()+interval '5 min',
      last_sync_at=now()-interval '6 min',release_seen_at=now()-interval '6 min',release_health='ok',
      queue_reported_at=now()-interval '6 min',queue_pending=3,queue_payments=2,release_version='private-previous' WHERE id=$1`, [terminal.id]);
    const bridge = await db.query(`INSERT INTO pos_bridges(id,account_id,branch_id,terminal_id,capabilities,last_hello_at,last_seen_at,updated_at)
      VALUES(gen_random_uuid(),$1,$2,$3,'{}',now()-interval '1 min',now()-interval '3 min',now())
      RETURNING last_hello_at`, [accountId, branchId, terminal.id]);
    const paused = await read();
    expect(paused).toMatchObject({ phoneOrders: true, callerPaused: true, callerEnabled: false, qrPaused: true });
    expect(paused.terminals[0]).toMatchObject({
      releaseSeenAt: null, releaseVersion: null, releaseHealth: null, lastSyncAt: null, lastSeenAt: null,
      queue:null, bridgeSeenAt: bridge.rows[0].last_hello_at.toISOString(),
    });
    await db.query(`INSERT INTO branch_module_policies(account_id,branch_id,blocked,revision)
      VALUES ($1,$2,ARRAY['SALES'],1)`, [accountId, branchId]);
    const blocked = await read();
    expect(blocked).toMatchObject({ posEnabled: false, phoneOrders: false, callerEnabled: false });
    expect(blocked.delivery.find((p:any) => p.platform === 'GETIR').mode).toBe('disabled');
    await db.query('DELETE FROM branch_module_policies WHERE branch_id=$1', [branchId]);
    await db.query(`UPDATE pos_delivery_settings SET settings='{"branch":{"phone":{"secret":"private-value"}}}' WHERE branch_id=$1`, [branchId]);
    const malformed = await read();
    expect(malformed).toMatchObject({ posEnabled: true, phoneOrders: false });
    expect(JSON.stringify(malformed)).not.toContain('private-');
    expect(malformed.delivery.find((p:any) => p.platform === 'GETIR').mode).toBe('unconfigured');
  });

  it('kayıp cihazın son kuyruğu güncel sayılara katılmaz, tutar ve kimlik geçmişe sızmaz', async () => {
    const {api,terminal,t,accountId}=await deliveryKit(app);
    const support = await enroll('destek');
    const read = async (id = accountId) => (await support.get('/platform/accounts/'+id+'/pos-health').expect(200)).body.branches[0];
    const report = () => t.post('/pos/terminal/queue-status').send({pending:3,payments:2,paymentTotal:876543});
    await report().expect(200);
    const before = await read();
    expect(before.revokedQueueReports).toBeUndefined();
    await api.delete('/pos/terminals/'+terminal.id).expect(200);
    await report().expect(401);
    const after = await read();
    expect(after.terminals).toEqual([]);
    expect(after.revokedQueueReports).toEqual([{reportedAt:before.terminals[0].queue.reportedAt,
      revokedAt:expect.any(String),pending:3,payments:2}]);
    const other = await deliveryKit(app);
    expect((await read(other.accountId)).revokedQueueReports).toBeUndefined();
    await db.query("UPDATE pos_terminals SET queue_reported_at=paired_at-interval '1 second' WHERE id=$1",[terminal.id]);
    expect((await read()).revokedQueueReports).toBeUndefined();
  });

  it('kuyruk doluyken yeniden kod üretmez, silinmeyen eski istek yeni cihazı düşürmez', async () => {
    const {api,terminal,t,branchId}=await deliveryKit(app);
    const url='/pos/terminals/'+terminal.id+'/pairing-code';
    const list=async()=> (await api.get('/pos/terminals').query({branchId}).expect(200)).body.find((item:any)=>item.id===terminal.id);
    const paired=await list();
    const expected={ expectedPairedAt:paired.pairedAt,expectedExpiresAt:null };
    const report=(pending:number,payments:number,paymentTotal:number)=>t.post('/pos/terminal/queue-status').send({pending,payments,paymentTotal});
    await report(1,1,3500).expect(200);
    await report(0,1,3500).expect(400);
    await report(0,0,3500).expect(400);
    await api.post(url).send(expected).expect(409);
    expect((await list()).queue).toEqual({pending:1,payments:1,reportedAt:expect.any(String),oldestAt:null});
    await report(0,0,0).expect(200);
    await api.post(url).send({expectedPairedAt:null}).expect(409);
    const results=await Promise.all([api.post(url).send(expected),api.post(url).send(expected)]);
    expect(results.map(r=>r.status).sort()).toEqual([201,409]);
    expect((await list()).queue).toBeNull();
    await report(0,0,0).expect(401);
  });
});
