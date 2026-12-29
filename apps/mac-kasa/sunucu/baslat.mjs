// Bu Mac'teki işletme: kendi veritabanı ve sunucusuyla çalışır, internet istemez. İki biçimi var:
// örnek veriyle dolu deneme işletmesi ve kullanıcının kayıttan başlayıp kendisinin kurduğu boş işletme.
// Kabuk (Roof POS uygulaması) başlatır; standart girdi kapanınca düzgün kapanır.
//
//   ROOF_VERI=<veri klasörü> [ROOF_BOS=1 [ROOF_AI_ANAHTAR=<sağlayıcı anahtarı>]] node baslat.mjs
//
// Çıktı satır satır JSON: {"adim":"…"}, {"hazir":{…}}, {"hata":"…"}.
import { execFile, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { setTimeout as bekle } from 'node:timers/promises';
import { promisify } from 'node:util';
import pg from 'pg';

import { kapi } from './kapi.mjs';
import { modelListesi, yapayZeka } from './yapay-zeka.mjs';

const BOS = process.env.ROOF_BOS === '1';
// Ayrı kapı: tarayıcı deposu (oturum, kasa anahtarı) iki işletme arasında karışmaz.
const WEB = BOS ? 34193 : 34190, API = 34191, DB = 34192, HOST = '127.0.0.1';
if (!process.env.ROOF_VERI) throw Error('ROOF_VERI gerekli.');
process.umask(0o077);
const kok = resolve(import.meta.dirname, '../../..');
const veri = resolve(process.env.ROOF_VERI);
// pos-demo.mjs doğrulama kodunu çalışma klasöründeki .kasa/kasa.log'dan okur.
const ozel = join(veri, '.kasa');
mkdirSync(ozel, { recursive: true });
const yol = (ad) => join(ozel, ad);
const data = yol('data');
const soyle = (o) => { try { process.stdout.write(JSON.stringify(o) + '\n'); } catch { /* Kabuk kapandı. */ } };

if (existsSync(yol('kasa.log')) && statSync(yol('kasa.log')).size > 20_000_000) renameSync(yol('kasa.log'), yol('kasa.eski.log'));
const gunluk = openSync(yol('kasa.log'), 'a');
const anahtar = (ad) => {
  if (!existsSync(yol(ad))) writeFileSync(yol(ad), randomBytes(32).toString('hex'), { flag: 'wx' });
  const v = readFileSync(yol(ad), 'utf8').trim();
  if (!/^[0-9a-f]{64}$/.test(v)) throw Error('Yerel anahtar okunamadı.');
  return v;
};
const sahip = anahtar('owner'), uygulama = anahtar('app');
const adres = `@${HOST}:${DB}/postgres`;
/** Menü okumada GPT-4.1 mini 4 kredi sayılır; 12-25 arası orta fiyattır. */
const ortaFiyatli = (model) => {
  const k = createRequire(import.meta.url)(join(kok, 'apps/api/dist/platform/ai-prices.js')).suggestedCredits(model)?.extract;
  return k >= 12 && k <= 25;
};
const ai = BOS ? yapayZeka(process.env.ROOF_AI_ANAHTAR) : null;
const temel = {
  HOME: process.env.HOME, PATH: '/usr/bin:/bin:/usr/sbin:/sbin', TMPDIR: process.env.TMPDIR,
  // macOS'ta yerel ayar yoksa PostgreSQL açılmaz.
  LANG: 'en_US.UTF-8', ...(process.platform === 'darwin' ? { LC_ALL: 'en_US.UTF-8' } : {}),
};
const env = {
  ...temel, NODE_ENV: 'development', POS_DEMO: 'local', POS_MAC_DEMO: '1', POS_FIRMA_DEMO: '0',
  PORT: String(API), APP_URL: `http://${HOST}:${WEB}`, UPLOAD_DIR: join(veri, 'dosyalar'),
  DATABASE_URL: `postgresql://postgres:${sahip}${adres}`, APP_DATABASE_URL: `postgresql://pos_demo_user:${uygulama}${adres}`, APP_DB_ROLE: 'pos_demo_user',
  JWT_SECRET: anahtar('jwt'), MAIL_DRIVER: 'log', LOG_FORMAT: 'text', PHONE_VERIFY_DRIVER: 'none',
  PAYMENT_DRIVER: 'fake', CARD_TERMINAL_DRIVER: 'fake', FISCAL_DRIVER: 'fake', DELIVERY_PLATFORM_DRIVER: 'fake', DELIVERY_BRIDGE_ORIGIN: '',
  POS_ONBOARDING_OPENAI_KEY: '', SENTRY_DSN: '',
  CHECKPOINT_DISABLE: '1', PRISMA_HIDE_UPDATE_MESSAGE: '1',
  // Anahtar yoksa kurulum asistanı internete çıkmadan örnek yanıt verir (pos/onboarding/ai.ts).
  ...(BOS && !ai ? { POS_FIRMA_DEMO: '1' } : {}), ...ai?.env,
};
const kos = promisify(execFile);
const kosGunluk = (dosya, args, o = {}) => new Promise((tamam, hata) => {
  const c = spawn(dosya, args, { env, stdio: ['ignore', gunluk, gunluk], ...o });
  c.on('error', hata);
  c.on('exit', (kod, sinyal) => (kod === 0 ? tamam() : hata(Error(`${args[0]} tamamlanamadı (${kod ?? sinyal}).`))));
});
const pgKos = (ad, args) => kosGunluk(join(kok, 'postgres/bin', ad), args, { env: temel, cwd: veri });

let api = null, web = null, dbAcik = false, kapaniyor = null;
const canli = (c) => c && c.exitCode === null && c.signalCode === null;
function kapat(kod) {
  kapaniyor ??= (async () => {
    web?.close();
    web?.closeAllConnections();
    if (canli(api)) {
      const bitti = new Promise((r) => api.once('exit', r));
      api.kill('SIGTERM');
      await Promise.race([bitti, bekle(8_000)]);
      if (canli(api)) api.kill('SIGKILL');
    }
    if (dbAcik) await pgKos('pg_ctl', ['-D', data, '-m', 'fast', '-w', 'stop']).catch(() => {});
    process.exit(kod);
  })();
  return kapaniyor;
}
for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, () => void kapat(0));
process.stdin.on('end', () => void kapat(0)).on('error', () => void kapat(0)).resume();
process.stdout.on('error', () => void kapat(0));

