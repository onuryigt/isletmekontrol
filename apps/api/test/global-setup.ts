/**
 * Veritabanı testleri için temiz bir veritabanı hazırlar.
 *
 * TEST_ADMIN_URL: süper kullanıcı (veya CREATEDB/CREATEROLE) bağlantısı,
 * örn. postgres://postgres:postgres@localhost:5432/postgres
 *
 * Adımlar: test veritabanını baştan oluştur, kısıtlı uygulama rolünü
 * oluştur, migration'ları çalıştır, uygulama rolüne yetki ver. Testler
 * uygulamaya bu kısıtlı rolle bağlanır; satır düzeyi güvenlik gerçek
 * koşullarda denenir.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { Client } from 'pg';

export const TEST_DB = 'isletme_test';
export const APP_ROLE = 'isletme_app_test';
const APP_PASSWORD = 'isletme_app_test_pw';

/** Aynı klasörden koşan her işlem kendi veritabanının adresini okur (scripts/db-paralel.cjs). */
export const testEnvFile = () => join(__dirname, '..', '.pgtest', process.env.PGTEST_SLOT ?? '', 'env.json');

export default async function globalSetup() {
  const adminUrl = process.env.TEST_ADMIN_URL;
  if (!adminUrl) {
    throw new Error(
      'TEST_ADMIN_URL tanımlı değil. Yerelde `npm run test:local`, CI\'da PostgreSQL servisi kullanın.',
    );
  }
  const admin = new Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(
    `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`,
    [TEST_DB],
  );
  await admin.query(`DROP DATABASE IF EXISTS ${TEST_DB}`);
  await admin.query(`CREATE DATABASE ${TEST_DB}`);
  await logSlowQueries(admin);
  const role = await admin.query(`SELECT 1 FROM pg_roles WHERE rolname = $1`, [APP_ROLE]);
  if (role.rowCount === 0) {
    await admin.query(`CREATE ROLE ${APP_ROLE} LOGIN PASSWORD '${APP_PASSWORD}' NOSUPERUSER NOBYPASSRLS`);
  }
  await admin.end();

  const ownerUrl = withDatabase(adminUrl, TEST_DB);
  const appUrl = withCredentials(ownerUrl, APP_ROLE, APP_PASSWORD);
  const apiDir = join(__dirname, '..');

  execFileSync('npx', ['prisma', 'migrate', 'deploy'], {
    cwd: apiDir,
    env: { ...process.env, DATABASE_URL: ownerUrl, APP_DATABASE_URL: appUrl },
    stdio: 'pipe',
  });
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { applyAppRole } = require('../scripts/apply-app-role.js');
  await applyAppRole(ownerUrl, APP_ROLE);

  const envFile = testEnvFile();
  mkdirSync(dirname(envFile), { recursive: true });
  writeFileSync(envFile, JSON.stringify({ ownerUrl, appUrl }));
}

/**
 * 5 saniyeyi aşan sorgu planıyla, uzayan kilit beklemesi de sahibiyle veritabanı
 * kaydına düşer: süre aşan testin nedeni CI kaydından okunur. Yalnız test
 * veritabanıdır; süper kullanıcı olmayan bağlantıda ayar atlanır.
 */
async function logSlowQueries(admin: Client) {
  const { rows } = await admin.query(`SELECT rolsuper FROM pg_roles WHERE rolname = current_user`);
  if (!rows[0]?.rolsuper) return;
  for (const [name, value] of [
    ['session_preload_libraries', 'auto_explain'],
    ['auto_explain.log_min_duration', '5s'],
    ['auto_explain.log_nested_statements', 'on'],
    ['auto_explain.log_parameter_max_length', '0'],
    ['log_lock_waits', 'on'],
  ]) {
    await admin.query(`ALTER DATABASE ${TEST_DB} SET ${name} = '${value}'`);
  }
}

function withDatabase(url: string, db: string) {
  const u = new URL(url);
  u.pathname = `/${db}`;
  return u.toString();
}

function withCredentials(url: string, user: string, password: string) {
  const u = new URL(url);
  u.username = user;
  u.password = password;
  return u.toString();
}
