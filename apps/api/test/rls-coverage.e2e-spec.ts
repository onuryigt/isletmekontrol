/**
 * Güvenlik ağı: yeni bir tablo eklenip hesap ayrımı unutulursa bu test
 * kırılır. Her tablo ya `account_id` taşır ve satır düzeyi güvenlik altında
 * olur, ya da bilinçli istisna listesindedir.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { Prisma } from '@prisma/client';
import { Client } from 'pg';

import { TENANT_MODELS } from '../src/db/tenant-filter';
import { testEnv } from './helpers';

/** Hesaba ait olmayan, bilinçli istisnalar. */
const GLOBAL_TABLES = new Set(['users', 'password_reset_tokens', 'email_verifications', 'legal_acceptances', 'trial_claims', 'phone_verifications', '_prisma_migrations', 'pos_activations']);
const GLOBAL_MODELS = new Set(['User', 'PasswordResetToken', 'EmailVerification', 'LegalAcceptance', 'TrialClaim', 'PhoneVerification', 'PosActivation']);
/**
 * Platform yöneticisi tabloları (18. aşama): hesaba ait değiller ama yine de
 * RLS altında; politikaları platform yöneticisi olmayı ister.
 */
const PLATFORM_TABLES = new Set(['platform_hq_owner', 'platform_product_snapshots', 'platform_product_runs', 'platform_operating_settings', 'platform_support_mail', 'platform_channels', 'platform_channel_profiles', 'platform_market_tariff', 'platform_billing_config', 'platform_admins', 'platform_audit_logs', 'platform_view_sessions', 'release_notes', 'release_note_covers', 'platform_pos_rollout', 'platform_ai_settings', 'download_releases']);
const PLATFORM_MODELS = new Set(['PlatformAdmin', 'PlatformAuditLog', 'PlatformViewSession', 'ReleaseNote', 'ReleaseNoteCover', 'PlatformPosRollout', 'DownloadRelease']);
/**
 * Kişiye ait tablolar (54. aşama): hesaba ait değiller; RLS altında ve
 * politikaları yalnızca oturumdaki kişinin kendi satırlarını açar.
 */
const USER_TABLES = new Set(['user_sessions', 'email_change_requests', 'user_security_events', 'user_trusted_devices']);
const USER_MODELS = new Set(['UserSession', 'EmailChangeRequest', 'UserSecurityEvent', 'UserTrustedDevice']);

