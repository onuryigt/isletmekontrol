/**
 * Uçtan uca (Playwright) test ortamının ayarları. Hepsi ortam değişkeniyle
 * değiştirilebilir; varsayılanlar paylaşılan makinede çakışmasın diye sabit
 * ve "alışılmadık" portlardır.
 *
 *   E2E_ADMIN_URL   PostgreSQL süper kullanıcı bağlantısı (varsayılan :5434)
 *   E2E_DB          test veritabanının adı (her kurulumda silinip yeniden açılır)
 *   E2E_API_PORT    API portu (3901)
 *   E2E_WEB_PORT    web (üretim derlemesi + /api vekili) portu (4901)
 *   E2E_WORK_DIR    derleme, günlük, durum dosyası, ekran görüntüleri
 *   E2E_HEADED=1    tarayıcıyı görünür aç
 */
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));

export const E2E_DIR = resolve(here, '..');
export const WEB_DIR = resolve(E2E_DIR, '..');
export const REPO_DIR = resolve(WEB_DIR, '..', '..');
export const API_DIR = join(REPO_DIR, 'apps', 'api');

export const ADMIN_URL = process.env.E2E_ADMIN_URL ?? 'postgresql://postgres:postgres@localhost:5434/postgres';
export const DB_NAME = process.env.E2E_DB ?? 'isletme_pw';
export const APP_ROLE = process.env.E2E_APP_ROLE ?? 'isletme_app_pw';
export const APP_PASSWORD = 'isletme_app_pw_parola';

export const API_PORT = Number(process.env.E2E_API_PORT ?? 3901);
export const WEB_PORT = Number(process.env.E2E_WEB_PORT ?? 4901);
export const API_URL = `http://127.0.0.1:${API_PORT}`;
export const WEB_URL = `http://localhost:${WEB_PORT}`;

export const WORK_DIR = resolve(process.env.E2E_WORK_DIR ?? join(tmpdir(), 'isletme-pos-e2e'));
export const WEB_OUT = join(WORK_DIR, 'web');
export const LOG_DIR = join(WORK_DIR, 'logs');
export const ART_DIR = join(WORK_DIR, 'artifacts');
export const STATE_FILE = join(WORK_DIR, 'state.json');

export const HEADED = process.env.E2E_HEADED === '1';

function withDatabase(url, db, user, password) {
  const u = new URL(url);
  u.pathname = `/${db}`;
  if (user) {
    u.username = user;
    u.password = password;
  }
  return u.toString();
}

export const OWNER_URL = withDatabase(ADMIN_URL, DB_NAME);
export const APP_DB_URL = withDatabase(ADMIN_URL, DB_NAME, APP_ROLE, APP_PASSWORD);

/** Depodaki paketleri (pg) API klasöründen çözer; Playwright makinede genel kurulu. */
export const apiRequire = createRequire(join(API_DIR, 'package.json'));

export function loadPlaywright() {
  const tries = [createRequire(import.meta.url), apiRequire, createRequire(join(process.env.NODE_PATH ?? '/', 'x.js'))];
  for (const r of tries) {
    try {
      return r('playwright');
    } catch {
      /* sonrakini dene */
    }
  }
  throw new Error("'playwright' paketi bulunamadı (Chromium + Playwright kurulu olmalı; bu betik paket kurmaz).");
}

/** API sürecinin ortamı (testlerdeki createTestApp ile aynı gizli değerler). */
export function apiEnv() {
  return {
    ...process.env,
    NODE_ENV: 'development',
    PORT: String(API_PORT),
    DATABASE_URL: OWNER_URL,
    APP_DATABASE_URL: APP_DB_URL,
    JWT_SECRET: 'e2e-secret-e2e-secret-e2e-secret-1234',
    JWT_TTL_SECONDS: '86400',
    PERSONNEL_DATA_KEY: 'e2e-personnel-data-key-0123456789abcdef',
    RATE_LIMIT_ENABLED: 'false',
    MAIL_DRIVER: 'log',
    SMS_DRIVER: 'none',
    TS_NODE_PROJECT: join(API_DIR, 'tsconfig.json'),
    TS_NODE_TRANSPILE_ONLY: 'true',
    TS_NODE_FILES: 'true',
  };
}
