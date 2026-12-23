/**
 * 54. aşama: Hesabım (profil, parola, e-posta değişimi, oturumlar).
 * Güvenlik: değişiklik mevcut parola ister, kapatılan oturumun jetonu
 * hemen geçersiz olur, kişi başkasının oturumuna dokunamaz.
 */
import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Client } from 'pg';
import request from 'supertest';

import { SessionsService } from '../src/account/sessions.service';
import { MemoryRateLimiter } from '../src/common/rate-limit';
import { TokenVerifier } from '../src/common/token-verifier';
import { MemoryMailSender } from '../src/mail/mail';
import { totpCode } from '../src/platform/totp';
import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';

describe('Hesabım: profil ve güvenlik', () => {
  let app: INestApplication;
  const mail = new MemoryMailSender();

  beforeAll(async () => {
    app = await createTestApp({ mail });
  });
  afterAll(() => app.close());

  const login = async (email: string, password: string, ua = 'Mozilla/5.0 (Windows NT 10.0) Chrome/120.0 Safari/537.36') =>
    request(app.getHttpServer()).post('/auth/login').set('User-Agent', ua).send({ email, password });

  it('girişte oturum açılır; oturum listesi, tekli kapatma ve diğerlerini kapat', async () => {
    const owner = await signup(app);
    const a = await login(owner.email, 'parola-12345');
    expect(a.status).toBe(200);
    const b = await login(owner.email, 'parola-12345', 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Safari/604.1 Mobile');
    const tokA = a.body.accessToken as string;
    const tokB = b.body.accessToken as string;

    const list = await as(app, tokA).get('/me/sessions').expect(200);
    // Kayıt + iki giriş: üç açık oturum.
    expect(list.body.items).toHaveLength(3);
    const current = list.body.items.find((s: any) => s.current);
    expect(current.device.label).toBe('Chrome · Windows');
    const phone = list.body.items.find((s: any) => s.device.os === 'iOS');
    expect(phone).toBeTruthy();

    // Kendi oturumunu "kapat" ile kapatamaz (çıkış yapmalı).
    await as(app, tokA).delete(`/me/sessions/${current.id}`).expect(400);
    // Telefondaki oturumu kapatır: o jeton hemen geçersiz.
    await as(app, tokA).delete(`/me/sessions/${phone.id}`).expect(200);
    await as(app, tokB).get('/me').expect(401);
    await as(app, tokA).get('/me').expect(200);

    // Diğerlerini kapat: kayıt jetonu düşer, bu cihaz sürer.
    const others = await as(app, tokA).post('/me/sessions/revoke-others').expect(200);
    expect(others.body.revoked).toBe(1);
    await as(app, owner.token).get('/me').expect(401);
    await as(app, tokA).get('/me').expect(200);

    // Çıkış: bu cihazın jetonu da geçersiz.
    await as(app, tokA).post('/auth/logout').expect(200);
    await as(app, tokA).get('/me').expect(401);
  });

  it('başka kişinin oturumu kapatılamaz ve görünmez (hesaplar arası ayrım)', async () => {
    const one = await signup(app);
    const two = await signup(app);
    const twoSessions = await as(app, two.token).get('/me/sessions').expect(200);
    const target = twoSessions.body.items[0].id;
    await as(app, one.token).delete(`/me/sessions/${target}`).expect(404);
    await as(app, two.token).get('/me').expect(200);
    const oneSessions = await as(app, one.token).get('/me/sessions').expect(200);
    expect(oneSessions.body.items.map((s: any) => s.id)).not.toContain(target);

    // Veritabanı da vermez: kişi bağlamı olmadan uygulama rolü satır göremez.
    const db = new Client({ connectionString: testEnv().appUrl });
    await db.connect();
    try {
      await db.query('BEGIN');
      await db.query(`SELECT set_config('app.user_id', $1, true)`, [one.userId]);
      const { rows } = await db.query('SELECT id FROM user_sessions WHERE id = $1', [target]);
      expect(rows).toHaveLength(0);
      await db.query('ROLLBACK');
    } finally {
      await db.end();
    }
  });

  it('parola değişikliği mevcut parolayı ister; diğer oturumları kapatır, bu cihaz yeni jetonla sürer', async () => {
    const owner = await signup(app);
    const other = (await login(owner.email, 'parola-12345')).body.accessToken as string;
    const bad = await as(app, owner.token).post('/me/password').send({ currentPassword: 'yanlis-parola', newPassword: 'yeni-parola-123' });
    expect(bad.status).toBe(403);
    expect(bad.body.code).toBe('WRONG_PASSWORD');
    await as(app, owner.token).post('/me/password').send({ currentPassword: 'parola-12345', newPassword: 'kisa' }).expect(400);

    mail.sent.length = 0;
    const ok = await as(app, owner.token).post('/me/password').send({ currentPassword: 'parola-12345', newPassword: 'yeni-parola-123' }).expect(200);
    expect(ok.body.accessToken).toBeTruthy();
    await as(app, other).get('/me').expect(401);
    await as(app, owner.token).get('/me').expect(401);
    await as(app, ok.body.accessToken).get('/me').expect(200);
    expect(mail.sent.some((m) => m.to === owner.email && /Parolanız değişti/.test(m.subject))).toBe(true);

    (await login(owner.email, 'parola-12345').then((r) => expect(r.status).toBe(401)));
    expect((await login(owner.email, 'yeni-parola-123')).status).toBe(200);

    const events = await as(app, ok.body.accessToken).get('/me/security-events').expect(200);
    const kinds = events.body.items.map((e: any) => e.kind);
    expect(kinds).toEqual(expect.arrayContaining(['PASSWORD_CHANGED', 'PASSWORD_CHANGE_FAILED', 'LOGIN']));
  });

  it('e-posta değişikliği: parola, yeni adrese bağlantı, eski adrese uyarı; onaylanana kadar eski adres geçerli', async () => {
    const owner = await signup(app);
    const taken = await signup(app);
    await as(app, owner.token).post('/me/email-change').send({ newEmail: 'yeni@ornek.test', currentPassword: 'yanlis' }).expect(403);
    await as(app, owner.token).post('/me/email-change').send({ newEmail: taken.email, currentPassword: 'parola-12345' }).expect(409);

    const newEmail = uniqueEmail('yeni');
    mail.sent.length = 0;
    const req = await as(app, owner.token).post('/me/email-change').send({ newEmail, currentPassword: 'parola-12345' }).expect(200);
    expect(req.body.pendingEmailChange.newEmail).toBe(newEmail);
    const toNew = mail.sent.find((m) => m.to === newEmail)!;
    expect(toNew).toBeTruthy();
    expect(mail.sent.some((m) => m.to === owner.email && /değiştirme isteği/.test(m.subject))).toBe(true);
    const token = /eposta-degistir#(\S+)/.exec(toNew.text)![1];

    // Onaylanmadan eski adresle giriş sürer.
    expect((await login(owner.email, 'parola-12345')).status).toBe(200);
    const overview = await as(app, owner.token).get('/me/account').expect(200);
    expect(overview.body.pendingEmailChange.newEmail).toBe(newEmail);
    expect(overview.body.memberships).toHaveLength(1);

    // Yanlış gizli parça geçmez.
    const forged = token.replace(/.$/, (c) => (c === 'A' ? 'B' : 'A'));
    await request(app.getHttpServer()).post('/auth/email-change/confirm').send({ token: forged }).expect(400);

    mail.sent.length = 0;
    const done = await request(app.getHttpServer()).post('/auth/email-change/confirm').send({ token }).expect(200);
    expect(done.body.email).toBe(newEmail);
    expect(mail.sent.some((m) => m.to === owner.email && /adresiniz değişti/.test(m.subject))).toBe(true);
    // Bağlantı ikinci kez çalışmaz.
    await request(app.getHttpServer()).post('/auth/email-change/confirm').send({ token }).expect(400);
    expect((await login(owner.email, 'parola-12345')).status).toBe(401);
    expect((await login(newEmail, 'parola-12345')).status).toBe(200);
    const me = await as(app, owner.token).get('/me').expect(200);
    expect(me.body.user.email).toBe(newEmail);
    expect(me.body.user.emailVerified).toBe(true);
  });

  it('e-posta isteği iptal edilir; başka kişinin jetonu iptal edilmiş isteği onaylayamaz', async () => {
    const owner = await signup(app);
    const newEmail = uniqueEmail('iptal');
    mail.sent.length = 0;
    await as(app, owner.token).post('/me/email-change').send({ newEmail, currentPassword: 'parola-12345' }).expect(200);
    const token = /eposta-degistir#(\S+)/.exec(mail.sent.find((m) => m.to === newEmail)!.text)![1];
    await as(app, owner.token).delete('/me/email-change').expect(200);
    await request(app.getHttpServer()).post('/auth/email-change/confirm').send({ token }).expect(400);
  });

  it('yeniden doğrulama sınırı: 15 dakikada 5 hatalı parola denemesinden sonra doğru parola da beklemeye alınır', async () => {
    const owner = await signup(app);
    for (let i = 0; i < 3; i++) {
      await as(app, owner.token).post('/me/password').send({ currentPassword: `yanlis-${i}`, newPassword: 'yeni-parola-123' }).expect(403);
    }
    for (let i = 0; i < 2; i++) {
      await as(app, owner.token).post('/me/email-change').send({ newEmail: uniqueEmail('sinir'), currentPassword: `yanlis-${i}` }).expect(403);
    }
    const blocked = await as(app, owner.token).post('/me/password').send({ currentPassword: 'parola-12345', newPassword: 'yeni-parola-123' });
    expect(blocked.status).toBe(400);
    expect(blocked.body.code).toBe('TOO_MANY_REQUESTS');
    const blockedEmail = await as(app, owner.token).post('/me/email-change').send({ newEmail: uniqueEmail('sinir'), currentPassword: 'parola-12345' });
    expect(blockedEmail.body.code).toBe('TOO_MANY_REQUESTS');
    // Parola değişmedi, oturum açık kaldı.
    await as(app, owner.token).get('/me').expect(200);
    expect((await login(owner.email, 'parola-12345')).status).toBe(200);
    const kinds = (await as(app, owner.token).get('/me/security-events').expect(200)).body.items.map((e: any) => e.kind);
    expect(kinds.filter((k: string) => k === 'EMAIL_CHANGE_FAILED')).toHaveLength(2);
  });

  it('profil adı değişir; boş ad reddedilir', async () => {
    const owner = await signup(app);
    await as(app, owner.token).put('/me/profile').send({ fullName: ' ' }).expect(400);
    await as(app, owner.token).put('/me/profile').send({ fullName: 'Yeni  Ad Soyad' }).expect(200);
    const me = await as(app, owner.token).get('/me').expect(200);
    expect(me.body.user.fullName).toBe('Yeni Ad Soyad');
  });

  it('parola sıfırlama bütün oturumları kapatır', async () => {
    const owner = await signup(app);
    mail.sent.length = 0;
    await request(app.getHttpServer()).post('/auth/password/forgot').send({ email: owner.email }).expect(200);
    await new Promise((r) => setTimeout(r, 50));
    const link = mail.sent.find((m) => m.to === owner.email)!.text;
    const token = /sifre-yenile#(\S+)/.exec(link)![1];
    await new Promise((r) => setTimeout(r, 1100));
    await request(app.getHttpServer()).post('/auth/password/reset').send({ token, password: 'sifirlandi-123' }).expect(200);
    await as(app, owner.token).get('/me').expect(401);
    const fresh = await login(owner.email, 'sifirlandi-123');
    const list = await as(app, fresh.body.accessToken).get('/me/sessions').expect(200);
    expect(list.body.items).toHaveLength(1);
  });

  it('sıfırlama bağlantısı 1 saat geçerli: 59. dakikada çalışır, 61. dakikada reddedilir', async () => {
    const db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    try {
      const resetAfter = async (minutes: number) => {
        const owner = await signup(app);
        mail.sent.length = 0;
        await request(app.getHttpServer()).post('/auth/password/forgot').send({ email: owner.email }).expect(200);
        await new Promise((r) => setTimeout(r, 50));
        const token = /sifre-yenile#(\S+)/.exec(mail.sent.find((m) => m.to === owner.email)!.text)![1];
        // Bağlantı `minutes` dakika önce istenmiş gibi: verilen süre değişmez, saat ilerler.
        await db.query(`UPDATE password_reset_tokens SET created_at = created_at - $2 * interval '1 minute',
          expires_at = expires_at - $2 * interval '1 minute' WHERE user_id = $1`, [owner.userId, minutes]);
        const res = await request(app.getHttpServer()).post('/auth/password/reset').send({ token, password: 'sifirlandi-123' });
        return { status: res.status, login: (await login(owner.email, 'sifirlandi-123')).status };
      };
      expect(await resetAfter(59)).toEqual({ status: 200, login: 200 });
      expect(await resetAfter(61)).toEqual({ status: 400, login: 401 });
    } finally {
      await db.end();
    }
  });

  it('kişisel dökümde oturumlar ve güvenlik olayları var, gizli özetler yok; kendini silen kişinin kayıtları gider', async () => {
    const owner = await signup(app);
    const newEmail = uniqueEmail('dokum');
    await as(app, owner.token).post('/me/email-change').send({ newEmail, currentPassword: 'parola-12345' }).expect(200);
    const exp = await as(app, owner.token).get('/me/export').expect(200);
    expect(exp.body.security.sessions.length).toBeGreaterThan(0);
    expect(exp.body.security.emailChanges[0].newEmail).toBe(newEmail);
    expect(exp.body.security.securityEvents.map((e: any) => e.kind)).toContain('EMAIL_CHANGE_REQUESTED');
    expect(JSON.stringify(exp.body)).not.toMatch(/secretHash|secret_hash/);

    const accountExp = await as(app, owner.token, owner.accountId).get('/account/export').expect(200);
    expect(accountExp.body.settings).toEqual(
      expect.objectContaining({ permissionOverrides: [], supportTickets: [], branchWorkingHours: expect.any(Array), hrScoreSettings: [] }),
    );

    // Davetle gelen personel kendini silince oturum ve güvenlik kayıtları da gider.
    const roles = await as(app, owner.token, owner.accountId).get('/roles').expect(200);
    const role = roles.body.find((r: any) => r.name === 'Personel');
    const inv = await as(app, owner.token, owner.accountId)
      .post('/invitations')
      .send({ email: uniqueEmail('silinen'), roleId: role.id, units: [{ businessId: owner.businessId }] })
      .expect(201);
    const acc = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: 'Silinecek Kişi', password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    const staffUserId = (await as(app, acc.body.accessToken).get('/me').expect(200)).body.user.id;
    await as(app, acc.body.accessToken).post('/me/delete').send({ password: 'parola-12345' }).expect(200);
    const db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    try {
      const { rows } = await db.query(
        'SELECT (SELECT count(*) FROM user_sessions WHERE user_id = $1)::int AS s, (SELECT count(*) FROM user_security_events WHERE user_id = $1)::int AS e',
        [staffUserId],
      );
      expect(rows[0]).toEqual({ s: 0, e: 0 });
    } finally {
      await db.end();
    }
  });
});

/**
 * Oturum yenileme: `POST /auth/session/renew` aynı oturum satırına (`sid`)
 * yeni jeton verir. Boşta kalma sınırı jeton ömrü (1 saat), kesin sınır
 * girişten 12 saat sonrasıdır. Kapatılan oturum hiçbir yarışta uzamaz.
 */
describe('oturum yenileme', () => {
  let app: INestApplication;
  let db: Client;
  let jwt: JwtService;
  const mail = new MemoryMailSender();
  const PASSWORD = 'parola-12345';
  const RENEW = '/auth/session/renew';
  const MINUTE = 60_000;
  const HOUR = 60 * MINUTE;
  const EXPIRED = { statusCode: 401, code: 'SESSION_EXPIRED', message: 'Oturumunuzun süresi doldu, yeniden giriş yapın.' };
  const CLOSED = { statusCode: 401, code: 'SESSION_ENDED', message: 'Oturum kapatıldı, yeniden giriş yapın.' };
  const PASSWORD_CHANGED = { statusCode: 401, code: 'SESSION_ENDED', message: 'Parolanız değişti, yeniden giriş yapın.' };

  beforeAll(async () => {
    app = await createTestApp({ mail });
    jwt = app.get(JwtService, { strict: false });
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
  });
  afterEach(() => setClock(null));
  afterAll(async () => {
    await db.end();
    await app.close();
  });

  /** Oturum servisinin ve jeton doğrulamanın saati. null: gerçek saat. */
  function setClock(at: Date | null) {
    const now = at ? () => at : () => new Date();
    app.get(SessionsService, { strict: false }).now = now;
    app.get(TokenVerifier, { strict: false }).now = now;
  }
  const claims = (token: string) => jwt.decode(token) as { sub: string; sid: string; iat: number; exp: number };
  const login = async (email: string, password = PASSWORD) => (await request(app.getHttpServer()).post('/auth/login').send({ email, password }).expect(200)).body.accessToken as string;
  const renew = (token: string) => as(app, token).post(RENEW);
  const renewed = async (token: string) => (await renew(token).expect(200)).body.accessToken as string;
  const row = async (sid: string) => (await db.query('SELECT created_at, last_seen_at, expires_at, revoked_at FROM user_sessions WHERE id = $1', [sid])).rows[0];
  /** Aynı oturumun, süresi bir saat önce dolmuş jetonu. */
  const expiredToken = (token: string) => {
    const { sub, sid } = claims(token);
    return jwt.signAsync({ sub, sid, iat: Math.floor(Date.now() / 1000) - 7200 }, { expiresIn: 3600 });
  };
  /** Eski ve yeni jetonların hepsi hem okumada hem yenilemede aynı 401'i alır. */
  async function expectDead(tokens: string[], body: Record<string, unknown>) {
    for (const token of tokens) {
      expect((await as(app, token).get('/me').expect(401)).body).toEqual(body);
      expect((await renew(token).expect(401)).body).toEqual(body);
    }
  }
  /** `run`, verilen bağlantının tuttuğu kilide takılana ya da bitene kadar bekler; takıldıysa true döner. */
  async function waitsFor(holder: Client, run: Promise<unknown>) {
    const pid = (await holder.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
    let done = false;
    void run.finally(() => (done = true));
    for (let i = 0; i < 200 && !done; i++) {
      if ((await db.query('SELECT count(*)::int AS n FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))', [pid])).rows[0].n) return true;
      await new Promise((r) => setTimeout(r, 50));
    }
    return false;
  }
  /** İki adımlı doğrulamayı açar; anahtarı döner. */
  async function enableTwoFactor(token: string) {
    const secret = (await as(app, token).post('/me/two-factor/setup').send({ password: PASSWORD }).expect(200)).body.secret as string;
    await as(app, token).post('/me/two-factor/confirm').send({ code: totpCode(secret) }).expect(200);
    return secret;
  }
  /** Kullanılmış kod adımını geri alır: aynı 30 saniyede ikinci kod denemek için. */
  const resetStep = (userId: string) => db.query('UPDATE users SET totp_last_step = NULL WHERE id = $1', [userId]);
  const secondStep = (challenge: string, code: string) => request(app.getHttpServer()).post('/auth/login/2fa').send({ challenge, code });
  const sessionCount = async (userId: string) => (await db.query('SELECT count(*)::int AS n FROM user_sessions WHERE user_id = $1', [userId])).rows[0].n as number;
  async function resetPassword(email: string, password: string) {
    mail.sent.length = 0;
    await request(app.getHttpServer()).post('/auth/password/forgot').send({ email }).expect(200);
    for (let i = 0; i < 40 && !mail.sent.some((m) => m.to === email); i++) await new Promise((r) => setTimeout(r, 50));
    const token = /sifre-yenile#(\S+)/.exec(mail.sent.find((m) => m.to === email)!.text)![1];
    await request(app.getHttpServer()).post('/auth/password/reset').send({ token, password }).expect(200);
  }
  async function invite(owner: SignedUp, email: string) {
    const roles = await as(app, owner.token, owner.accountId).get('/roles').expect(200);
    const role = roles.body.find((r: any) => r.name === 'Personel');
    return (await as(app, owner.token, owner.accountId).post('/invitations').send({ email, roleId: role.id, units: [{ businessId: owner.businessId }] }).expect(201)).body.token as string;
  }
  async function join(owner: SignedUp) {
    const email = uniqueEmail('uye');
    const token = await invite(owner, email);
    const res = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token, fullName: 'Ekip Üyesi', password: PASSWORD, acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    return { email, token: res.body.accessToken as string, membershipId: res.body.membershipId as string };
  }

  it('aynı oturuma yeni jeton verir; eski ve yeni jeton geçerli, oturum tek satır kalır', async () => {
    const owner = await signup(app);
    const before = await row(claims(owner.token).sid);
    const res = await renew(owner.token).send({}).expect(200);
    expect(res.body).toEqual({ accessToken: expect.any(String), renewAfterSeconds: 300 });
    const fresh = res.body.accessToken as string;
    expect(claims(fresh)).toMatchObject({ sub: owner.userId, sid: claims(owner.token).sid });
    const after = await row(claims(fresh).sid);
    expect(after.created_at).toEqual(before.created_at);
    expect(after.expires_at.getTime()).toBeGreaterThan(before.expires_at.getTime());
    expect(claims(fresh).exp * 1000).toBeLessThanOrEqual(after.expires_at.getTime());
    // Bilinmeyen hesap başlığı önemsizdir; gövdesiz istek de geçer.
    await as(app, fresh, '00000000-0000-4000-8000-000000000000').post(RENEW).expect(200);
    for (const token of [owner.token, fresh]) {
      await as(app, token).get('/me').expect(200);
      const list = (await as(app, token).get('/me/sessions').expect(200)).body;
      expect(list.items.map((s: any) => [s.id, s.current])).toEqual([[claims(owner.token).sid, true]]);
    }
    // Yenileme güvenlik olayı yazmaz.
    const events = await db.query('SELECT count(*)::int AS n FROM user_security_events WHERE user_id = $1', [owner.userId]);
    expect(events.rows[0].n).toBe(1);
  });

  it('e-postası doğrulanmamış kişi müşteri sitesinde yeniler', async () => {
    const owner = await signup(app, 'Doğrulanmamış Kafe', undefined, { verified: false, salesModule: false });
    await renew(owner.token).expect(200);
  });

  it('boşta kalma sınırı: son jetondan bir saat sonra oturum yenilenmez, bir dakika önce yenilenir', async () => {
    const owner = await signup(app);
    const start = (await row(claims(owner.token).sid)).created_at.getTime();
    setClock(new Date(start + 59 * MINUTE));
    const fresh = await renewed(owner.token);
    expect(claims(fresh).exp).toBe(Math.floor((start + 59 * MINUTE) / 1000) + 3600);
    // İlk jetonun süresi doldu, yenisi sürüyor.
    setClock(new Date(start + 61 * MINUTE));
    expect((await as(app, owner.token).get('/me').expect(401)).body).toEqual(EXPIRED);
    await as(app, fresh).get('/me').expect(200);
    setClock(new Date(start + 119 * MINUTE));
    await expectDead([owner.token, fresh], EXPIRED);
  });

  it('kesin sınır: sürekli kullanan kişi de girişten 12 saat sonra yeniden giriş yapar', async () => {
    const owner = await signup(app);
    const sid = claims(owner.token).sid;
    const start = (await row(sid)).created_at.getTime();
    const end = start + 12 * HOUR;
    let token = owner.token;
    let previous = (await row(sid)).expires_at.getTime();
    for (let at = start + 50 * MINUTE; at < end; at += 50 * MINUTE) {
      setClock(new Date(at));
      token = await renewed(token);
      const expires = (await row(sid)).expires_at.getTime();
      expect(expires).toBe(Math.max(previous, Math.min(at + HOUR, end)));
      expect(claims(token).exp * 1000).toBeLessThanOrEqual(expires);
      previous = expires;
    }
    // Bitişe 10 dakika kala yenilenen jeton 10 dakikadan uzun yaşamaz.
    setClock(new Date(end - 10 * MINUTE));
    token = await renewed(token);
    const c = claims(token);
    expect(c.exp - c.iat).toBeLessThanOrEqual(600);
    expect(c.exp - c.iat).toBeGreaterThan(590);
    expect(previous).toBe(end);
    setClock(new Date(end - 2000));
    await as(app, token).get('/me').expect(200);
    token = await renewed(token);
    setClock(new Date(end));
    await expectDead([token], EXPIRED);
  });

  it('SESSION_MAX_SECONDS jeton ömrüne indirilince açık oturum uzamaz, kısalmaz da', async () => {
    const owner = await signup(app);
    const sid = claims(owner.token).sid;
    const first = await row(sid);
    const start = first.created_at.getTime();
    process.env.SESSION_MAX_SECONDS = '3600';
    try {
      setClock(new Date(start + 30 * MINUTE));
      const fresh = await renewed(owner.token);
      expect((await row(sid)).expires_at).toEqual(first.expires_at);
      expect(claims(fresh).exp * 1000).toBeLessThanOrEqual(first.expires_at.getTime());

      // Sınır inmeden önce uzamış oturum: girişten bir saat sonrası geçmişte kaldı, süre geri çekilmez.
      delete process.env.SESSION_MAX_SECONDS;
      let token = fresh;
      for (const at of [50, 100, 150]) {
        setClock(new Date(start + at * MINUTE));
        token = await renewed(token);
      }
      const extended = (await row(sid)).expires_at;
      expect(extended.getTime()).toBe(start + 210 * MINUTE);
      process.env.SESSION_MAX_SECONDS = '3600';
      setClock(new Date(start + 160 * MINUTE));
      token = await renewed(token);
      expect((await row(sid)).expires_at).toEqual(extended);
      await as(app, token).get('/me').expect(200);
      setClock(new Date(extended.getTime()));
      await expectDead([token], EXPIRED);
    } finally {
      delete process.env.SESSION_MAX_SECONDS;
    }
  });

  it('yenileme son görülmeyi ve son adresi yazar; bekleme süresi jeton ömrünün dörtte biri, en çok 5 dakika', async () => {
    const owner = await signup(app);
    const sid = claims(owner.token).sid;
    const first = await row(sid);
    const { last_ip: ip } = (await db.query('SELECT last_ip FROM user_sessions WHERE id = $1', [sid])).rows[0];
    expect(ip).toBeTruthy();
    await db.query('UPDATE user_sessions SET last_ip = NULL WHERE id = $1', [sid]);
    // Olağan istekler son görülmeyi 5 dakikada bir yazar; yenileme her seferinde yazar.
    const at = new Date(first.created_at.getTime() + 2 * MINUTE);
    setClock(at);
    await as(app, owner.token).get('/me').expect(200);
    expect((await row(sid)).last_seen_at).toEqual(first.last_seen_at);
    await renew(owner.token).expect(200);
    expect((await row(sid)).last_seen_at).toEqual(at);
    expect((await db.query('SELECT last_ip FROM user_sessions WHERE id = $1', [sid])).rows[0].last_ip).toBe(ip);

    const ttl = process.env.JWT_TTL_SECONDS;
    try {
      for (const [value, wait] of [['600', 150], ['7200', 300], ['2', 1]] as const) {
        process.env.JWT_TTL_SECONDS = value;
        expect((await renew(owner.token).expect(200)).body.renewAfterSeconds).toBe(wait);
      }
    } finally {
      if (ttl === undefined) delete process.env.JWT_TTL_SECONDS;
      else process.env.JWT_TTL_SECONDS = ttl;
    }
  });

  it('çıkış, başka cihazdan kapatma ve diğerlerini kapatma: önceki ve yenilenmiş jeton hemen ölür', async () => {
    const owner = await signup(app);
    const keep = await login(owner.email);

    const a = await login(owner.email);
    const a2 = await renewed(a);
    await as(app, a2).post('/auth/logout').expect(200);
    await expectDead([a, a2], CLOSED);

    const b = await login(owner.email);
    const b2 = await renewed(b);
    await as(app, keep).delete(`/me/sessions/${claims(b).sid}`).expect(200);
    await expectDead([b, b2], CLOSED);

    const c = await login(owner.email);
    const c2 = await renewed(c);
    await as(app, keep).post('/me/sessions/revoke-others').expect(200);
    await expectDead([c, c2, owner.token], CLOSED);
    await renew(keep).expect(200);
  });

  it('süresi dolmuş jetonla çıkış oturumu kapatır: başka yerde yenilenmiş jetonlar da ölür', async () => {
    const owner = await signup(app);
    const other = await login(owner.email);
    const start = (await row(claims(owner.token).sid)).created_at.getTime();
    setClock(new Date(start + 50 * MINUTE));
    const copy = await renewed(owner.token);
    const otherFresh = await renewed(other);
    setClock(new Date(start + 65 * MINUTE));
    expect((await as(app, owner.token).get('/me').expect(401)).body).toEqual(EXPIRED);
    await as(app, copy).get('/me').expect(200);

    expect((await as(app, owner.token).post('/auth/logout').expect(200)).body).toEqual({ ok: true });
    await expectDead([owner.token, copy], CLOSED);
    // Kapalı oturumda ikinci çıkış bugünkü gibi 401; kişinin başka oturumu sürer.
    expect((await as(app, owner.token).post('/auth/logout').expect(401)).body).toEqual(CLOSED);
    await as(app, otherFresh).get('/me').expect(200);
    const events = await db.query("SELECT count(*)::int AS n FROM user_security_events WHERE user_id = $1 AND kind = 'LOGOUT'", [owner.userId]);
    expect(events.rows[0].n).toBe(1);
  });

  it('süresi dolmuş jeton yalnızca çıkışta ve yalnızca kendi oturumu için geçer', async () => {
    const owner = await signup(app);
    const two = await signup(app);
    const { sub, sid } = claims(owner.token);
    const logout = (token: string) => as(app, token).post('/auth/logout');
    const past = { sub, sid, iat: Math.floor(Date.now() / 1000) - 7200 };
    const ttl = { expiresIn: 3600 };
    for (const token of [
      await jwt.signAsync(past, { ...ttl, secret: 'baska-anahtar-baska-anahtar-baska-anahtar' }),
      await jwt.signAsync({ ...past, typ: 'login-2fa' }, ttl),
      await jwt.signAsync({ ...past, portal: 'hq' }, ttl),
      await jwt.signAsync({ ...past, sid: 'gecersiz' }, ttl),
      await jwt.signAsync({ ...past, sub: '00000000-0000-4000-8000-000000000000' }, ttl),
    ]) {
      expect((await logout(token).expect(401)).body.code).toBeUndefined();
    }
    // Oturum kimliği yoksa kapatılacak oturum da yoktur; başkasının oturumu kapanmaz.
    expect((await logout(await jwt.signAsync({ sub, iat: past.iat }, ttl)).expect(401)).body).toEqual(EXPIRED);
    expect((await logout(await jwt.signAsync({ ...past, sub: two.userId }, ttl)).expect(401)).body).toEqual(CLOSED);
    expect((await row(sid)).revoked_at).toBeNull();
    // Kişinin diğer uçları süresi dolmuş jetonu yine kabul etmez.
    const old = await expiredToken(owner.token);
    for (const res of [await as(app, old).post('/me/sessions/revoke-others'), await as(app, old).get('/me/sessions'), await renew(old)]) {
      expect(res.status).toBe(401);
      expect(res.body).toEqual(EXPIRED);
    }
    await as(app, owner.token).get('/me').expect(200);
    // Parola değiştiyse çıkış da bugünkü gibi SESSION_ENDED alır.
    await db.query("UPDATE users SET password_changed_at = date_trunc('second', now() AT TIME ZONE 'UTC') + interval '2 seconds' WHERE id = $1", [sub]);
    expect((await logout(old).expect(401)).body).toEqual(PASSWORD_CHANGED);
  });

  it('parola değişikliği ve sıfırlama bütün eski oturumları kapatır; yeni oturum yenilenir', async () => {
    const owner = await signup(app);
    const other = await renewed(await login(owner.email));
    const mine = await renewed(owner.token);
    // Jeton zamanı saniyedir: değişiklik bir sonraki saniyede olsun.
    await new Promise((r) => setTimeout(r, 1100));
    const changed = await as(app, mine).post('/me/password').send({ currentPassword: PASSWORD, newPassword: 'yeni-parola-123' }).expect(200);
    // Süresi de dolmuş jeton: parola değişikliği önce gelir, web sayfayı kapatır.
    await expectDead([owner.token, mine, other, await expiredToken(owner.token)], PASSWORD_CHANGED);
    const next = await renewed(changed.body.accessToken);

    await new Promise((r) => setTimeout(r, 1100));
    await resetPassword(owner.email, 'sifirlandi-123');
    await expectDead([changed.body.accessToken, next], PASSWORD_CHANGED);
    await renew(await login(owner.email, 'sifirlandi-123')).expect(200);
  });

  it('parola değişmiş ama oturum satırı açık kalmışsa sonradan verilmiş jeton da geçmez', async () => {
    const owner = await signup(app);
    const { sid } = claims(owner.token);
    await db.query("UPDATE user_sessions SET created_at = created_at - interval '1 hour' WHERE id = $1", [sid]);
    await db.query("UPDATE users SET password_changed_at = date_trunc('second', (now() AT TIME ZONE 'UTC') - interval '1 minute') WHERE id = $1", [owner.userId]);
    expect((await row(sid)).revoked_at).toBeNull();
    await expectDead([owner.token], CLOSED);
  });

  it('eski parolayla başlamış giriş, parola değişince ikinci adımdan geçmez', async () => {
    const owner = await signup(app);
    const secret = await enableTwoFactor(owner.token);
    const challenge = async (password: string) => (await request(app.getHttpServer()).post('/auth/login').send({ email: owner.email, password }).expect(200)).body.challenge as string;
    const refuse = async (old: string) => {
      await resetStep(owner.userId);
      const before = await sessionCount(owner.userId);
      const res = await secondStep(old, totpCode(secret)).expect(401);
      expect(res.body.message).toBe('Giriş adımının süresi doldu. Yeniden giriş yapın.');
      expect(res.body.code).toBeUndefined();
      expect(await sessionCount(owner.userId)).toBe(before);
      // Kod harcanmaz: kişi yeni parolasıyla aynı kodu kullanabilir.
      expect((await db.query('SELECT totp_last_step FROM users WHERE id = $1', [owner.userId])).rows[0].totp_last_step).toBeNull();
    };
    // Aynı saniye içinde de geçmez: beklemeden denenir.
    const first = await challenge(PASSWORD);
    await as(app, owner.token).post('/me/password').send({ currentPassword: PASSWORD, newPassword: 'yeni-parola-123' }).expect(200);
    await refuse(first);
    const second = await challenge('yeni-parola-123');
    await resetPassword(owner.email, 'sifirlandi-123');
    await refuse(second);
    const done = await secondStep(await challenge('sifirlandi-123'), totpCode(secret)).expect(200);
    await renew(done.body.accessToken).expect(200);
  });

  it('yarış: eski parolayla süren giriş, parola değişikliği kaydedilince oturum açamaz', async () => {
    const owner = await signup(app);
    const other = new Client({ connectionString: testEnv().ownerUrl });
    await other.connect();
    try {
      /** Parola değişikliği kaydedilmeden başlayan giriş, değişiklik kaydedilince sonuçlanır. */
      const raceWithChange = async (start: () => PromiseLike<request.Response>, message: string) => {
        const before = await sessionCount(owner.userId);
        const { password_hash: hash } = (await db.query('SELECT password_hash FROM users WHERE id = $1', [owner.userId])).rows[0];
        await other.query('BEGIN');
        await other.query("UPDATE users SET password_hash = 'scrypt$baska', password_changed_at = date_trunc('second', now() AT TIME ZONE 'UTC') WHERE id = $1", [owner.userId]);
        const run = Promise.resolve(start());
        const waited = await waitsFor(other, run);
        await other.query('COMMIT');
        const res = await run;
        expect({ status: res.status, code: res.body.code, message: res.body.message, waited }).toEqual({
          status: 401,
          code: undefined,
          message,
          waited: true,
        });
        expect(await sessionCount(owner.userId)).toBe(before);
        await db.query('UPDATE users SET password_hash = $2, password_changed_at = NULL WHERE id = $1', [owner.userId, hash]);
      };
      const start = () => request(app.getHttpServer()).post('/auth/login').send({ email: owner.email, password: PASSWORD });
      await raceWithChange(start, 'Parolanız değişti, yeniden giriş yapın.');
      const secret = await enableTwoFactor(owner.token);
      const { challenge } = (await start().expect(200)).body;
      await resetStep(owner.userId);
      // İkinci adım kişi kaydını baştan kilitler: parola kodla birlikte denetlenir, kod harcanmaz ve hatalı deneme sayılmaz.
      await raceWithChange(() => secondStep(challenge, totpCode(secret)), 'Giriş adımının süresi doldu. Yeniden giriş yapın.');
      expect((await db.query('SELECT totp_last_step FROM users WHERE id = $1', [owner.userId])).rows[0].totp_last_step).toBeNull();
      expect((await db.query("SELECT count(*)::int AS n FROM user_security_events WHERE user_id = $1 AND kind = 'TWO_FACTOR_FAILED'", [owner.userId])).rows[0].n).toBe(0);
    } finally {
      await other.end();
    }
    // Parola değişmediyse aynı anda gelen girişlerin hepsi geçer.
    const two = await signup(app);
    const all = await Promise.all(Array.from({ length: 5 }, () => login(two.email)));
    expect(new Set(all.map((t) => claims(t).sid)).size).toBe(5);
  });

  it('iki adımlı doğrulama açılınca diğer oturum ölür, açan oturum ve kodla giren kişi yeniler; ara jeton yenilenmez', async () => {
    const owner = await signup(app);
    const other = await login(owner.email);
    const other2 = await renewed(other);
    const secret = await enableTwoFactor(owner.token);
    await expectDead([other, other2], CLOSED);
    await renew(owner.token).expect(200);

    const step = await request(app.getHttpServer()).post('/auth/login').send({ email: owner.email, password: PASSWORD }).expect(200);
    const refused = await renew(step.body.challenge).expect(401);
    expect(refused.body.code).toBeUndefined();
    await resetStep(owner.userId);
    const done = await secondStep(step.body.challenge, totpCode(secret)).expect(200);
    await renew(done.body.accessToken).expect(200);
  });

  it('kendini silen kişinin jetonu ve yenilenmiş jetonu SESSION_ENDED alır', async () => {
    const member = await join(await signup(app));
    const fresh = await renewed(member.token);
    await as(app, member.token).post('/me/delete').send({ password: PASSWORD }).expect(200);
    for (const token of [member.token, fresh]) {
      expect((await renew(token).expect(401)).body.code).toBe('SESSION_ENDED');
      expect((await as(app, token).get('/me').expect(401)).body.code).toBe('SESSION_ENDED');
    }
  });

  it('401 kodları: süresi dolan ile kapatılan ayrılır; süresi dolmuş jeton hiçbir şey yazmaz', async () => {
    const owner = await signup(app);
    const { sid, sub } = claims(owner.token);
    await db.query("UPDATE user_sessions SET last_seen_at = last_seen_at - interval '30 minutes' WHERE id = $1", [sid]);
    const before = await row(sid);
    const old = await expiredToken(owner.token);
    await expectDead([old], EXPIRED);

    // Yazma uçları: işlem başlamadan 401.
    const counts = async () => (await db.query(
      `SELECT (SELECT count(*) FROM businesses WHERE account_id = $1)::int AS b, (SELECT count(*) FROM email_change_requests WHERE user_id = $2)::int AS e,
        (SELECT count(*) FROM user_security_events WHERE user_id = $2)::int AS s, (SELECT count(*) FROM memberships WHERE user_id = $2)::int AS m`,
      [owner.accountId, sub])).rows[0];
    const rows = await counts();
    const host = await signup(app);
    const invitation = await invite(host, owner.email);
    for (const res of [
      await as(app, old, owner.accountId).post('/businesses').send({ name: 'Yazılmamalı' }),
      await as(app, old).post('/me/email-change').send({ newEmail: uniqueEmail('yazma'), currentPassword: PASSWORD }),
      await as(app, old).post('/invitations/accept').send({ token: invitation }),
    ]) {
      expect(res.status).toBe(401);
      expect(res.body).toEqual(EXPIRED);
    }
    expect(await counts()).toEqual(rows);
    expect(await row(sid)).toEqual(before);

    // Jeton geçerli, satırın süresi dolmuş.
    await db.query("UPDATE user_sessions SET expires_at = (now() AT TIME ZONE 'UTC') - interval '1 second' WHERE id = $1", [sid]);
    await expectDead([owner.token, old], EXPIRED);
    // Hem süresi dolmuş hem kapatılmış: kapatılmış sayılır.
    await db.query("UPDATE user_sessions SET revoked_at = now() AT TIME ZONE 'UTC' WHERE id = $1", [sid]);
    await expectDead([owner.token, old], CLOSED);
    const seen = await row(sid);
    expect(seen.last_seen_at).toEqual(before.last_seen_at);
  });

  it('kodsuz 401: bozuk, imzası yanlış, başka türden ya da başka sitenin jetonu (süresi dolmuş olsa da)', async () => {
    const owner = await signup(app);
    const { sub, sid } = claims(owner.token);
    const past = Math.floor(Date.now() / 1000) - 7200;
    const refused = [
      'bozuk',
      owner.token.slice(0, -4) + 'AAAA',
      await jwt.signAsync({ sub, sid }, { secret: 'baska-anahtar-baska-anahtar-baska-anahtar' }),
      await jwt.signAsync({ sub, sid, iat: past }, { secret: 'baska-anahtar-baska-anahtar-baska-anahtar', expiresIn: 60 }),
      await jwt.signAsync({ sub, typ: 'login-2fa' }),
      await jwt.signAsync({ sub, typ: 'login-2fa', iat: past }, { expiresIn: 60 }),
      await jwt.signAsync({ sub, sid, portal: 'hq' }),
      await jwt.signAsync({ sub, sid, portal: 'team', iat: past }, { expiresIn: 60 }),
      await jwt.signAsync({ sub, sid: 'gecersiz' }),
      await jwt.signAsync({ sub: '00000000-0000-4000-8000-000000000000', sid }),
    ];
    for (const token of refused) {
      for (const res of [await renew(token), await as(app, token).get('/me')]) {
        expect(res.status).toBe(401);
        expect(res.body.code).toBeUndefined();
      }
    }
    expect((await request(app.getHttpServer()).post(RENEW).expect(401)).body.code).toBeUndefined();
  });

  it('oturum kimliği olmayan eski jeton çalışır ama yenilenmez', async () => {
    const owner = await signup(app);
    const legacy = await jwt.signAsync({ sub: owner.userId });
    await as(app, legacy).get('/me').expect(200);
    expect((await renew(legacy).expect(403)).body.code).toBe('SESSION_RENEWAL_DENIED');
    await as(app, legacy).get('/me').expect(200);
    const old = await jwt.signAsync({ sub: owner.userId, iat: Math.floor(Date.now() / 1000) - 7200 }, { expiresIn: 3600 });
    await expectDead([old], EXPIRED);
  });

  it('başka kişinin oturum kimliğiyle imzalı jeton o oturumu uzatamaz', async () => {
    const one = await signup(app);
    const two = await signup(app);
    const target = claims(two.token).sid;
    const before = await row(target);
    const mixed = await jwt.signAsync({ sub: one.userId, sid: target });
    await expectDead([mixed], CLOSED);
    await expect(app.get(SessionsService, { strict: false }).renew(one.userId, target)).rejects.toMatchObject({ status: 401 });
    expect(await row(target)).toEqual(before);
  });

  it('hesaptan çıkarılan kişi yenileyemez; ikinci etkin hesabı varsa yeniler, çıkarıldığı hesap yine kapalıdır', async () => {
    const owner = await signup(app);
    const member = await join(owner);
    await renew(member.token).expect(200);
    const sid = claims(member.token).sid;
    await as(app, owner.token, owner.accountId).patch(`/members/${member.membershipId}`).send({ status: 'DISABLED' }).expect(200);
    const before = await row(sid);
    const denied = await renew(member.token).expect(403);
    expect(denied.body).toEqual({ statusCode: 403, code: 'SESSION_RENEWAL_DENIED', message: expect.any(String) });
    expect(await row(sid)).toEqual(before);
    // Eldeki jeton kendi süresi dolana kadar geçer, hesap verisi vermez.
    await as(app, member.token).get('/me').expect(200);
    await as(app, member.token, owner.accountId).get('/me/access').expect(403);

    const second = await signup(app);
    await as(app, member.token).post('/invitations/accept').send({ token: await invite(second, member.email) }).expect(200);
    const fresh = await renewed(member.token);
    await as(app, fresh, second.accountId).get('/me/access').expect(200);
    await as(app, fresh, owner.accountId).get('/me/access').expect(403);
  });

  it('askıdaki hesapta yenilenmez, geri açılınca yenilenir; salt okunur hesapta yenilenir', async () => {
    const owner = await signup(app);
    const status = (value: string) => db.query('UPDATE accounts SET status = $2::"AccountStatus" WHERE id = $1', [owner.accountId, value]);
    await status('SUSPENDED');
    expect((await renew(owner.token).expect(403)).body.code).toBe('SESSION_RENEWAL_DENIED');
    await as(app, owner.token).get('/me').expect(200);
    await status('ACTIVE');
    await renew(owner.token).expect(200);
    await status('READ_ONLY');
    await renew(owner.token).expect(200);
  });

  it('aynı anda on yenileme: hepsi başarılı, bütün jetonlar çalışır, süre kısalmaz', async () => {
    const owner = await signup(app);
    const sid = claims(owner.token).sid;
    const results = await Promise.all(Array.from({ length: 10 }, () => renew(owner.token)));
    expect(results.map((r) => r.status)).toEqual(Array(10).fill(200));
    const expires = (await row(sid)).expires_at.getTime();
    for (const r of results) {
      expect(claims(r.body.accessToken).sid).toBe(sid);
      expect(claims(r.body.accessToken).exp * 1000).toBeLessThanOrEqual(expires);
      await as(app, r.body.accessToken).get('/me').expect(200);
    }
    expect((await as(app, owner.token).get('/me/sessions').expect(200)).body.items).toHaveLength(1);
  });

  it('yarış: kapatma satırı tutarken bekleyen yenileme, kapatma kaydedilince 401 alır', async () => {
    const owner = await signup(app);
    const sid = claims(owner.token).sid;
    const before = await row(sid);
    const other = new Client({ connectionString: testEnv().ownerUrl });
    await other.connect();
    try {
      await other.query('BEGIN');
      await other.query("UPDATE user_sessions SET revoked_at = now() AT TIME ZONE 'UTC', revoked_reason = 'USER' WHERE id = $1", [sid]);
      const waiting = renew(owner.token).then((r) => r);
      // Yenileme gerçekten satır kilidini beklemeye başlasın.
      expect(await waitsFor(other, waiting)).toBe(true);
      await other.query('COMMIT');
      const res = await waiting;
      expect(res.status).toBe(401);
      expect(res.body).toEqual(CLOSED);
    } finally {
      await other.end();
    }
    expect((await row(sid)).expires_at).toEqual(before.expires_at);
  });

  it('yarış: yenileme ile çıkış, parola değişikliği ya da diğerlerini kapatma aynı anda; sonra hiçbir jeton çalışmaz', async () => {
    const owner = await signup(app);
    let keep = owner.token;
    let password = PASSWORD;
    for (let i = 0; i < 9; i++) {
      const token = await login(owner.email, password);
      const next = `yarisma-parola-${i}`;
      const close = [
        () => as(app, token).post('/auth/logout'),
        () => as(app, keep).post('/me/sessions/revoke-others'),
        () => as(app, keep).post('/me/password').send({ currentPassword: password, newPassword: next }),
      ][i % 3];
      const [first, closed, second] = await Promise.all([renew(token), close(), renew(token)]);
      expect(closed.status).toBe(200);
      if (closed.body.accessToken) {
        keep = closed.body.accessToken;
        password = next;
      }
      for (const r of [first, second]) expect([200, 401]).toContain(r.status);
      for (const t of [token, first.body.accessToken, second.body.accessToken].filter(Boolean)) {
        expect((await as(app, t).get('/me').expect(401)).body.code).toBe('SESSION_ENDED');
        expect((await renew(t).expect(401)).body.code).toBe('SESSION_ENDED');
      }
    }
    await renew(keep).expect(200);
  });

  it('15 dakikada 60 yenileme; 61. istek 429 ve bekleme süresi, başka kişi etkilenmez', async () => {
    const limited = await createTestApp({ rateLimiter: new MemoryRateLimiter() });
    try {
      const one = await signup(limited);
      const two = await signup(limited);
      for (let i = 0; i < 60; i++) await as(limited, one.token).post(RENEW).expect(200);
      const res = await as(limited, one.token).post(RENEW).expect(429);
      expect(res.body.retryAfterSec).toBeGreaterThan(0);
      expect(res.body.retryAfterSec).toBeLessThanOrEqual(900);
      expect(Number(res.headers['retry-after'])).toBe(res.body.retryAfterSec);
      await as(limited, one.token).get('/me').expect(200);
      await as(limited, two.token).post(RENEW).expect(200);
    } finally {
      await limited.close();
    }
  });
});
