/**
 * Yerel kasa ajanı ve bağlantı olay günlüğü (52. aşama): kuru deneme,
 * ret nedenleri, kaynak duraklatma (423), günlük sayaçlar, ajan kurulumu,
 * kalp atışı ve "koptu" bildirimleri, ajan paketi, klasörden okunan tablo,
 * modül kilidi ve hesaplar arası ayrım.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { MARKET_INTEGRATIONS } from '../src/modules/market';
import { PosSyncService } from '../src/pos-hub/pos-sync.service';
import { readZip } from '../src/pos-hub/zip';
import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';

describe('yerel kasa ajanı ve olay günlüğü', () => {
  let app: INestApplication;
  let db: Client;
  let sync: PosSyncService;
  let A: SignedUp;
  let B: SignedUp;
  let sourceId: string;
  let keyId: string;
  let key: string;
  let n = 0;

  const api = (p: { token: string }, account = A) => as(app, p.token, account.accountId);
  const http = () => request(app.getHttpServer());
  const sale = () => ({ externalId: `a${++n}`, soldAt: new Date(Date.now() - 3_600_000).toISOString(), total: 120, payments: [{ method: 'Nakit', amount: 120 }] });
  const push = (k: string, body: object, q = '') => http().post(`/integrations/sales${q}`).set('Authorization', `Bearer ${k}`).send(body);
  const events = async (q = '') => (await api(A).get(`/pos-hub/events?sourceId=${sourceId}${q}`).expect(200)).body;
  const notes = async (kind: string) => (await api(A).get('/notifications?limit=100').expect(200)).body.items.filter((x: any) => x.kind === kind);

  beforeAll(async () => {
    app = await createTestApp();
    sync = app.get(PosSyncService);
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Ajan Kafe');
    B = await signup(app, 'Başka Ajan');
    for (const acc of [A, B]) {
      await api(acc, acc).put('/modules/SALES').send({ enabled: true }).expect(200);
      await api(acc, acc).put('/modules/POS_HUB').send({ enabled: true }).expect(200);
    }
    const src = await api(A).post('/sales-sources').send({ businessId: A.businessId, name: 'Merkez kasa', kind: 'API' }).expect(201);
    sourceId = src.body.id;
    const k = await api(A).post(`/sales-sources/${sourceId}/keys`).send({ branchId: A.branchId, name: 'Kasa 1' }).expect(201);
    key = k.body.key;
    keyId = k.body.id;
  });
  afterAll(async () => {
    await db.end();
    await app.close();
  });

  it('kuru deneme doğrular ama yazmaz; olay günlüğüne "deneme" olarak düşer', async () => {
    const res = await push(key, { sales: [sale(), sale()] }, '?dryRun=1').expect(200);
    expect(res.body).toMatchObject({ received: 2, dryRun: true, created: 2, updated: 0 });
    const count = await db.query('SELECT count(*)::int AS n FROM sales WHERE source_id = $1', [sourceId]);
    expect(count.rows[0].n).toBe(0);
    const ev = await events();
    expect(ev.items[0]).toMatchObject({ kind: 'PUSH', outcome: 'DRY_RUN', rowCount: 2, createdCount: 2, keyPrefix: expect.stringMatching(/^ikp_/) });
    expect(ev.totals.dryRun).toBe(1);
  });

  it('hatalı gönderim nedeniyle reddedilir ve günlüğe kodlu düşer; kabul edilen gönderim sayılır', async () => {
    const bad = await push(key, { sales: [{ externalId: 'x' }] }).expect(400);
    expect(bad.body.code).toBe('VALIDATION');
    await push(key, { sales: [sale()] }).expect(200);
    const ev = await events();
    expect(ev.items.map((i: any) => i.outcome)).toEqual(['ACCEPTED', 'REJECTED', 'DRY_RUN']);
    const rejected = ev.items[1];
    expect(rejected).toMatchObject({ errorCode: 'VALIDATION', httpStatus: 400, guideTitle: expect.any(String) });
    expect(rejected.message).toBeTruthy();
    expect(ev.reasons).toEqual([expect.objectContaining({ code: 'VALIDATION', count: 1 })]);
    // Süzgeç: yalnızca retler.
    expect((await events('&outcome=REJECTED')).items).toHaveLength(1);
    // Ham gövde saklanmaz.
    const raw = await db.query('SELECT to_jsonb(e) AS row FROM sales_source_events e WHERE source_id = $1', [sourceId]);
    expect(JSON.stringify(raw.rows)).not.toContain('"externalId"');

    // Günlük sayaçlar: kasa merkezi ve satış kaynakları sayfasında.
    const ov = await api(A).get('/pos-hub').expect(200);
    const s = ov.body.sources.find((x: any) => x.id === sourceId);
    expect(s.today).toMatchObject({ accepted: 1, rejected: 1, dryRun: 1, lastErrorCode: 'VALIDATION' });
    expect(s).toMatchObject({ paused: false, down: false });
    const list = await api(A).get('/sales-sources').expect(200);
    expect(list.body.find((x: any) => x.id === sourceId).today).toMatchObject({ accepted: 1, rejected: 1 });
  });

  it('arıza kılavuzu her kod için neden ve adım verir', async () => {
    const g = await api(A).get('/pos-hub/error-guide').expect(200);
    const codes = g.body.map((e: any) => e.code);
    expect(codes).toEqual(expect.arrayContaining(['KEY_REVOKED', 'SOURCE_PAUSED', 'VALIDATION', 'MAPPING_MISSING', 'AUTH', 'AGENT_DOWN']));
    for (const e of g.body) {
      expect(e.title).toBeTruthy();
      expect(e.steps.length).toBeGreaterThan(0);
    }
  });

  it('duraklatılan kaynağa gelen gönderim 423 ile reddedilir; kuru deneme sürer; devam edince kabul edilir', async () => {
    await api(A).post(`/pos-hub/sources/${sourceId}/pause`).send({ reason: 'Kasa değişiyor' }).expect(200);
    const res = await push(key, { sales: [sale()] }).expect(423);
    expect(res.body).toMatchObject({ code: 'SOURCE_PAUSED' });
    await push(key, { sales: [sale()] }, '?dryRun=1').expect(200);
    const me = await http().get('/integrations/sales/me').set('Authorization', `Bearer ${key}`).expect(200);
    expect(me.body.source).toMatchObject({ paused: true, pauseReason: 'Kasa değişiyor' });
    const ov = await api(A).get('/pos-hub').expect(200);
    expect(ov.body.sources.find((x: any) => x.id === sourceId)).toMatchObject({ paused: true, pauseReason: 'Kasa değişiyor' });
    const ev = await events('&errorCode=SOURCE_PAUSED');
    expect(ev.items).toHaveLength(1);
    expect(ev.items[0]).toMatchObject({ outcome: 'REJECTED', httpStatus: 423 });

    await api(A).post(`/pos-hub/sources/${sourceId}/resume`).expect(200);
    await push(key, { sales: [sale()] }).expect(200);
    const audit = await db.query("SELECT action FROM audit_logs WHERE account_id = $1 AND action LIKE 'pos.source_%' ORDER BY created_at", [A.accountId]);
    expect(audit.rows.map((r) => r.action)).toEqual(['pos.source_paused', 'pos.source_resumed']);
  });

  it('dış yazmalar işlem geçmişine "kaynak: API" olarak saatte en çok bir kez düşer', async () => {
    const rows = await db.query("SELECT meta FROM audit_logs WHERE account_id = $1 AND action = 'api.write' AND entity_id = $2", [A.accountId, keyId]);
    expect(rows.rows).toHaveLength(1);
    expect(rows.rows[0].meta).toMatchObject({ via: 'API', kind: 'PUSH', keyPrefix: expect.stringMatching(/^ikp_/) });
  });

  it('iptal edilmiş anahtarla gelen gönderim günlüğe nedeniyle düşer', async () => {
    const k2 = await api(A).post(`/sales-sources/${sourceId}/keys`).send({ branchId: A.branchId, name: 'Eski kasa' }).expect(201);
    await api(A).delete(`/sales-sources/${sourceId}/keys/${k2.body.id}`).expect(200);
    const res = await push(k2.body.key, { sales: [sale()] }).expect(401);
    expect(res.body.code).toBe('KEY_REVOKED');
    const ev = await events('&errorCode=KEY_REVOKED');
    expect(ev.items).toHaveLength(1);
    // Bilinmeyen anahtar hesaba bağlanamaz: yalnızca 401.
    const unknown = await push('ikp_bilinmeyen', { sales: [sale()] }).expect(401);
    expect(unknown.body.code).toBe('KEY_INVALID');
  });

  describe('yerel ajan', () => {
    let agentKey: string;
    let agentSourceId: string;

    it('kurulum kaynak ve şube anahtarı açar, yapılandırma dosyasını bir kez döner', async () => {
      const res = await api(A).post('/pos-hub/agents/setup').send({ businessId: A.businessId, branchId: A.branchId, adapter: 'ornek' }).expect(201);
      expect(res.body).toMatchObject({ sourceName: 'Yerel kasa ajanı', sourceCreated: true, fileName: 'kasa-ajani.json' });
      expect(res.body.config).toMatchObject({ adaptor: 'ornek', sube: { id: A.branchId }, anahtar: expect.stringMatching(/^ikp_/), sunucu: expect.any(String) });
      agentKey = res.body.config.anahtar;
      agentSourceId = res.body.sourceId;
      const src = await db.query('SELECT stale_after_minutes, down_after_minutes FROM sales_sources WHERE id = $1', [agentSourceId]);
      expect(src.rows[0]).toEqual({ stale_after_minutes: 60, down_after_minutes: 240 });
      // İkinci kurulum aynı kaynağı kullanır.
      const again = await api(A).post('/pos-hub/agents/setup').send({ businessId: A.businessId, branchId: A.branchId, adapter: 'ornek', name: 'Yedek bilgisayar' }).expect(201);
      expect(again.body).toMatchObject({ sourceId: agentSourceId, sourceCreated: false });
      // Klasör adaptöründe yol, CSV'de eşleme kaynağı gerekir.
      await api(A).post('/pos-hub/agents/setup').send({ businessId: A.businessId, branchId: A.branchId, adapter: 'klasor' }).expect(400);
      await api(A).post('/pos-hub/agents/setup').send({ businessId: A.businessId, branchId: A.branchId, adapter: 'klasor', folder: 'C:\\Kasa', format: 'csv' }).expect(400);
      const audit = await db.query("SELECT count(*)::int AS n FROM audit_logs WHERE account_id = $1 AND action = 'pos.agent_setup'", [A.accountId]);
      expect(audit.rows[0].n).toBe(2);
    });

    it('kalp atışı ajanı kaydeder; liste durumunu gösterir', async () => {
      const hb = { instanceId: 'kasa-pc-0001', name: 'Kasa bilgisayarı', version: '1.0.0', hostname: 'KASA-PC', platform: 'win32', adapter: 'ornek', queueLength: 3 };
      const res = await http().post('/integrations/sales/heartbeat').set('Authorization', `Bearer ${agentKey}`).send(hb).expect(200);
      expect(res.body).toMatchObject({ agentId: expect.any(String), paused: false, heartbeatSeconds: 60 });
      await http().post('/integrations/sales/heartbeat').set('Authorization', `Bearer ${agentKey}`).send(hb).expect(200);
      const list = await api(A).get('/pos-hub/agents').expect(200);
      expect(list.body).toHaveLength(1);
      expect(list.body[0]).toMatchObject({ name: 'Kasa bilgisayarı', hostname: 'KASA-PC', status: 'OK', queueLength: 3, sourceId: agentSourceId, keyRevoked: false });
      // Sık kalp atışı günlüğü doldurmaz.
      const hbs = await db.query("SELECT count(*)::int AS n FROM sales_source_events WHERE source_id = $1 AND kind = 'HEARTBEAT'", [agentSourceId]);
      expect(hbs.rows[0].n).toBe(1);
      // Hatalı kalp atışı reddedilir.
      await http().post('/integrations/sales/heartbeat').set('Authorization', `Bearer ${agentKey}`).send({ instanceId: 'x' }).expect(400);
    });

    it('ajan susunca bir kez "koptu" bildirimi gider; kalp atışı gelince yeniden kurulur', async () => {
      await db.query("UPDATE pos_agents SET last_heartbeat_at = (now() AT TIME ZONE 'UTC') - interval '45 minutes' WHERE source_id = $1", [agentSourceId]);
      const list = await api(A).get('/pos-hub/agents').expect(200);
      expect(list.body[0].status).toBe('DOWN');
      const r1 = await sync.checkAccount(A.accountId);
      expect(r1.agentsDown).toBe(1);
      const r2 = await sync.checkAccount(A.accountId);
      expect(r2.agentsDown).toBe(0);
      const down = await notes('SALES_AGENT_DOWN');
      expect(down).toHaveLength(1);
      expect(down[0].link).toContain('sekme=ajan');
      await http().post('/integrations/sales/heartbeat').set('Authorization', `Bearer ${agentKey}`).send({ instanceId: 'kasa-pc-0001' }).expect(200);
      const row = await db.query('SELECT down_notified_at FROM pos_agents WHERE source_id = $1', [agentSourceId]);
      expect(row.rows[0].down_notified_at).toBeNull();
    });

    it('eşlemesi olmayan kaynağa tablo gönderimi kodlu reddedilir; eşlemeli kaynakta satış yazılır', async () => {
      const bad = await http()
        .post('/integrations/sales/rows')
        .set('Authorization', `Bearer ${agentKey}`)
        .send({ fileName: 'satis.csv', rows: [['Fiş No', 'Tutar'], ['1', '10']] })
        .expect(400);
      expect(bad.body.code).toBe('MAPPING_MISSING');

      // Dosya kaynağının eşlemesi ajana kopyalanır.
      const file = await api(A).post('/sales-sources').send({ businessId: A.businessId, name: 'Dışa aktarım', kind: 'FILE', branchId: A.branchId }).expect(201);
      const mapping = { rowMode: 'RECEIPT', dateOrder: 'DMY', decimalSeparator: ',', columns: { externalId: 'Fiş No', date: 'Tarih', total: 'Tutar', payment: 'Ödeme' } };
      await api(A).patch(`/sales-sources/${file.body.id}`).send({ mapping }).expect(200);
      const setup = await api(A)
        .post('/pos-hub/agents/setup')
        .send({ businessId: A.businessId, branchId: A.branchId, adapter: 'klasor', folder: 'C:\\Kasa\\Disa', format: 'csv', mappingFromSourceId: file.body.id })
        .expect(201);
      expect(setup.body.config.klasor).toMatchObject({ bicim: 'csv', yol: 'C:\\Kasa\\Disa' });
      const d = new Date(Date.now() - 86_400_000);
      const day = `${String(d.getUTCDate()).padStart(2, '0')}.${String(d.getUTCMonth() + 1).padStart(2, '0')}.${d.getUTCFullYear()}`;
      const rows = [
        ['Fiş No', 'Tarih', 'Tutar', 'Ödeme'],
        ['K1', `${day} 12:00`, '45,50', 'Nakit'],
        ['K2', `${day} 12:10`, '30,00', 'Kredi Kartı'],
      ];
      const dry = await http().post('/integrations/sales/rows?dryRun=1').set('Authorization', `Bearer ${setup.body.config.anahtar}`).send({ fileName: 'satis.csv', rows }).expect(200);
      expect(dry.body).toMatchObject({ dryRun: true, created: 2 });
      const ok = await http().post('/integrations/sales/rows').set('Authorization', `Bearer ${setup.body.config.anahtar}`).send({ fileName: 'satis.csv', rows }).expect(200);
      expect(ok.body).toMatchObject({ created: 2 });
      const ev = (await api(A).get(`/pos-hub/events?sourceId=${agentSourceId}&kind=ROWS`).expect(200)).body;
      expect(ev.items.map((i: any) => i.outcome)).toEqual(['ACCEPTED', 'DRY_RUN', 'REJECTED']);
    });

    it('ajan paketi indirilir; anahtar ve test dosyası içermez', async () => {
      const res = await api(A)
        .get('/pos-hub/agents/package')
        .buffer(true)
        .parse((r, cb) => {
          const chunks: Buffer[] = [];
          r.on('data', (c: Buffer) => chunks.push(c));
          r.on('end', () => cb(null, Buffer.concat(chunks)));
        })
        .expect(200);
      expect(res.headers['content-type']).toContain('application/zip');
      const files = readZip(res.body as Buffer);
      const names = files.map((f) => f.name);
      expect(names).toEqual(expect.arrayContaining(['kasa-ajani/package.json', 'kasa-ajani/bin/kasa-ajani.js', 'kasa-ajani/windows/kur.cmd']));
      expect(names.some((x) => x.includes('/test/'))).toBe(false);
      expect(files.some((f) => f.data.toString('utf8').includes('ikp_') && !f.name.endsWith('.md') && f.name.endsWith('.json'))).toBe(false);
    });

    it('ajan kaldırılır', async () => {
      const list = await api(A).get('/pos-hub/agents').expect(200);
      await api(A).delete(`/pos-hub/agents/${list.body[0].id}`).expect(200);
      expect((await api(A).get('/pos-hub/agents').expect(200)).body).toHaveLength(0);
    });
  });

  it('"koptu" eşiği "gecikti"den uzun olmalı; aşılınca bir kez bildirim gider', async () => {
    await api(A).patch(`/pos-hub/sources/${sourceId}`).send({ staleAfterMinutes: 60, downAfterMinutes: 30 }).expect(400);
    await api(A).patch(`/pos-hub/sources/${sourceId}`).send({ staleAfterMinutes: 60, downAfterMinutes: 120 }).expect(200);
    await db.query("UPDATE sales_sources SET last_data_at = (now() AT TIME ZONE 'UTC') - interval '3 hours' WHERE id = $1", [sourceId]);
    const r1 = await sync.checkAccount(A.accountId);
    expect(r1.down).toBe(1);
    await sync.checkAccount(A.accountId);
    const down = await notes('SALES_POS_DOWN');
    expect(down).toHaveLength(1);
    const ov = await api(A).get('/pos-hub').expect(200);
    expect(ov.body.sources.find((x: any) => x.id === sourceId)).toMatchObject({ down: true, downAfterMinutes: 120 });
    // Duraklatılmış kaynak için uyarı gitmez.
    await db.query('UPDATE sales_sources SET down_notified_at = NULL WHERE id = $1', [sourceId]);
    await api(A).post(`/pos-hub/sources/${sourceId}/pause`).send({}).expect(200);
    expect((await sync.checkAccount(A.accountId)).down).toBe(0);
    await api(A).post(`/pos-hub/sources/${sourceId}/resume`).expect(200);
  });

  it('başka hesap olayları, ajanları göremez; kaynağı duraklatamaz', async () => {
    const ev = await api(B, B).get(`/pos-hub/events?sourceId=${sourceId}`).expect(200);
    expect(ev.body.items).toEqual([]);
    expect((await api(B, B).get('/pos-hub/agents').expect(200)).body).toEqual([]);
    await api(B, B).post(`/pos-hub/sources/${sourceId}/pause`).send({}).expect(404);
    const rows = await db.query('SELECT count(*)::int AS n FROM sales_source_events WHERE account_id = $1', [B.accountId]);
    expect(rows.rows[0].n).toBe(0);
  });

  it('personel olay günlüğüne giremez', async () => {
    const roles = await api(A).get('/roles').expect(200);
    const role = roles.body.find((r: any) => r.name === 'Personel');
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('ajan'), roleId: role.id, units: [{ branchId: A.branchId }] }).expect(201);
    const acc = await http()
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: 'Personel Bir', password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    await api({ token: acc.body.accessToken }).get('/pos-hub/events').expect(403);
  });

  it('Market duraklatması ilk bağlantıdan itibaren yalnız bu şubenin ajanını durdurur, kuyruk yeniden açılır', async () => {
    const u = await signup(app, 'Ajan Market');
    const panel = api(u, u);
    for (const module of ['SALES', 'POS_HUB'])
      await panel.put('/modules/' + module).send({ enabled: true }).expect(200);
    const sibling = (await panel.post('/branches').send({ businessId: u.businessId, name: 'Diğer' }).expect(201)).body.id;
    const setup = async (branchId: string) => (await panel.post('/pos-hub/agents/setup')
      .send({ businessId: u.businessId, branchId, adapter: 'ornek' }).expect(201)).body;
    const local = await setup(u.branchId);
    const k = local.config.anahtar;
    const other = await setup(sibling);
    const ordinary = (await panel.post(`/sales-sources/${local.sourceId}/keys`)
      .send({ branchId: u.branchId, name: 'Diğer API' }).expect(201)).body.key;
    const path = '/modules/branches/' + u.branchId + '/market/installations/LOCAL_AGENT';
    const version = MARKET_INTEGRATIONS.find(i => i.key === 'LOCAL_AGENT')!.version;
    await panel.put(path).send({ action: 'install', version, revision: 0 }).expect(200);
    await panel.put(path).send({ action: 'pause', revision: 1 }).expect(200);
    const send = (sub: string, body: object) => http().post('/integrations/sales/' + sub).set('Authorization', 'Bearer ' + k).send(body);
    const pending = sale();
    const me = await http().get('/integrations/sales/me').set('Authorization', 'Bearer ' + k).expect(200);
    expect(me.body.source).toMatchObject({ paused: true, pauseReason: expect.stringContaining('Market') });
    expect((await push(k, { sales: [pending] }).expect(423)).body.code).toBe('SOURCE_PAUSED');
    await push(k, { sales: [pending] }, '?dryRun=1').expect(200);
    await send('rows', { fileName: 'satis.csv', rows: [['Fiş No', 'Tutar'], ['1','10']] }).expect(423);
    const hb = { instanceId: 'agent-pause-01', queueLength: 1 };
    expect((await send('heartbeat', hb).expect(200)).body.paused).toBe(true);
    await push(k, { sales: [pending] }).expect(423);
    expect((await db.query('SELECT count(*)::int AS n FROM sales WHERE source_id=$1', [local.sourceId])).rows[0].n).toBe(0);
    await push(ordinary, { sales: [sale()] }).expect(200);
    await push(other.config.anahtar, { sales: [sale()] }).expect(200);
    await panel.put(path).send({ action: 'resume', revision: 2 }).expect(200);
    expect((await send('heartbeat', hb).expect(200)).body.paused).toBe(false);
    expect((await push(k, { sales: [pending] }).expect(200)).body.created).toBe(1);
  });

  it('modül kapalıyken uçlar MODULE_DISABLED döner', async () => {
    await api(A).put('/modules/POS_HUB').send({ enabled: false }).expect(200);
    const res = await api(A).get('/pos-hub/events').expect(403);
    expect(res.body.code).toBe('MODULE_DISABLED');
    await api(A).get('/pos-hub/agents').expect(403);
    await api(A).put('/modules/POS_HUB').send({ enabled: true }).expect(200);
  });
});
