/**
 * Ortam kurulumu ve kapatma:
 *  1. Veritabanı: E2E_DB silinip açılır, kısıtlı uygulama rolü, `prisma
 *     migrate deploy` (sahip rolüyle), `scripts/apply-app-role.js`.
 *     (`prisma generate` ÇALIŞTIRILMAZ: paylaşılan node_modules.)
 *  2. API: kaynaktan, ts-node (yalnız çeviri, tür denetimi yok) ile
 *     `apps/api/src/main.ts`; derleme çıktısı yazılmaz.
 *  3. Web: `vite build` → WORK_DIR/web (üretim derlemesi; hizmet çalışanı
 *     gerçek), `server.mjs` ile sunulur, `/api` aynı kökenden vekillenir.
 *  4. Tohum (seed.mjs). Durum WORK_DIR/state.json'a yazılır.
 * Günlükler: WORK_DIR/logs/{api,web,build,migrate}.log
 */
import { spawn, spawnSync } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  ADMIN_URL, API_DIR, API_PORT, REPO_DIR, API_URL, APP_DB_URL, APP_PASSWORD, APP_ROLE, apiEnv, apiRequire, ART_DIR, DB_NAME, E2E_DIR, LOG_DIR, OWNER_URL,
  STATE_FILE, WEB_DIR, WEB_OUT, WEB_PORT, WEB_URL, WORK_DIR,
} from './config.mjs';
import { waitForHttp } from './http.mjs';
import { seed } from './seed.mjs';

const log = (...a) => console.log('[e2e]', ...a);

export function readState() {
  try {
    return JSON.parse(readFileSync(STATE_FILE, 'utf8'));
  } catch {
    return null;
  }
}
function writeState(s) {
  writeFileSync(STATE_FILE, JSON.stringify(s, null, 2));
}

const alive = (pid) => {
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

async function portFree(port) {
  try {
    await fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(1_000) });
    return false;
  } catch (e) {
    return /ECONNREFUSED/.test(String(e.cause?.code ?? e.cause ?? e.message));
  }
}

/** Ortam ayakta mı (durum dosyası + süreçler + sağlık). */
export async function envUp() {
  const s = readState();
  if (!s || !alive(s.pids?.api) || !alive(s.pids?.web)) return null;
  try {
    await waitForHttp(`${API_URL}/health`, { timeoutMs: 3_000 });
    await waitForHttp(`${WEB_URL}/api/health`, { timeoutMs: 3_000 });
    return s;
  } catch {
    return null;
  }
}

function run(cmd, args, { cwd, env, logName }) {
  const file = join(LOG_DIR, `${logName}.log`);
  const fd = openSync(file, 'a');
  const r = spawnSync(cmd, args, { cwd, env, stdio: ['ignore', fd, fd] });
  closeSync(fd);
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')} başarısız (çıkış ${r.status}); günlük: ${file}`);
}

function startDetached(cmd, args, { cwd, env, logName }) {
  const file = join(LOG_DIR, `${logName}.log`);
  const fd = openSync(file, 'w');
  const child = spawn(cmd, args, { cwd, env, stdio: ['ignore', fd, fd], detached: true });
  closeSync(fd);
  child.unref();
  return { pid: child.pid, log: file };
}

async function createDatabase() {
  const { Client } = apiRequire('pg');
  const admin = new Client({ connectionString: ADMIN_URL });
  await admin.connect();
  try {
    await admin.query(`SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`, [DB_NAME]);
    await admin.query(`DROP DATABASE IF EXISTS ${DB_NAME}`);
    await admin.query(`CREATE DATABASE ${DB_NAME}`);
    const role = await admin.query(`SELECT 1 FROM pg_roles WHERE rolname = $1`, [APP_ROLE]);
    if (role.rowCount === 0) await admin.query(`CREATE ROLE ${APP_ROLE} LOGIN PASSWORD '${APP_PASSWORD}' NOSUPERUSER NOBYPASSRLS`);
  } finally {
    await admin.end();
  }
  const env = { ...process.env, DATABASE_URL: OWNER_URL, APP_DATABASE_URL: APP_DB_URL, APP_DB_ROLE: APP_ROLE };
  run('npx', ['prisma', 'migrate', 'deploy'], { cwd: API_DIR, env, logName: 'migrate' });
  run('node', ['scripts/apply-app-role.js'], { cwd: API_DIR, env, logName: 'migrate' });
}

export function buildWeb(webDir = WEB_DIR) {
  log(`web derleniyor (${webDir}) → ${WEB_OUT}`);
  rmSync(WEB_OUT, { recursive: true, force: true });
  run('npx', ['vite', 'build', '--outDir', WEB_OUT, '--emptyOutDir'], { cwd: webDir, env: { ...process.env }, logName: 'build' });
}

/**
 * `--ref <git-ref>`: API ve web kaynağı çalışma ağacından değil, o git
 * sürümünün kopyasından (git archive → WORK_DIR/ref) çalışır; node_modules
 * bağlantıyla paylaşılır. Migration'lar yine çalışma ağacından (paylaşılan
 * Prisma istemcisi güncel şemaya göre üretilmiş olabilir). Çalışma ağacına
 * dokunulmaz (checkout yok). "Önce" ölçümü için.
 */
