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
      for (const body of [{ categories: [] }, { allCategories: false }, { name: 'Yeni ekran' }, { categories: [], allCategories: false }]) {
        const r = await approve(body).expect(400);
        expect(r.body.code).toBe('AI_CATEGORY_REQUIRED');
      }
      expect((await approve({ categories: ['SALES'], allCategories: true }).expect(400)).body.code).toBe('AI_CATEGORY_CONFLICT');
      for (const body of [{ name: 'x', categories: [] }, { name: 'x', allCategories: false }]) {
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
});
