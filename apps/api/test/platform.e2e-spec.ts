/**
 * 18. aşama: platform yöneticisi (süper yönetici) paneli.
 * Yöneticilik betikle verilir, 2FA zorunlu, her işlem kayda geçer,
 * salt okunur görüntüleme gerçekten salt okunur ve süreli.
 */
import { createHash } from 'node:crypto';

import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { MemoryMailSender } from '../src/mail/mail';
import { totpCode } from '../src/platform/totp';
import { addTillPerson, as, createTestApp, signup, SignedUp, testEnv } from './helpers';

// Sunucu betiği (CommonJS).
// eslint-disable-next-line @typescript-eslint/no-require-imports
const platformAdminCli = require('../scripts/platform-admin.js') as {
  run: (url: string, opts: { command: string; email?: string; role: string }, out?: (s: string) => void) => Promise<unknown>;
};

describe('platform yöneticisi paneli', () => {
  let app: INestApplication;
  let owner: Client;
  const mail = new MemoryMailSender();
  let admin: SignedUp; // ADMIN rolü
  let support: SignedUp; // SUPPORT rolü
  let tenant: SignedUp; // sıradan müşteri hesabı
  let other: SignedUp; // başka bir müşteri
  let adminSecret: string;
  let adminSession: string;
  let supportSession: string;
  let ops: SignedUp;
  let opsSession: string;

  const quiet = () => undefined;
  const cli = (command: string, email: string, role = 'destek') =>
    platformAdminCli.run(testEnv().ownerUrl, { command, email, role }, quiet);

  /** Platform isteği: kişi jetonu + yönetici oturumu. */
  const pf = (who: SignedUp, session?: string) => {
    const server = app.getHttpServer();
    const wrap = (r: request.Test) => {
      r.set('Authorization', `Bearer ${who.token}`);
      if (session) r.set('X-Platform-Session', session);
      return r;
    };
    return {
      get: (url: string) => wrap(request(server).get(url)),
      patch: (url: string) => wrap(request(server).patch(url)),
      post: (url: string) => wrap(request(server).post(url)),
    };
  };

  /** 2FA'yı kurar, yönetici oturumunu döner. */
  async function enroll(who: SignedUp) {
    const setup = await pf(who).post('/platform/2fa/setup').send({ password: 'parola-12345' }).expect(200);
    expect(setup.body.otpauthUri).toMatch(/^otpauth:\/\/totp\//);
    const res = await pf(who).post('/platform/2fa/confirm').send({ code: totpCode(setup.body.secret, new Date()) }).expect(200);
    return { secret: setup.body.secret as string, session: res.body.platformSession as string };
  }

  beforeAll(async () => {
    app = await createTestApp({ mail });
    owner = new Client({ connectionString: testEnv().ownerUrl });
    await owner.connect();
    admin = await signup(app, 'Platform Ofisi');
    support = await signup(app, 'Destek Ofisi');
    tenant = await signup(app, 'Müşteri Pastanesi');
    other = await signup(app, 'Başka Büfe');
    await cli('ekle', admin.email, 'yonetici');
    await cli('ekle', support.email, 'destek');
  });

  afterAll(async () => {
    await owner.end();
    await app.close();
  });

  it('yönetici olmayan kişi platform alanına giremez (uç ve veritabanı)', async () => {
    const me = await pf(tenant).get('/platform/me').expect(200);
    expect(me.body).toEqual({ isPlatformAdmin: false });
    await pf(tenant).get('/platform/overview').expect(403);
    await pf(tenant).post('/platform/2fa/setup').send({ password: 'parola-12345' }).expect(403);

    // Uygulama rolüyle doğrudan veritabanı fonksiyonu: yönetici değilse reddedilir.
    const appDb = new Client({ connectionString: testEnv().appUrl });
    await appDb.connect();
    try {
      await appDb.query('BEGIN');
      await appDb.query(`SELECT set_config('app.user_id', $1, true), set_config('app.account_id', '', true)`, [tenant.userId]);
      await expect(appDb.query(`SELECT * FROM platform_accounts(NULL, 'all', now()::timestamp, 10, 0)`)).rejects.toThrow(/platform_admin_required/);
      await appDb.query('ROLLBACK');
      // Uygulama rolü yönetici ekleyemez.
      await appDb.query('BEGIN');
      await appDb.query(`SELECT set_config('app.user_id', $1, true)`, [tenant.userId]);
      await expect(
        appDb.query(`INSERT INTO platform_admins (id, user_id, role, updated_at) VALUES (gen_random_uuid(), $1, 'ADMIN', now())`, [tenant.userId]),
      ).rejects.toThrow(/permission denied/);
      await appDb.query('ROLLBACK');
    } finally {
      await appDb.end();
    }
  });

  it('yönetici 2FA kurmadan panele giremez; kurulum parola ve doğru kod ister', async () => {
    const me = await pf(admin).get('/platform/me').expect(200);
    expect(me.body).toMatchObject({ isPlatformAdmin: true, role: 'ADMIN', twoFactorEnabled: false });
    const r = await pf(admin).get('/platform/overview').expect(403);
    expect(r.body.code).toBe('PLATFORM_2FA_SETUP_REQUIRED');

    await pf(admin).post('/platform/2fa/setup').send({ password: 'yanlis-parola' }).expect(400);
    const setup = await pf(admin).post('/platform/2fa/setup').send({ password: 'parola-12345' }).expect(200);
    await pf(admin).post('/platform/2fa/confirm').send({ code: '000000' }).expect(400);
    const ok = await pf(admin).post('/platform/2fa/confirm').send({ code: totpCode(setup.body.secret, new Date()) }).expect(200);
    adminSecret = setup.body.secret;
    adminSession = ok.body.platformSession;
    // İkinci kurulum denemesi reddedilir (sıfırlama sunucudan).
    await pf(admin).post('/platform/2fa/setup').send({ password: 'parola-12345' }).expect(409);

    // Oturum olmadan 401; oturumla 200.
    const noSession = await pf(admin).get('/platform/overview').expect(401);
    expect(noSession.body.code).toBe('PLATFORM_SESSION_REQUIRED');
    const ov = await pf(admin, adminSession).get('/platform/overview').expect(200);
    expect(ov.body.accounts).toBeGreaterThanOrEqual(4);

    // Yönetici oturum jetonu normal oturum jetonu yerine geçmez.
    await request(app.getHttpServer()).get('/me').set('Authorization', `Bearer ${adminSession}`).expect(401);
    // Başkasının yönetici oturumu kullanılamaz.
    await pf(support, adminSession).get('/platform/overview').expect(403); // destek henüz 2FA kurmadı
    const s = await enroll(support);
    supportSession = s.session;
    await pf(support, adminSession).get('/platform/overview').expect(401);
    await pf(support, supportSession).get('/platform/overview').expect(200);
  });

  it('aynı doğrulama kodu ikinci kez oturum açmaz', async () => {
    const step = Math.floor(Date.now() / 1000 / 30);
    // Kurulumda kullanılan adımdan sonraki bir kod; ilk kullanım geçer, ikincisi reddedilir.
    const code = totpCode(adminSecret, new Date((step + 1) * 30_000));
    await pf(admin).post('/platform/session').send({ code }).expect(200);
    await pf(admin).post('/platform/session').send({ code }).expect(400);
  });

  it('hesapları arar ve süzer; ayrıntıyı gösterir', async () => {
    const list = await pf(admin, adminSession).get('/platform/accounts').query({ q: 'pastanesi' }).expect(200);
    expect(list.body.items.map((a: { id: string }) => a.id)).toContain(tenant.accountId);
    expect(list.body.items.map((a: { id: string }) => a.id)).not.toContain(other.accountId);
    const row = list.body.items.find((a: { id: string }) => a.id === tenant.accountId);
    expect(row).toMatchObject({ status: 'TRIAL', branch_count: 1, business_count: 1, owner_email: tenant.email });
    expect(row.effective.status).toBe('TRIAL');

    const byEmail = await pf(admin, adminSession).get('/platform/accounts').query({ q: tenant.email }).expect(200);
    expect(byEmail.body.items).toHaveLength(1);
    const trials = await pf(admin, adminSession).get('/platform/accounts').query({ filter: 'trial', limit: 200 }).expect(200);
    expect(trials.body.items.map((a: { id: string }) => a.id)).toContain(tenant.accountId);
    const suspended = await pf(admin, adminSession).get('/platform/accounts').query({ filter: 'suspended', limit: 200 }).expect(200);
    expect(suspended.body.items.map((a: { id: string }) => a.id)).not.toContain(tenant.accountId);
    await pf(admin, adminSession).get('/platform/accounts').query({ filter: 'hepsi' }).expect(400);

    const detail = await pf(support, supportSession).get(`/platform/accounts/${tenant.accountId}`).expect(200);
    expect(detail.body.account.name).toBe('Müşteri Pastanesi');
    expect(detail.body.members[0]).toMatchObject({ email: tenant.email, isOwner: true });
    expect(detail.body.branches).toHaveLength(1);
    await pf(support, supportSession).get('/platform/accounts/00000000-0000-4000-8000-000000000000').expect(404);
  });

  it('hesap ayrıntısında e-postasız kasa personeli boş e-posta ve giriş biçimiyle görünür', async () => {
    const till = await addTillPerson(other, 'Kasım Kasa');
    const detail = await pf(support, supportSession).get(`/platform/accounts/${other.accountId}`).expect(200);
    expect(detail.body.members.find((m: { id: string }) => m.id === till.membershipId)).toMatchObject({ fullName: 'Kasım Kasa', email: '', phone: null, loginType: 'TILL', emailVerified: false });
    expect(detail.body.members[0]).toMatchObject({ email: other.email, loginType: 'PANEL' });
  });

  it('portföyde şube arar, süreyi ve kapasiteyi tüm listeye uygular, destekten mali filtreleri gizler', async () => {
    const root = pf(admin, adminSession);
    const tech = pf(support, supportSession);
    const portfolio = (filter: string, q = other.accountId) =>
      root.get('/platform/accounts').query({ filter, q, limit: 1 }).expect(200);
    const row = await owner.query('SELECT trial_ends_at, created_at FROM accounts WHERE id = $1', [other.accountId]);
    const branch = await owner.query('SELECT id, name FROM branches WHERE account_id = $1 LIMIT 1', [other.accountId]);
    try {
      await owner.query("UPDATE accounts SET trial_ends_at = now() + interval '1 day', created_at = now() - interval '8 days' WHERE id = $1", [other.accountId]);
      await owner.query("UPDATE branches SET name = 'PortfoyGunes' WHERE id = $1", [branch.rows[0].id]);
      expect((await portfolio('trial_ending_3d', 'gunes')).body.items[0].id).toBe(other.accountId);
      expect((await portfolio('new_7d')).body.total).toBe(0);
      expect((await portfolio('new_7d', tenant.accountId)).body.total).toBe(1);
      for (const key of ['no_branch', 'multi_branch', 'at_capacity']) expect((await portfolio(key)).body.total).toBe(0);
      for (const filter of ['active', 'past_due', 'at_capacity']) await tech.get('/platform/accounts').query({ filter }).expect(403);
      await owner.query("UPDATE accounts SET trial_ends_at = now() + interval '4 days' WHERE id = $1", [other.accountId]);
      expect((await portfolio('trial_ending_3d')).body.total).toBe(0);
      await owner.query("UPDATE accounts SET trial_ends_at = now() - interval '1 day' WHERE id = $1", [other.accountId]);
      expect((await portfolio('trial_ending_3d')).body.total).toBe(0);
      const logs = await owner.query("SELECT meta FROM platform_audit_logs WHERE action = 'accounts.listed' AND actor_user_id = $1 ORDER BY created_at DESC LIMIT 1", [admin.userId]);
      expect(logs.rows[0].meta).toMatchObject({ searched: true, filter: 'trial_ending_3d' });
      expect(logs.rows[0].meta).not.toHaveProperty('q');
    } finally {
      await owner.query('UPDATE accounts SET trial_ends_at = $2, created_at = $3 WHERE id = $1', [other.accountId, row.rows[0].trial_ends_at, row.rows[0].created_at]);
      await owner.query('UPDATE branches SET name = $2 WHERE id = $1', [branch.rows[0].id, branch.rows[0].name]);
    }
  });

  it('yalnız şirket sahibi, doğrulanmış kullanıcıyı kısıtlı rolle ekleyebilir', async () => {
    const root = pf(admin, adminSession);
    const pending = await signup(app, 'Onaysız', undefined, { verified: false, salesModule: false });
    ops = await signup(app, 'Operasyon');
    await root.post('/platform/staff').send({ email: pending.email, role: 'SUPPORT' }).expect(409);
    await root.post('/platform/staff').send({ email: ops.email, role: 'ADMIN' }).expect(400);
    await root.patch('/platform/staff/' + admin.userId).send({ disabled: true }).expect(409);
    await root.post('/platform/staff').send({ email: ops.email, role: 'OPERATIONS' }).expect(200);
    await root.post('/platform/staff').send({ email: ops.email, role: 'SUPPORT' }).expect(409);
    const listed = await root.get('/platform/staff').expect(200);
    expect(listed.body.items).toContainEqual({ userId: ops.userId, email: ops.email, role: 'OPERATIONS', disabled: false, twoFactorEnabled: false, lastSessionAt: null });
    await pf(ops).get('/platform/accounts').expect(403);
    opsSession = (await enroll(ops)).session;
  });

  it('teknik destek ve operasyon yetkileri birbirine açılmaz', async () => {
    const technical = pf(support, supportSession);
    const customer = pf(ops, opsSession);
    for (const caller of [technical, customer]) {
      for (const path of ['staff', 'audit', 'release-notes']) await caller.get('/platform/' + path).expect(403);
      await caller.patch('/platform/staff/' + support.userId).send({ role: 'OPERATIONS' }).expect(403);
    }
    for (const path of ['payments', 'invoices', 'notices']) await technical.get('/platform/' + path).expect(403);
    const accountPath = '/platform/accounts/' + tenant.accountId;
    await technical.post(accountPath + '/extend-trial').send({ days: 5, reason: 'Müşteri talebi' }).expect(403);
    await customer.post('/platform/support/access').send({ reason: 'Yetkisiz görüntüleme' }).expect(403);
    await customer.get('/platform/pos-rollout').expect(403);
    await customer.get('/platform/support/tickets').expect(403);
    expect((await technical.get(accountPath).expect(200)).body).toMatchObject({ billingProfile: null, subscription: null, payments: [], invoices: [], notices: [], audits: [] });
    expect((await customer.get(accountPath).expect(200)).body).toMatchObject({ views: [], audits: [] });
    expect((await technical.get('/platform/overview').expect(200)).body).not.toHaveProperty('invoices_attention');
    expect((await customer.get('/platform/overview').expect(200)).body).not.toHaveProperty('active_views');
  });

  it('deneme süresi uzatılır; hesabın kendi kaydında "Destek ekibi" görünür', async () => {
    const before = await owner.query('SELECT trial_ends_at FROM accounts WHERE id = $1', [tenant.accountId]);
    await pf(ops, opsSession).post(`/platform/accounts/${tenant.accountId}/extend-trial`).send({ days: 7 }).expect(400); // neden yok
    await pf(ops, opsSession).post(`/platform/accounts/${tenant.accountId}/extend-trial`).send({ days: 45, reason: 'Kurulum gecikti' }).expect(400);
    const r = await pf(ops, opsSession)
      .post(`/platform/accounts/${tenant.accountId}/extend-trial`)
      .send({ days: 7, reason: 'Kurulum gecikti, müşteri istedi' })
      .expect(200);
    expect(new Date(r.body.trialEndsAt).getTime() - before.rows[0].trial_ends_at.getTime()).toBe(7 * 86_400_000);

    const logs = await as(app, tenant.token, tenant.accountId).get('/account/audit-logs').expect(200);
    const entry = logs.body.items.find((x: { action: string }) => x.action === 'platform.trial_extended');
    expect(entry).toBeDefined();
    expect(entry.actor).toEqual({ id: null, fullName: 'Destek ekibi', email: null });
    expect(entry.ip).toBeNull();
  });

  it('askıya alma yalnızca ADMIN; askıdaki hesaba girilemez, geri açılınca döner', async () => {
    await pf(ops, opsSession).post(`/platform/accounts/${tenant.accountId}/suspend`).send({ reason: 'Ödeme itirazı' }).expect(403);
    await pf(admin, adminSession).post(`/platform/accounts/${tenant.accountId}/suspend`).send({ reason: 'Ödeme itirazı inceleniyor' }).expect(200);
    await as(app, tenant.token, tenant.accountId).get('/businesses').expect(403);
    await pf(admin, adminSession).post(`/platform/accounts/${tenant.accountId}/suspend`).send({ reason: 'Ödeme itirazı inceleniyor' }).expect(409);
    // Askıdaki deneme hesabının süresi uzatılamaz.
    await pf(admin, adminSession).post(`/platform/accounts/${tenant.accountId}/extend-trial`).send({ days: 3, reason: 'Deneme için uzatma' }).expect(409);

    const restored = await pf(admin, adminSession).post(`/platform/accounts/${tenant.accountId}/restore`).send({ reason: 'İtiraz çözüldü' }).expect(200);
    expect(restored.body.status).toBe('TRIAL');
    await as(app, tenant.token, tenant.accountId).get('/businesses').expect(200);
  });

  it('fatura: entegratör yokken yeniden deneme reddedilir, elle kesildi işaretlenir', async () => {
    const pay = await owner.query(
      `INSERT INTO payments (id, account_id, kind, status, provider, provider_ref, period, branch_count, net_kurus, tax_kurus, total_kurus,
         period_start, period_end, updated_at)
       VALUES (gen_random_uuid(), $1, 'NEW', 'SUCCEEDED', 'fake', gen_random_uuid()::text, 'MONTHLY', 1, 99000, 19800, 118800, now(), now() + interval '30 days', now())
       RETURNING id`,
      [other.accountId],
    );
    const inv = await owner.query(
      `INSERT INTO invoices (id, account_id, payment_id, status, provider, ettn, description, net_kurus, tax_kurus, total_kurus, updated_at)
       VALUES (gen_random_uuid(), $1, $2, 'MANUAL', 'log', gen_random_uuid(), 'Aylık abonelik', 99000, 19800, 118800, now())
       RETURNING id`,
      [other.accountId, pay.rows[0].id],
    );
    const invoiceId = inv.rows[0].id;

    const list = await pf(ops, opsSession).get('/platform/invoices').expect(200);
    expect(list.body.items.map((i: { id: string }) => i.id)).toContain(invoiceId);
    expect(list.body.providerEnabled).toBe(false);

    await pf(ops, opsSession).post(`/platform/accounts/${other.accountId}/invoices/${invoiceId}/retry`).send({ reason: 'Tekrar dene' }).expect(409);
    // Başka hesabın altından erişilemez.
    await pf(ops, opsSession)
      .post(`/platform/accounts/${tenant.accountId}/invoices/${invoiceId}/mark-issued`)
      .send({ number: 'ABC2026000000001', documentType: 'E_ARSIV', reason: 'Elle kesildi' })
      .expect(404);
    await pf(ops, opsSession)
      .post(`/platform/accounts/${other.accountId}/invoices/${invoiceId}/mark-issued`)
      .send({ number: 'yanlis', documentType: 'E_ARSIV', reason: 'Elle kesildi' })
      .expect(400);
    const marked = await pf(ops, opsSession)
      .post(`/platform/accounts/${other.accountId}/invoices/${invoiceId}/mark-issued`)
      .send({ number: 'abc2026000000001', documentType: 'E_ARSIV', reason: 'Entegratör panelinden elle kesildi' })
      .expect(200);
    expect(marked.body).toMatchObject({ status: 'ISSUED', number: 'ABC2026000000001' });
    const after = await pf(ops, opsSession).get('/platform/invoices').expect(200);
    expect(after.body.items.map((i: { id: string }) => i.id)).not.toContain(invoiceId);
  });

  it('gönderilemeyen abonelik e-postası yeniden gönderilir', async () => {
    const n = await owner.query(
      `INSERT INTO billing_notices (id, account_id, kind, dedupe_key, data, release_at, sent_at, recipient_count, attempts, last_error)
       VALUES (gen_random_uuid(), $1, 'TRIAL_ENDING', 'test-' || gen_random_uuid()::text, $2, now(), now(), 0, 5, 'SMTP kapalı')
       RETURNING id`,
      [other.accountId, JSON.stringify({ trialEndsAt: new Date(Date.now() + 3 * 86_400_000).toISOString(), daysLeft: 3 })],
    );
    const noticeId = n.rows[0].id;
    const list = await pf(ops, opsSession).get('/platform/notices').expect(200);
    const row = list.body.items.find((x: { id: string }) => x.id === noticeId);
    expect(row).toMatchObject({ gave_up: true, last_error: 'SMTP kapalı' });

    const before = mail.sent.length;
    const r = await pf(ops, opsSession)
      .post(`/platform/accounts/${other.accountId}/notices/${noticeId}/resend`)
      .send({ reason: 'SMTP düzeldi' })
      .expect(200);
    expect(r.body.delivered).toBe(true);
    expect(mail.sent.slice(before).map((m) => m.to)).toContain(other.email);
    await pf(ops, opsSession)
      .post(`/platform/accounts/${other.accountId}/notices/${noticeId}/resend`)
      .send({ reason: 'SMTP düzeldi' })
      .expect(409);
  });

  async function issue(who: SignedUp) {
    const result = await as(app, who.token, who.accountId).post('/support/access').send({ minutes: 15 }).expect(200);
    expect(result.body.code).toMatch(/^[A-Z2-9]{12}$/);
    return result.body.code as string;
  }

  describe('salt okunur görüntüleme', () => {
    let viewToken: string;
    let viewSessionId: string;
    const v = (accountId = tenant.accountId) => as(app, viewToken, accountId);

    it('kod tek kullanımlık, süreli, rol ve hesaba bağlı; sahip iptali anında işler', async () => {
      const ownerApi = as(app, tenant.token, tenant.accountId);
      const agent = pf(support, supportSession);
      const route = '/platform/support/access';
      const reason = 'Kurulum kontrolü';
      await ownerApi.post('/support/access').send({ minutes: 120 }).expect(400);
      await as(app, other.token, tenant.accountId).post('/support/access').send({ minutes: 15 }).expect(403);
      const stale = await issue(tenant);
      const code = await issue(tenant);
      const pending = (await ownerApi.get('/support/access').expect(200)).body.pending;
      expect(pending.minutes).toBe(15);
      expect(pending.code).toBeUndefined();
      const stored = await owner.query('SELECT * FROM support_access_codes WHERE account_id = $1', [tenant.accountId]);
      expect(stored.rows[0].id).toBe(pending.id);
      expect(JSON.stringify(stored.rows)).not.toContain(code);
      await agent.post(route).send({ reason: 'Sorun ' + code, code }).expect(400);
      await agent.post(route).send({ reason, code: stale }).expect(403);
      await agent.post(route).send({ reason, code, expectedAccountId: other.accountId }).expect(403);
      await pf(ops, opsSession).post(route).send({ reason, code }).expect(403);
      await pf(support).post(route).send({ reason, code }).expect(401);
      const attempts = await Promise.all([1, 2].map(() =>
        agent.post(route).send({ reason, code: code.toLowerCase(), expectedAccountId: tenant.accountId })));
      expect(attempts.map(r => r.status).sort()).toEqual([200, 403]);
      const active = attempts.find(r => r.status === 200)!.body;
      const status = (await ownerApi.get('/support/access').expect(200)).body;
      expect(status.pending).toBeNull();
      expect(status.sessions).toEqual([expect.objectContaining({ reason, id: active.viewSessionId, staffName: 'Hesap Sahibi' })]);
      const read = as(app, active.viewToken, tenant.accountId);
      await read.get('/businesses').expect(200);
      await read.post('/support/access/revoke').expect(403);
      await as(app, other.token, other.accountId).post('/support/access/revoke').expect(200);
      await read.get('/businesses').expect(200);
      const pendingCode = await issue(tenant);
      await ownerApi.post('/support/access/revoke').expect(200);
      await read.get('/businesses').expect(401);
      await agent.post(route).send({ reason, code: pendingCode }).expect(403);
      expect((await ownerApi.get('/support/access').expect(200)).body).toEqual({ pending: null, sessions: [] });
      const expired = await issue(tenant);
      await owner.query("UPDATE support_access_codes SET expires_at = now() - interval '1 minute' WHERE account_id = $1", [tenant.accountId]);
      await agent.post(route).send({ reason, code: expired }).expect(403);
    });

    it('kod 10 dakika geçerli; 60 dakikalık izin bağlanınca başlar', async () => {
      const ownerApi = as(app, tenant.token, tenant.accountId);
      const ask = async () => (await ownerApi.post('/support/access').send({ minutes: 60 }).expect(200)).body.code as string;
      /** Kod `minutes` dakika önce verilmiş gibi: verilen süre değişmez, saat ilerler. */
      const age = (minutes: number) =>
        owner.query("UPDATE support_access_codes SET expires_at = expires_at - $2 * interval '1 minute' WHERE account_id = $1", [tenant.accountId, minutes]);
      const connect = (code: string) => pf(support, supportSession).post('/platform/support/access').send({ reason: 'Süre denemesi', code });

      const late = await ask();
      await age(11);
      expect((await ownerApi.get('/support/access').expect(200)).body.pending).toBeNull();
      await connect(late).expect(403);

      const code = await ask();
      await age(9);
      expect((await ownerApi.get('/support/access').expect(200)).body.pending).toMatchObject({ minutes: 60 });
      const view = (await connect(code).expect(200)).body;
      const mins = (Date.parse(view.expiresAt) - Date.now()) / 60_000;
      expect(mins).toBeGreaterThan(59);
      expect(mins).toBeLessThanOrEqual(60);
      await ownerApi.post('/support/access/revoke').expect(200);
    });

    it('sahip inceleme iznini tek işletmeyle sınırlar; görevli öteki işletmeyi ve hesap ayarlarını göremez', async () => {
      const root = await signup(app, 'Çok İşletmeli');
      const ownerApi = as(app, root.token, root.accountId);
      const first = root.businessId;
      // Tek işletmede seçim sunulmaz.
      expect((await ownerApi.get('/support/access').expect(200)).body.businesses).toBeUndefined();
      const second = (await ownerApi.post('/businesses').send({ name: 'Gizli Fırın' }).expect(201)).body.id as string;
      const branchOf = async (businessId: string, name: string) =>
        (await ownerApi.post('/branches').send({ businessId, name }).expect(201)).body.id as string;
      const seenBranch = await branchOf(first, 'Görünen Şube');
      const hiddenBranch = await branchOf(second, 'Gizli Şube');
      const choices = (await ownerApi.get('/support/access').expect(200)).body.businesses;
      expect(choices.map((b: { id: string }) => b.id).sort()).toEqual([first, second].sort());

      const ask = (businessId: string) => ownerApi.post('/support/access').send({ minutes: 15, businessId });
      await ask(tenant.businessId).expect(404);
      await ownerApi.post('/support/access').send({ minutes: 15, businessId: 'bozuk' }).expect(400);
      const { code } = (await ask(first).expect(200)).body;
      const name = choices.find((b: { id: string }) => b.id === first).name as string;
      expect((await ownerApi.get('/support/access').expect(200)).body.pending).toMatchObject({ businessId: first, businessName: name });

      // Sınırı bilmeyen eski sürüm bu kodu ve oturumu açamaz.
      const hash = createHash('sha256').update(code).digest('hex');
      const legacy = async (sql: string, args: unknown[]) => {
        await owner.query('BEGIN');
        try {
          await owner.query("SELECT set_config('app.account_id', $1, true), set_config('app.user_id', $2, true)", [root.accountId, support.userId]);
          return (await owner.query(sql, args)).rows;
        } finally {
          await owner.query('ROLLBACK');
        }
      };
      expect(await legacy('SELECT * FROM support_access_consume($1)', [hash])).toEqual([]);

      const started = (await pf(support, supportSession).post('/platform/support/access').send({ reason: 'Tek işletme incelemesi', code }).expect(200)).body;
      expect(started).toMatchObject({ accountId: root.accountId, businessName: name });
      expect((await legacy('SELECT admin_ok FROM platform_view_session_check($1)', [started.viewSessionId]))[0].admin_ok).toBe(false);
      expect((await ownerApi.get('/support/access').expect(200)).body.sessions).toEqual([expect.objectContaining({ id: started.viewSessionId, businessName: name })]);

      const view = as(app, started.viewToken, root.accountId);
      expect((await view.get('/businesses').expect(200)).body.map((b: { id: string }) => b.id)).toEqual([first]);
      await view.get(`/businesses/${first}`).expect(200);
      expect([403, 404]).toContain((await view.get(`/businesses/${second}`)).status);
      await view.get(`/branches/${seenBranch}`).expect(200);
      expect([403, 404]).toContain((await view.get(`/branches/${hiddenBranch}`)).status);
      const access = (await view.get('/me/access').expect(200)).body;
      expect(access).toMatchObject({ role: { isOwner: false }, units: { businessIds: [first] }, twoFactor: { required: false } });
      expect(Object.values(access.permissions)).not.toContain('ACCOUNT');
      expect(access.permissions.ROLE_MANAGE).toBeUndefined();
      expect((await view.get('/me').expect(200)).body).toMatchObject({ accounts: [{ id: root.accountId, role: { isOwner: false } }], platformView: { businessId: first } });
      for (const path of ['/roles', '/account/audit-logs', '/support/access', '/support/tickets', '/notifications']) {
        expect({ path, status: (await view.get(path)).status }).toEqual({ path, status: 403 });
      }
      for (const path of ['/overview/today', '/search?q=Gizli', '/branches', '/members', '/overview/daily', '/modules', '/settings/overview', '/network-branch-regions']) {
        const r = await view.get(path);
        const text = JSON.stringify(r.body);
        expect({ path, status: r.status, leaks: ['Gizli Fırın', 'Gizli Şube', second, hiddenBranch].filter((x) => text.includes(x)) }).toEqual({ path, status: 200, leaks: [] });
      }

      // Arşivlenen işletmenin kodu bütün hesabı açmaz, hiç açılmaz.
      const stale = (await ask(second).expect(200)).body.code;
      await owner.query('UPDATE businesses SET archived_at = now() WHERE id = $1', [second]);
      await pf(support, supportSession).post('/platform/support/access').send({ reason: 'Arşivlenen işletme', code: stale }).expect(403);
      await ask(second).expect(404);
      await owner.query('UPDATE businesses SET archived_at = NULL WHERE id = $1', [second]);

      // Sınırsız izin bugünkü gibi bütün hesabı açar.
      await ownerApi.post('/support/access/revoke').expect(200);
      await view.get('/businesses').expect(401);
      const all = (await pf(support, supportSession).post('/platform/support/access').send({ reason: 'Bütün hesap', code: await issue(root) }).expect(200)).body;
      expect(all.businessName).toBeUndefined();
      expect((await as(app, all.viewToken, root.accountId).get('/businesses').expect(200)).body).toHaveLength(2);
    });

    it('neden ister, süreli jeton verir', async () => {
      await pf(support, supportSession).post(`/platform/accounts/${tenant.accountId}/view`).send({ reason: 'Kod olmadan' }).expect(404);
      await pf(support, supportSession).post('/platform/support/access').send({ reason: 'Kod olmadan' }).expect(400);
      await pf(support, supportSession).post('/platform/support/access').send({ reason: 'Müşteri ekran sorunu bildirdi', minutes: 90 }).expect(400);
      const r = await pf(support, supportSession)
        .post('/platform/support/access')
        .send({ reason: 'Müşteri ekran sorunu bildirdi', code: await issue(tenant) })
        .expect(200);
      viewToken = r.body.viewToken;
      viewSessionId = r.body.viewSessionId;
      const mins = (new Date(r.body.expiresAt).getTime() - Date.now()) / 60_000;
      expect(mins).toBeGreaterThan(14);
      expect(mins).toBeLessThanOrEqual(15);
    });

    it('yalnızca o hesabı okur; yazma, dışa aktarma ve yönetici uçları kapalı', async () => {
      const me = await v().get('/me').expect(200);
      expect(me.body.accounts.map((a: { id: string }) => a.id)).toEqual([tenant.accountId]);
      expect(me.body.platformView.accountId).toBe(tenant.accountId);
      await v().get('/businesses').expect(200);
      await v().get('/me/access').expect(200);

      const w = await v().post('/businesses').send({ name: 'Yeni İşletme' }).expect(403);
      expect(w.body.code).toBe('PLATFORM_VIEW_READ_ONLY');
      // Görüntüleme ve kod oturumu yenilenemez.
      expect((await v().post('/auth/session/renew').expect(403)).body.code).toBe('PLATFORM_VIEW_READ_ONLY');
      expect((await as(app, supportSession).post('/auth/session/renew').expect(401)).body.code).toBeUndefined();
      await v().get('/account/export').expect(403);
      await v().get('/account/EXPORT').expect(403);
      await v().get('/me/export').expect(403);
      const id = tenant.businessId;
      for (const path of [
        '/announcements/' + id + '/receipts.csv', '/personnel/documents/' + id + '/file',
        '/support/attachments/' + id, '/finance/documents/' + id, '/staff-payments/documents/' + id,
        '/finance/e-belge/incoming/' + id + '/xml', '/pos/approvals/stream',
        '/timesheet?format=csv-grid', '/hr-score?format=pdf', '/timesheet?format=xlsx',
        '/pos/delivery/' + id + '/codes', '/pos-hub/agents/package', '/pos/menu/price-list',
      ]) {
        const blocked = await v().get(path);
        expect({path,status:blocked.status,code:blocked.body.code}).toEqual({path,status:403,code:'PLATFORM_VIEW_READ_ONLY'});
      }
      await v(other.accountId).get('/businesses').expect(403);
      await v().get('/platform/overview').expect(403);
      // Görüntüleme jetonu hesap seçmeden de kullanılamaz.
      await as(app, viewToken).get('/businesses').expect(403);
    });

    it('görüntüleme isteğinin veritabanı işlemleri salt okunur açılır', async () => {
      const { PrismaService } = await import('../src/db/prisma.service');
      const { requestMetaStorage } = await import('../src/db/request-context');
      const db = app.get(PrismaService);
      await expect(
        requestMetaStorage.run({ readOnly: true }, () =>
          db.run({ accountId: tenant.accountId, userId: tenant.userId }, (tx) => tx.business.updateMany({ data: { name: 'Değişmemeli' } })),
        ),
      ).rejects.toThrow(/read-only transaction/);
      const names = await owner.query('SELECT name FROM businesses WHERE account_id = $1', [tenant.accountId]);
      expect(names.rows.map((r) => r.name)).not.toContain('Değişmemeli');
    });

    it('her istek platform kaydına, başlangıç hesabın kaydına düşer', async () => {
      const log = await pf(admin, adminSession).get('/platform/audit').query({ accountId: tenant.accountId, action: 'view.request' }).expect(200);
      expect(log.body.items.length).toBeGreaterThanOrEqual(3);
      expect(log.body.items[0].actor.email).toBe(support.email);
      const tlog = await as(app, tenant.token, tenant.accountId).get('/account/audit-logs').expect(200);
      expect(tlog.body.items.map((x: { action: string }) => x.action)).toContain('platform.view_started');
    });

    it('görüntüleme sekmesi kendi oturumunu bitirebilir', async () => {
      const r = await pf(admin, adminSession)
        .post('/platform/support/access')
        .send({ reason: 'Kısa bakış', code: await issue(other) })
        .expect(200);
      const t = as(app, r.body.viewToken, other.accountId);
      await t.get('/businesses').expect(200);
      // Normal kişi jetonuyla çağrılamaz.
      await as(app, other.token).post('/platform-view/end').expect(403);
      await t.post('/platform-view/end').expect(200);
      await t.get('/businesses').expect(401);
    });

    it('bitirilince jeton geçersiz olur', async () => {
      await pf(admin, adminSession).post(`/platform/views/${viewSessionId}/end`).expect(404); // başkasının oturumu
      await pf(support, supportSession).post(`/platform/views/${viewSessionId}/end`).expect(200);
      const r = await v().get('/businesses').expect(401);
      expect(r.body.code).toBe('PLATFORM_VIEW_ENDED');
    });

    it('yöneticilik kaldırılınca açık görüntüleme ve oturum hemen geçersiz', async () => {
      const r = await pf(support, supportSession)
        .post('/platform/support/access')
        .send({ reason: 'İkinci inceleme', code: await issue(tenant) })
        .expect(200);
      await as(app, r.body.viewToken, tenant.accountId).get('/businesses').expect(200);
      await cli('kaldir', support.email);
      await as(app, r.body.viewToken, tenant.accountId).get('/businesses').expect(401);
      await pf(support, supportSession).get('/platform/overview').expect(403);
    });
  });

  it('oturum iptali görüntüleme jetonunu da kapatır, rol değişimi ve yeniden açma eski jetonu canlandırmaz', async () => {
    const member = await signup(app, 'Teknik');
    const root = pf(admin, adminSession);
    const path = '/platform/staff/' + member.userId;
    await root.post('/platform/staff').send({ email: member.email, role: 'SUPPORT' }).expect(200);
    const { session, secret } = await enroll(member);
    const view = await pf(member, session).post('/platform/support/access').send({ reason: 'Teknik yardım', code: await issue(tenant) }).expect(200);
    await root.patch(path).send({ revokeSessions: true }).expect(200);
    await pf(member, session).get('/platform/overview').expect(401);
    await as(app, view.body.viewToken, tenant.accountId).get('/businesses').expect(401);
    const code = totpCode(secret, new Date(Date.now() + 30000));
    const next = (await pf(member).post('/platform/session').send({ code }).expect(200)).body.platformSession;
    await root.patch(path).send({ role: 'OPERATIONS' }).expect(200);
    await pf(member, next).get('/platform/overview').expect(401);
    await root.patch(path).send({ disabled: true }).expect(200);
    await pf(member, next).get('/platform/overview').expect(403);
    await root.patch(path).send({ disabled: false }).expect(200);
    await pf(member, next).get('/platform/overview').expect(401);
  });

  it('platform işlem kaydı her işlemi ve nedenini tutar; kayıt değiştirilemez', async () => {
    const log = await pf(admin, adminSession).get('/platform/audit').query({ accountId: tenant.accountId, limit: 200 }).expect(200);
    const actions = log.body.items.map((x: { action: string }) => x.action);
    for (const a of ['account.viewed', 'account.trial_extended', 'account.suspended', 'account.restored', 'view.started', 'view.ended']) {
      expect(actions).toContain(a);
    }
    const susp = log.body.items.find((x: { action: string }) => x.action === 'account.suspended');
    expect(susp.reason).toBe('Ödeme itirazı inceleniyor');
    expect(susp.actor.email).toBe(admin.email);

    const appDb = new Client({ connectionString: testEnv().appUrl });
    await appDb.connect();
    try {
      await expect(appDb.query('DELETE FROM platform_audit_logs')).rejects.toThrow(/permission denied/);
      await expect(appDb.query(`UPDATE platform_audit_logs SET reason = 'x'`)).rejects.toThrow(/permission denied/);
    } finally {
      await appDb.end();
    }
  });

  it('denetimde birleşik süzgeçler ve aynı anda yazılmış olayların devam imleci çalışır', async () => {
    const client = pf(admin, adminSession);
    const route = '/platform/audit';
    const { rows } = await owner.query(`
      INSERT INTO platform_audit_logs (id, actor_user_id, account_id, action, target_id, created_at)
      SELECT gen_random_uuid(), $1, $2, 'view.request', $3, '2025-01-15 15:17:08' FROM generate_series(1, 3)
      RETURNING id`, [admin.userId, tenant.accountId, tenant.businessId]);
    const ids = rows.map(r => r.id).sort().reverse();
    const filters = {
      actorId: admin.userId, accountId: tenant.accountId, action: 'view.request', targetId: tenant.businessId,
      since: '2025-01-15T15:17:08Z', until: '2025-01-16T00:00:00Z', limit: 2,
    };
    const first = (await client.get(route).query(filters).expect(200)).body;
    expect(first.actions['view.request']).toBeDefined();
    const { rows: [named] } = await owner.query('SELECT name FROM accounts WHERE id = $1', [tenant.accountId]);
    expect(first.account).toEqual({ id: tenant.accountId, name: named.name });
    expect(first.items.every((r: { accountName: string }) => r.accountName === named.name)).toBe(true);
    const all = (await client.get(route).query({ limit: 5 }).expect(200)).body;
    expect(all.account).toBeNull();
    expect(all.items.filter((r: { accountId: string | null; accountName: string | null }) => !!r.accountId !== !!r.accountName)).toEqual([]);
    expect(first.items.map((r: { id: string }) => r.id)).toEqual(ids.slice(0, 2));
    expect(first.nextBeforeId).toBe(ids[1]);
    const next = (await client.get(route).query({ ...filters, before: first.nextBefore, beforeId: first.nextBeforeId }).expect(200)).body;
    expect(next.items.map((r: { id: string }) => r.id)).toEqual(ids.slice(2));
    expect(next.nextBefore).toBeNull();
    for (const patch of [{ actorId: support.userId }, { accountId: other.accountId }, { action: 'view.denied' },
      { targetId: other.businessId }, { since: '2025-01-15T15:17:09Z' }, { since: '2025-01-01', until: filters.since }]) {
      expect((await client.get(route).query({ ...filters, ...patch }).expect(200)).body.items).toEqual([]);
    }
    await client.get(route).query({ ...filters, until: filters.since }).expect(400);
    await client.get(route).query({ beforeId: ids[0] }).expect(400);
    await client.get(route).query({ targetId: 'x' }).expect(400);
    await pf(ops, opsSession).get(route).expect(403);
  });

  it('müşterinin kendi işlem geçmişi yalnız yöneticiye, yalnız o hesaptan açılır ve bakış bir kez kayda düşer', async () => {
    await owner.query(`
      INSERT INTO audit_logs (id, account_id, actor_user_id, action, entity_type, entity_id, meta, created_at) VALUES
        (gen_random_uuid(), $1, $2, 'member.updated', 'member', $3, '{"name":"Çalışan A"}', '2025-02-01 10:00:00'),
        (gen_random_uuid(), $1, $2, 'member.updated', 'member', $3, '{"name":"Çalışan B"}', '2025-02-01 09:00:00'),
        (gen_random_uuid(), $4, $5, 'member.updated', 'member', $6, '{"name":"Başka hesap"}', '2025-02-01 11:00:00')`,
    [tenant.accountId, tenant.userId, tenant.businessId, other.accountId, other.userId, other.businessId]);
    const route = `/platform/accounts/${tenant.accountId}/audit-trail`;
    const client = pf(admin, adminSession);
    const viewed = async () => (await owner.query(
      `SELECT count(*)::int AS n FROM platform_audit_logs WHERE actor_user_id = $1 AND account_id = $2 AND action = 'account.audit_trail_viewed'`,
      [admin.userId, tenant.accountId])).rows[0].n as number;
    const before = await viewed();

    const first = (await client.get(route).query({ action: 'member.updated', to: '2025-02-02T00:00:00Z', limit: 1 }).expect(200)).body;
    expect(first.actions['member.updated']).toBeDefined();
    expect(first.items.map((r: { meta: { name: string } }) => r.meta.name)).toEqual(['Çalışan A']);
    expect(first.items[0].actor.id).toBe(tenant.userId);
    const next = (await client.get(route).query({ action: 'member.updated', to: '2025-02-02T00:00:00Z', limit: 1, before: first.nextBefore }).expect(200)).body;
    expect(next.items.map((r: { meta: { name: string } }) => r.meta.name)).toEqual(['Çalışan B']);
    const all = (await client.get(route).query({ limit: 200 }).expect(200)).body;
    expect(JSON.stringify(all)).not.toContain('Başka hesap');
    // İlk açılış kayda düşer; sonraki sayfalar ve hemen yeniden açılış yinelemez.
    expect(await viewed()).toBe(before + 1);

    await pf(support, supportSession).get(route).expect(403);
    await pf(ops, opsSession).get(route).expect(403);
    await client.get('/platform/accounts/00000000-0000-4000-8000-000000000000/audit-trail').expect(404);
    await client.get(route).query({ format: 'csv' }).expect(400);
  });

  it('2FA sıfırlanınca eski yönetici oturumu geçersiz olur', async () => {
    await cli('2fa-sifirla', admin.email);
    const r = await pf(admin, adminSession).get('/platform/overview').expect(403);
    expect(r.body.code).toBe('PLATFORM_2FA_SETUP_REQUIRED');
    await new Promise((res) => setTimeout(res, 1100)); // iat saniye çözünürlüğünde
    const again = await enroll(admin);
    await pf(admin, again.session).get('/platform/overview').expect(200);
    await pf(admin, adminSession).get('/platform/overview').expect(401);
  });
});
