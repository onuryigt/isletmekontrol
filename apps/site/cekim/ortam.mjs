/**
 * Çekim ortamı: gerçek PostgreSQL + gerçek API + gerçek web derlemesi + örnek işletme.
 *
 * Program kaynağına dokunulmaz: `--kaynak` ile verilen depo olduğu gibi derlenir.
 * Her şey `CEKIM_IS` klasöründe ve kendi kapılarında durur, işi bitince silinebilir.
 */
import { spawn, spawnSync } from 'node:child_process';
import { chownSync, cpSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const BURASI = fileURLToPath(new URL('.', import.meta.url));
export const DEPO = resolve(BURASI, '../../..');
export const KAYNAK = resolve(process.env.CEKIM_KAYNAK ?? DEPO);
export const IS = resolve(process.env.CEKIM_IS ?? '/var/tmp/roofpos-cekim');
export const API_KAPI = Number(process.env.CEKIM_API_KAPI ?? 39871);
export const WEB_KAPI = Number(process.env.CEKIM_WEB_KAPI ?? 39872);
export const DB_KAPI = Number(process.env.CEKIM_DB_KAPI ?? 39873);
export const API = `http://127.0.0.1:${API_KAPI}`;
export const WEB = `http://localhost:${WEB_KAPI}`;
/** Sahnenin başladığı an: cumartesi öğlen, bütün ekip çalışıyor. Aynı an verilince aynı görüntüler çıkar. */
export const AN = process.env.CEKIM_AN ?? '2026-12-19T12:40:00+03:00';
const GUN = process.env.CEKIM_GUN ?? '48';

const SAAT = join(IS, 'saat');
const DURUM = join(IS, 'durum.json');
const API_DIR = join(KAYNAK, 'apps/api');
const WEB_DIR = join(KAYNAK, 'apps/web');
const APP_ROL = 'cekim_app';
const HAVUZ = '?connection_limit=20&pool_timeout=300';
const SAHIP_DB = `postgresql://postgres@127.0.0.1:${DB_KAPI}/cekim${HAVUZ}`;
const APP_DB = `postgresql://${APP_ROL}:cekim@127.0.0.1:${DB_KAPI}/cekim${HAVUZ}`;
export const apiGerek = createRequire(join(API_DIR, 'package.json'));
const de = (...a) => console.log('[çekim]', ...a);

// ---- Saat -------------------------------------------------------------------
// Sunucu ve veritabanı aynı kaydırılmış saati görür (libfaketime). Saat ileri alınınca
// açık masalar gerçekten beklemiş olur; süreler ekrana elle yazılmaz.
const FAKETIME = [process.env.FAKETIME_LIB, join(IS, 'faketime/usr/lib/x86_64-linux-gnu/faketime/libfaketime.so.1'), '/usr/lib/x86_64-linux-gnu/faketime/libfaketime.so.1'].find((p) => p && existsSync(p));
export const kayma = () => Number(readFileSync(SAAT, 'utf8')) * 1000;
export const simdi = () => new Date(Date.now() + kayma());
const kaymaYaz = (sn) => { writeFileSync(SAAT, `${sn >= 0 ? '+' : ''}${Math.round(sn)}\n`); };
/** Saati verilen dakika kadar ileri alır; önbellek 1 sn olduğu için kısa bekler. */
export async function ilerlet(dakika) {
  kaymaYaz(kayma() / 1000 + dakika * 60);
  await new Promise((r) => setTimeout(r, 1500));
}
const saatOrtami = (cok) => ({
  LD_PRELOAD: cok ? FAKETIME.replace('libfaketime.so.1', 'libfaketimeMT.so.1') : FAKETIME,
  FAKETIME_TIMESTAMP_FILE: SAAT, FAKETIME_CACHE_DURATION: '1', FAKETIME_DONT_FAKE_MONOTONIC: '1', DONT_FAKE_MONOTONIC: '1', NO_FAKE_STAT: '1',
  ...(cok ? { NODE_OPTIONS: `--require ${join(BURASI, 'saat-onyukle.cjs')}` } : {}),
});

export const apiOrtami = () => ({
  ...process.env, NODE_ENV: 'development', PORT: String(API_KAPI), DATABASE_URL: SAHIP_DB, APP_DATABASE_URL: APP_DB, APP_DB_ROLE: APP_ROL,
  JWT_SECRET: 'cekim-yalniz-yerel-cekim-yalniz-yerel-1', PERSONNEL_DATA_KEY: 'cekim-yalniz-yerel-0123456789abcdef', JWT_TTL_SECONDS: '86400',
  APP_URL: WEB, UPLOAD_DIR: join(IS, 'yukleme'), RATE_LIMIT_ENABLED: 'false', TZ: 'UTC',
  MAIL_DRIVER: 'none', SMS_DRIVER: 'log', PUSH_DRIVER: 'none', PAYMENT_DRIVER: 'fake', INVOICE_DRIVER: 'log', CARD_TERMINAL_DRIVER: 'none',
});

function kos(komut, args, { cwd, env = process.env, ad, girdi } = {}) {
  const f = openSync(join(IS, `${ad}.log`), 'a');
  const r = spawnSync(komut, args, { cwd, env, stdio: [girdi === undefined ? 'ignore' : 'pipe', f, f], input: girdi });
  if (r.status !== 0) throw new Error(`${ad} başarısız (${r.status}), günlük: ${join(IS, `${ad}.log`)}`);
}
function ayir(komut, args, { cwd, env, ad }) {
  const f = openSync(join(IS, `${ad}.log`), 'w');
  const c = spawn(komut, args, { cwd, env, stdio: ['ignore', f, f], detached: true });
  c.unref();
  return c.pid;
}
async function bekle(url, sn = 240) {
  for (let i = 0; i < sn * 2; i++) {
    try { if ((await fetch(url)).ok) return; } catch { /* henüz açılmadı */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`Açılmadı: ${url}`);
}
const canli = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const pgBin = () => { const k = '/usr/lib/postgresql'; return join(k, readdirSync(k).sort((a, b) => b - a)[0], 'bin'); };
const postgres = (komut) => { const r = spawnSync('su', ['postgres', '-s', '/bin/bash', '-c', komut], { encoding: 'utf8', stdio: ['ignore', 'ignore', 'pipe'] }); if (r.status !== 0) throw new Error(r.stderr); };

export const ayakta = () => { try { const d = JSON.parse(readFileSync(DURUM, 'utf8')); return canli(d.api) && canli(d.web) ? d : null; } catch { return null; } };

function derle(ne) {
  const [kok, cikti, komut] = ne === 'api' ? [API_DIR, 'dist/main.js', ['tsc', '--noCheck', '-p', 'tsconfig.build.json', '--outDir', 'dist']] : [WEB_DIR, 'dist/index.html', ['vite', 'build']];
  if (existsSync(join(kok, cikti)) && process.env.CEKIM_DERLE !== '1') return;
  de(`${ne} derleniyor`);
  kos('npx', komut, { cwd: kok, env: { ...process.env, VITE_BRAND: 'Roof POS' }, ad: `derle-${ne}` });
}

/** Örnek işletmenin "Deneme / Örnek / Misal" soyadlı üyelerine olağan uydurma adlar: derlenmiş kopyada, programın kendisi değişmez. */
function adlariDuzelt() {
  const adlar = JSON.parse(readFileSync(join(BURASI, 'adlar.json'), 'utf8'));
  const hedef = join(API_DIR, 'dist-cekim');
  rmSync(hedef, { recursive: true, force: true });
  cpSync(join(API_DIR, 'dist'), hedef, { recursive: true, filter: (f) => !f.endsWith('.map') });
  for (const f of readdirSync(join(hedef, 'demo'))) {
    const yol = join(hedef, 'demo', f);
    let s = readFileSync(yol, 'utf8');
    for (const [eski, yeni] of Object.entries(adlar)) s = s.replaceAll(eski, yeni);
    // Yoğun makinede 400 fişlik paket süre sınırına takılıyor: aynı fişler küçük paketlerle gider.
    s = s.replace('i += 400', 'i += 50').replace('i + 400', 'i + 50');
    writeFileSync(yol, s);
  }
  sureleriUzat(hedef);
  return hedef;
}

/** Çekim makinesi yavaşsa işlem süre sınırları kurulumu yarıda bırakmasın; ekrana etkisi yoktur. */
function sureleriUzat(hedef) {
  const degis = (f, ...ciftler) => {
    const yol = join(hedef, 'db', f);
    let s = readFileSync(yol, 'utf8');
    for (const [eski, yeni] of ciftler) { if (!eski.test(s)) throw new Error(`${f}: ${eski} bulunamadı`); s = s.replace(eski, yeni); }
    writeFileSync(yol, s);
  };
  degis('pool.js', [/waitMs = [\d_]+/, 'waitMs = 300_000']);
  degis('prisma.service.js', [/maxWait: [\d_]+/, 'maxWait: 300_000'], [/\.\.\.\(opts\.timeoutMs \? \{ timeout: opts\.timeoutMs \} : \{\}\)/, 'timeout: 600_000']);
}

export async function kur() {
  if (!FAKETIME) throw new Error('libfaketime yok: apt-get install faketime (ya da FAKETIME_LIB ile yolunu verin).');
  await durdur();
  mkdirSync(IS, { recursive: true });
  for (const f of ['pg', 'yukleme', 'yukleme-ornek', 'ornek-an', 'yukleme-oglen', 'oglen-an', 'yukleme-gun', 'gun-an', 'veri.json']) rmSync(join(IS, f), { recursive: true, force: true });
  kaymaYaz((Date.parse(AN) - Date.now()) / 1000);
  derle('api');
  de('veritabanı');
  const pg = join(IS, 'pg');
  mkdirSync(pg);
  const { uid, gid } = JSON.parse(spawnSync('bash', ['-c', `echo '{"uid":'$(id -u postgres)',"gid":'$(id -g postgres)'}'`], { encoding: 'utf8' }).stdout);
  chownSync(pg, uid, gid);
  const saat = Object.entries(saatOrtami(false)).map(([k, v]) => `${k}='${v}'`).join(' ');
  postgres(`cd / && ${pgBin()}/initdb -D ${pg}/d --locale=C.utf8 -E UTF8 -A trust && env ${saat} ${pgBin()}/pg_ctl -D ${pg}/d -o '-p ${DB_KAPI} -c fsync=off -c synchronous_commit=off -c shared_buffers=256MB -c listen_addresses=127.0.0.1 -k ${pg}' -w -t 120 -l ${pg}/log start`);
  const { Client } = apiGerek('pg');
  const c = new Client({ connectionString: SAHIP_DB.split('?')[0].replace('/cekim', '/postgres') });
  await c.connect();
  await c.query(`CREATE ROLE ${APP_ROL} LOGIN PASSWORD 'cekim' NOSUPERUSER NOBYPASSRLS`);
  await c.query('CREATE DATABASE cekim');
  de('sunucu saati', (await c.query('select now()')).rows[0].now.toISOString());
  await c.end();
  const env = apiOrtami();
  kos('npx', ['prisma', 'migrate', 'deploy'], { cwd: API_DIR, env, ad: 'gecis' });
  kos('node', ['scripts/apply-app-role.js'], { cwd: API_DIR, env, ad: 'gecis' });
  de('örnek işletme');
  const dist = adlariDuzelt();
  kos('node', [join(dist, 'demo/seed-cli.js'), '--gun', GUN], { cwd: API_DIR, env: { ...env, ...saatOrtami(true), DEMO_SEED: 'evet' }, ad: 'ornek' });
  derle('web');
  await sakla('ornek');
}

/** Veritabanını, yüklenen dosyaları ve saati `ad` ile saklar. `don(ad)` aynı ana döner. */
export async function sakla(ad) {
  kapatSurecler();
  await kopyala('cekim', ad);
  rmSync(join(IS, `yukleme-${ad}`), { recursive: true, force: true });
  mkdirSync(join(IS, 'yukleme'), { recursive: true });
  cpSync(join(IS, 'yukleme'), join(IS, `yukleme-${ad}`), { recursive: true });
  writeFileSync(join(IS, `${ad}-an`), simdi().toISOString());
  await baslat();
}
export async function don(ad) {
  kapatSurecler();
  await kopyala(ad, 'cekim');
  rmSync(join(IS, 'yukleme'), { recursive: true, force: true });
  cpSync(join(IS, `yukleme-${ad}`), join(IS, 'yukleme'), { recursive: true });
  await anaDon(readFileSync(join(IS, `${ad}-an`), 'utf8'));
  await baslat();
}
export const saklanan = (ad) => existsSync(join(IS, `${ad}-an`));
/** Programın derlenmiş modülü (yalnız QR kodunun içindeki adresi üretmek için). */
export async function apiModul(yol) { process.env.JWT_SECRET = apiOrtami().JWT_SECRET; return apiGerek(join(API_DIR, 'dist-cekim', yol)); }
/** Çekim anı: her ekranda aynı saat görünsün diye saat, doldurmanın bittiği ana getirilir. */
export async function anaDon(an) { kaymaYaz((Date.parse(an) - Date.now()) / 1000); await new Promise((r) => setTimeout(r, 1300)); }
export const ornekVar = () => existsSync(join(IS, 'ornek-an')) && existsSync(join(IS, 'pg/d/postmaster.pid'));

/** Resimdeki toplam, altındaki ürünlerle tutmalı: hiçbir adisyonda servis ücreti kalmaz (30.01.2026 yönetmeliği). */
export async function servisUcretiYok() {
  const { Client } = apiGerek('pg');
  const c = new Client({ connectionString: SAHIP_DB.split('?')[0] });
  await c.connect();
  const { rows: [r] } = await c.query('SELECT count(*)::int AS hepsi, count(*) FILTER (WHERE service_charge_total <> 0)::int AS ucretli FROM pos_tickets');
  await c.end();
  if (!r.hepsi || r.ucretli) throw new Error(`${r.hepsi} adisyonun ${r.ucretli} tanesinde servis ücreti var; resimler çekilmedi`);
  de(`${r.hepsi} adisyonun hiçbirinde servis ücreti yok`);
}

async function kopyala(kaynak, hedef) {
  const { Client } = apiGerek('pg');
  const c = new Client({ connectionString: SAHIP_DB.split('?')[0].replace('/cekim', '/postgres') });
  await c.connect();
  await c.query('select pg_terminate_backend(pid) from pg_stat_activity where datname = any($1)', [[kaynak, hedef]]);
  await c.query(`DROP DATABASE IF EXISTS ${hedef}`);
  await c.query(`CREATE DATABASE ${hedef} TEMPLATE ${kaynak}`);
  await c.end();
}

async function baslat() {
  const dist = join(API_DIR, 'dist-cekim');
  const api = ayir('node', [join(dist, 'main.js')], { cwd: API_DIR, env: { ...apiOrtami(), ...saatOrtami(true), NODE_ENV: 'staging' }, ad: 'api' });
  const web = ayir('node', [join(WEB_DIR, 'e2e/lib/server.mjs'), join(WEB_DIR, 'dist'), String(WEB_KAPI), API], { cwd: IS, env: process.env, ad: 'web' });
  writeFileSync(DURUM, JSON.stringify({ api, web }));
  await bekle(`${API}/health`);
  await bekle(`${WEB}/api/health`);
  de('ortam hazır', WEB);
}

function kapatSurecler() {
  const d = (() => { try { return JSON.parse(readFileSync(DURUM, 'utf8')); } catch { return null; } })();
  if (d) for (const pid of [d.api, d.web]) if (canli(pid)) process.kill(pid);
  rmSync(DURUM, { force: true });
}

export async function durdur() {
  kapatSurecler();
  const pg = join(IS, 'pg/d');
  if (existsSync(join(pg, 'postmaster.pid'))) postgres(`cd / && ${pgBin()}/pg_ctl -D ${pg} -m immediate -w stop`);
}
