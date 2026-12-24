/**
 * Deneme sunucusunda HQ'yu açan betiğin (deploy/roofpos/deneme/hq.py) kapsayıcıda çalıştırdığı kod,
 * gerçek veritabanına karşı: hesap, HQ bağı, parola bağlantısı ve ardından giriş kuralı. Ağ yanıtları taklittir.
 */
import { INestApplication } from '@nestjs/common';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from 'pg';
import request from 'supertest';
import { totpCode } from '../src/platform/totp';
import { createTestApp, signup, SignedUp, testEnv } from './helpers';

const hq = 'hq.roofpos.com';
const team = 'team.roofpos.com';
const RELEASE = 'a1b2c3d4e5f6';
const script = /^NODE = r'''\n([\s\S]*?)^'''/m.exec(readFileSync(join(__dirname, '../../../deploy/roofpos/deneme/hq.py'), 'utf8'))![1];
const answers = (release = RELEASE) => Object.fromEntries([hq, team].flatMap((host) => {
  const reply = (metin: string, tur: string, durum = 200) => ({ durum, tur, metin });
  const url = (path: string, origin = '') => `https://${host}${path} ${origin}`;
  return [
    [url('/giris'), reply('<div id="root"></div><script src="/runtime-config.js"></script><script type="module" src="/assets/index-x1.js"></script>', 'text/html')],
    [url('/assets/index-x1.js'), reply('export {}', 'text/javascript')],
    [url('/runtime-config.js'), reply(`window.__APP_RELEASE__="${release}";`, 'application/javascript')],
    [url('/api/health/ready', `https://${host}`), reply('{"status":"ok","database":"ok"}', 'application/json')],
    [url('/api/health/ready', `https://${host === hq ? team : hq}`), reply('{"code":"PORTAL_DENIED"}', 'application/json', 403)],
  ];
}));

describe('HQ açılış betiği', () => {
  const email = `sahip-${Date.now()}@theroofglobal.com`;
  let app: INestApplication;
  let db: Client;
  let customer: SignedUp;
  const count = async (sql: string, ...args: unknown[]) => (await db.query(sql, args)).rowCount;
  const users = () => count('SELECT 1 FROM users WHERE email = $1', email);
  function open(over: Record<string, unknown> = {}) {
    const done = spawnSync(process.execPath, ['-e', script], {
      cwd: join(__dirname, '..'), encoding: 'utf8', env: { ...process.env, DATABASE_URL: testEnv().ownerUrl, APP_RELEASE: RELEASE },
      input: JSON.stringify({ eposta: email, ad: 'Şirket Sahibi', uye: false, yanitlar: answers(), ...over }),
    });
    expect([done.status, done.stderr]).toEqual([0, '']);
    return JSON.parse(done.stdout) as { hq?: string; baglanti?: string; hata?: string };
  }
  const post = (host: string, path: string, body: object, token?: string) => {
    const req = request(app.getHttpServer()).post(path).set('Host', host);
    return (token ? req.set('Authorization', 'Bearer ' + token) : req).send(body);
  };
  const reset = (link: string, password: string) => post(hq, '/auth/password/reset', { token: link.split('#')[1], password });

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    customer = await signup(app);
  });
  afterAll(async () => {
    await db.query('DELETE FROM platform_hq_owner');
    await db.query('DELETE FROM users WHERE email = $1', [email]);
    await db.end();
    await app.close();
  });

  it('adres ya da sürüm hazır değilse hesap bile açılmaz', async () => {
    expect(open({ yanitlar: {} }).hata).toMatch(/hq\.roofpos\.com giriş sayfası/);
    expect(open({ yanitlar: answers('000000000000') }).hata).toMatch(/web sürümü farklı/);
    expect(await users()).toBe(0);
    expect(await count('SELECT 1 FROM platform_hq_owner')).toBe(0);
  });

  it('sunucunun topladığı iki yanıtı gerçek API de aynı verir', async () => {
    for (const host of [hq, team]) for (const origin of [hq, team]) {
      const res = await request(app.getHttpServer()).get('/health/ready').set('Host', host).set('Origin', 'https://' + origin);
      const beklenen = answers()[`https://${host}/api/health/ready https://${origin}`];
      expect([res.status, res.body]).toEqual([beklenen.durum, expect.objectContaining(JSON.parse(beklenen.metin))]);
    }
  });

  it('hesap, HQ ve parola tek seferde açılır; sahip girer ve doğrulayıcıyı kurar', async () => {
    const first = open();
    expect(first).toEqual({ hq: 'HQ_TEAM_ETKIN', baglanti: expect.stringMatching(/^https:\/\/hq\.roofpos\.com\/sifre-yenile#[\w-]+\.[\w-]+$/) });
    // Hesap açılırken üretilen ara bağlantı geçersizdir: elde tek geçerli bağlantı kalır.
    expect(await count(`SELECT 1 FROM password_reset_tokens t JOIN users u ON u.id = t.user_id WHERE u.email = $1 AND t.used_at IS NULL`, email)).toBe(1);

    // Yineleme: hesap ve bağ aynı kalır, eski bağlantı geçersiz olur.
    const again = open({ ad: null });
    expect(again.hq).toBe('HQ_ZATEN_ETKIN');
    expect(await users()).toBe(1);
    await reset(first.baglanti!, 'sahip-parola-1').expect(400);
    await reset(again.baglanti!, 'sahip-parola-1').expect(200);
    await reset(again.baglanti!, 'sahip-parola-2').expect(400);

    const login = { email, password: 'sahip-parola-1' };
    await post(team, '/auth/login', login).expect(403);
    const token = (await post(hq, '/auth/login', login).expect(200)).body.accessToken;
    const setup = await post(hq, '/platform/2fa/setup', { password: login.password }, token).expect(200);
    const session = (await post(hq, '/platform/2fa/confirm', { code: totpCode(setup.body.secret, new Date()) }, token).expect(200)).body.platformSession;
    await request(app.getHttpServer()).get('/platform/overview').set('Host', hq)
      .set('Authorization', 'Bearer ' + token).set('X-Platform-Session', session).expect(200);

    // Yineleme parolayı ve doğrulayıcıyı bozmaz.
    expect(open({ ad: null }).hq).toBe('HQ_ZATEN_ETKIN');
    await post(hq, '/auth/login', login).expect(200);
    expect(await count('SELECT 1 FROM platform_admins a JOIN users u ON u.id = a.user_id WHERE u.email = $1 AND a.totp_enabled_at IS NOT NULL', email)).toBe(1);
  });

  it('işletme girişi etkilenmez, ikinci sahip açılamaz', async () => {
    const login = { email: customer.email, password: 'parola-12345' };
    expect((await post('app.roofpos.com', '/auth/login', login).expect(200)).body.accounts).toHaveLength(1);
    await post(hq, '/auth/login', login).expect(403);
    const other = 'baska-' + email;
    expect(open({ eposta: other }).hata).toMatch(/yalnız şirket sahibine/);
    expect(await count('SELECT 1 FROM users WHERE email = $1', other)).toBe(0);
  });
});
