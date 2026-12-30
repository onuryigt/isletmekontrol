/**
 * Veri API'si (52. aşama): modül kilidi, anahtar oluşturma (bir kez
 * görünür), kapsam (okuma / yazma, şube), /v1 okuma uçları, sayfalama ve
 * tarih sınırı, satış yazma, istek kaydı ve günlük kullanım, ret nedenleri,
 * istek sınırı, iptal, süre, arşiv, yazma kayıtları, işlem geçmişi,
 * eski kayıtların silinmesi, yetki ve hesaplar arası ayrım.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { ApiAccessScheduler } from '../src/api-access/api-access.scheduler';
import { API_RATE_LIMITER, ApiUsageRecorder } from '../src/api-access/api-key.guard';
import type { RateLimiter } from '../src/common/rate-limit';
import { as, createTestApp, signup as baseSignup, setBusinessModel, SignedUp, testEnv, uniqueEmail } from './helpers';

// Şube ayarları tek işletmeli hesapta kapalı; bu testler çok şubeli hesapla çalışır.
const signup = async (...args: Parameters<typeof baseSignup>) => {
  const who = await baseSignup(...args);
  await setBusinessModel(who.accountId, 'MULTI_BRANCH');
  return who;
};

const DAY = 86_400_000;
const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

describe("veri API'si", () => {
  let app: INestApplication;
  let db: Client;
  let recorder: ApiUsageRecorder;
  let A: SignedUp;
  let B: SignedUp;
  let kadikoyId: string;
  let readKey: string;
  let readKeyId: string;
  let writeKey: string;
  let writeKeyId: string;
  let salesKey: string;
  let staff: { token: string; membershipId: string };
  let mgr: { token: string; membershipId: string };

  const api = (p: { token: string }, account = A) => as(app, p.token, account.accountId);
  const v1 = (key: string | null, method: 'get' | 'post', path: string) => {
    const r = request(app.getHttpServer())[method](`/v1${path}`);
    return key ? r.set('Authorization', `Bearer ${key}`) : r;
  };
  const flush = () => recorder.flush();

  async function invite(roleName: string, name: string) {
    const roles = await api(A).get('/roles').expect(200);
    const role = roles.body.find((r: any) => r.name === roleName);
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('api'), roleId: role.id, units: [{ branchId: A.branchId }] }).expect(201);
    const acc = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: name, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    return { token: acc.body.accessToken, membershipId: acc.body.membershipId };
  }

  beforeAll(async () => {
    app = await createTestApp();
    recorder = app.get(ApiUsageRecorder);
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'API Kafe');
    B = await signup(app, 'Başka API');
    kadikoyId = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Kadıköy' }).expect(201)).body.id;
    staff = await invite('Personel', 'Ayşe Personel');
    mgr = await invite('Şube Müdürü', 'Müdür Merkez');
    await db.query("UPDATE users SET phone = '05320000001' WHERE id = (SELECT user_id FROM memberships WHERE id = $1)", [staff.membershipId]);
  });
  afterAll(async () => {
    await db.end();
    await app.close();
  });

  it('modül varsayılan kapalı: yönetim uçları MODULE_DISABLED döner', async () => {
    const res = await api(A).get('/api-access/keys').expect(403);
    expect(res.body.code).toBe('MODULE_DISABLED');
    await api(A).put('/modules/API_ACCESS').send({ enabled: true }).expect(200);
    await api(A).get('/api-access/keys').expect(200);
  });

  it('anahtar oluşturulur; anahtarın kendisi yalnızca bir kez görünür', async () => {
    const r1 = await api(A).post('/api-access/keys').send({ name: 'Muhasebe', note: 'Aylık rapor', scope: 'READ' }).expect(201);
    expect(r1.body.key).toMatch(/^ika_/);
    readKey = r1.body.key;
    readKeyId = r1.body.id;
    const r2 = await api(A).post('/api-access/keys').send({ name: 'Sipariş sistemi', scope: 'READ_WRITE', branchIds: [A.branchId] }).expect(201);
    writeKey = r2.body.key;
    // API anahtarı kişi oturumu gibi yenilenmez.
    const refused = await request(app.getHttpServer()).post('/auth/session/renew').set('Authorization', `Bearer ${writeKey}`).expect(401);
    expect(refused.body.code).toBeUndefined();
    writeKeyId = r2.body.id;
    await api(A).post('/api-access/keys').send({ name: 'Eski', scope: 'READ', expiresAt: new Date(Date.now() - DAY).toISOString() }).expect(400);
    await api(A).post('/api-access/keys').send({ name: 'Yanlış', scope: 'READ', branchIds: [B.branchId] }).expect(400);

    const list = await api(A).get('/api-access/keys').expect(200);
    expect(JSON.stringify(list.body)).not.toContain(readKey);
    expect(JSON.stringify(list.body)).not.toContain('keyHash');
    expect(list.body.keys.find((k: any) => k.id === readKeyId)).toMatchObject({ name: 'Muhasebe', note: 'Aylık rapor', scope: 'READ', allBranches: true, status: 'ACTIVE', createdByName: expect.any(String) });
    expect(list.body.keys.find((k: any) => k.id === writeKeyId)).toMatchObject({ allBranches: false, branches: [{ id: A.branchId, name: expect.any(String) }] });
    expect(list.body.limits).toMatchObject({ perMinute: 120, retentionDays: 90 });
    const db0 = await db.query('SELECT key_hash FROM api_keys WHERE id = $1', [readKeyId]);
    expect(db0.rows[0].key_hash).not.toContain(readKey);
  });

  it('kasa (satış gönderme) anahtarları API sayfasında salt okunur listelenir', async () => {
    await api(A).put('/modules/SALES').send({ enabled: true }).expect(200);
    const src = await api(A).post('/sales-sources').send({ businessId: A.businessId, name: 'Kasa', kind: 'API' }).expect(201);
    salesKey = (await api(A).post(`/sales-sources/${src.body.id}/keys`).send({ branchId: A.branchId, name: 'Kasa 1' }).expect(201)).body.key;
    const list = await api(A).get('/api-access/keys').expect(200);
    expect(list.body.salesKeys).toEqual([expect.objectContaining({ name: 'Kasa 1', scope: 'SALES_PUSH', status: 'ACTIVE', source: expect.objectContaining({ name: 'Kasa' }) })]);
  });

  it('anahtarsız ya da bilinmeyen anahtarla 401', async () => {
    expect((await v1(null, 'get', '/me').expect(401)).body.code).toBe('KEY_INVALID');
    expect((await v1('ika_bilinmeyen', 'get', '/me').expect(401)).body.code).toBe('KEY_INVALID');
    // Oturum jetonu /v1 için geçmez.
    await request(app.getHttpServer()).get('/v1/me').set('Authorization', `Bearer ${A.token}`).expect(401);
  });

  it('okuma uçları: şubeler, personel (hassas alan yok), vardiya, giriş-çıkış', async () => {
    const me = await v1(readKey, 'get', '/me').expect(200);
    expect(me.body).toMatchObject({ key: { scope: 'READ', allBranches: true }, modules: { SALES: true, STOCK: false } });

    const br = await v1(readKey, 'get', '/branches').expect(200);
    expect(br.body.items.map((b: any) => b.id).sort()).toEqual([A.branchId, kadikoyId].sort());
    const scoped = await v1(writeKey, 'get', '/branches').expect(200);
    expect(scoped.body.items.map((b: any) => b.id)).toEqual([A.branchId]);

    const st = await v1(readKey, 'get', '/staff').expect(200);
    const ayse = st.body.items.find((m: any) => m.id === staff.membershipId);
    expect(ayse).toMatchObject({ fullName: 'Ayşe Personel', role: 'Personel', status: 'ACTIVE' });
    const text = JSON.stringify(st.body);
    expect(text).not.toMatch(/@ornek\.test/);
    expect(text).not.toContain('05320000001');

    const start = Date.now() - 2 * DAY;
    await db.query(
      `INSERT INTO shifts (id, account_id, branch_id, membership_id, starts_at, ends_at, created_by_id, updated_at)
       VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6, now()), (gen_random_uuid(), $1, $7, $3, $4, $5, $6, now())`,
      [A.accountId, A.branchId, staff.membershipId, new Date(start), new Date(start + 8 * 3_600_000), A.userId, kadikoyId],
    );
    await db.query(
      `INSERT INTO attendance_records (id, account_id, branch_id, membership_id, clock_in_at, clock_out_at, clock_in_lat, clock_in_lng, updated_at)
       VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, 41.0, 29.0, now())`,
      [A.accountId, A.branchId, staff.membershipId, new Date(start), new Date(start + 7 * 3_600_000)],
    );
    const q = `?from=${isoDay(Date.now() - 7 * DAY)}&to=${isoDay(Date.now())}`;
    const sh = await v1(readKey, 'get', `/shifts${q}`).expect(200);
    expect(sh.body.items).toHaveLength(2);
    const shScoped = await v1(writeKey, 'get', `/shifts${q}`).expect(200);
    expect(shScoped.body.items).toHaveLength(1);
    const at = await v1(readKey, 'get', `/attendance${q}`).expect(200);
    expect(at.body.items).toHaveLength(1);
    expect(at.body.items[0]).not.toHaveProperty('clockInLat');

    // Sayfalama.
    const p1 = await v1(readKey, 'get', `/shifts${q}&limit=1`).expect(200);
    expect(p1.body.items).toHaveLength(1);
    expect(p1.body.nextCursor).toBeTruthy();
    const p2 = await v1(readKey, 'get', `/shifts${q}&limit=1&cursor=${p1.body.nextCursor}`).expect(200);
    expect(p2.body.items).toHaveLength(1);
    expect(p2.body.items[0].id).not.toBe(p1.body.items[0].id);
    expect(p2.body.nextCursor).toBeNull();
  });

  it('tarih zorunlu ve en çok 93 gün; kapsam dışı şube 403', async () => {
    await v1(readKey, 'get', '/shifts').expect(400);
    const long = await v1(readKey, 'get', `/shifts?from=2026-01-01&to=2026-06-30`).expect(400);
    expect(long.body).toMatchObject({ code: 'BAD_RANGE' });
    expect(long.body.message).toMatch(/93/);
    await v1(readKey, 'get', '/branches?limit=500').expect(400);
    const out = await v1(writeKey, 'get', `/shifts?from=2026-01-01&to=2026-01-02&branchId=${kadikoyId}`).expect(403);
    expect(out.body.code).toBe('BRANCH_SCOPE');
  });

  it('satış ve stok uçları ilgili modül kapalıyken MODULE_DISABLED döner', async () => {
    const stock = await v1(readKey, 'get', '/stock/levels').expect(403);
    expect(stock.body).toMatchObject({ code: 'MODULE_DISABLED', module: 'STOCK' });
    await api(A).put('/modules/STOCK').send({ enabled: true }).expect(200);
    await v1(readKey, 'get', '/stock/levels').expect(200);
    // Kritik seviye şube eşiğiyle döner (kart eşiği ayrıca verilir).
    const units = (await api(A).get('/stock/units').expect(200)).body.items;
    const kg = units.find((u: any) => u.abbreviation === 'kg').id;
    const cat = (await api(A).post('/stock/categories').send({ businessId: A.businessId, name: 'Dış uç' }).expect(201)).body.id;
    const p = (await api(A).post('/stock/products').send({ businessId: A.businessId, categoryId: cat, name: 'Kritik un', unitId: kg, criticalLevel: 5 }).expect(201)).body.id;
    const wh = (await api(A).get('/stock/warehouses').expect(200)).body.items.find((w: any) => w.branchId === A.branchId && w.isSales).id;
    await api(A).post('/stock/entries').send({ warehouseId: wh, lines: [{ productId: p, quantity: 3, unitId: kg, unitPrice: 1_000 }] }).expect(201);
    const card = (await v1(readKey, 'get', '/stock/levels').expect(200)).body.items.find((r: any) => r.product?.id === p || r.productId === p);
    expect(card).toMatchObject({ criticalLevel: '5', criticalLevelSource: 'CARD', cardCriticalLevel: '5' });
    await api(A).put(`/stock/products/${p}/branch-levels`).send({ levels: [{ branchId: A.branchId, criticalLevel: 2 }] }).expect(200);
    const branch = (await v1(readKey, 'get', '/stock/levels').expect(200)).body.items.find((r: any) => r.product?.id === p || r.productId === p);
    expect(branch).toMatchObject({ criticalLevel: '2', criticalLevelSource: 'BRANCH', cardCriticalLevel: '5' });
  });

  it('satış özeti ve fişler kasadan gelen veriyi döner', async () => {
    const soldAt = new Date(Date.now() - 3_600_000).toISOString();
    await request(app.getHttpServer())
      .post('/integrations/sales')
      .set('Authorization', `Bearer ${salesKey}`)
      .send({ sales: [{ externalId: 'k1', soldAt, total: 150, items: [{ name: 'Latte', quantity: 1, unitPrice: 150 }], payments: [{ method: 'Nakit', amount: 150 }] }] })
      .expect(200);
    const q = `?from=${isoDay(Date.now() - 2 * DAY)}&to=${isoDay(Date.now() + DAY)}`;
    const sum = await v1(readKey, 'get', `/sales/summary${q}`).expect(200);
    expect(sum.body.items).toEqual([expect.objectContaining({ branchId: A.branchId, receipts: 1, grossTotal: 150, netTotal: 150 })]);
    const rc = await v1(readKey, 'get', `/sales/receipts${q}`).expect(200);
    expect(rc.body.items[0]).toMatchObject({ externalId: 'k1', total: 150, items: [{ name: 'Latte', quantity: 1 }], payments: [{ amount: 150 }] });
  });

  describe('yazma', () => {
    const body = (id: string) => ({ sales: [{ externalId: id, soldAt: new Date(Date.now() - 1_800_000).toISOString(), total: 80, payments: [{ method: 'Kart', amount: 80 }] }] });

    it('okuma anahtarıyla yazılamaz; yazma anahtarı yalnızca kapsamındaki şubeye yazar', async () => {
      expect((await v1(readKey, 'post', `/sales?branchId=${A.branchId}`).send(body('w0')).expect(403)).body.code).toBe('SCOPE');
      expect((await v1(writeKey, 'post', `/sales?branchId=${kadikoyId}`).send(body('w0')).expect(403)).body.code).toBe('BRANCH_SCOPE');
      expect((await v1(writeKey, 'post', '/sales').send(body('w0')).expect(400)).body.code).toBe('VALIDATION');
    });

    it('kuru deneme yazmaz; gerçek yazım "Veri API\'si" kaynağına düşer, olay günlüğüne ve işlem geçmişine girer', async () => {
      const dry = await v1(writeKey, 'post', `/sales?branchId=${A.branchId}&dryRun=1`).send(body('w1')).expect(200);
      expect(dry.body).toMatchObject({ dryRun: true, created: 1 });
      expect((await db.query("SELECT count(*)::int AS n FROM sales WHERE external_id = 'w1'")).rows[0].n).toBe(0);
      const ok = await v1(writeKey, 'post', `/sales?branchId=${A.branchId}`).send(body('w1')).expect(200);
      expect(ok.body).toMatchObject({ received: 1, created: 1 });
      const src = await db.query('SELECT name, kind FROM sales_sources WHERE id = $1', [ok.body.sourceId]);
      expect(src.rows[0]).toEqual({ name: "Veri API'si", kind: 'API' });
      // Hatalı gövde reddedilir ve kaynağın günlüğüne düşer.
      await v1(writeKey, 'post', `/sales?branchId=${A.branchId}`).send({ sales: [{ externalId: 'x' }] }).expect(400);
      const ev = await db.query("SELECT outcome::text, error_code FROM sales_source_events WHERE source_id = $1 AND kind = 'API_WRITE' ORDER BY created_at", [ok.body.sourceId]);
      expect(ev.rows.map((r) => r.outcome)).toEqual(['ACCEPTED', 'REJECTED']);
      const audit = await db.query("SELECT meta FROM audit_logs WHERE account_id = $1 AND action = 'api.write' AND entity_id = $2", [A.accountId, writeKeyId]);
      expect(audit.rows).toHaveLength(1);
      expect(audit.rows[0].meta).toMatchObject({ via: 'API', kind: 'API_WRITE', created: 1 });
    });

    it('yazma kayıtları kasa anahtarı ve veri API\'si yazımlarını araç, onaylayan ve hedefle listeler', async () => {
      const w = await api(A).get('/api-access/writes').expect(200);
      const kinds = w.body.items.map((i: any) => i.kind).sort();
      expect(kinds).toEqual(['API_WRITE', 'PUSH']);
      const apiRow = w.body.items.find((i: any) => i.kind === 'API_WRITE');
      expect(apiRow).toMatchObject({ tool: { name: 'Sipariş sistemi', type: 'DATA_API' }, rows: 1, created: 1, branchId: A.branchId, approvedByName: expect.any(String), via: 'API' });
      const pushRow = w.body.items.find((i: any) => i.kind === 'PUSH');
      expect(pushRow).toMatchObject({ tool: { name: 'Kasa 1', type: 'SALES_PUSH' }, sourceName: 'Kasa' });
      // Süzgeçler.
      expect((await api(A).get(`/api-access/writes?keyId=${writeKeyId}`).expect(200)).body.items).toHaveLength(1);
      expect((await api(A).get(`/api-access/writes?approvedById=${A.userId}`).expect(200)).body.items).toHaveLength(2);
      expect((await api(A).get('/api-access/writes?kind=PUSH').expect(200)).body.items).toHaveLength(1);
      expect(w.body.filters.tools.length).toBeGreaterThanOrEqual(3);
    });
  });

  it('şube kısıtlaması mevcut genel ve tek şubeli anahtarların erişimini daraltır', async () => {
    const path = '/modules/branches/' + A.branchId + '/policy';
    await api(A).put(path).send({revision:0,blocked:['API_ACCESS']}).expect(200);
    try {
      expect((await v1(readKey,'get','/branches').expect(200)).body.items.map((b:any)=>b.id)).toEqual([kadikoyId]);
      expect((await v1(writeKey,'get','/branches').expect(200)).body.items).toEqual([]);
      await v1(readKey,'get','/staff?branchId='+A.branchId.toUpperCase()).expect(403);
      await v1(writeKey,'post','/sales?branchId='+A.branchId).send({sales:[]}).expect(403);
    } finally {
      await api(A).put(path).send({revision:1,blocked:[]}).expect(200);
    }
  });

  it('her istek kaydedilir: günlük kullanım, ret nedenleri ve istek kaydı', async () => {
    await flush();
    const usage = await api(A).get('/api-access/usage?days=7').expect(200);
    expect(usage.body.series).toHaveLength(7);
    expect(usage.body.totals.requests).toBeGreaterThanOrEqual(15);
    expect(usage.body.totals.rejected).toBeGreaterThanOrEqual(5);
    expect(usage.body.totals.writes).toBe(2);
    const codes = usage.body.reasons.map((r: any) => r.code);
    expect(codes).toEqual(expect.arrayContaining(['SCOPE', 'BRANCH_SCOPE', 'BAD_RANGE', 'MODULE_DISABLED', 'VALIDATION']));
    expect(usage.body.reasons.find((r: any) => r.code === 'SCOPE').label).toBe('Anahtarın yetkisi yetmiyor');
    expect(usage.body.byKey.map((k: any) => k.keyId).sort()).toEqual([readKeyId, writeKeyId].sort());
    const month = await api(A).get(`/api-access/usage?days=30&keyId=${readKeyId}`).expect(200);
    expect(month.body.series).toHaveLength(30);

    const rejected = await api(A).get('/api-access/requests?result=rejected').expect(200);
    expect(rejected.body.items.every((r: any) => r.status >= 400 && r.reason)).toBe(true);
    const row = rejected.body.items.find((r: any) => r.reason === 'SCOPE');
    expect(row).toMatchObject({ method: 'POST', path: '/v1/sales', status: 403, keyName: 'Muhasebe' });
    // Gövde ve sorgu saklanmaz.
    const raw = await db.query('SELECT to_jsonb(r) AS row FROM api_request_logs r WHERE account_id = $1', [A.accountId]);
    expect(JSON.stringify(raw.rows)).not.toContain('externalId');
    expect(JSON.stringify(raw.rows)).not.toContain('branchId=');
    const ok = await api(A).get(`/api-access/requests?result=ok&keyId=${readKeyId}&limit=2`).expect(200);
    expect(ok.body.items).toHaveLength(2);
    expect(ok.body.nextCursor).toBeTruthy();
    const list = await api(A).get('/api-access/keys').expect(200);
    expect(list.body.keys.find((k: any) => k.id === readKeyId).lastUsedAt).toBeTruthy();
  });

  it('dakikalık istek sınırı aşılınca 429 RATE_LIMIT', async () => {
    const limiter = app.get<RateLimiter>(API_RATE_LIMITER);
    for (let i = 0; i < 120; i++) limiter.hit(`api-key:${writeKeyId}`, 120, 60_000);
    const res = await v1(writeKey, 'get', '/me').expect(429);
    expect(res.body.code).toBe('RATE_LIMIT');
    expect(res.headers['retry-after']).toBeDefined();
    await flush();
    const r = await db.query("SELECT count(*)::int AS n FROM api_request_logs WHERE key_id = $1 AND reason = 'RATE_LIMIT'", [writeKeyId]);
    expect(r.rows[0].n).toBe(1);
  });

  it('anahtarın günlük tavanı dolunca 429 DAILY_LIMIT; tavan kaldırılınca açılır, değişiklik denetim kaydına düşer', async () => {
    const k = await api(A).post('/api-access/keys').send({ name: 'Tavanlı', scope: 'READ', dailyLimit: 2 }).expect(201);
    await api(A).post('/api-access/keys').send({ name: 'Bozuk', scope: 'READ', dailyLimit: 0 }).expect(400);
    await v1(k.body.key, 'get', '/me').expect(200);
    await flush();
    await v1(k.body.key, 'get', '/me').expect(200);
    await flush();
    const res = await v1(k.body.key, 'get', '/me').expect(429);
    expect(res.body.code).toBe('DAILY_LIMIT');
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
    await flush();
    // Ret tavanı tüketmez: sayaçta 2 kabul, 1 ret.
    const listed = (await api(A).get('/api-access/keys').expect(200)).body.keys.find((x: any) => x.id === k.body.id);
    expect(listed).toMatchObject({ dailyLimit: 2, today: { requests: 3, rejected: 1 } });
    await api(A).patch(`/api-access/keys/${k.body.id}`).send({ dailyLimit: null }).expect(200);
    await v1(k.body.key, 'get', '/me').expect(200);
    await api(A).patch(`/api-access/keys/${k.body.id}`).send({ dailyLimit: 10 }).expect(200);
    const log = await db.query("SELECT meta FROM audit_logs WHERE entity_id = $1 AND action = 'api.key_updated' ORDER BY created_at DESC LIMIT 1", [k.body.id]);
    expect(log.rows[0].meta.dailyLimit).toEqual({ from: null, to: 10 });
    // Sonraki testlerin anahtar sayımlarını bozmasın.
    await db.query('DELETE FROM api_keys WHERE id = $1', [k.body.id]);
  });

  it('izleme kipi: kapalı okuma grubu ve dolan tavan engellenmez, kayda düşer; yazma, açık izin isteyen veri ve şube yine kapalıdır', async () => {
    const list = (await api(A).get('/api-access/keys').expect(200)).body;
    expect(list.acceptsMonitoring).toBe(true);
    const base = { name: 'İzlenen', scope: 'READ_WRITE', dataGroups: ['STOCK'], branchIds: [A.branchId], dailyLimit: 1 };
    for (const monitorDays of [0, 31, 1.5]) await api(A).post('/api-access/keys').send({ ...base, monitorDays }).expect(400);
    const k = (await api(A).post('/api-access/keys').send({ ...base, monitorDays: 7 }).expect(201)).body;
    const row = async () => (await api(A).get('/api-access/keys').expect(200)).body.keys.find((x: any) => x.id === k.id);
    const until = new Date((await row()).monitorUntil).getTime();
    expect(Math.abs(until - Date.now() - 7 * DAY)).toBeLessThan(60_000);

    await v1(k.key, 'get', '/staff').expect(200);
    await flush();
    await v1(k.key, 'get', '/branches').expect(200);
    expect((await v1(k.key, 'get', '/catalog/items?branchId=' + A.branchId).expect(403)).body.code).toBe('SCOPE');
    expect((await v1(k.key, 'post', `/sales?branchId=${A.branchId}`).send({ rows: [] }).expect(429)).body.code).toBe('DAILY_LIMIT');
    expect((await v1(k.key, 'get', `/staff?branchId=${kadikoyId}`).expect(403)).body.code).toBe('BRANCH_SCOPE');
    await flush();

    const watched = (await api(A).get('/api-access/requests').query({ keyId: k.id, result: 'watched' }).expect(200)).body.items;
    expect(watched.map((r: any) => [r.path, r.status, r.ok, r.reason, r.watched]).sort()).toEqual([['/v1/branches', 200, true, 'DAILY_LIMIT', true], ['/v1/staff', 200, true, 'SCOPE', true]]);
    expect(watched[0].reasonLabel).not.toBe('');
    const usage = (await api(A).get('/api-access/usage').query({ keyId: k.id }).expect(200)).body;
    expect(usage.watched.map((r: any) => [r.code, r.count]).sort()).toEqual([['DAILY_LIMIT', 1], ['SCOPE', 1]]);
    expect(usage.reasons.map((r: any) => [r.code, r.count]).sort()).toEqual([['BRANCH_SCOPE', 1], ['DAILY_LIMIT', 1], ['SCOPE', 1]]);

    // Yenilenen anahtar kipi taşır; kapatılınca aynı istek hemen engellenir, kendi süresi dolunca da.
    const next = (await api(A).post(`/api-access/keys/${k.id}/rotate`).send({}).expect(201)).body;
    await v1(next.key, 'get', '/staff').expect(200);
    await api(A).patch(`/api-access/keys/${next.id}`).send({ dailyLimit: null }).expect(200);
    expect((await v1(next.key, 'post', `/sales?branchId=${A.branchId}`).send({ rows: [] }).expect(403)).body.code).toBe('SCOPE');
    await api(A).patch(`/api-access/keys/${k.id}`).send({ monitorDays: null, dailyLimit: null }).expect(200);
    expect((await row()).monitorUntil).toBeNull();
    expect((await v1(k.key, 'get', '/staff').expect(403)).body.code).toBe('SCOPE');
    await db.query("UPDATE api_keys SET monitor_until = now() - interval '1 second' WHERE id = $1", [next.id]);
    await v1(next.key, 'get', '/staff').expect(403);
    await api(B).patch(`/api-access/keys/${k.id}`).send({ monitorDays: 3 }).expect((r) => expect(r.status).toBeGreaterThanOrEqual(403));
    const logs = await db.query("SELECT action, meta FROM audit_logs WHERE entity_id = $1 ORDER BY created_at", [k.id]);
    await flush();
    for (const id of [k.id, next.id]) await db.query('DELETE FROM api_keys WHERE id = $1', [id]);
    expect(logs.rows.find((l) => l.action === 'api.key_created')?.meta.monitorUntil).toBe(new Date(until).toISOString());
    expect(logs.rows.find((l) => l.action === 'api.key_updated')?.meta.monitorUntil).toEqual({ from: new Date(until).toISOString(), to: null });
  });

  it('süresi dolan ve iptal edilen anahtar reddedilir; iptal edilenler arşivlenir ve geri alınır', async () => {
    const exp = await api(A).post('/api-access/keys').send({ name: 'Geçici', scope: 'READ' }).expect(201);
    await db.query("UPDATE api_keys SET expires_at = now() - interval '1 minute' WHERE id = $1", [exp.body.id]);
    expect((await v1(exp.body.key, 'get', '/me').expect(401)).body.code).toBe('KEY_EXPIRED');

    await api(A).post(`/api-access/keys/${readKeyId}/revoke`).expect(200);
    expect((await v1(readKey, 'get', '/me').expect(401)).body.code).toBe('KEY_REVOKED');
    await api(A).patch(`/api-access/keys/${readKeyId}`).send({ name: 'Muhasebe (eski)' }).expect(200);

    const before = await api(A).get('/api-access/keys').expect(200);
    expect(before.body.archivable).toBe(2);
    const arch = await api(A).post('/api-access/keys/archive-revoked').expect(200);
    expect(arch.body.archived).toBe(2);
    const visible = await api(A).get('/api-access/keys').expect(200);
    expect(visible.body.keys.map((k: any) => k.id)).toEqual([writeKeyId]);
    const all = await api(A).get('/api-access/keys?archived=1').expect(200);
    expect(all.body.keys).toHaveLength(3);
    await api(A).post(`/api-access/keys/${readKeyId}/restore`).expect(200);
    expect((await api(A).get('/api-access/keys').expect(200)).body.keys).toHaveLength(2);
    // Geri alınan anahtar iptal kalır.
    await v1(readKey, 'get', '/me').expect(401);

    const actions = await db.query("SELECT action FROM audit_logs WHERE account_id = $1 AND action LIKE 'api.key%' ORDER BY created_at", [A.accountId]);
    expect(actions.rows.map((r) => r.action)).toEqual(
      expect.arrayContaining(['api.key_created', 'api.key_revoked', 'api.key_updated', 'api.keys_archived', 'api.key_restored']),
    );
    await flush();
  });

  it('modül kapatılınca anahtar da reddedilir', async () => {
    await api(A).put('/modules/API_ACCESS').send({ enabled: false }).expect(200);
    expect((await v1(writeKey, 'get', '/branches').expect(403)).body.code).toBe('MODULE_DISABLED');
    await api(A).put('/modules/API_ACCESS').send({ enabled: true }).expect(200);
    await flush();
  });

  it('yalnızca API_MANAGE yetkisi olan yönetir: şube müdürü ve personel giremez', async () => {
    await api(mgr).get('/api-access/keys').expect(403);
    await api(staff).post('/api-access/keys').send({ name: 'x', scope: 'READ' }).expect(403);
  });

  it('başka hesap anahtarları, kullanımı ve verisi görünmez; anahtarı da başka hesabı göremez', async () => {
    await api(B, B).put('/modules/API_ACCESS').send({ enabled: true }).expect(200);
    const bl = await api(B, B).get('/api-access/keys').expect(200);
    expect(bl.body.keys).toEqual([]);
    expect(bl.body.salesKeys).toEqual([]);
    await api(B, B).post(`/api-access/keys/${writeKeyId}/revoke`).expect(404);
    expect((await api(B, B).get('/api-access/requests').expect(200)).body.items).toEqual([]);
    expect((await api(B, B).get('/api-access/writes').expect(200)).body.items).toEqual([]);
    const bk = (await api(B, B).post('/api-access/keys').send({ name: 'B anahtarı', scope: 'READ_WRITE' }).expect(201)).body.key;
    const br = await v1(bk, 'get', '/branches').expect(200);
    expect(br.body.items.map((b: any) => b.id)).toEqual([B.branchId]);
    // A'nın şubesini kapsam olarak isteyemez; yazamaz.
    const st = await v1(bk, 'get', `/staff?branchId=${A.branchId}`).expect(200);
    expect(st.body.items).toEqual([]);
    await v1(bk, 'post', `/sales?branchId=${A.branchId}`).send({ sales: [{ externalId: 'b1', soldAt: new Date().toISOString(), total: 1 }] }).expect(404);
    await flush();
  });

  it('istek ve olay kayıtları 90 günden sonra silinir; günlük sayaç kalır', async () => {
    await db.query("UPDATE api_request_logs SET created_at = now() - interval '91 days' WHERE key_id = $1", [readKeyId]);
    const before = await db.query('SELECT count(*)::int AS n FROM api_usage_daily WHERE key_id = $1', [readKeyId]);
    const n = await app.get(ApiAccessScheduler).prune();
    expect(n).toBeGreaterThan(0);
    const left = await db.query('SELECT count(*)::int AS n FROM api_request_logs WHERE key_id = $1', [readKeyId]);
    expect(left.rows[0].n).toBe(0);
    const after = await db.query('SELECT count(*)::int AS n FROM api_usage_daily WHERE key_id = $1', [readKeyId]);
    expect(after.rows[0].n).toBe(before.rows[0].n);
  });

  it('hesap verisi dökümünde anahtarlar özet olmadan yer alır', async () => {
    const res = await api(A).get('/account/export').expect(200);
    expect(res.body.apiAccess.apiKeys.length).toBeGreaterThan(0);
    expect(JSON.stringify(res.body.apiAccess)).not.toContain('keyHash');
    expect(res.body.apiAccess.apiUsageDaily.length).toBeGreaterThan(0);
  });
});