describe('hesap ayrımı kapsamı', () => {
  let db: Client;
  beforeAll(async () => {
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
  });
  afterAll(() => db.end());

  it('A·P-97/05,10 · hesap seçilmeden açılan istekte yalnız iki özet, süre ve kullanım işareti tutulur', async () => {
    // Şube ve hesap bilgisi onay sırasında RLS kapsamındaki pos_terminals tablosuna yazılır.
    const columns = ['code_hash', 'expires_at', 'token_hash', 'used'];
    const { rows } = await db.query(`
      SELECT column_name FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'pos_activations'`);
    expect(rows.map(r => r.column_name).sort()).toEqual(columns);
    const model = Prisma.dmmf.datamodel.models.find(m => m.name === 'PosActivation');
    expect(model?.dbName).toBe('pos_activations');
    expect(model?.fields.map(f => f.dbName ?? f.name).sort()).toEqual(columns);
  });

  it('istisna dışındaki her tablo account_id taşır, RLS açık ve zorunlu, politikası var', async () => {
    const { rows } = await db.query(`
      SELECT c.relname AS table,
             c.relrowsecurity AS rls,
             c.relforcerowsecurity AS forced,
             EXISTS (SELECT 1 FROM information_schema.columns col
                     WHERE col.table_schema = 'public' AND col.table_name = c.relname
                       AND col.column_name = 'account_id') AS has_account_id,
             (SELECT count(*)::int FROM pg_policies p WHERE p.tablename = c.relname) AS policies
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind = 'r'
      ORDER BY c.relname`);
    const problems: string[] = [];
    for (const r of rows) {
      if (GLOBAL_TABLES.has(r.table)) continue;
      const keyed = r.has_account_id || r.table === 'accounts' || PLATFORM_TABLES.has(r.table) || USER_TABLES.has(r.table);
      if (!keyed) problems.push(`${r.table}: account_id yok`);
      if (!r.rls || !r.forced) problems.push(`${r.table}: satır düzeyi güvenlik açık/zorunlu değil`);
      if (r.policies === 0) problems.push(`${r.table}: politika yok`);
    }
    expect(problems).toEqual([]);
  });

  it('hesap silinince satırı kalacak tablo yok: her account_id hesaba zincirleme bağlıdır', async () => {
    // Kapatılan hesabın verisi bütünüyle silinir (privacy.service); bağsız tablo sahipsiz satır bırakır.
    const { rows } = await db.query(`
      WITH RECURSIVE reached(oid) AS (
        SELECT 'accounts'::regclass::oid
        UNION
        SELECT f.conrelid FROM pg_constraint f JOIN reached r ON f.confrelid = r.oid
        WHERE f.contype = 'f' AND f.confdeltype = 'c'
      )
      SELECT c.relname AS name FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'account_id' AND a.attnotnull
      WHERE c.relkind = 'r' AND c.relnamespace = 'public'::regnamespace AND c.oid NOT IN (SELECT oid FROM reached)
      ORDER BY 1`);
    expect(rows.map((r) => r.name).filter((n) => !GLOBAL_TABLES.has(n) && !PLATFORM_TABLES.has(n))).toEqual([]);
  });

  it('kodun çağırdığı her veritabanı işlevini uygulama rolü çalıştırabilir', async () => {
    // İzni unutulan işlev yalnız günlüğe hata yazar: zamanlanmış iş sessizce hiç çalışmaz.
    const role = new URL(testEnv().appUrl).username;
    const { rows } = await db.query(`
      SELECT p.proname AS name, bool_and(has_function_privilege($1, p.oid, 'EXECUTE')) AS allowed
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public' AND p.prorettype <> 'trigger'::regtype
      GROUP BY p.proname ORDER BY p.proname`, [role]);
    const root = join(__dirname, '../src');
    const code = readdirSync(root, { recursive: true, encoding: 'utf8' })
      .filter((f) => f.endsWith('.ts') && !f.endsWith('.spec.ts'))
      .map((f) => readFileSync(join(root, f), 'utf8'))
      .join('\n');
    const called = rows.filter((r) => new RegExp(`\\b${r.name}\\(`).test(code));
    expect(called.length).toBeGreaterThan(50);
    expect(called.filter((r) => !r.allowed).map((r) => r.name)).toEqual([]);
  });

  it('otomatik filtre her hesaba ait modeli tanıyor', () => {
    const models = Prisma.dmmf.datamodel.models.map((m) => m.name);
    const missing = models.filter((m) => !GLOBAL_MODELS.has(m) && !PLATFORM_MODELS.has(m) && !USER_MODELS.has(m) && !TENANT_MODELS[m]);
    expect(missing).toEqual([]);
    // Platform modelleri hesap filtresine girmemeli (hesaplar arası okunurlar; RLS korur).
    expect([...PLATFORM_MODELS].filter((m) => TENANT_MODELS[m])).toEqual([]);
    expect([...USER_MODELS].filter((m) => TENANT_MODELS[m])).toEqual([]);
    for (const m of Prisma.dmmf.datamodel.models) {
      if (GLOBAL_MODELS.has(m.name) || PLATFORM_MODELS.has(m.name) || USER_MODELS.has(m.name) || m.name === 'Account') continue;
      expect([m.name, m.fields.some((f) => f.name === 'accountId')]).toEqual([m.name, true]);
    }
  });
});