async function bos(port) {
  await new Promise((tamam, hata) => {
    const s = createServer();
    s.once('error', () => hata(Error(`${port} numaralı kapı dolu. Açık başka bir Roof POS denemesi varsa onu kapatın.`)));
    s.listen(port, HOST, () => s.close(tamam));
  });
}

async function basla() {
  const yeni = !existsSync(join(data, 'PG_VERSION'));
  // Önceki açılış yarıda kesildiyse açık kalan veritabanı önce kapatılır.
  if (!yeni) await pgKos('pg_ctl', ['-D', data, '-m', 'fast', '-w', 'stop']).catch(() => {});
  for (const p of [WEB, API, DB]) await bos(p);
  soyle({ adim: yeni ? 'İlk açılış: veritabanı kuruluyor…' : 'Veritabanı açılıyor…' });
  if (yeni) {
    rmSync(data, { recursive: true, force: true });
    rmSync(yol('deneme.json'), { force: true });
    await pgKos('initdb', ['-D', data, '-U', 'postgres', '--pwfile=' + yol('owner'), '--auth=scram-sha-256', '--encoding=UTF8', '--locale=C']);
  }
  dbAcik = true;
  await pgKos('pg_ctl', ['-D', data, '-l', yol('postgres.log'), '-o', `-p ${DB} -h ${HOST} -k ''`, '-w', '-t', '60', 'start']);
  const db = new pg.Client({ connectionString: env.DATABASE_URL });
  await db.connect();
  try {
    if (!(await db.query("SELECT 1 FROM pg_roles WHERE rolname='pos_demo_user'")).rowCount)
      await db.query(`CREATE ROLE pos_demo_user LOGIN PASSWORD '${uygulama}' NOSUPERUSER NOBYPASSRLS`);
  } finally { await db.end(); }
  soyle({ adim: yeni ? 'Tablolar hazırlanıyor (ilk açılışta bir iki dakika sürebilir)…' : 'Tablolar denetleniyor…' });
  const o = { cwd: join(kok, 'apps/api') };
  await kosGunluk(process.execPath, [join(kok, 'node_modules/prisma/build/index.js'), 'migrate', 'deploy'], o);
  await kosGunluk(process.execPath, ['scripts/apply-app-role.js'], o);
  if (BOS) {
    const modeller = ai ? await modelListesi(ai, ortaFiyatli) : [];
    const db = new pg.Client({ connectionString: env.DATABASE_URL });
    await db.connect();
    try { await db.query('UPDATE platform_ai_settings SET offers=$1::jsonb WHERE NOT managed', [JSON.stringify(modeller)]); } finally { await db.end(); }
  }
  soyle({ adim: 'Kasa sunucusu açılıyor…' });
  // Sunucu yalnız kısıtlı veritabanı kullanıcısını bilir.
  api = spawn(process.execPath, ['dist/main.js'], { ...o, env: { ...env, DATABASE_URL: env.APP_DATABASE_URL }, stdio: ['ignore', gunluk, gunluk] });
  api.on('exit', () => {
    if (kapaniyor) return;
    soyle({ hata: 'Kasa sunucusu kapandı.' });
    void kapat(1);
  });
  for (let i = 0; ; i++) {
    if (kapaniyor) return;
    if (await fetch(`http://${HOST}:${API}/health`, { signal: AbortSignal.timeout(1500) }).then((r) => r.ok, () => false)) break;
    if (i > 240) throw Error('Kasa sunucusu açılmadı.');
    await bekle(250);
  }
  if (!BOS && !existsSync(yol('deneme.json'))) {
    soyle({ adim: 'Örnek işletme hazırlanıyor…' });
    const { stdout } = await kos(process.execPath, [join(kok, 'scripts/pos-demo.mjs')], { env, cwd: veri, maxBuffer: 4_000_000 });
    JSON.parse(stdout);
    writeFileSync(yol('deneme.json.yeni'), stdout);
    renameSync(yol('deneme.json.yeni'), yol('deneme.json'));
  }
  const hesap = BOS ? null : JSON.parse(readFileSync(yol('deneme.json'), 'utf8'));
  web = kapi({ kok: join(kok, 'apps/web/dist'), port: WEB, apiPort: API, hesap, bos: BOS ? { kimlik: anahtar('kurulum'), gunluk: yol('kasa.log') } : null });
  await new Promise((tamam, hata) => { web.once('error', hata); web.listen(WEB, HOST, tamam); });
  soyle({ hazir: { adres: `http://${HOST}:${WEB}`, ...(BOS ? { yapayZeka: ai?.ad ?? null } : { pin: hesap.pin, garsonPin: hesap.waiterPin ?? null, eposta: hesap.email, parola: hesap.password }) } });
}
basla().catch((e) => {
  if (kapaniyor) return;
  soyle({ hata: String(e.message ?? e).split('\n')[0] });
  void kapat(1);
});
