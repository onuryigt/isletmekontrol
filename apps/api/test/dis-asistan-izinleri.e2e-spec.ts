/**
 * Dış asistan bağlantısının izinleri ve kayıtları: veri grubunun açıkça seçilmesi,
 * araç başına yazma izni, ad değiştirme, ayrı bağlama izni, satır eşlemesi ve stok
 * kalemi önerisi, süzgeçli yazma ve çağrı kaydı.
 */
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';

interface Person {
  token: string;
  membershipId: string;
}
type Rpc = { isError: boolean; content: { text: string }[]; structuredContent: any };

const KLASIK = ['fatura_taslagi_yaz', 'tahsilat_taslagi_yaz', 'cari_kart_oner', 'cari_kart_guncelleme_oner', 'vardiya_taslagi_yaz'];
const DAY = 86_400_000;
const istDay = (offset: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul' }).format(new Date(Date.now() + offset * DAY));

describe('dış asistan bağlantısının izinleri ve kayıtları', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let B: SignedUp;
  let supplierId: string;
  let categoryId: string;
  let unitId: string;
  let flourId: string;

  const api = (p: { token: string }, account: SignedUp = A) => as(app, p.token, account.accountId);
  const rpc = (key: string, method: string, params?: object) => request(app.getHttpServer()).post('/mcp').set('Authorization', `Bearer ${key}`).send({ jsonrpc: '2.0', id: 1, method, ...(params ? { params } : {}) });
  const tools = async (key: string) => (await rpc(key, 'tools/list').expect(200)).body.result.tools as { name: string; inputSchema: any; annotations: { readOnlyHint: boolean } }[];
  const names = async (key: string) => (await tools(key)).map((t) => t.name);
  const call = async (key: string, name: string, args: object) => (await rpc(key, 'tools/call', { name, arguments: args }).expect(200)).body.result as Rpc;
  const connect = async (p: { token: string }, body: object, account = A) => {
    const r = (await api(p, account).post('/ai/connections').send(body).expect(201)).body;
    return { key: r.token as string, id: r.connection.id as string, view: r.connection };
  };
  const perms = (keys: string[], scope = 'BRANCH') => keys.map((permission) => ({ permission, scope }));

  async function member(name: string, permissions: object[], account = A, unit: object = { branchId: account.branchId }): Promise<Person & { roleId: string }> {
    const role = (await api(account, account).post('/roles').send({ name: `${name} rolü`, permissions }).expect(201)).body;
    const inv = await api(account, account).post('/invitations').send({ email: uniqueEmail('disasistan'), roleId: role.id, units: [unit] }).expect(201);
    const acc = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: name, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    return { token: acc.body.accessToken, membershipId: acc.body.membershipId, roleId: role.id };
  }

  beforeAll(async () => {
    delete process.env.AI_DRIVER;
    process.env.JWT_SECRET ||= 'test-jwt-secret';
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Bağlantılı Kafe');
    B = await signup(app, 'Yandaki Hesap');
    for (const m of ['AI', 'FINANCE', 'STOCK']) await api(A).put(`/modules/${m}`).send({ enabled: true }).expect(200);
    await api(B, B).put('/modules/AI').send({ enabled: true }).expect(200);
    supplierId = (await api(A).post('/finance/parties').send({ businessId: A.businessId, name: 'Değirmen Un', isSupplier: true }).expect(201)).body.id;
    categoryId = (await api(A).post('/stock/categories').send({ businessId: A.businessId, name: 'Kuru gıda' }).expect(201)).body.id;
    unitId = (await api(A).get('/stock/units').expect(200)).body.items.find((u: any) => u.abbreviation === 'kg').id;
    flourId = (await api(A).post('/stock/products').send({ businessId: A.businessId, categoryId, name: 'Un', unitId }).expect(201)).body.id;
  });
  afterAll(async () => {
    await db.end();
    await app.close();
  });

  it('bağlantının yenilikleri yalnız kişinin verebileceği araçlarla gelir', async () => {
    const owner = (await api(A).get('/ai/connections').expect(200)).body.changes;
    expect(owner.find((c: any) => c.key === 'STOCK_WRITES')).toMatchObject({ at: '2026-12-30', tools: [{ name: 'stok_kategorisi_oner', needsApproval: true }, { name: 'recete_oner' }] });
    expect(owner.find((c: any) => c.key === 'REPORT_CHOICE').tools).toEqual([]);
    const reader = await member('Yenilik okuru', perms(['AI_USE', 'SHIFT_MANAGE']));
    const seen = (await api(reader).get('/ai/connections').expect(200)).body.changes;
    expect(seen.map((c: any) => c.key)).not.toContain('STOCK_WRITES');
    expect(seen.find((c: any) => c.key === 'FIRST_WRITES').tools.map((t: any) => t.name)).toEqual(['vardiya_taslagi_yaz']);
  });

  // -------------------------------------------------------------------------
  describe('onay ekranı ve veri grupları', () => {
    const redirectUri = 'https://asistan.example/cb';
    const verifier = randomBytes(40).toString('base64url');
    const codeChallenge = createHash('sha256').update(verifier).digest('base64url');
    let clientId: string;
    const approve = (body: object) => api(A).post('/ai/oauth/approve').send({ clientId, redirectUri, codeChallenge, days: 7, ...body });
    const exchange = async (redirectTo: string) =>
      (await request(app.getHttpServer()).post('/oauth/token').send({ grant_type: 'authorization_code', code: new URL(redirectTo).searchParams.get('code'), client_id: clientId, redirect_uri: redirectUri, code_verifier: verifier }).expect(200)).body;
    const count = async () => (await db.query('SELECT count(*)::int AS n FROM ai_connections WHERE account_id = $1', [A.accountId])).rows[0].n;

    beforeAll(async () => {
      clientId = (await request(app.getHttpServer()).post('/oauth/register').send({ client_name: 'Deneme Asistan', redirect_uris: [redirectUri] }).expect(201)).body.client_id;
    });

    it('hiç grup seçilmezse onay reddedilir ve bağlantı açılmaz', async () => {
      const before = await count();
      for (const body of [{ categories: [] }, { allCategories: false }, { name: 'Yeni ekran' }, { writeTools: [] }, { categories: [], allCategories: false }]) {
        const r = await approve(body).expect(400);
        expect(r.body.code).toBe('AI_CATEGORY_REQUIRED');
      }
      expect((await approve({ categories: ['SALES'], allCategories: true }).expect(400)).body.code).toBe('AI_CATEGORY_CONFLICT');
      for (const body of [{ name: 'x', categories: [] }, { name: 'x', allCategories: false }, { name: 'x', writeTools: [] }]) {
        expect((await api(A).post('/ai/connections').send(body).expect(400)).body.code).toBe('AI_CATEGORY_REQUIRED');
      }
      expect(await count()).toBe(before);
    });

    it('hepsi yalnız açıkça seçilir; ad kaydedilir', async () => {
      const info = (await api(A).get('/ai/oauth/request').query({ client_id: clientId, redirect_uri: redirectUri }).expect(200)).body;
      expect(info).toMatchObject({ clientName: 'Deneme Asistan', suggestedName: 'Deneme Asistan', requiresCategoryChoice: true, canWrite: true });
      const tok = await exchange((await approve({ allCategories: true, name: '  Muhasebe asistanım ' }).expect(200)).body.redirectTo);
      expect(tok.scope).toBe('read:sales read:finance read:staff read:operations');
      const all = await names(tok.access_token);
      expect(all).toEqual(expect.arrayContaining(['revenue_today', 'tomorrow_shifts', 'expenses_month', 'daily_priorities']));
      const row = (await api(A).get('/ai/connections').expect(200)).body.items.find((c: any) => c.name === 'Muhasebe asistanım');
      expect(row).toMatchObject({ clientKind: 'OAUTH', oauthClientName: 'Deneme Asistan', categories: [], allCategories: true });

      const one = await exchange((await approve({ categories: ['SALES'], name: 'Yalnız satış' }).expect(200)).body.redirectTo);
      expect(one.scope).toBe('read:sales');
      expect(await names(one.access_token)).not.toContain('tomorrow_shifts');
    });

    it('bugünkü ekranın isteği (grup alanı hiç yok) aynen çalışır', async () => {
      const r = await approve({ write: true }).expect(200);
      const tok = await exchange(r.body.redirectTo);
      expect(tok.scope).toBe('read:sales read:finance read:staff read:operations write:draft');
      expect(await names(tok.access_token)).toEqual(expect.arrayContaining(['daily_priorities', ...KLASIK]));
      const old = await connect(A, { name: 'Eski ekran', days: 30 });
      expect(old.view).toMatchObject({ categories: [], allCategories: true, writeEnabled: false });
      expect(await names(old.key)).toContain('daily_priorities');
    });

    it('raporlar tek tek seçilir: yalnız seçilen görünür ve çalışır, ötekiler aynı grupta olsa da kapalıdır', async () => {
      const offered = (await api(A).get('/ai').expect(200)).body.externalAssistants.readTools as { name: string; title: string; category: string }[];
      expect(offered).toEqual(expect.arrayContaining([{ name: 'revenue_today', title: expect.any(String), category: 'SALES' }, expect.objectContaining({ name: 'expenses_month', category: 'FINANCE' })]));
      // Birkaç grubu birleştiren özet tek rapor gibi verilmez.
      expect(offered.map((t) => t.name)).not.toContain('daily_priorities');
      const asked = (await api(A).get('/ai/oauth/request').query({ client_id: clientId, redirect_uri: redirectUri }).expect(200)).body;
      expect(asked.readTools).toEqual(offered);

      const c = await connect(A, { name: 'İki rapor', readTools: ['revenue_today', 'expenses_month', 'revenue_today'], writeTools: [] });
      expect(c.view).toMatchObject({ categories: ['SALES', 'FINANCE'], allCategories: false, readTools: ['revenue_today', 'expenses_month'] });
      expect((await names(c.key)).sort()).toEqual(['expenses_month', 'revenue_today']);
      expect((await call(c.key, 'revenue_today', {})).isError).toBe(false);
      const other = offered.find((t) => t.category === 'SALES' && t.name !== 'revenue_today')!.name;
      for (const name of [other, 'daily_priorities']) expect(await rpc(c.key, 'tools/call', { name, arguments: {} }).expect(200)).not.toMatchObject({ body: { result: { isError: false } } });

      const tok = await exchange((await approve({ readTools: ['tomorrow_shifts'], name: 'Yalnız yarın' }).expect(200)).body.redirectTo);
      expect(tok.scope).toBe('read:staff');
      expect(await names(tok.access_token)).toEqual(['tomorrow_shifts']);

      const before = await count();
      const bad = { AI_CATEGORY_REQUIRED: { readTools: [] }, AI_CATEGORY_CONFLICT: { readTools: ['revenue_today'], allCategories: true } };
      for (const [code, body] of Object.entries(bad)) expect((await approve(body).expect(400)).body.code).toBe(code);
      expect((await approve({ readTools: ['revenue_today'], categories: ['SALES'] }).expect(400)).body.code).toBe('AI_CATEGORY_CONFLICT');
      for (const name of ['yok_boyle', 'daily_priorities', 'vardiya_taslagi_yaz']) await approve({ readTools: [name] }).expect(400);
      expect(await count()).toBe(before);
    });

    it('grubu boşalmış yeni kayıt hiçbir okuma aracı görmez; seçim alanı olmayan eski kayıt bugünkü yetkisini korur', async () => {
      const c = await connect(A, { name: 'Boşalan', categories: ['SALES'] });
      expect((await db.query('SELECT all_categories FROM ai_connections WHERE id = $1', [c.id])).rows[0].all_categories).toBe(false);
      await db.query(`UPDATE ai_connections SET categories = '{}' WHERE id = $1`, [c.id]);
      expect(await names(c.key)).toEqual([]);
      await db.query('UPDATE ai_connections SET all_categories = NULL WHERE id = $1', [c.id]);
      expect(await names(c.key)).toContain('tomorrow_shifts');
    });

    afterAll(async () => {
      await db.query('UPDATE ai_connections SET revoked_at = now() WHERE account_id = $1', [A.accountId]);
    });
  });

  // -------------------------------------------------------------------------
  describe('araç başına yazma izni', () => {
    it('yalnız seçilen araç görünür ve çağrılır; kimlik araması da ona göre daralır', async () => {
      const c = await connect(A, { name: 'Yalnız vardiya', categories: ['STAFF'], writeTools: ['vardiya_taslagi_yaz'] });
      expect(c.view).toMatchObject({ writeEnabled: true, writeTools: ['vardiya_taslagi_yaz'] });
      const list = await tools(c.key);
      expect(list.filter((t) => !t.annotations.readOnlyHint).map((t) => t.name)).toEqual(['vardiya_taslagi_yaz']);
      expect(list.find((t) => t.name === 'kayit_ara')!.inputSchema.properties.tur.enum).toEqual(['sube', 'personel']);
      expect((await call(c.key, 'kayit_ara', { tur: 'personel' })).isError).toBe(false);
      expect((await call(c.key, 'kayit_ara', { tur: 'cari' })).isError).toBe(true);
      const denied = await rpc(c.key, 'tools/call', { name: 'cari_kart_oner', arguments: { isletmeId: A.businessId, ad: 'Kaçak' } }).expect(200);
      expect(denied.body.error.code).toBe(-32602);

      // Seçim değişir; eski ekranın aç/kapa anahtarı seçimi genişletmez.
      await api(A).put(`/ai/connections/${c.id}/write`).send({ enabled: true, tools: ['cari_kart_oner'] }).expect(200);
      expect(await names(c.key)).toContain('cari_kart_oner');
      expect(await names(c.key)).not.toContain('vardiya_taslagi_yaz');
      await api(A).put(`/ai/connections/${c.id}/write`).send({ enabled: false }).expect(200);
      expect(await names(c.key)).not.toContain('cari_kart_oner');
      const on = await api(A).put(`/ai/connections/${c.id}/write`).send({ enabled: true }).expect(200);
      expect(on.body).toMatchObject({ writeEnabled: true, writeTools: ['cari_kart_oner'] });
      expect(await names(c.key)).not.toContain('fatura_taslagi_yaz');
      const log = await db.query(`SELECT meta FROM audit_logs WHERE account_id = $1 AND entity_id = $2 AND action = 'ai.connection_write_toggled' ORDER BY created_at`, [A.accountId, c.id]);
      expect(log.rows[0].meta).toMatchObject({ changes: { tools: { before: ['vardiya_taslagi_yaz'], after: ['cari_kart_oner'] } } });
      expect(log.rowCount).toBe(3);
    });

    it('geçersiz seçim reddedilir; başka hesap ve yetkisiz araç', async () => {
      const c = await connect(A, { name: 'Seçim', categories: ['SALES'] });
      const put = (body: object, p: { token: string } = A, acc = A) => api(p, acc).put(`/ai/connections/${c.id}/write`).send(body);
      expect((await put({ enabled: true, tools: [] }).expect(400)).body.code).toBe('AI_WRITE_TOOL_REQUIRED');
      await put({ enabled: true, tools: ['her_sey'] }).expect(400);
      await put({ enabled: true, tools: ['kayit_ara'] }).expect(400);
      await put({ enabled: true, tools: ['cari_kart_oner'] }, B, B).expect(404);
      const lead = await member('Vardiyacı', perms(['AI_USE', 'AI_CONNECT', 'SHIFT_VIEW', 'SHIFT_MANAGE']));
      const no = await api(lead).post('/ai/connections').send({ name: 'Fatura isteyen', categories: ['FINANCE'], writeTools: ['fatura_taslagi_yaz'] }).expect(403);
      expect(no.body.code).toBe('AI_WRITE_TOOL_DENIED');
      await connect(lead, { name: 'Vardiya yazan', categories: ['STAFF'], writeTools: ['vardiya_taslagi_yaz'] });
    });

    it('eski bağlantı (araç seçimi yok) klasik beş araca izinlidir, yeni araçları kendiliğinden almaz', async () => {
      const c = await connect(A, { name: 'Klasik' });
      await api(A).put(`/ai/connections/${c.id}/write`).send({ enabled: true }).expect(200);
      const list = await tools(c.key);
      expect(list.filter((t) => !t.annotations.readOnlyHint).map((t) => t.name)).toEqual(KLASIK);
      expect(list.find((t) => t.name === 'kayit_ara')!.inputSchema.properties.tur.enum).toEqual(['sube', 'cari', 'personel']);
      const view = (await api(A).get('/ai/connections').expect(200)).body.items.find((i: any) => i.id === c.id);
      expect(view).toMatchObject({ writeEnabled: true, writeTools: KLASIK });
    });
  });

  // -------------------------------------------------------------------------
  describe('ad değiştirme', () => {
    it('ad değişir, eski ve yeni adı kayda geçer; başkası değiştiremez', async () => {
      const c = await connect(A, { name: 'İlk ad' });
      const r = await api(A).patch(`/ai/connections/${c.id}`).send({ name: '  Depo asistanı ' }).expect(200);
      expect(r.body).toMatchObject({ id: c.id, name: 'Depo asistanı' });
      await api(A).patch(`/ai/connections/${c.id}`).send({ name: 'Depo asistanı' }).expect(200);
      const log = await db.query(`SELECT meta FROM audit_logs WHERE account_id = $1 AND entity_id = $2 AND action = 'ai.connection_renamed'`, [A.accountId, c.id]);
      expect(log.rowCount).toBe(1);
      expect(log.rows[0].meta.changes).toEqual({ name: { before: 'İlk ad', after: 'Depo asistanı' } });
      for (const name of ['', '   ', 'x'.repeat(61), 'a\u0000b']) await api(A).patch(`/ai/connections/${c.id}`).send({ name }).expect(400);
      await api(B, B).patch(`/ai/connections/${c.id}`).send({ name: 'Ele geçti' }).expect(404);
      const other = await member('Meraklı', perms(['AI_USE', 'AI_CONNECT']));
      await api(other).patch(`/ai/connections/${c.id}`).send({ name: 'Benim' }).expect(404);
    });

    it('onaylayan yalnız yapay zekâ yöneticisine görünür', async () => {
      const p = await member('Bağlayan', perms(['AI_USE', 'AI_CONNECT']));
      const c = await connect(p, { name: 'Bağlayanın' });
      const mine = (await api(p).get('/ai/connections').expect(200)).body.items.find((i: any) => i.id === c.id);
      expect(mine.approvedBy).toBeNull();
      const all = (await api(A).get('/ai/connections?all=true').expect(200)).body.items.find((i: any) => i.id === c.id);
      expect(all.approvedBy).toEqual({ membershipId: p.membershipId, name: 'Bağlayan', at: c.view.createdAt });
      await api(p).get('/ai/connections?all=true').expect(403);
    });
  });

  // -------------------------------------------------------------------------
  describe('ayrı bağlama izni', () => {
    const migration = () => readFileSync(join(__dirname, '../prisma/migrations/20270301255300_dis_asistan_baglama_izni/migration.sql'), 'utf8');

    it('asistanı kullanan ama bağlama izni olmayan kişi bağlantı açamaz, yazmayı açamaz; kesebilir', async () => {
      const user = await member('Yalnız kullanan', perms(['AI_USE']));
      expect((await api(user).get('/ai').expect(200)).body.externalAssistants).toMatchObject({ canConnect: false });
      expect((await api(A).get('/ai').expect(200)).body.externalAssistants).toMatchObject({ canConnect: true });
      await api(user).post('/ai/connections').send({ name: 'Olmaz' }).expect(403);
      await api(user).get('/ai/oauth/request').query({ client_id: 'x', redirect_uri: 'https://a.example/cb' }).expect(403);
      await api(user).post('/ai/oauth/approve').send({ clientId: 'x', redirectUri: 'https://a.example/cb', codeChallenge: 'x' }).expect(403);
      await api(user).get('/ai/connections').expect(200);

      const c = await member('Bağlayıp yitiren', perms(['AI_USE', 'AI_CONNECT']));
      const conn = await connect(c, { name: 'Sonra kesilen' });
      await rpc(conn.key, 'ping').expect(200);
      await api(A).patch(`/roles/${c.roleId}`).send({ permissions: perms(['AI_USE']) }).expect(200);
      expect((await rpc(conn.key, 'ping').expect(403)).body.code).toBe('AI_CONNECT_DENIED');
      expect((await api(c).put(`/ai/connections/${conn.id}/write`).send({ enabled: true }).expect(403)).body.code).toBe('AI_CONNECT_DENIED');
      await api(c).put(`/ai/connections/${conn.id}/write`).send({ enabled: false }).expect(200);
      await api(c).post(`/ai/connections/${conn.id}/revoke`).expect(200);
    });

    it('bağlama izni şubeyle sınırlıysa dış asistan hesabın tamamını okumaz', async () => {
      const wide = [{ permission: 'AI_USE', scope: 'ACCOUNT' }, { permission: 'SHIFT_VIEW', scope: 'ACCOUNT' }];
      const second = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Uzak Şube' }).expect(201)).body.id;
      const p = await member('Geniş', [...wide, { permission: 'AI_CONNECT', scope: 'BRANCH' }]);
      const worker = await member('Uzakta Çalışan', perms(['SHIFT_VIEW']), A, { branchId: second });
      const day = istDay(1);
      await api(A).post('/shifts').send({ branchId: second, membershipId: worker.membershipId, startsAt: `${day}T09:00:00+03:00`, endsAt: `${day}T17:00:00+03:00` }).expect(201);
      const c = await connect(p, { name: 'Şubeli' });
      expect((await call(c.key, 'tomorrow_shifts', {})).content[0].text).not.toContain('Uzakta Çalışan');
      await api(A).patch(`/roles/${p.roleId}`).send({ permissions: [...wide, { permission: 'AI_CONNECT', scope: 'ACCOUNT' }] }).expect(200);
      expect((await call(c.key, 'tomorrow_shifts', {})).content[0].text).toContain('Uzakta Çalışan');
    });

    it('bağlama izni şubeyle sınırlıysa dış asistan öteki şubeyi arayamaz ve oraya yazamaz', async () => {
      const wide = [{ permission: 'AI_USE', scope: 'ACCOUNT' }, { permission: 'SHIFT_MANAGE', scope: 'ACCOUNT' }, { permission: 'SHIFT_VIEW', scope: 'ACCOUNT' }];
      const far = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Yazılmaz Şube' }).expect(201)).body.id;
      const p = await member('Geniş yazan', [...wide, { permission: 'AI_CONNECT', scope: 'BRANCH' }]);
      const worker = await member('Uzak Vardiyalı', perms(['SHIFT_VIEW']), A, { branchId: far });
      const c = await connect(p, { name: 'Şubeli yazan', categories: ['STAFF'], writeTools: ['vardiya_taslagi_yaz'] });
      const day = istDay(2);
      const plan = { subeId: far, personelId: worker.membershipId, baslangic: `${day}T09:00:00+03:00`, bitis: `${day}T17:00:00+03:00` };
      const drafts = async () => (await db.query('SELECT count(*)::int AS n FROM shift_drafts WHERE branch_id = $1', [far])).rows[0].n;

      expect((await call(c.key, 'kayit_ara', { tur: 'sube' })).content[0].text).not.toContain('Yazılmaz Şube');
      expect((await call(c.key, 'vardiya_taslagi_yaz', plan)).isError).toBe(true);
      expect(await drafts()).toBe(0);

      await api(A).patch(`/roles/${p.roleId}`).send({ permissions: [...wide, { permission: 'AI_CONNECT', scope: 'ACCOUNT' }] }).expect(200);
      expect((await call(c.key, 'kayit_ara', { tur: 'sube' })).content[0].text).toContain('Yazılmaz Şube');
      expect((await call(c.key, 'vardiya_taslagi_yaz', plan)).isError).toBe(false);
      expect(await drafts()).toBe(1);
    });

    it('göç: asistanı kullanabilen her rol ve kişisel istisna bağlama iznini aynı kapsamla alır', async () => {
      const p = await member('Göçen', perms(['AI_USE', 'AI_CONNECT']));
      const c = await connect(p, { name: 'Göçten önceki' });
      const off = await member('Kapalı', perms(['SHIFT_VIEW']));
      await db.query('BEGIN');
      try {
        await db.query('DELETE FROM role_permissions WHERE account_id = $1 AND permission = $2', [A.accountId, 'AI_CONNECT']);
        await db.query(`INSERT INTO member_permission_overrides (id, account_id, membership_id, permission, effect, scope, updated_at) VALUES (gen_random_uuid(), $1, $2, 'AI_USE', 'REVOKE', NULL, now())`, [A.accountId, off.membershipId]);
        await db.query(migration());
        const rows = await db.query(
          `SELECT u.scope AS use, c.scope AS connect FROM role_permissions u LEFT JOIN role_permissions c ON c.role_id = u.role_id AND c.permission = 'AI_CONNECT' WHERE u.account_id = $1 AND u.permission = 'AI_USE'`,
          [A.accountId],
        );
        expect(rows.rowCount).toBeGreaterThan(3);
        expect(rows.rows.every((r) => r.use === r.connect)).toBe(true);
        expect((await db.query(`SELECT count(*)::int AS n FROM role_permissions WHERE role_id = $1 AND permission = 'AI_CONNECT'`, [off.roleId])).rows[0].n).toBe(0);
        const o = await db.query(`SELECT effect FROM member_permission_overrides WHERE membership_id = $1 AND permission = 'AI_CONNECT'`, [off.membershipId]);
        expect(o.rows).toEqual([{ effect: 'REVOKE' }]);
        const forced = await db.query(`SELECT bool_and(relforcerowsecurity) AS ok FROM pg_class WHERE relname IN ('role_permissions', 'member_permission_overrides')`);
        expect(forced.rows[0].ok).toBe(true);
      } finally {
        await db.query('ROLLBACK');
      }
      await rpc(c.key, 'ping').expect(200);
    });
  });

  // -------------------------------------------------------------------------
  describe('satır eşlemesi ve stok kalemi önerisi', () => {
    let key: string;
    const cards = async (name: string) => (await db.query('SELECT id, archived_at FROM stock_products WHERE account_id = $1 AND name = $2', [A.accountId, name])).rows;
    const rules = async (text: string) => (await db.query('SELECT id, archived_at, product_id FROM invoice_line_matches WHERE account_id = $1 AND line_text = $2', [A.accountId, text])).rows;
    const act = (id: string, what: string, p: { token: string } = A, acc = A) => api(p, acc).post(`/ai/write-actions/${id}/${what}`).send({});

    beforeAll(async () => {
      await db.query('UPDATE ai_connections SET revoked_at = now() WHERE account_id = $1', [A.accountId]);
      key = (await connect(A, { name: 'Stokçu', categories: ['OPERATIONS'], writeTools: ['satir_eslemesi_oner', 'stok_kalemi_oner'] })).key;
    });

    it('kimlikler aranır: stok kartı, birim, kategori ve eşlenmemiş fatura satırı', async () => {
      await api(A).post('/finance/invoices').send({ branchId: A.branchId, kind: 'PURCHASE', partyType: 'SUPPLIER', partyId: supplierId, documentNo: 'DA-1', documentDate: istDay(0), lines: [{ productName: 'UN TİP 550 25 KG', quantity: 1, unit: 'çuval', unitPrice: 50_000, vatRate: 1 }] }).expect(201);
      const items = async (args: object) => (await call(key, 'kayit_ara', args)).structuredContent.items;
      expect(await items({ tur: 'stok', isletmeId: A.businessId, ara: 'un' })).toEqual([expect.objectContaining({ urunId: flourId, ad: 'Un' })]);
      expect(await items({ tur: 'birim', isletmeId: A.businessId, ara: 'kg' })).toEqual([expect.objectContaining({ birimId: unitId })]);
      expect(await items({ tur: 'stok_kategorisi', isletmeId: A.businessId })).toEqual(expect.arrayContaining([{ kategoriId: categoryId, ad: 'Kuru gıda' }]));
      expect(await items({ tur: 'eslenmemis_satir', isletmeId: A.businessId })).toEqual([expect.objectContaining({ satirAdi: 'UN TİP 550 25 KG', cariId: supplierId })]);
      for (const tur of ['stok', 'stok_kategorisi', 'eslenmemis_satir']) {
        expect((await call(key, 'kayit_ara', { tur })).isError).toBe(true);
        expect((await call(key, 'kayit_ara', { tur, isletmeId: B.businessId })).isError).toBe(true);
      }
    });

    it('satır eşlemesi onaysız uygulanmaz; onaylanınca kurulur, geri alınınca arşive gider', async () => {
      const arg = { isletmeId: A.businessId, satirAdi: 'UN TİP 550 25 KG', cariId: supplierId, urunId: flourId, birimId: unitId, carpan: 25 };
      const p = await call(key, 'satir_eslemesi_oner', arg);
      expect(p.structuredContent).toMatchObject({ status: 'PENDING' });
      expect(await rules(arg.satirAdi)).toEqual([]);
      const id = p.structuredContent.actionId;
      const row = (await api(A).get('/ai/write-actions?status=PENDING').expect(200)).body.items[0];
      expect(row.summary).toBe('Fatura satırı eşleme önerisi: "UN TİP 550 25 KG" -> Un');
      expect(row).toMatchObject({ id, kind: 'LINE_MATCH', kindLabel: 'Fatura satırı eşlemesi', details: expect.arrayContaining([{ field: 'productId', label: 'Stok kartı', value: 'Un' }, { field: 'unitId', label: 'Birim', value: expect.any(String) }]) });
      await act(id, 'approve', B, B).expect(404);
      const ok = await act(id, 'approve').expect(200);
      expect(ok.body.path).toBe('/panel/finans/fatura-eslesmeleri');
      expect(await rules(arg.satirAdi)).toEqual([{ id: ok.body.entityId, archived_at: null, product_id: flourId }]);
      expect((await call(key, 'satir_eslemesi_oner', arg)).isError).toBe(true);
      await act(id, 'undo').expect(200);
      expect((await rules(arg.satirAdi))[0].archived_at).not.toBeNull();
      await act(id, 'undo').expect(409);

      // Onaydan sonra elle değiştirilen kural geri almayla silinmez.
      const again = (await call(key, 'satir_eslemesi_oner', arg)).structuredContent.actionId;
      const rule = (await act(again, 'approve').expect(200)).body.entityId;
      await api(A).put(`/finance/line-matches/${rule}`).send({ businessId: A.businessId, lineText: arg.satirAdi, supplierPartyId: supplierId, productId: flourId, unitId, multiplier: 10 }).expect(200);
      expect((await act(again, 'undo').expect(409)).body.code).toBe('AI_WRITE_LOCKED');
      expect((await db.query('SELECT archived_at FROM invoice_line_matches WHERE id = $1', [rule])).rows[0].archived_at).toBeNull();
    });

    it('stok kalemi onaysız açılmaz; geri alınınca arşive gider, bakiyesi varsa alınmaz', async () => {
      const arg = { isletmeId: A.businessId, ad: 'Pirinç unu', kategoriId: categoryId, birimId: unitId };
      const p = await call(key, 'stok_kalemi_oner', arg);
      expect(p.structuredContent.status).toBe('PENDING');
      expect(await cards(arg.ad)).toEqual([]);
      const ok = await act(p.structuredContent.actionId, 'approve').expect(200);
      expect(ok.body.path).toBe(`/panel/stok/urunler/${ok.body.entityId}`);
      expect(await cards(arg.ad)).toEqual([{ id: ok.body.entityId, archived_at: null }]);
      const wh = (await api(A).get('/stock/warehouses').expect(200)).body.items[0].id;
      await db.query(`INSERT INTO stock_levels (id, account_id, warehouse_id, product_id, quantity, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, 4, now())`, [A.accountId, wh, ok.body.entityId]);
      await act(p.structuredContent.actionId, 'undo').expect(409);
      await db.query('DELETE FROM stock_levels WHERE product_id = $1', [ok.body.entityId]);
      await act(p.structuredContent.actionId, 'undo').expect(200);
      expect((await cards(arg.ad))[0].archived_at).not.toBeNull();
      const no = await call(key, 'stok_kalemi_oner', { ...arg, ad: 'Reddedilen' });
      await act(no.structuredContent.actionId, 'reject').expect(200);
      expect(await cards('Reddedilen')).toEqual([]);
    });

    it('geçersiz ya da başka hesabın kimliği öneri bile bırakmaz', async () => {
      const n = async () => (await api(A).get('/ai/write-actions').expect(200)).body.total;
      const before = await n();
      const bad = [
        ['stok_kalemi_oner', { isletmeId: A.businessId, ad: 'Un', kategoriId: categoryId, birimId: unitId }],
        ['stok_kalemi_oner', { isletmeId: B.businessId, ad: 'Yeni', kategoriId: categoryId, birimId: unitId }],
        ['stok_kalemi_oner', { isletmeId: A.businessId, ad: 'Yeni', kategoriId: flourId, birimId: unitId }],
        ['satir_eslemesi_oner', { isletmeId: B.businessId, satirAdi: 'x', urunId: flourId, birimId: unitId }],
        ['satir_eslemesi_oner', { isletmeId: A.businessId, satirAdi: 'x', urunId: categoryId, birimId: unitId }],
        ['satir_eslemesi_oner', { isletmeId: A.businessId, urunId: flourId, birimId: unitId }],
        ['satir_eslemesi_oner', { isletmeId: A.businessId, satirAdi: 'x', urunId: flourId, birimId: unitId, carpan: -1 }],
      ] as const;
      for (const [name, args] of bad) expect([name, args, (await call(key, name, args)).isError]).toEqual([name, args, true]);
      expect(await n()).toBe(before);
    });

    describe('eşleşme düzeltme, kaldırma ve stok maliyeti', () => {
      let k3: string, sugarId: string, ruleId: string;
      const pending = async (id: string) => (await api(A).get('/ai/write-actions?status=PENDING').expect(200)).body.items.find((x: { id: string }) => x.id === id);
      const rule = async () => (await db.query('SELECT product_id, multiplier::float AS m, archived_at, supplier_party_id FROM invoice_line_matches WHERE id = $1', [ruleId])).rows[0];
      const cost = async (id: string) => (await db.query('SELECT last_cost::float AS c FROM stock_products WHERE id = $1', [id])).rows[0].c;
      const propose = async (name: string, args: object) => {
        const r = await call(k3, name, args);
        expect(r.structuredContent).toMatchObject({ status: 'PENDING' });
        return r.structuredContent.actionId as string;
      };

      beforeAll(async () => {
        k3 = (await connect(A, { name: 'Düzelten', categories: ['OPERATIONS'], writeTools: ['satir_eslemesi_guncelle_oner', 'satir_eslemesi_kaldir_oner', 'stok_maliyeti_oner'] })).key;
        sugarId = (await api(A).post('/stock/products').send({ businessId: A.businessId, name: 'Toz şeker', categoryId, unitId }).expect(201)).body.id;
        ruleId = (await api(A).post('/finance/line-matches').send({ businessId: A.businessId, lineText: 'ŞEKER 50 KG', supplierPartyId: supplierId, productId: flourId, unitId, multiplier: 5 }).expect(201)).body.id;
      });

      it('var olan eşleşme aranır; yalnız bu araçların kimlikleri aranabilir', async () => {
        const r = await call(k3, 'kayit_ara', { tur: 'esleme', isletmeId: A.businessId, ara: 'şeker' });
        expect(r.structuredContent.items).toEqual([{ eslesmeId: ruleId, satirAdi: 'ŞEKER 50 KG', tedarikci: 'Değirmen Un', urun: 'Un', urunId: flourId, birim: expect.any(String), birimId: unitId, carpan: 5 }]);
        expect((await call(k3, 'kayit_ara', { tur: 'personel' })).isError).toBe(true);
        expect((await call(key, 'kayit_ara', { tur: 'esleme', isletmeId: A.businessId })).isError).toBe(true);
        expect((await call(k3, 'kayit_ara', { tur: 'esleme', isletmeId: B.businessId })).isError).toBe(true);
      });

      it('güncelleme: kişi eski ve yeni değeri görür; onaylanınca değişir, tedarikçi korunur, geri alınınca döner', async () => {
        const arg = { eslesmeId: ruleId, urunId: sugarId, birimId: unitId, carpan: 50 };
        const id = await propose('satir_eslemesi_guncelle_oner', arg);
        expect((await rule()).product_id).toBe(flourId);
        const row = await pending(id);
        expect(row).toMatchObject({ kind: 'LINE_MATCH_UPDATE', kindLabel: 'Fatura satırı eşlemesi düzeltme', summary: 'Eşleşme düzeltme önerisi: "ŞEKER 50 KG"', target: expect.any(String) });
        expect(row.details).toEqual(expect.arrayContaining([{ field: 'productId', label: 'Stok kartı', value: 'Un → Toz şeker' }, { field: 'multiplier', label: 'Çarpan', value: '5 → 50' }, { field: 'supplierName', label: 'Tedarikçi', value: 'Değirmen Un' }]));
        const ok = await act(id, 'approve').expect(200);
        expect(ok.body).toMatchObject({ entityId: ruleId, path: '/panel/finans/fatura-eslesmeleri' });
        expect(await rule()).toMatchObject({ product_id: sugarId, m: 50, supplier_party_id: supplierId });
        await act(id, 'undo').expect(200);
        expect(await rule()).toMatchObject({ product_id: flourId, m: 5, supplier_party_id: supplierId });
        await act(id, 'undo').expect(409);
      });

      it('öneriden sonra elle değişen eşleşmenin üstüne yazılmaz; onaydan sonra değişen de geri alınmaz', async () => {
        const edit = (multiplier: number) => api(A).put(`/finance/line-matches/${ruleId}`).send({ businessId: A.businessId, lineText: 'ŞEKER 50 KG', supplierPartyId: supplierId, productId: flourId, unitId, multiplier }).expect(200);
        const stale = await propose('satir_eslemesi_guncelle_oner', { eslesmeId: ruleId, carpan: 50 });
        const gone = await propose('satir_eslemesi_kaldir_oner', { eslesmeId: ruleId });
        await edit(7);
        for (const id of [stale, gone]) {
          expect((await act(id, 'approve').expect(409)).body.code).toBe('AI_WRITE_STALE');
          expect((await pending(id)).status).toBe('PENDING');
          await act(id, 'reject').expect(200);
        }
        expect(await rule()).toMatchObject({ m: 7, archived_at: null });
        const id = await propose('satir_eslemesi_guncelle_oner', { eslesmeId: ruleId, carpan: 50 });
        await act(id, 'approve').expect(200);
        await edit(12);
        expect((await act(id, 'undo').expect(409)).body.code).toBe('AI_WRITE_LOCKED');
        expect((await rule()).m).toBe(12);
      });

      it('kaldırma: onaylanınca arşive gider, geri alınınca döner', async () => {
        const id = await propose('satir_eslemesi_kaldir_oner', { eslesmeId: ruleId });
        expect((await rule()).archived_at).toBeNull();
        expect(await pending(id)).toMatchObject({ kind: 'LINE_MATCH_REMOVE', summary: 'Eşleşme kaldırma önerisi: "ŞEKER 50 KG"', details: expect.arrayContaining([{ field: 'productId', label: 'Stok kartı', value: 'Un' }]) });
        await act(id, 'approve').expect(200);
        expect((await rule()).archived_at).not.toBeNull();
        expect((await call(k3, 'satir_eslemesi_kaldir_oner', { eslesmeId: ruleId })).isError).toBe(true);
        await act(id, 'undo').expect(200);
        expect((await rule()).archived_at).toBeNull();
      });

      it('maliyet: şimdiki ve yeni maliyet görünür, onaylanınca karta yazılır, geri alınınca eskisine döner', async () => {
        await api(A).post(`/stock/products/${sugarId}/costs`).send({ unitId, unitCost: 3000, effectiveDate: istDay(-3) }).expect(201);
        const id = await propose('stok_maliyeti_oner', { urunId: sugarId, birimId: unitId, birimMaliyet: 42.5 });
        expect(await cost(sugarId)).toBe(3000);
        const row = await pending(id);
        expect(row).toMatchObject({ kind: 'STOCK_COST', kindLabel: 'Stok maliyeti girme', summary: 'Stok maliyeti önerisi: "Toz şeker", 42,50 TL' });
        expect(row.details).toEqual(expect.arrayContaining([
          { field: 'productId', label: 'Stok kartı', value: 'Toz şeker' }, { field: 'currentCost', label: 'Şimdiki maliyet', value: '30,00 TL / kg' },
          { field: 'unitCost', label: 'Yeni maliyet', value: '42,50 TL / kg' }, { field: 'effectiveDate', label: 'Geçerli olduğu gün', value: istDay(0).split('-').reverse().join('.') }]));
        const ok = await act(id, 'approve').expect(200);
        expect(ok.body).toMatchObject({ entityId: sugarId, path: `/panel/stok/urunler/${sugarId}` });
        expect(await cost(sugarId)).toBe(4250);
        // Onaylanan öneri taslak değildir; karta yazılmıştır.
        const done = (await api(A).get('/ai/write-actions?status=APPLIED').expect(200)).body.items;
        expect(done.find((x: { id: string }) => x.id === id).statusLabel).toBe('Uygulandı');
        await act(id, 'undo').expect(200);
        expect(await cost(sugarId)).toBe(3000);
      });

      it('daha yeni maliyet varsa kart değişmez ve bu öneride yazar; elle iptal edilen kayıt geri alınamaz', async () => {
        const id = await propose('stok_maliyeti_oner', { urunId: sugarId, birimId: unitId, birimMaliyet: 10, gecerlilikTarihi: istDay(-9) });
        expect((await pending(id)).details).toContainEqual({ field: 'historyOnly', label: 'Etkisi', value: 'Yalnız geçmişe yazılır; kartta daha yeni maliyet var' });
        await act(id, 'approve').expect(200);
        expect(await cost(sugarId)).toBe(3000);
        const items = (await api(A).get(`/stock/products/${sugarId}/costs`).expect(200)).body.items;
        await api(A).post(`/stock/cost-records/${items.find((x: any) => x.unitCost === 1000).id}/cancel`).send({ reason: 'Yanlış tutar' }).expect((r) => { if (r.status >= 300) throw new Error(JSON.stringify(r.body)); });
        expect((await act(id, 'undo').expect(409)).body.code).toBe('AI_WRITE_GONE');
      });

      it.each([
        ['aynı gün başka tutar', 3000, [5000, 0], 5000],
        ['aynı tutar başka gün', 3000, [3000, -1], 3000],
        ['öneri açılırken kart boştu', null, [900, 0], 900],
      ] as const)('öneriden sonra elle girilen maliyetin üstüne yazılmaz: %s', async (name, first, [amount, day], left) => {
        const card = (await api(A).post('/stock/products').send({ businessId: A.businessId, name: `Şeker, ${name}`, categoryId, unitId }).expect(201)).body.id;
        const byHand = (unitCost: number, d: number) => api(A).post(`/stock/products/${card}/costs`).send({ unitId, unitCost, effectiveDate: istDay(d) }).expect(201);
        if (first) await byHand(first, -3);
        const id = await propose('stok_maliyeti_oner', { urunId: card, birimId: unitId, birimMaliyet: 42.5 });
        await byHand(amount, day);
        expect((await act(id, 'approve').expect(409)).body.code).toBe('AI_WRITE_STALE');
        expect(await cost(card)).toBe(left);
        expect((await pending(id)).status).toBe('PENDING');
        await act(id, 'reject').expect(200);
      });

      it('kartı değiştirmeyen eski günlü elle kayıt öneriyi eskitmez', async () => {
        const id = await propose('stok_maliyeti_oner', { urunId: sugarId, birimId: unitId, birimMaliyet: 42.5 });
        await api(A).post(`/stock/products/${sugarId}/costs`).send({ unitId, unitCost: 1000, effectiveDate: istDay(-9) }).expect(201);
        await act(id, 'approve').expect(200);
        await act(id, 'undo').expect(200);
        expect(await cost(sugarId)).toBe(3000);
      });

      it.each(['satir_eslemesi_guncelle_oner', 'satir_eslemesi_kaldir_oner'])('onay sürerken araya giren elle düzeltme ezilmez: %s', async (tool) => {
        const id = await propose(tool, { eslesmeId: ruleId, ...(tool.includes('guncelle') ? { carpan: 50 } : {}) });
        const { m } = await rule();
        // Elle düzeltme satırı tutarken onay başlar; düzeltme kesinleşince onay onu görür.
        await db.query('BEGIN');
        await db.query('UPDATE invoice_line_matches SET multiplier = multiplier + 1 WHERE id = $1', [ruleId]);
        const approval = act(id, 'approve').then((r) => r);
        for (let n = 0; n < 100 && !(await db.query('SELECT 1 FROM pg_locks WHERE NOT granted')).rowCount; n++) await new Promise((r) => setTimeout(r, 50));
        await db.query('COMMIT');
        const res = await approval;
        expect([res.status, res.body.code]).toEqual([409, 'AI_WRITE_STALE']);
        expect(await rule()).toMatchObject({ m: m + 1, archived_at: null });
        await act(id, 'reject').expect(200);
        await db.query('UPDATE invoice_line_matches SET multiplier = $2 WHERE id = $1', [ruleId, m]);
      });

      it('geçersiz ya da başka hesabın kaydı öneri bırakmaz', async () => {
        const n = async () => (await api(A).get('/ai/write-actions').expect(200)).body.total;
        const before = await n();
        const [foreign] = (await db.query('SELECT gen_random_uuid() AS id')).rows;
        for (const [name, args] of [
          ['satir_eslemesi_guncelle_oner', { eslesmeId: foreign.id, carpan: 2 }], ['satir_eslemesi_kaldir_oner', { eslesmeId: foreign.id }], ['satir_eslemesi_guncelle_oner', { eslesmeId: ruleId, carpan: 12 }],
          ['stok_maliyeti_oner', { urunId: foreign.id, birimId: unitId, birimMaliyet: 5 }], ['stok_maliyeti_oner', { urunId: sugarId, birimId: categoryId, birimMaliyet: 5 }],
          ['stok_maliyeti_oner', { urunId: sugarId, birimId: unitId, birimMaliyet: 5, gecerlilikTarihi: istDay(2) }],
        ] as const) expect([name, args, (await call(k3, name, args)).isError]).toEqual([name, args, true]);
        expect(await n()).toBe(before);
      });
    });

    describe('stok kategorisi ve reçete', () => {
      let k2: string;
      const cats = async (name: string) => (await db.query('SELECT id, archived_at, parent_id FROM stock_categories WHERE account_id = $1 AND name = $2', [A.accountId, name])).rows;
      const recipes = async () => (await db.query('SELECT id, archived_at, name FROM stock_recipes WHERE account_id = $1 ORDER BY created_at', [A.accountId])).rows;
      const lines = async (id: string) => (await db.query('SELECT product_id, quantity::float AS q, waste_percent::float AS w FROM stock_recipe_lines WHERE recipe_id = $1', [id])).rows;
      let doughId: string;

      beforeAll(async () => {
        k2 = (await connect(A, { name: 'Reçeteci', categories: ['OPERATIONS'], writeTools: ['stok_kategorisi_oner', 'recete_oner'] })).key;
        doughId = (await api(A).post('/stock/products').send({ businessId: A.businessId, name: 'Hamur', categoryId, unitId, type: 'SEMI' }).expect(201)).body.id;
        const src = (await db.query(`INSERT INTO sales_sources (id, account_id, business_id, name, kind, updated_at) VALUES (gen_random_uuid(), $1, $2, 'Kasa', 'FILE', now()) RETURNING id`, [A.accountId, A.businessId])).rows[0].id;
        const sale = (await db.query(`INSERT INTO sales (id, account_id, business_id, branch_id, source_id, external_id, sold_at, type, status, total, updated_at) VALUES (gen_random_uuid(), $1, $2, $3, $4, 'S1', now(), 'SALE', 'COMPLETED', 1500, now()) RETURNING id`, [A.accountId, A.businessId, A.branchId, src])).rows[0].id;
        await db.query(`INSERT INTO sale_items (id, account_id, sale_id, name, quantity, unit_price, total, product_key) VALUES (gen_random_uuid(), $1, $2, 'Simit', 1, 1500, 1500, 'simit')`, [A.accountId, sale]);
      });

      it('kategori onaysız açılmaz; onaylanınca üst grubunun altına açılır, geri alınınca arşive gider, içinde ürün varsa alınmaz', async () => {
        const arg = { isletmeId: A.businessId, ad: 'Baharat', ustKategoriId: categoryId };
        const p = await call(k2, 'stok_kategorisi_oner', arg);
        expect(p.structuredContent.status).toBe('PENDING');
        expect(await cats('Baharat')).toEqual([]);
        const id = p.structuredContent.actionId;
        const row = (await api(A).get('/ai/write-actions?status=PENDING').expect(200)).body.items.find((x: { id: string }) => x.id === id);
        expect(row).toMatchObject({ kind: 'STOCK_CATEGORY', kindLabel: 'Stok kategorisi açma', details: [{ field: 'businessId', label: 'İşletme', value: expect.any(String) }, { field: 'name', label: 'Ad', value: 'Baharat' }, { field: 'parentId', label: 'Üst grup', value: 'Kuru gıda' }] });
        const ok = await act(id, 'approve').expect(200);
        expect(await cats('Baharat')).toEqual([{ id: ok.body.entityId, archived_at: null, parent_id: categoryId }]);
        expect((await call(k2, 'stok_kategorisi_oner', arg)).isError).toBe(true);
        const card = (await api(A).post('/stock/products').send({ businessId: A.businessId, name: 'Kimyon', categoryId: ok.body.entityId, unitId }).expect(201)).body.id;
        await act(id, 'undo').expect(409);
        await api(A).post(`/stock/products/${card}/archive`).send({}).expect(200);
        await act(id, 'undo').expect(200);
        expect((await cats('Baharat'))[0].archived_at).not.toBeNull();
      });

      it('reçete: malzemeler adıyla görünür, onaylanınca kurulur, geri alınınca arşive gider', async () => {
        const arg = { isletmeId: A.businessId, yariMamulId: doughId, verim: 10, malzemeler: [{ urunId: flourId, miktar: 6.5, birimId: unitId, fireYuzde: 2 }] };
        const p = await call(k2, 'recete_oner', arg);
        expect(p.structuredContent).toMatchObject({ status: 'PENDING' });
        // Sınama geri alınır: onaydan önce reçete yoktur.
        expect(await recipes()).toEqual([]);
        const id = p.structuredContent.actionId;
        const row = (await api(A).get('/ai/write-actions?status=PENDING').expect(200)).body.items.find((x: { id: string }) => x.id === id);
        expect(row.summary).toBe('Reçete önerisi: "Hamur", 1 malzeme');
        const kg = (await db.query('SELECT abbreviation AS a FROM stock_units WHERE id = $1', [unitId])).rows[0].a;
        expect(row.details).toEqual(expect.arrayContaining([{ field: 'name', label: 'Ürün', value: 'Hamur' }, { field: 'yieldQuantity', label: 'Verim', value: '10' }, { field: 'lines', label: 'Malzemeler', value: `Un 6,5 ${kg} (fire %2)` }]));
        const ok = await act(id, 'approve').expect(200);
        expect(ok.body.path).toBe(`/panel/stok/receteler/${ok.body.entityId}`);
        expect(await lines(ok.body.entityId)).toEqual([{ product_id: flourId, q: 6.5, w: 2 }]);
        // Var olan reçetenin üstüne yazılmaz.
        expect((await call(k2, 'recete_oner', arg)).isError).toBe(true);
        // Onaydan sonra elle değişen reçete kişinindir.
        await api(A).put(`/stock/recipes/${ok.body.entityId}`).send({ yieldQuantity: 10, lines: [{ productId: flourId, quantity: 7, unitId, wastePercent: 2 }] }).expect(200);
        expect((await act(id, 'undo').expect(409)).body.code).toBe('AI_WRITE_LOCKED');
        await api(A).put(`/stock/recipes/${ok.body.entityId}`).send({ yieldQuantity: 10, lines: [{ productId: flourId, quantity: 6.5, unitId, wastePercent: 2 }] }).expect(200);
        await act(id, 'undo').expect(200);
        expect((await recipes())[0].archived_at).not.toBeNull();
      });

      it('satılan ürünün reçetesi: ürün aranır, reçetesi olmayan işaretlenir', async () => {
        const items = (await call(k2, 'kayit_ara', { tur: 'satis_urunu', isletmeId: A.businessId })).structuredContent.items as { urunAnahtari: string; ad: string; receteVar: boolean }[];
        expect((await call(k2, 'kayit_ara', { tur: 'satis_urunu', isletmeId: B.businessId })).isError).toBe(true);
        const simit = items.find((i) => i.ad === 'Simit')!;
        expect(simit).toMatchObject({ receteVar: false });
        const p = await call(k2, 'recete_oner', { isletmeId: A.businessId, urunAnahtari: simit.urunAnahtari, malzemeler: [{ urunId: flourId, miktar: 0.1, birimId: unitId }] });
        await act(p.structuredContent.actionId, 'approve').expect(200);
        const again = (await call(k2, 'kayit_ara', { tur: 'satis_urunu', isletmeId: A.businessId, ara: 'simit' })).structuredContent.items;
        expect(again).toEqual([expect.objectContaining({ ad: 'Simit', receteVar: true })]);
      });

      it('geçersiz öneri iz bırakmaz', async () => {
        const total = async () => (await api(A).get('/ai/write-actions').expect(200)).body.total;
        const before = await total();
        const line = { urunId: flourId, miktar: 1, birimId: unitId };
        const bad = [
          ['stok_kategorisi_oner', { isletmeId: A.businessId, ad: 'Kuru gıda' }],
          ['stok_kategorisi_oner', { isletmeId: B.businessId, ad: 'Yeni' }],
          ['stok_kategorisi_oner', { isletmeId: A.businessId, ad: 'Yeni', ustKategoriId: flourId }],
          ['recete_oner', { isletmeId: A.businessId, malzemeler: [line] }],
          ['recete_oner', { isletmeId: A.businessId, urunAnahtari: 'x', yariMamulId: doughId, malzemeler: [line] }],
          ['recete_oner', { isletmeId: A.businessId, urunAnahtari: 'olmayan ürün', malzemeler: [line] }],
          ['recete_oner', { isletmeId: A.businessId, yariMamulId: flourId, malzemeler: [line] }],
          ['recete_oner', { isletmeId: A.businessId, yariMamulId: doughId, malzemeler: [] }],
          ['recete_oner', { isletmeId: A.businessId, yariMamulId: doughId, malzemeler: [{ ...line, urunId: categoryId }] }],
          ['recete_oner', { isletmeId: A.businessId, yariMamulId: doughId, malzemeler: [{ ...line, fiyat: 3 }] }],
          ['recete_oner', { isletmeId: B.businessId, yariMamulId: doughId, malzemeler: [line] }],
        ] as const;
        for (const [name, args] of bad) expect([name, args, (await call(k2, name, args)).isError]).toEqual([name, args, true]);
        expect(await total()).toBe(before);
      });
    });

    describe('var olan reçete ve seçenek malzemesi', () => {
      let k4: string;
      let sugarId: string;
      let recipeId: string;
      let groupId: string;
      let options: { id: string; name: string }[];
      let kg: string;
      const waiting = async (id: string) => (await api(A).get('/ai/write-actions?status=PENDING').expect(200)).body.items.find((x: { id: string }) => x.id === id);
      const recipe = async (id = recipeId) => (await api(A).get(`/stock/recipes/${id}`).expect(200)).body;
      const main = async () => (await recipe()).lines.map((l: any) => [l.productName, l.quantity, l.wastePercent]);
      const option = async (id: string) => (await recipe(id)).groups.flatMap((g: any) => g.options).filter((o: any) => o.name === 'Büyük').flatMap((o: any) => o.lines.map((l: any) => [l.productName, l.quantity, l.wastePercent]));
      const propose = async (name: string, args: object) => {
        const p = await call(k4, name, args);
        expect(p.content[0].text).toMatch(/önerisi kaydedildi/);
        return p.structuredContent.actionId as string;
      };
      let second: string;

      beforeAll(async () => {
        await api(A).put('/modules/POS').send({ enabled: true }).expect(200);
        kg = (await db.query('SELECT abbreviation AS a FROM stock_units WHERE id = $1', [unitId])).rows[0].a;
        sugarId = (await api(A).post('/stock/products').send({ businessId: A.businessId, categoryId, name: 'Pudra şekeri', unitId }).expect(201)).body.id;
        k4 = (await connect(A, { name: 'Düzelten', categories: ['OPERATIONS'], writeTools: ['recete_guncelle_oner', 'secenek_recetesi_oner'] })).key;
        const cat = (await api(A).post('/pos/menu/categories').send({ businessId: A.businessId, name: 'Fırın' }).expect(201)).body.id;
        const item = async (name: string) => (await api(A).post('/pos/menu/items').send({ businessId: A.businessId, name, price: 5000, taxRateBp: 1000, menuCategoryId: cat }).expect(201)).body;
        const items = [await item('Poğaça'), await item('Açma')];
        const g = (await api(A).post('/pos/option-groups').send({ businessId: A.businessId, name: 'Boy', kind: 'OPTION', minSelect: 1, maxSelect: 1, options: [{ name: 'Küçük' }, { name: 'Büyük', priceDelta: 1000 }] }).expect(201)).body;
        groupId = g.id;
        options = (await api(A).get('/pos/option-groups').query({ businessId: A.businessId }).expect(200)).body.groups.find((x: any) => x.id === g.id).options;
        for (const i of items) await api(A).put(`/pos/menu/items/${i.id}/option-groups`).send({ groupIds: [g.id] }).expect(200);
        const big = options.find((o) => o.name === 'Büyük')!;
        await api(A).put(`/pos/option-groups/${g.id}/options/${big.id}/recipe`).send({ lines: [{ productId: flourId, quantity: 0.05, unitId }] }).expect(200);
        const rows = (await db.query(`SELECT id, name FROM stock_recipes WHERE account_id = $1 AND name IN ('Poğaça', 'Açma')`, [A.accountId])).rows;
        [recipeId, second] = ['Poğaça', 'Açma'].map((n) => rows.find((r) => r.name === n).id);
        const groups = (await recipe()).groups.map((x: any) => ({ name: x.name, options: x.options.map((o: any) => ({ name: o.name, saleKey: o.saleKey, extraPrice: o.extraPrice, lines: o.lines.map(({ productId, quantity, unitId: u }: any) => ({ productId, quantity, unitId: u })) })) }));
        await api(A).put(`/stock/recipes/${recipeId}`).send({ lines: [{ productId: flourId, quantity: 0.1, unitId, wastePercent: 3 }], groups, salePrice: 5000, packagingCost: 50, note: 'Usta notu' }).expect(200);
      });

      it('reçete düzeltmesi: eski ve yeni malzemeler görünür; onaylanınca yalnız malzeme değişir, geri alınınca eskisi döner', async () => {
        const found = (await call(k4, 'kayit_ara', { tur: 'recete', isletmeId: A.businessId, ara: 'poğaça' })).structuredContent.items;
        expect(found).toEqual([expect.objectContaining({ receteId: recipeId, ad: 'Poğaça', malzemeler: [expect.objectContaining({ urunId: flourId, miktar: 0.1, birimId: unitId, fireYuzde: 3 })] })]);
        const id = await propose('recete_guncelle_oner', { receteId: recipeId, malzemeler: [{ urunId: flourId, miktar: 0.12, birimId: unitId }, { urunId: sugarId, miktar: 0.02, birimId: unitId }] });
        expect(await main()).toEqual([['Un', 0.1, 3]]);
        const row = await waiting(id);
        expect(row).toMatchObject({ kind: 'RECIPE_UPDATE', summary: 'Reçete düzeltme önerisi: "Poğaça"' });
        // Yazılmayan fire kayıtlı değerinde kalır ve onaydan önce görünür.
        expect(row.details).toEqual([expect.objectContaining({ field: 'businessId' }), { field: 'name', label: 'Ürün', value: 'Poğaça' }, { field: 'lines', label: 'Malzemeler', value: `Un 0,1 ${kg} (fire %3) → Un 0,12 ${kg} (fire %3), Pudra şekeri 0,02 ${kg}` }, { field: 'note', label: 'Not', value: 'Usta notu' }]);
        await act(id, 'approve').expect(200);
        expect(await main()).toEqual([['Un', 0.12, 3], ['Pudra şekeri', 0.02, 0]]);
        expect(await recipe()).toMatchObject({ salePrice: 5000, packagingCost: 50, note: 'Usta notu' });
        expect(await option(recipeId)).toEqual([['Un', 0.05, 0]]);
        await act(id, 'undo').expect(200);
        expect(await main()).toEqual([['Un', 0.1, 3]]);
        expect(await option(recipeId)).toEqual([['Un', 0.05, 0]]);
      });

      it('öneriden sonra elle değişen reçete ezilmez; onaydan sonra değişen geri alınmaz', async () => {
        const { groups } = await recipe();
        const hand = async (quantity: number) => {
          await api(A).put(`/stock/recipes/${recipeId}`).send({ lines: [{ productId: flourId, quantity, unitId, wastePercent: 3 }], groups: groups.map((x: any) => ({ name: x.name, options: x.options.map((o: any) => ({ name: o.name, saleKey: o.saleKey, extraPrice: o.extraPrice, lines: o.lines.map((l: any) => ({ productId: l.productId, quantity: l.quantity, unitId: l.unitId })) })) })) }).expect(200);
        };
        const id = await propose('recete_guncelle_oner', { receteId: recipeId, malzemeler: [{ urunId: flourId, miktar: 0.2, birimId: unitId }] });
        await hand(0.15);
        expect((await act(id, 'approve').expect(409)).body.code).toBe('AI_WRITE_STALE');
        expect(await main()).toEqual([['Un', 0.15, 3]]);
        expect((await waiting(id)).status).toBe('PENDING');
        await hand(0.1);
        await act(id, 'approve').expect(200);
        await hand(0.3);
        expect((await act(id, 'undo').expect(409)).body.code).toBe('AI_WRITE_LOCKED');
        expect(await main()).toEqual([['Un', 0.3, 3]]);
        await hand(0.1);
      });

      it('seçenek malzemesi: grubu kullanan bütün ürünlere yazılır; geri alınınca her ürün kendi eskisine döner', async () => {
        const found = (await call(k4, 'kayit_ara', { tur: 'secenek', isletmeId: A.businessId, ara: 'büyük' })).structuredContent.items;
        const big = options.find((o) => o.name === 'Büyük')!.id;
        expect(found).toEqual([expect.objectContaining({ secenekId: big, ad: 'Büyük', grup: 'Boy' })]);
        // İki ürünün malzemesi farklıysa ikisi de korunur.
        await db.query(`UPDATE stock_recipe_lines SET quantity = 0.08, base_quantity = 0.08 WHERE recipe_id = $1 AND option_id IS NOT NULL`, [second]);
        const id = await propose('secenek_recetesi_oner', { secenekId: big, malzemeler: [{ urunId: sugarId, miktar: 0.01, birimId: unitId }] });
        expect(await option(second)).toEqual([['Un', 0.08, 0]]);
        const row = await waiting(id);
        expect(row).toMatchObject({ kind: 'OPTION_RECIPE', summary: 'Seçenek malzemesi önerisi: "Boy / Büyük"' });
        const byField = Object.fromEntries(row.details.map((d: any) => [d.field, d.value]));
        expect(byField).toMatchObject({ option: 'Boy / Büyük', lines: `Ürünlere göre farklı → Pudra şekeri 0,01 ${kg}` });
        expect(byField.items.split(', ').sort()).toEqual(['Açma', 'Poğaça']);
        await act(id, 'approve').expect(200);
        for (const r of [recipeId, second]) expect(await option(r)).toEqual([['Pudra şekeri', 0.01, 0]]);
        expect(await main()).toEqual([['Un', 0.1, 3]]);
        await act(id, 'undo').expect(200);
        expect(await option(recipeId)).toEqual([['Un', 0.05, 0]]);
        expect(await option(second)).toEqual([['Un', 0.08, 0]]);
      });

      it('seçenek malzemesi öneriden sonra değişirse ezilmez', async () => {
        const big = options.find((o) => o.name === 'Büyük')!.id;
        const set = (quantity: number) => api(A).put(`/pos/option-groups/${groupId}/options/${big}/recipe`).send({ lines: [{ productId: flourId, quantity, unitId }] }).expect(200);
        await set(0.05);
        const id = await propose('secenek_recetesi_oner', { secenekId: big, malzemeler: [] });
        await set(0.06);
        expect((await act(id, 'approve').expect(409)).body.code).toBe('AI_WRITE_STALE');
        expect(await option(second)).toEqual([['Un', 0.06, 0]]);
        await set(0.05);
        await act(id, 'approve').expect(200);
        expect(await option(second)).toEqual([]);
        await set(0.07);
        expect((await act(id, 'undo').expect(409)).body.code).toBe('AI_WRITE_LOCKED');
      });

      it('geçersiz, değişiklik getirmeyen ya da başka hesabın kaydı öneri bırakmaz', async () => {
        const total = async () => (await api(A).get('/ai/write-actions').expect(200)).body.total;
        const before = await total();
        const big = options.find((o) => o.name === 'Büyük')!.id;
        const line = { urunId: flourId, miktar: 1, birimId: unitId };
        for (const [name, args] of [
          ['recete_guncelle_oner', { receteId: recipeId, malzemeler: [{ ...line, miktar: 0.1 }] }], ['recete_guncelle_oner', { receteId: flourId, malzemeler: [line] }], ['recete_guncelle_oner', { receteId: recipeId, malzemeler: [] }],
          ['recete_guncelle_oner', { receteId: recipeId, malzemeler: [{ ...line, urunId: categoryId }] }],
          ['secenek_recetesi_oner', { secenekId: flourId, malzemeler: [line] }], ['secenek_recetesi_oner', { secenekId: big, malzemeler: [line, line] }], ['secenek_recetesi_oner', { secenekId: big, malzemeler: [{ ...line, birimId: categoryId }] }],
        ] as const) expect([name, args, (await call(k4, name, args)).isError]).toEqual([name, args, true]);
        await api(A).post(`/stock/recipes/${recipeId}/archive`).send({}).expect(200);
        expect((await call(k4, 'recete_guncelle_oner', { receteId: recipeId, malzemeler: [line] })).isError).toBe(true);
        expect(await total()).toBe(before);
      });
    });

    it('stok modülü kapalıyken araçlar görünmez', async () => {
      await api(A).put('/modules/STOCK').send({ enabled: false }).expect(200);
      try {
        expect((await names(key)).filter((x) => x.endsWith('_oner'))).toEqual([]);
      } finally {
        await api(A).put('/modules/STOCK').send({ enabled: true }).expect(200);
      }
      expect(await names(key)).toEqual(expect.arrayContaining(['satir_eslemesi_oner', 'stok_kalemi_oner']));
    });
  });

  // -------------------------------------------------------------------------
  describe('yazma kaydı süzgeci', () => {
    let W: SignedUp & Person;
    let other: Person;
    const seed = (n: number, v: { at: string; kind?: string; status?: string; decider?: string | null; membershipId: string; summary: string }) =>
      db.query(
        `INSERT INTO ai_write_actions (id, account_id, membership_id, source, tool, kind, status, summary, payload, decided_by_id, decided_at, created_at)
         SELECT gen_random_uuid(), $1, $2, 'MCP', 'cari_kart_oner', $3, $4, $5 || g, '{}', $6::uuid, CASE WHEN $6 IS NULL THEN NULL ELSE now() END, $7::timestamptz AT TIME ZONE 'UTC'
           FROM generate_series(1, $8) g`,
        [W.accountId, v.membershipId, v.kind ?? 'PARTY_CREATE', v.status ?? 'APPLIED', v.summary, v.decider ?? null, v.at, n],
      );
    const both = async (q: string, p: { token: string } = W) => {
      const list = (await api(p, W).get(`/ai/write-actions?pageSize=100&${q}`).expect(200)).body;
      const csv = (await api(p, W).get(`/ai/write-actions/export?format=csv&${q}`).expect(200)).text;
      const rows = csv.split(/\r?\n/).slice(1).filter(Boolean);
      expect(rows).toHaveLength(list.total);
      if (list.total <= 100) expect(rows.map((r) => /(?:Bir|İki|Üç)-?\d*/.exec(r)?.[0])).toEqual(list.items.map((i: any) => i.summary));
      return list;
    };

    beforeAll(async () => {
      const owner = await signup(app, 'Kayıtlı Kafe');
      W = { ...owner, membershipId: (await db.query('SELECT id FROM memberships WHERE account_id = $1', [owner.accountId])).rows[0].id };
      await api(W, W).put('/modules/AI').send({ enabled: true }).expect(200);
      other = await member('Karar Veren', [...perms(['AI_USE', 'AI_CONNECT', 'AI_MANAGE'], 'ACCOUNT')], W);
      // 10 Mart gece yarısı İstanbul saatiyle 9 Mart 21.00 UTC'dir.
      await seed(1, { at: '2027-03-09T20:59:59Z', membershipId: W.membershipId, decider: W.membershipId, summary: 'Bir-' });
      await seed(2, { at: '2027-03-09T21:00:00Z', membershipId: W.membershipId, decider: other.membershipId, summary: 'İki-' });
      await seed(1, { at: '2027-03-11T10:00:00Z', kind: 'INVOICE_DRAFT', membershipId: W.membershipId, summary: 'Üç-' });
    });

    it('tarih, işlem türü ve onaylayan listede ve dosyada aynı sonucu verir', async () => {
      expect((await both('')).total).toBe(4);
      expect((await both('from=2027-03-10&to=2027-03-10')).items.map((i: any) => i.summary).sort()).toEqual(['İki-1', 'İki-2']);
      expect((await both('to=2027-03-09')).total).toBe(1);
      expect((await both('from=2027-03-11')).total).toBe(1);
      expect((await both('kind=INVOICE_DRAFT')).items.map((i: any) => i.summary)).toEqual(['Üç-1']);
      expect((await both(`decidedById=${other.membershipId}`)).total).toBe(2);
      const list = await both(`kind=PARTY_CREATE&decidedById=${W.membershipId}&from=2027-03-01&to=2027-03-31`);
      expect(list.total).toBe(1);
      expect(list.deciders.map((d: any) => d.id).sort()).toEqual([W.membershipId, other.membershipId].sort());
      expect(list.kinds.find((k: any) => k.key === 'LINE_MATCH')).toBeTruthy();
      for (const q of ['from=2027-03-12&to=2027-03-10', 'from=dun', 'from=2027-02-31', 'kind=HEPSI', 'decidedById=x']) {
        await api(W, W).get(`/ai/write-actions?${q}`).expect(400);
        await api(W, W).get(`/ai/write-actions/export?${q}`).expect(400);
      }
    });

    it('sayfalar aynı anda yazılanları yinelemez; dosya beş bin satırda kesilmez', async () => {
      await seed(5100, { at: '2027-04-01T10:00:00Z', membershipId: W.membershipId, summary: 'Bir-' });
      const page = async (n: number) => (await api(W, W).get(`/ai/write-actions?pageSize=100&from=2027-04-01&page=${n}`).expect(200)).body.items.map((i: any) => i.id);
      const ids = [...(await page(1)), ...(await page(2)), ...(await page(3))];
      expect(new Set(ids).size).toBe(300);
      expect((await both('from=2027-04-01')).total).toBe(5100);
    });

    it('başka hesabın ve başkasının kaydı süzgeçle de görünmez', async () => {
      expect((await api(B, B).get(`/ai/write-actions?decidedById=${W.membershipId}`).expect(200)).body).toMatchObject({ total: 0, deciders: [] });
      const mine = (await api(other, W).get(`/ai/write-actions?decidedById=${other.membershipId}`).expect(200)).body;
      expect(mine).toMatchObject({ total: 0, deciders: [] });
      expect((await api(other, W).get(`/ai/write-actions?all=true&decidedById=${other.membershipId}`).expect(200)).body.total).toBe(2);
    });
  });

  // -------------------------------------------------------------------------
  describe('çağrı kaydı', () => {
    let K: SignedUp;
    let person: Person;
    let one: { id: string };
    let two: { id: string };
    let hers: { id: string };
    const seed = (id: string, at: string, n: number, ok = true, tool: string | null = 'revenue_today') =>
      db.query(
        `INSERT INTO ai_connection_calls (id, account_id, connection_id, method, tool, ok, error, duration_ms, created_at)
         SELECT gen_random_uuid(), $1, $2, 'tools/call', $3, $4, CASE WHEN $4 THEN NULL ELSE 'Araç hata döndürdü' END, 10, $5::timestamptz AT TIME ZONE 'UTC' FROM generate_series(1, $6)`,
        [K.accountId, id, tool, ok, at, n],
      );
    const calls = async (q: string, p: { token: string } = K) => {
      const b = (await api(p, K).get(`/ai/connections/calls?${q}`).expect(200)).body;
      expect(b.days.reduce((s: number, d: any) => s + d.calls, 0)).toBe(b.total);
      expect(b.days.reduce((s: number, d: any) => s + d.errors, 0)).toBe(b.errors);
      return b;
    };
    const MART = 'from=2027-03-01&to=2027-03-31';

    beforeAll(async () => {
      K = await signup(app, 'Çağrılı Kafe');
      await api(K, K).put('/modules/AI').send({ enabled: true }).expect(200);
      person = await member('Çağıran', perms(['AI_USE', 'AI_CONNECT']), K);
      one = await connect(K, { name: 'Birinci' }, K);
      two = await connect(K, { name: 'İkinci' }, K);
      hers = await connect(person, { name: 'Onunki' }, K);
      await seed(one.id, '2027-03-09T20:59:59Z', 3);
      await seed(one.id, '2027-03-09T21:00:00Z', 130);
      await seed(two.id, '2027-03-10T09:00:00Z', 2, false, 'critical_stock');
      await seed(hers.id, '2027-03-10T09:00:00Z', 7);
    });

    it('tarih, bağlantı ve hata ile süzülür, sayfalanır; günlük sayılar listeyle tutar', async () => {
      const all = await calls(`${MART}&pageSize=50`);
      expect(all).toMatchObject({ total: 135, errors: 2, page: 1, pageSize: 50, from: '2027-03-01', to: '2027-03-31' });
      expect(all.days.filter((d: any) => d.calls)).toEqual([{ day: '2027-03-09', calls: 3, errors: 0 }, { day: '2027-03-10', calls: 132, errors: 2 }]);
      expect(all.days).toHaveLength(31);
      const seen = new Set<string>();
      for (const page of [1, 2, 3]) for (const i of (await calls(`${MART}&pageSize=50&page=${page}`)).items) seen.add(i.id);
      expect(seen.size).toBe(135);
      expect((await calls(`${MART}&connectionId=${two.id}`)).items.map((i: any) => i.connectionName)).toEqual(['İkinci', 'İkinci']);
      expect((await calls(`${MART}&result=error`)).items.every((i: any) => !i.ok && i.tool === 'critical_stock' && i.error)).toBe(true);
      expect((await calls(`${MART}&result=ok`)).total).toBe(133);
      expect((await calls(`${MART}&tool=critical_stock`)).total).toBe(2);
      expect((await calls('from=2027-03-09&to=2027-03-09')).total).toBe(3);
      for (const q of ['from=2027-03-12&to=2027-03-10', 'from=2020-01-01&to=2027-01-01', 'from=2027-02-31', 'result=belki', 'connectionId=x', 'pageSize=500']) await api(K, K).get(`/ai/connections/calls?${q}`).expect(400);
    });

    it('kişi yalnız kendi bağlantısını, yönetici all=true ile hepsini görür; başka hesap göremez', async () => {
      expect((await calls(MART, person)).total).toBe(7);
      await api(person, K).get(`/ai/connections/calls?${MART}&connectionId=${one.id}`).expect(404);
      await api(person, K).get(`/ai/connections/calls?${MART}&all=true`).expect(403);
      expect((await calls(`${MART}&all=true`)).total).toBe(142);
      expect((await calls(`${MART}&all=true&connectionId=${hers.id}`)).items[0]).toMatchObject({ connectionName: 'Onunki', personName: 'Çağıran' });
      await api(B, B).get(`/ai/connections/calls?${MART}&all=true&connectionId=${one.id}`).expect(404);
      expect((await api(B, B).get(`/ai/connections/calls?${MART}&all=true`).expect(200)).body.total).toBe(0);
    });

    it('gerçek çağrı bugünün kaydına düşer', async () => {
      const c = await connect(K, { name: 'Canlı' }, K);
      await rpc(c.key, 'tools/list').expect(200);
      await rpc(c.key, 'olmayan').expect(200);
      expect(await calls(`connectionId=${c.id}`)).toMatchObject({ total: 2, errors: 1, to: istDay(0) });
    });
  });
});
