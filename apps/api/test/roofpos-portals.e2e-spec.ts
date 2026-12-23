import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Client } from 'pg';
import request from 'supertest';
import { MemoryMailSender } from '../src/mail/mail';
import { totpCode } from '../src/platform/totp';
import { createTestApp, signup, SignedUp, testEnv } from './helpers';

const { bindOwner, releaseOwner, verifyPortals } = require('../scripts/roofpos-owner.js');
const { run } = require('../scripts/platform-admin.js');
const hq = 'hq.roofpos.com';
const team = 'team.roofpos.com';
/** Ağ denetimi geçmiş sayılır; denetimin kendisi aşağıda ayrıca sınanır. */
const reachable = async () => undefined;

describe('Roof POS HQ ve Team', () => {
  const mail = new MemoryMailSender();
  let db: Client;
  let app: INestApplication;
  let owner: SignedUp, second: SignedUp, ops: SignedUp, support: SignedUp, customer: SignedUp, external: SignedUp;
  const login = (host: string, who: SignedUp) => request(app.getHttpServer()).post('/auth/login')
    .set('Host', host).send({ email: who.email, password: 'parola-12345' });
  const get = (host: string, path: string, token: string, session = '') =>
    request(app.getHttpServer()).get(path).set('Host', host).set('Authorization', 'Bearer ' + token).set('X-Platform-Session', session);
  const post = (host: string, path: string, token: string) =>
    request(app.getHttpServer()).post(path).set('Host', host).set('Authorization', 'Bearer ' + token);

  async function enter(host: string, who: SignedUp) {
    const res = await login(host, who).expect(200);
    expect(res.body.accounts).toEqual([]);
    const token = res.body.accessToken;
    expect((await get(host, '/me', token).expect(200)).body.accounts).toEqual([]);
    await get(host, '/platform/overview', token).expect(403);
    const setup = await post(host, '/platform/2fa/setup', token).send({ password: 'parola-12345' }).expect(200);
    const code = totpCode(setup.body.secret, new Date());
    const confirm = await post(host, '/platform/2fa/confirm', token).send({ code }).expect(200);
    const session = confirm.body.platformSession;
    await get(host, '/platform/overview', token, session).expect(200);
    return { token, session };
  }

  beforeAll(async () => {
    app = await createTestApp({ mail });
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    owner = await signup(app);
    second = await signup(app);
    ops = await signup(app);
    support = await signup(app);
    customer = await signup(app);
    external = await signup(app);
    for (const person of [owner, second, ops, support, customer]) {
      const domain = person === owner || person === second ? 'theroofglobal.com' : 'roofpos.com';
      person.email = person.userId + '@' + domain;
      await db.query('UPDATE users SET email=$1 WHERE id=$2', [person.email, person.userId]);
    }
    await run(testEnv().ownerUrl, { command: 'ekle', role: 'destek', email: external.email }, () => undefined);
    for (const [who, role] of [[owner, 'yonetici'], [second, 'yonetici'], [ops, 'operasyon'], [support, 'destek']] as const) {
      await run(testEnv().ownerUrl, { command: 'ekle', role, email: who.email }, () => undefined);
    }
  });
  afterAll(async () => {
    await db.query('DELETE FROM platform_hq_owner WHERE user_id = $1', [owner.userId]);
    await db.end();
    await app.close();
  });

  it('kurulum ve tek sahip denetimi, uygulama rolü sahip belirleyemez', async () => {
    const url = testEnv().ownerUrl;
    await login(hq, owner).expect(403);
    await login(team, ops).expect(403);
    await expect(bindOwner(url, support.email, true, reachable)).rejects.toThrow();
    expect(await bindOwner(url, owner.email, false, reachable)).toBe('HQ_KONTROL_OK');
    await login(hq, owner).expect(403);
    // Adresler hazır değilse sahip bağlanmaz; eski yönetim adresi çalışmaya devam eder.
    await expect(bindOwner(url, owner.email, true, async () => { throw Error('hazır değil'); })).rejects.toThrow('hazır değil');
    expect((await db.query('SELECT 1 FROM platform_hq_owner')).rowCount).toBe(0);
    expect((await get('crm.justgida.com', '/platform/me', owner.token).expect(200)).body.isPlatformAdmin).toBe(true);
    expect(await bindOwner(url, owner.email, true, reachable)).toBe('HQ_TEAM_ETKIN');
    expect(await bindOwner(url, owner.email, true, reachable)).toBe('HQ_ZATEN_ETKIN');
    // Bağlı sahipte de adresler denetlenir.
    await expect(bindOwner(url, owner.email, false, async () => { throw Error('hazır değil'); })).rejects.toThrow('hazır değil');
    expect(await bindOwner(url, owner.email, false, reachable)).toBe('HQ_ZATEN_ETKIN');
    await expect(bindOwner(url, second.email, true, reachable)).rejects.toThrow();
    const limited = new Client({ connectionString: testEnv().appUrl });
    await limited.connect();
    try {
      await expect(limited.query('UPDATE platform_hq_owner SET user_id=$1', [second.userId])).rejects.toThrow(/permission denied/);
    } finally { await limited.end(); }
  });

  it('adres denetimi: eksik, boş ya da farklı sürümdeki web ile yanlış Host kabul edilmez', async () => {
    const release = 'a1b2c3d4e5f6';
    const html = '<div id="root"></div><script src="/runtime-config.js"></script><script type="module" crossorigin src="/assets/index-x1.js"></script>';
    const reply = (text: string, type = 'text/html', status = 200) => new Response(text, { status, headers: { 'Content-Type': type } });
    const site: Record<string, () => Response> = {
      '/giris': () => reply(html),
      '/assets/index-x1.js': () => reply('export {}', 'text/javascript'),
      '/runtime-config.js': () => reply(`window.__APP_ERROR_DSN__="";window.__APP_RELEASE__="${release}";`, 'application/javascript'),
    };
    // Gerçek API'ye, verilen Host ile bağlanan sahte ağ. `broken` yalnız team adresini bozar.
    const network = (hostFor: (host: string) => string, broken: typeof site = {}) => async (url: string, init: { headers?: { Origin: string } }) => {
      const { hostname, pathname } = new URL(url);
      if (pathname !== '/api/health/ready') return ((hostname === team && broken[pathname]) || site[pathname])();
      const res = await request(app.getHttpServer()).get('/health/ready').set('Host', hostFor(hostname)).set('Origin', init.headers!.Origin);
      return { status: res.status, json: async () => res.body };
    };
    const same = (host: string) => host;
    await expect(verifyPortals(network(same), release)).resolves.toBeUndefined();
    await expect(verifyPortals(network(() => 'kasa.justgida.com'), release)).rejects.toThrow('Host başlığı');
    await expect(verifyPortals(network(() => hq), release)).rejects.toThrow('team.roofpos.com');
    for (const unknown of [undefined, '', 'latest']) await expect(verifyPortals(network(same), unknown ?? '')).rejects.toThrow('Beklenen sürüm');

    const config = (text: string) => ({ '/runtime-config.js': () => reply(text, 'application/javascript') });
    const cases: [typeof site, string][] = [
      [{ '/giris': () => reply('') }, 'giriş sayfası'],
      [{ '/giris': () => reply(html, 'text/html', 502) }, 'giriş sayfası'],
      [{ '/giris': () => reply('<h1>Başka site</h1>') }, 'giriş sayfası'],
      [{ '/giris': () => { throw new TypeError('fetch failed'); } }, 'giriş sayfası'],
      // Eksik kod dosyasında sunucu 200 ile giriş sayfasını döndürür.
      [{ '/assets/index-x1.js': () => reply(html) }, 'kodu yüklenmiyor'],
      [config('window.__APP_RELEASE__="000000000000";'), 'yayında 000000000000'],
      [config('window.__APP_RELEASE__="";'), 'yayında yok'],
      [config(''), 'yayında yok'],
    ];
    for (const [broken, message] of cases) {
      const failure = verifyPortals(network(same, broken), release);
      await expect(failure).rejects.toThrow(message);
      await expect(failure).rejects.toThrow(team);
    }
    const noApi = async (url: string, init: { headers?: { Origin: string } }) =>
      url.endsWith('/api/health/ready') ? reply('') : network(same)(url, init);
    await expect(verifyPortals(noApi, release)).rejects.toThrow('hazır değil');
  });

  it('sahip bağlıyken hiçbir kapıdan giremeyecek kişiye yetki ya da bağlantı verilmez', async () => {
    const url = testEnv().ownerUrl;
    const cli = (opts: Record<string, unknown>) => run(url, opts, () => undefined);
    const outsider = { command: 'olustur', email: 'yeni@example.com', fullName: 'Yeni Kişi' };
    await expect(cli({ ...outsider, role: 'destek' })).rejects.toThrow('@roofpos.com');
    await expect(cli({ ...outsider, email: 'yeni.yonetici@roofpos.com', role: 'yonetici' })).rejects.toThrow('HQ yalnız şirket sahibine açık');
    expect((await db.query("SELECT 1 FROM users WHERE email IN ('yeni@example.com', 'yeni.yonetici@roofpos.com')")).rowCount).toBe(0);
    await expect(cli({ command: 'ekle', email: external.email, role: 'destek' })).rejects.toThrow('@roofpos.com');
    await expect(cli({ command: 'ekle', email: owner.email, role: 'destek' })).rejects.toThrow('rolü değiştirilemez');
    await expect(cli({ command: 'parola-baglantisi', email: second.email })).rejects.toThrow('HQ yalnız şirket sahibine açık');
    const made = await cli({ command: 'olustur', email: 'yeni.destek@roofpos.com', fullName: 'Yeni Destek', role: 'destek' });
    expect(made.link).toMatch(/^https:\/\/team\.roofpos\.com\/sifre-yenile#/);
    expect((await cli({ command: 'parola-baglantisi', email: 'yeni.destek@roofpos.com' })).link).toContain('https://team.roofpos.com/');
  });

  it('ikinci ADMIN dahil başkalarına HQ kapalı, Team yalnızca çalışanlar için', async () => {
    for (const person of [second, support, ops, customer]) await login(hq, person).expect(403);
    for (const person of [owner, second, customer, external]) await login(team, person).expect(403);
    await login(team, support).set('Origin', 'https://' + hq).expect(403);
    await request(app.getHttpServer()).post('/auth/signup').set('Host', hq).send({}).expect(403);
    for (const host of ['crm.justgida.com', 'app.roofpos.com', 'api.roofpos.com', 'hq.roofpos.com.example.org']) {
      const me = await get(host, '/platform/me', owner.token).set('X-Forwarded-Host', hq).expect(200);
      expect(me.body.isPlatformAdmin).toBe(false);
      await post(host, '/platform/2fa/setup', owner.token).send({ password: 'parola-12345' }).expect(403);
    }
  });

  it('parola yenileme doğru adrese gider, yanlış kapı hesap bilgisini açıklamaz', async () => {
    const reset = (host: string, who: SignedUp) => request(app.getHttpServer())
      .post('/auth/password/forgot').set('Host', host).send({ email: who.email }).expect(200);
    mail.sent.length = 0;
    await reset(hq, support);
    await reset(team, owner);
    expect(mail.sent).toHaveLength(0);
    await reset(team, support);
    await reset(hq, owner);
    expect(mail.sent).toHaveLength(2);
    expect(JSON.stringify(mail.sent[0])).toContain('https://team.roofpos.com/sifre-yenile#');
    expect(JSON.stringify(mail.sent[1])).toContain('https://hq.roofpos.com/sifre-yenile#');
  });

  it('yenileme aynı oturumla sürer: kod oturumu geçerli kalır ve uzamaz; görevi kapanan kişi yenileyemez', async () => {
    const renew = (host: string, token: string) => post(host, '/auth/session/renew', token);
    const exp = (token: string) => JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString()).exp as number;
    for (const [host, who] of [[hq, owner], [team, ops]] as const) {
      const base = (await login(host, who).expect(200)).body.accessToken;
      const setup = await post(host, '/platform/2fa/setup', base).send({ password: 'parola-12345' }).expect(200);
      const session = (await post(host, '/platform/2fa/confirm', base).send({ code: totpCode(setup.body.secret, new Date()) }).expect(200)).body.platformSession;
      const res = await renew(host, base).expect(200);
      expect(res.body).toEqual({ accessToken: expect.any(String), renewAfterSeconds: 300 });
      const fresh = res.body.accessToken;
      await get(host, '/me', fresh).expect(200);
      await get(host, '/platform/overview', fresh, session).expect(200);
      expect(exp(session) - Math.floor(Date.now() / 1000)).toBeLessThanOrEqual(120 * 60);
      // Kod oturumu temel girişin yerine geçmez, başka adreste ve müşteri sitesinde yenilenmez.
      expect((await renew(host, session).expect(401)).body.code).toBeUndefined();
      for (const wrong of [host === hq ? team : hq, 'app.roofpos.com']) expect((await renew(wrong, fresh).expect(401)).body.code).toBeUndefined();
      // Kod kurulumu bu testte kalır; sonraki test baştan kurar.
      await db.query('UPDATE platform_admins SET totp_enabled_at=NULL, totp_secret=NULL, totp_last_step=NULL WHERE user_id=$1', [who.userId]);
    }
    const token = (await login(team, support).expect(200)).body.accessToken;
    await renew(team, token).expect(200);
    await db.query('UPDATE platform_admins SET disabled_at=now() WHERE user_id=$1', [support.userId]);
    expect((await renew(team, token).expect(403)).body.code).toBe('PORTAL_DENIED');
    await db.query('UPDATE platform_admins SET disabled_at=NULL WHERE user_id=$1', [support.userId]);
    await post(team, '/auth/logout', token).expect(200);
    expect((await renew(team, token).expect(401)).body.code).toBe('SESSION_ENDED');
    await renew('app.roofpos.com', customer.token).expect(200);
  });

  it('süresi dolmuş portal jetonuyla çıkış yalnızca kendi adresinde oturumu kapatır', async () => {
    const jwt = app.get(JwtService, { strict: false });
    const base = (await login(team, support).expect(200)).body.accessToken;
    const fresh = (await post(team, '/auth/session/renew', base).expect(200)).body.accessToken;
    const { sub, sid, portal } = jwt.decode(base);
    const old = await jwt.signAsync({ sub, sid, portal, iat: Math.floor(Date.now() / 1000) - 7200 }, { expiresIn: 3600 });
    for (const wrong of [hq, 'app.roofpos.com']) expect((await post(wrong, '/auth/logout', old).expect(401)).body.code).toBeUndefined();
    expect((await get(team, '/me', old).expect(401)).body.code).toBe('SESSION_EXPIRED');
    await get(team, '/me', fresh).expect(200);
    await post(team, '/auth/logout', old).expect(200);
    for (const token of [base, fresh]) expect((await get(team, '/me', token).expect(401)).body.code).toBe('SESSION_ENDED');
  });

  it('oturumlar adrese bağlı, görev değişikliği ve kapatma anında geçerli', async () => {
    const a = await enter(hq, owner);
    const b = await enter(team, support);
    const c = await enter(team, ops);
    await get(hq, '/platform/staff', a.token, a.session).expect(200);
    await post(hq, '/platform/staff', a.token).set('X-Platform-Session', a.session)
      .send({ email: 'new@roofpos.com.example.org', role: 'SUPPORT' }).expect(400);
    await get(hq, '/health/ready', a.token).expect(200);
    await get(team, '/platform/staff', b.token, b.session).expect(403);
    await get(team, '/platform/staff', c.token, c.session).expect(403);
    await get(team, '/platform/payments', b.token, b.session).expect(403);
    await get(team, '/platform/payments', c.token, c.session).expect(200);
    await get(team, '/me/access', b.token).set('X-Account-Id', support.accountId).expect(403);
    const otherTab = await login(hq, owner).expect(200);
    await get(hq, '/platform/staff', otherTab.body.accessToken, a.session).expect(401);
    await get(team, '/platform/staff', a.token, a.session).expect(401);
    await get(hq, '/platform/me', b.token).expect(401);
    await get(hq, '/platform/me', owner.token).expect(401);
    await get('app.roofpos.com', '/me', a.token).expect(401);
    await get(hq, '/platform/overview', a.token, b.session).expect(401);
    await db.query("UPDATE platform_admins SET role='OPERATIONS', session_version=session_version+1 WHERE user_id=$1", [support.userId]);
    await get(team, '/platform/overview', b.token, b.session).expect(401);
    await db.query('UPDATE platform_admins SET disabled_at=now() WHERE user_id=$1', [ops.userId]);
    await get(team, '/platform/overview', c.token, c.session).expect(403);
    await login(team, ops).expect(403);
    await login('app.roofpos.com', customer).expect(200);
    await db.query('UPDATE users SET email=$2 WHERE id=$1', [owner.userId, 'other@theroofglobal.com']);
    await get(hq, '/platform/staff', a.token, a.session).expect(403);
    await db.query('UPDATE users SET email_verified_at=NULL WHERE id=$1', [support.userId]);
    await login(team, support).expect(403);
  });

  it('geri dönüş: HQ ve Team kapanır, açık oturumlar biter, eski yönetim adresi açılır', async () => {
    const url = testEnv().ownerUrl;
    await db.query('UPDATE users SET email=$2 WHERE id=$1', [owner.userId, owner.email]);
    // İki adımlı doğrulama yeniden kurulur: aynı kod penceresi beklenmesin.
    await db.query('UPDATE platform_admins SET totp_secret=NULL, totp_enabled_at=NULL, totp_last_step=NULL WHERE user_id=$1', [owner.userId]);
    const session = await enter(hq, owner);
    await expect(releaseOwner(url, second.email)).rejects.toThrow('başka bir kullanıcıya bağlı');
    await get(hq, '/platform/overview', session.token, session.session).expect(200);
    expect(await releaseOwner(url, owner.email)).toBe('HQ_TEAM_KAPALI');
    expect(await releaseOwner(url, owner.email)).toBe('HQ_ZATEN_KAPALI');
    await get(hq, '/platform/overview', session.token, session.session).expect(403);
    await login(hq, owner).expect(403);
    expect((await get('crm.justgida.com', '/platform/me', owner.token).expect(200)).body.isPlatformAdmin).toBe(true);
    const log = await db.query("SELECT 1 FROM platform_audit_logs WHERE action='hq.deactivated' AND target_id=$1", [owner.userId]);
    expect(log.rowCount).toBe(1);
  });
});
