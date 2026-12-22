/**
 * İşletmesiz platform yöneticisi (18. aşama eki): yalnız sunucudaki betikle
 * açılır, parolasını tek kullanımlık ve kısa ömürlü bağlantıyla belirler,
 * hiçbir hesabın verisini göremez, yönetim paneline yine 2FA ile girer.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { MemoryMailSender } from '../src/mail/mail';
import { totpCode } from '../src/platform/totp';
import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail, uniquePhone } from './helpers';

// Sunucu betiği (CommonJS).
// eslint-disable-next-line @typescript-eslint/no-require-imports
const cli = require('../scripts/platform-admin.js') as {
  run: (url: string, opts: Record<string, unknown>, out?: (s: string) => void) => Promise<{ userId: string; link?: string }>;
  parseArgs: (argv: string[]) => Record<string, unknown>;
};

const PASSWORD = 'yonetici-parola-123';

describe('işletmesiz platform yöneticisi', () => {
  let app: INestApplication;
  let owner: Client;
  const mail = new MemoryMailSender();
  let tenant: SignedUp;
  let email: string;
  let adminUserId: string;
  let firstLink: string;
  let printed: string[];
  let token: string;

  const server = () => app.getHttpServer();
  const tokenOf = (link: string) => link.split('#')[1];
  const create = (opts: Record<string, unknown>, out: (s: string) => void = () => undefined) =>
    cli.run(testEnv().ownerUrl, cli.parseArgs(['olustur', ...(opts.argv as string[])]), out);

  beforeAll(async () => {
    app = await createTestApp({ mail });
    owner = new Client({ connectionString: testEnv().ownerUrl });
    await owner.connect();
    tenant = await signup(app, 'Müşteri Fırını');
    email = uniqueEmail('platform-sahibi');
  });

  afterAll(async () => {
    await owner.end();
    await app.close();
  });

  it('betik parola almaz; kullanıcıyı üyeliksiz, e-postası doğrulanmış açar ve tek bağlantı yazar', async () => {
    expect(() => cli.parseArgs(['olustur', email, '--rol', 'yonetici'])).toThrow(/--ad/);
    expect(() => cli.parseArgs(['olustur', 'gecersiz', '--ad', 'Ad Soyad'])).toThrow(/e-posta/);

    printed = [];
    const res = await create({ argv: [email.toUpperCase(), '--ad', 'Platform Sahibi', '--rol', 'yonetici'] }, (s) => printed.push(s));
    adminUserId = res.userId;
    firstLink = res.link!;
    expect(firstLink).toMatch(/\/sifre-yenile#[0-9a-f-]{36}\.[A-Za-z0-9_-]{43}$/);
    expect(printed).toContain(firstLink);

    const u = await owner.query('SELECT email, full_name, email_verified_at, password_hash FROM users WHERE id = $1', [adminUserId]);
    expect(u.rows[0]).toMatchObject({ email, full_name: 'Platform Sahibi' });
    expect(u.rows[0].email_verified_at).not.toBeNull();
    expect(u.rows[0].password_hash).not.toMatch(/^scrypt\$/);
    expect((await owner.query('SELECT 1 FROM memberships WHERE user_id = $1', [adminUserId])).rowCount).toBe(0);
    const a = await owner.query(`SELECT role::text, disabled_at, totp_enabled_at FROM platform_admins WHERE user_id = $1`, [adminUserId]);
    expect(a.rows[0]).toEqual({ role: 'ADMIN', disabled_at: null, totp_enabled_at: null });

    // Jeton veritabanında yalnız özet olarak durur; işlem kaydında bağlantı yok.
    const secret = tokenOf(firstLink).split('.')[1];
    const t = await owner.query('SELECT secret_hash, expires_at - created_at AS ttl FROM password_reset_tokens WHERE user_id = $1', [adminUserId]);
    expect(t.rowCount).toBe(1);
    expect(t.rows[0].secret_hash).not.toContain(secret);
    expect(t.rows[0].ttl.minutes).toBe(30);
    const log = await owner.query(`SELECT actor_user_id, meta FROM platform_audit_logs WHERE action = 'cli.admin_created' AND target_id = $1`, [adminUserId]);
    expect(log.rowCount).toBe(1);
    expect(log.rows[0].actor_user_id).toBeNull();
    expect(log.rows[0].meta).toEqual({ cli: true, role: 'ADMIN', withoutAccount: true });
    expect(JSON.stringify(log.rows[0].meta)).not.toContain(secret);

    // Aynı e-postayla ikinci kez açılamaz (mevcut kişi için "ekle" vardır).
    await expect(create({ argv: [email, '--ad', 'Başka Ad'] })).rejects.toThrow(/ekle/);
  });

  it('parola belirlenmeden hiçbir parolayla giriş olmaz', async () => {
    await request(server()).post('/auth/login').send({ email, password: '!parola-belirlenmedi' }).expect(401);
    await request(server()).post('/auth/login').send({ email, password: PASSWORD }).expect(401);
  });

  it('bağlantı tek kullanımlık ve süreli; yenisi öncekini geçersiz kılar', async () => {
    // Yeni bağlantı: ilk bağlantı artık geçmez.
    const second = (await cli.run(testEnv().ownerUrl, cli.parseArgs(['parola-baglantisi', email]), () => undefined)).link!;
    await request(server()).post('/auth/password/reset').send({ token: tokenOf(firstLink), password: PASSWORD }).expect(400);

    // Süresi dolmuş bağlantı geçmez.
    await owner.query(`UPDATE password_reset_tokens SET expires_at = now() - interval '1 second' WHERE id = $1`, [tokenOf(second).split('.')[0]]);
    await request(server()).post('/auth/password/reset').send({ token: tokenOf(second), password: PASSWORD }).expect(400);

    const third = (await cli.run(testEnv().ownerUrl, cli.parseArgs(['parola-baglantisi', email]), () => undefined)).link!;
    await request(server()).post('/auth/password/reset').send({ token: tokenOf(third), password: PASSWORD }).expect(200);
    // İkinci kullanım reddedilir.
    await request(server()).post('/auth/password/reset').send({ token: tokenOf(third), password: 'baska-parola-999' }).expect(400);
    const log = await owner.query(`SELECT count(*)::int AS n FROM platform_audit_logs WHERE action = 'cli.password_link' AND target_id = $1`, [adminUserId]);
    expect(log.rows[0].n).toBe(2);
  });

  it('parola bağlantısı yalnız işletmesiz, etkin yöneticiye üretilir', async () => {
    // Üyeliği olan kişi: yönetici olsa bile betik bağlantı vermez.
    await cli.run(testEnv().ownerUrl, { command: 'ekle', email: tenant.email, role: 'destek' }, () => undefined);
    await expect(cli.run(testEnv().ownerUrl, cli.parseArgs(['parola-baglantisi', tenant.email]), () => undefined)).rejects.toThrow(/Parolamı unuttum/);
    await cli.run(testEnv().ownerUrl, { command: 'kaldir', email: tenant.email, role: 'destek' }, () => undefined);
    // Yönetici olmayan kişi.
    await expect(cli.run(testEnv().ownerUrl, cli.parseArgs(['parola-baglantisi', tenant.email]), () => undefined)).rejects.toThrow(/platform yöneticisi değil/);
  });

  it('giriş yapar; hesap listesi boş, hesap uçları veri vermez', async () => {
    const login = await request(server()).post('/auth/login').send({ email, password: PASSWORD }).expect(200);
    token = login.body.accessToken;
    expect(login.body.accounts).toEqual([]);
    expect(login.body.user.emailVerified).toBe(true);
    const me = await as(app, token).get('/me').expect(200);
    expect(me.body.accounts).toEqual([]);

    // Hesabı olmayan etkin yönetici oturumunu yeniler.
    const renewed = await as(app, token).post('/auth/session/renew').expect(200);
    await as(app, renewed.body.accessToken).get('/platform/me').expect(200);

    // Hesap seçmeden de, başka bir hesabın kimliğiyle de hesap uçları kapalı.
    await as(app, token).get('/businesses').expect(403);
    await as(app, token).get('/me/access').expect(403);
    await as(app, token, tenant.accountId).get('/businesses').expect(403);
    await as(app, token, tenant.accountId).get('/me/access').expect(403);
    await as(app, token, tenant.accountId).get(`/businesses/${tenant.businessId}`).expect(403);
  });

  it('veritabanında hesap bağlamı boşken satır düzeyi güvenlik hiçbir hesap verisi göstermez', async () => {
    // Karşılaştırma: tablo sahibi müşteri verisini görür.
    expect((await owner.query('SELECT count(*)::int AS n FROM businesses')).rows[0].n).toBeGreaterThan(0);
    const appDb = new Client({ connectionString: testEnv().appUrl });
    await appDb.connect();
    try {
      // Üyeliksiz kişinin isteklerinde hesap bağlamı hep boştur (kapı, üyelik
      // doğrulanmadan app.account_id koymaz; yukarıdaki 403'ler).
      await appDb.query('BEGIN');
      await appDb.query(`SELECT set_config('app.user_id', $1, true), set_config('app.account_id', '', true)`, [adminUserId]);
      for (const table of ['accounts', 'businesses', 'branches', 'memberships', 'invitations', 'audit_logs']) {
        const r = await appDb.query(`SELECT count(*)::int AS n FROM ${table}`);
        expect({ table, n: r.rows[0].n }).toEqual({ table, n: 0 });
      }
      await appDb.query('ROLLBACK');
    } finally {
      await appDb.end();
    }
  });

  it('yönetim uçları 2FA kurulumu ve yönetici oturumu ister; sonra açılır', async () => {
    const pf = (session?: string) => ({
      get: (url: string) => {
        const r = request(server()).get(url).set('Authorization', `Bearer ${token}`);
        return session ? r.set('X-Platform-Session', session) : r;
      },
      post: (url: string) => request(server()).post(url).set('Authorization', `Bearer ${token}`),
    });
    const me = await pf().get('/platform/me').expect(200);
    expect(me.body).toMatchObject({ isPlatformAdmin: true, role: 'ADMIN', twoFactorEnabled: false });
    const blocked = await pf().get('/platform/overview').expect(403);
    expect(blocked.body.code).toBe('PLATFORM_2FA_SETUP_REQUIRED');

    await pf().post('/platform/2fa/setup').send({ password: 'yanlis-parola' }).expect(400);
    const setup = await pf().post('/platform/2fa/setup').send({ password: PASSWORD }).expect(200);
    const confirmed = await pf().post('/platform/2fa/confirm').send({ code: totpCode(setup.body.secret, new Date()) }).expect(200);
    const session = confirmed.body.platformSession as string;

    const noSession = await pf().get('/platform/overview').expect(401);
    expect(noSession.body.code).toBe('PLATFORM_SESSION_REQUIRED');
    const ov = await pf(session).get('/platform/overview').expect(200);
    expect(ov.body.accounts).toBeGreaterThanOrEqual(1);
    // Yönetici oturumu da müşteri hesabının verisine kapı açmaz.
    await as(app, token, tenant.accountId).get('/businesses').set('X-Platform-Session', session).expect(403);
  });

  it('açık kayıt ucundan işletmesiz kullanıcı açılamaz', async () => {
    const before = (await owner.query('SELECT count(*)::int AS n FROM users')).rows[0].n;
    const base = { fullName: 'İşletmesiz Kişi', email: uniqueEmail('kayit'), phone: uniquePhone(), password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true };
    await request(server()).post('/auth/signup').send(base).expect(400);
    await request(server()).post('/auth/signup').send({ ...base, businessName: '' }).expect(400);
    await request(server()).post('/auth/signup').send({ ...base, businessName: ' ' }).expect(400);
    expect((await owner.query('SELECT count(*)::int AS n FROM users')).rows[0].n).toBe(before);
    expect((await owner.query('SELECT count(*)::int AS n FROM users u WHERE NOT EXISTS (SELECT 1 FROM memberships m WHERE m.user_id = u.id) AND u.email = $1', [base.email])).rows[0].n).toBe(0);
  });

  it('personel adresi ayarlıysa "parolanı belirle" bağlantısı oradan; değilse müşteri adresinden', async () => {
    const saved = { staff: process.env.STAFF_SITE_ADDRESS, app: process.env.APP_URL };
    try {
      process.env.APP_URL = 'https://app.ornek.test/';
      delete process.env.STAFF_SITE_ADDRESS;
      const before = (await cli.run(testEnv().ownerUrl, cli.parseArgs(['parola-baglantisi', email]), () => undefined)).link!;
      expect(before).toMatch(/^https:\/\/app\.ornek\.test\/sifre-yenile#[0-9a-f-]{36}\./);

      process.env.STAFF_SITE_ADDRESS = 'crm.ornek.test';
      const staff = (await cli.run(testEnv().ownerUrl, cli.parseArgs(['parola-baglantisi', email]), () => undefined)).link!;
      expect(staff).toMatch(/^https:\/\/crm\.ornek\.test\/sifre-yenile#[0-9a-f-]{36}\.[A-Za-z0-9_-]{43}$/);
      // Yeni bağlantı öncekini geçersiz kılar (adres değişse de tek geçerli bağlantı).
      await request(server()).post('/auth/password/reset').send({ token: tokenOf(before), password: 'baska-parola-123' }).expect(400);
    } finally {
      if (saved.staff === undefined) delete process.env.STAFF_SITE_ADDRESS;
      else process.env.STAFF_SITE_ADDRESS = saved.staff;
      if (saved.app === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = saved.app;
    }
  });
});