function exportRef(ref) {
  const dir = join(WORK_DIR, 'ref');
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const tar = spawnSync('bash', ['-c', `git -C "${REPO_DIR}" archive "${ref}" apps/api/src apps/api/assets apps/api/package.json apps/api/tsconfig.json apps/web package.json | tar -x -C "${dir}"`], { stdio: 'inherit' });
  if (tar.status !== 0) throw new Error(`git archive ${ref} başarısız`);
  for (const rel of ['node_modules', 'apps/api/node_modules', 'apps/web/node_modules']) {
    if (existsSync(join(REPO_DIR, rel))) symlinkSync(join(REPO_DIR, rel), join(dir, rel));
  }
  rmSync(join(dir, 'apps', 'web', 'e2e'), { recursive: true, force: true });
  return { apiDir: join(dir, 'apps', 'api'), webDir: join(dir, 'apps', 'web') };
}

/**
 * Kurulum. `opts.build === false`: var olan web derlemesi kullanılır.
 * Dönen durum: { pids, urls, seed }.
 */
export async function setup(opts = {}) {
  mkdirSync(LOG_DIR, { recursive: true });
  mkdirSync(ART_DIR, { recursive: true });
  const prev = readState();
  if (prev) await teardown({ quiet: true });
  for (const p of [API_PORT, WEB_PORT]) if (!(await portFree(p))) throw new Error(`Port ${p} dolu: başka bir süreç dinliyor (E2E_API_PORT / E2E_WEB_PORT ile değiştirin).`);

  const t0 = Date.now();
  log(`veritabanı ${DB_NAME} hazırlanıyor (${new URL(ADMIN_URL).host})`);
  await createDatabase();

  const src = opts.ref ? exportRef(opts.ref) : { apiDir: API_DIR, webDir: WEB_DIR };
  log(`API başlatılıyor :${API_PORT}${opts.ref ? ` (kaynak: ${opts.ref})` : ''} (günlük ${join(LOG_DIR, 'api.log')})`);
  const api = startDetached('node', ['-r', 'ts-node/register/transpile-only', 'src/main.ts'], { cwd: src.apiDir, env: { ...apiEnv(), TS_NODE_PROJECT: join(src.apiDir, 'tsconfig.json') }, logName: 'api' });
  const state = { pids: { api: api.pid }, urls: { api: API_URL, web: WEB_URL }, workDir: WORK_DIR, ref: opts.ref ?? null, startedAt: new Date().toISOString() };
  writeState(state);

  try {
    if (opts.build !== false || !existsSync(join(WEB_OUT, 'index.html'))) buildWeb(src.webDir);
  } catch (e) {
    await teardown({ quiet: true });
    throw e;
  }
  const web = startDetached('node', [join(E2E_DIR, 'lib', 'server.mjs'), WEB_OUT, String(WEB_PORT), API_URL], { cwd: WEB_DIR, env: process.env, logName: 'web' });
  state.pids.web = web.pid;
  writeState(state);

  try {
    try {
      await waitForHttp(`${API_URL}/health/ready`, { timeoutMs: 240_000, isAlive: () => alive(api.pid) });
      await waitForHttp(`${WEB_URL}/api/health`, { timeoutMs: 30_000, isAlive: () => alive(web.pid) });
    } catch (e) {
      throw new Error(`${e.message}\n--- api.log sonu ---\n${tail(api.log)}`);
    }
    log('tohum verisi yazılıyor');
    state.seed = await seed();
    writeState(state);
  } catch (e) {
    await teardown({ quiet: true });
    throw e;
  }
  log(`ortam hazır (${Math.round((Date.now() - t0) / 1000)} sn): web ${WEB_URL}/satis, API ${API_URL}`);
  return state;
}

function tail(file, n = 40) {
  try {
    return readFileSync(file, 'utf8').split('\n').slice(-n).join('\n');
  } catch {
    return '';
  }
}

async function kill(pid) {
  if (!alive(pid)) return;
  for (const sig of ['SIGTERM', 'SIGKILL']) {
    try {
      process.kill(-pid, sig); // süreç grubu (npx/ts-node alt süreçleri dahil)
    } catch {
      try {
        process.kill(pid, sig);
      } catch {
        /* zaten kapandı */
      }
    }
    const until = Date.now() + 5_000;
    while (alive(pid) && Date.now() < until) await new Promise((r) => setTimeout(r, 100));
    if (!alive(pid)) return;
  }
}

/** Süreçleri kapatır; `dropDb` verilirse veritabanını da siler. */
export async function teardown({ dropDb = false, quiet = false } = {}) {
  const s = readState();
  if (s?.pids) {
    await kill(s.pids.web);
    await kill(s.pids.api);
  }
  rmSync(STATE_FILE, { force: true });
  if (dropDb) {
    const { Client } = apiRequire('pg');
    const admin = new Client({ connectionString: ADMIN_URL });
    await admin.connect();
    await admin.query(`SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`, [DB_NAME]);
    await admin.query(`DROP DATABASE IF EXISTS ${DB_NAME}`);
    await admin.end();
  }
  if (!quiet) log('ortam kapatıldı' + (dropDb ? ` (veritabanı ${DB_NAME} silindi)` : ''));
}

export { ART_DIR, LOG_DIR };
