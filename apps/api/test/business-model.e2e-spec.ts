import type { INestApplication } from '@nestjs/common';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from 'pg';
import request from 'supertest';

import { totpCode } from '../src/platform/totp';
import { as, createTestApp, signup, testEnv, uniqueEmail, uniquePhone, type SignedUp } from './helpers';

const cli = require('../scripts/platform-admin.js');

describe('İşletme türü: tek işletme, çok şubeli, franchise', () => {
  let app: INestApplication;
  let db: Client;
  const reason = 'Sözleşme imzalandı, franchise yapısına geçiyor';

  async function platform(role: string) {
    const who = await signup(app);
    await cli.run(testEnv().ownerUrl, { command: 'ekle', email: who.email, role }, () => undefined);
    const api = as(app, who.token);
    const setup = await api.post('/platform/2fa/setup').send({ password: 'parola-12345' }).expect(200);
    const session = await api.post('/platform/2fa/confirm').send({ code: totpCode(setup.body.secret, new Date()) }).expect(200);
    const wrap = (r: request.Test) => r.set('Authorization', 'Bearer ' + who.token).set('X-Platform-Session', session.body.platformSession);
    const server = () => request(app.getHttpServer());
    return {
      userId: who.userId,
      convert: (id: string, body: object) => wrap(server().put('/platform/accounts/' + id + '/franchise/business-model')).send(body),
      franchise: (id: string) => wrap(server().get('/platform/accounts/' + id + '/franchise')),
      list: (q: string) => wrap(server().get('/platform/accounts?q=' + encodeURIComponent(q))),
    };
  }

  const model = async (accountId: string) =>
    (await db.query('SELECT business_model FROM accounts WHERE id = $1', [accountId])).rows[0].business_model as string;

  function signupBody(extra: object) {
    return {
      fullName: 'Hesap Sahibi', email: uniqueEmail('tur'), phone: uniquePhone(), password: 'parola-12345',
      businessName: 'Tür Kafe', acceptTerms: true, acceptPrivacyNotice: true, ...extra,
    };
  }

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  it('kayıtta tek işletme ya da çok şubeli seçilir; franchise seçilemez; tür erişim yanıtında gelir', async () => {
    const server = () => request(app.getHttpServer());
    const plain = await server().post('/auth/signup').send(signupBody({})).expect(201);
    expect(await model(plain.body.account.id)).toBe('SINGLE');
    const multi = await server().post('/auth/signup').send(signupBody({ businessModel: 'MULTI_BRANCH' })).expect(201);
    expect(await model(multi.body.account.id)).toBe('MULTI_BRANCH');
    const single = await server().post('/auth/signup').send(signupBody({ businessModel: 'SINGLE' })).expect(201);
    expect(await model(single.body.account.id)).toBe('SINGLE');
    for (const businessModel of ['FRANCHISE', 'BAŞKA', 1]) {
      await server().post('/auth/signup').send(signupBody({ businessModel })).expect(400);
    }
    const access = await as(app, multi.body.accessToken, multi.body.account.id).get('/me/access').expect(200);
    expect(access.body.account.businessModel).toBe('MULTI_BRANCH');
    const created = await db.query(
      `SELECT meta FROM audit_logs WHERE account_id = $1 AND action = 'account.created'`, [multi.body.account.id]);
    expect(created.rows[0].meta).toMatchObject({ businessModel: 'MULTI_BRANCH' });
  });

  it('franchise uçları yalnız franchise hesapta açık; şube ayarı yazmak tek işletmede kapalı', async () => {
    const o = await signup(app);
    const api = as(app, o.token, o.accountId);
    const policy = '/modules/branches/' + o.branchId + '/policy';
    await api.get('/modules/franchise').expect(403);
    await api.put('/modules/franchise/POS').send({ revision: 0, rule: { payer: 'BRANCH', approvalRequired: false, allowed: true } }).expect(403);
    await api.get('/modules/franchise-requests').expect(403);
    await api.post('/modules/franchise-requests').send({ branchId: o.branchId, module: 'POS', reason: 'Kasa lazım' }).expect(403);
    await api.get(policy).expect(200);
    const closed = await api.put(policy).send({ revision: 0, blocked: ['POS'] }).expect(403);
    expect(closed.body.message).toMatch(/tek işletmeli/);

    await api.put('/account/business-model').send({ businessModel: 'MULTI_BRANCH' }).expect(200);
    await api.put(policy).send({ revision: 0, blocked: ['POS'] }).expect(200);
    await api.get('/modules/franchise').expect(403);

    await db.query(`UPDATE accounts SET business_model = 'FRANCHISE' WHERE id = $1`, [o.accountId]);
    await api.get('/modules/franchise').expect(200);
    await api.get('/modules/franchise-requests').expect(200);
    expect((await db.query('SELECT count(*)::int AS n FROM franchise_module_rules WHERE account_id = $1', [o.accountId])).rows[0].n).toBe(0);
  });

  it('tür değişince modül hakları ve şube çalışma durumu aynı kalır', async () => {
    const o = await signup(app);
    const api = as(app, o.token, o.accountId);
    const snapshot = async () => ({
      modules: (await api.get('/modules').expect(200)).body,
      access: (await api.get('/me/access').expect(200)).body.modules,
      runtime: { ...(await api.get('/modules/branches/' + o.branchId + '/runtime').expect(200)).body, checkedAt: undefined },
    });
    const before = await snapshot();
    for (const next of ['MULTI_BRANCH', 'FRANCHISE', 'SINGLE']) {
      await db.query(`UPDATE accounts SET business_model = $2::"AccountBusinessModel" WHERE id = $1`, [o.accountId, next]);
      expect(await snapshot()).toEqual(before);
    }
  });

  it('sahip tek işletmeden çok şubeliye geçer; dönüş yalnız tek etkin şubede; franchise müşteriye kapalı', async () => {
    const o = await signup(app);
    const api = as(app, o.token, o.accountId);
    const path = '/account/business-model';
    await api.put(path).send({ businessModel: 'FRANCHISE' }).expect(400);
    await api.put(path).send({ businessModel: 'MULTI_BRANCH', expected: 'MULTI_BRANCH' }).expect(409);
    await api.put(path).send({ businessModel: 'MULTI_BRANCH', expected: 'SINGLE' }).expect(200, { businessModel: 'MULTI_BRANCH', changed: true });
    await api.put(path).send({ businessModel: 'MULTI_BRANCH' }).expect(200, { businessModel: 'MULTI_BRANCH', changed: false });

    const second = (await api.post('/branches').send({ businessId: o.businessId, name: 'İkinci şube' }).expect(201)).body.id;
    const back = await api.put(path).send({ businessModel: 'SINGLE' }).expect(409);
    expect(back.body.message).toMatch(/arşivleyin/);
    await api.post('/branches/' + second + '/archive').expect((r) => expect([200, 201]).toContain(r.status));
    await api.put(path).send({ businessModel: 'SINGLE' }).expect(200, { businessModel: 'SINGLE', changed: true });

    const trail = await db.query(
      `SELECT actor_user_id AS user_id, meta FROM audit_logs WHERE account_id = $1 AND action = 'account.business_model_changed' ORDER BY created_at`, [o.accountId]);
    expect(trail.rows.map((r) => [r.user_id, r.meta.from, r.meta.to])).toEqual([
      [o.userId, 'SINGLE', 'MULTI_BRANCH'], [o.userId, 'MULTI_BRANCH', 'SINGLE'],
    ]);

    // Franchise hesapta sahip de türü değiştiremez (yalnız destek ekibi).
    await db.query(`UPDATE accounts SET business_model = 'FRANCHISE' WHERE id = $1`, [o.accountId]);
    await api.put(path).send({ businessModel: 'MULTI_BRANCH' }).expect(403);
    await api.put(path).send({ businessModel: 'SINGLE' }).expect(403);
    expect(await model(o.accountId)).toBe('FRANCHISE');
  });

  it('tek işletme ikinci şubeyi açınca ya da arşivden geri alınca çok şubeli olur', async () => {
    const o = await signup(app);
    const api = as(app, o.token, o.accountId);
    const added = (await api.post('/branches').send({ businessId: o.businessId, name: 'Yeni şube' }).expect(201)).body.id;
    expect(await model(o.accountId)).toBe('MULTI_BRANCH');
    const auto = await db.query(
      `SELECT meta FROM audit_logs WHERE account_id = $1 AND action = 'account.business_model_changed'`, [o.accountId]);
    expect(auto.rows).toEqual([{ meta: { from: 'SINGLE', to: 'MULTI_BRANCH', reason: 'second_branch' } }]);

    await api.post('/branches/' + added + '/archive').expect((r) => expect([200, 201]).toContain(r.status));
    await api.put('/account/business-model').send({ businessModel: 'SINGLE' }).expect(200);
    await api.post('/branches/' + added + '/restore').expect((r) => expect([200, 201]).toContain(r.status));
    expect(await model(o.accountId)).toBe('MULTI_BRANCH');
  });

  describe('platform', () => {
    let admin: Awaited<ReturnType<typeof platform>>;
    let owner: SignedUp;

    beforeAll(async () => {
      admin = await platform('yonetici');
      owner = await signup(app, 'Çevrilecek Zincir');
    });

    it('destek ve operasyon görevlisi ile müşteri türü çeviremez', async () => {
      const body = { businessModel: 'FRANCHISE', expected: 'SINGLE', reason };
      for (const role of ['destek', 'operasyon']) {
        await (await platform(role)).convert(owner.accountId, body).expect(403);
      }
      await as(app, owner.token, owner.accountId).put('/platform/accounts/' + owner.accountId + '/franchise/business-model').send(body).expect(403);
      expect(await model(owner.accountId)).toBe('SINGLE');
    });

    it('yönetici gerekçeyle franchise yapar, geri alır; kayıt düşer, eşzamanlı değişikliği reddeder', async () => {
      const { accountId } = owner;
      for (const bad of [undefined, 'kısa', 'a'.repeat(301)]) {
        await admin.convert(accountId, { businessModel: 'FRANCHISE', expected: 'SINGLE', reason: bad }).expect(400);
      }
      await admin.convert(accountId, { businessModel: 'FRANCHISE', expected: 'MULTI_BRANCH', reason }).expect(409);
      await admin.convert(accountId, { businessModel: 'FRANCHISE', expected: 'SINGLE', reason }).expect(200, { businessModel: 'FRANCHISE', changed: true });
      expect((await admin.franchise(accountId).expect(200)).body.businessModel).toBe('FRANCHISE');
      await as(app, owner.token, accountId).get('/modules/franchise').expect(200);

      const api = as(app, owner.token, accountId);
      await api.post('/branches').send({ businessId: owner.businessId, name: 'Bayi' }).expect(201);
      expect(await model(accountId)).toBe('FRANCHISE');
      await admin.convert(accountId, { businessModel: 'SINGLE', expected: 'FRANCHISE', reason }).expect(409);
      await admin.convert(accountId, { businessModel: 'MULTI_BRANCH', expected: 'FRANCHISE', reason }).expect(200, { businessModel: 'MULTI_BRANCH', changed: true });
      await api.get('/modules/franchise').expect(403);

      const logs = await db.query(
        `SELECT actor_user_id, reason, meta FROM platform_audit_logs WHERE account_id = $1 AND action = 'account.business_model_changed' ORDER BY created_at`, [accountId]);
      expect(logs.rows.map((r) => [r.actor_user_id, r.reason, r.meta.from, r.meta.to])).toEqual([
        [admin.userId, reason, 'SINGLE', 'FRANCHISE'], [admin.userId, reason, 'FRANCHISE', 'MULTI_BRANCH'],
      ]);
      const tenant = await db.query(
        `SELECT actor_user_id AS user_id, meta FROM audit_logs WHERE account_id = $1 AND action = 'platform.business_model_changed' ORDER BY created_at`, [accountId]);
      expect(tenant.rows.map((r) => [r.user_id, r.meta.to])).toEqual([[null, 'FRANCHISE'], [null, 'MULTI_BRANCH']]);

      const listed = (await admin.list(accountId).expect(200)).body.items;
      expect(listed).toEqual([expect.objectContaining({ id: accountId, business_model: 'MULTI_BRANCH' })]);
    });
  });

  it('göç doldurması: çok etkin şube çok şubeli, franchise kaydı olan franchise olur', async () => {
    const sql = readFileSync(join(__dirname, '..', 'prisma', 'migrations', '20270301007200_account_business_model', 'migration.sql'), 'utf8');
    const updates = sql.split(';').map((s) => s.replace(/^\s*(--.*\n\s*)*/g, '').trim()).filter((s) => s.startsWith('UPDATE "accounts"'));
    expect(updates).toHaveLength(2);
    const scoped = updates.map((u) => {
      const at = u.indexOf(' WHERE ');
      return u.slice(0, at) + ' WHERE a."id" = ANY($1::uuid[]) AND (' + u.slice(at + 7) + ')';
    });

    const single = await signup(app);
    const multi = await signup(app);
    const archived = await signup(app);
    const ruled = await signup(app);
    const requested = await signup(app);
    await as(app, multi.token, multi.accountId).post('/branches').send({ businessId: multi.businessId, name: 'Ek' }).expect(201);
    const extra = (await as(app, archived.token, archived.accountId).post('/branches').send({ businessId: archived.businessId, name: 'Kapandı' }).expect(201)).body.id;
    await as(app, archived.token, archived.accountId).post('/branches/' + extra + '/archive').expect((r) => expect([200, 201]).toContain(r.status));
    await db.query(`INSERT INTO franchise_module_rules (account_id, branch_id, module, payer, approval_required, allowed, revision)
      VALUES ($1, NULL, 'POS', 'MASTER', true, true, 1)`, [ruled.accountId]);
    await db.query(`INSERT INTO franchise_module_requests (id, account_id, branch_id, module, payer, requested_by, reason)
      VALUES (gen_random_uuid(), $1, $2, 'POS', 'MASTER', $3, 'Kasa gerekiyor')`, [requested.accountId, requested.branchId, requested.userId]);

    const ids = [single, multi, archived, ruled, requested].map((s) => s.accountId);
    await db.query(`UPDATE accounts SET business_model = 'SINGLE' WHERE id = ANY($1::uuid[])`, [ids]);
    for (const u of scoped) await db.query(u, [ids]);
    expect(await Promise.all(ids.map(model))).toEqual(['SINGLE', 'MULTI_BRANCH', 'SINGLE', 'FRANCHISE', 'FRANCHISE']);
  });
});
