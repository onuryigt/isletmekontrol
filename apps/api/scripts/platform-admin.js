/**
 * Platform yöneticilerini (süper yönetici / destek ekibi) yönetir.
 *
 * Uygulamada varsayılan bir yönetici ya da parola YOKTUR. ADMIN yetkisi yalnızca
 * sunucuda, veritabanı sahibi bağlantısıyla bu betikle verilir. `ekle`, ürüne
 * normal yoldan üye olmuş kişiyi yönetici yapar. `olustur`, işletmesi olmayan
 * (hiçbir hesaba üye olmayan) bir yönetici açar: parola betiğe verilmez;
 * betik 30 dakika geçerli, tek kullanımlık bir "parolanı belirle" bağlantısı
 * yazar. Yönetici ilk girişte iki adımlı doğrulamayı (doğrulayıcı uygulama) kurar.
 *
 * Kullanım (sunucuda):
 *   docker compose run --rm migrate node scripts/platform-admin.js liste
 *   docker compose run --rm migrate node scripts/platform-admin.js olustur ad@ornek.com --ad "Ad Soyad" --rol yonetici
 *   docker compose run --rm migrate node scripts/platform-admin.js parola-baglantisi ad@ornek.com
 *   docker compose run --rm migrate node scripts/platform-admin.js ekle ad@ornek.com --rol yonetici
 *   docker compose run --rm migrate node scripts/platform-admin.js ekle destek@ornek.com --rol destek
 *   docker compose run --rm migrate node scripts/platform-admin.js 2fa-sifirla ad@ornek.com
 *   docker compose run --rm migrate node scripts/platform-admin.js kaldir ad@ornek.com
 *
 * Roller: yonetici (ADMIN, askıya alma dahil her şey), destek (SUPPORT, teknik
 * görüntüleme), operasyon (OPERATIONS, deneme ve fatura işlemleri).
 * Her komut platform işlem kaydına yazılır.
 */
const { createHash, randomBytes } = require('node:crypto');
const { PrismaClient } = require('@prisma/client');

const ROLES = { yonetici: 'ADMIN', destek: 'SUPPORT', operasyon: 'OPERATIONS' };
const COMMANDS = ['liste', 'olustur', 'parola-baglantisi', 'ekle', '2fa-sifirla', 'kaldir'];
/** "Parolanı belirle" bağlantısının ömrü (dakika). */
const LINK_MINUTES = 30;
/**
 * Parolası henüz belirlenmemiş kişinin parola özeti yerine. scrypt biçiminde
 * olmadığı için hiçbir parola bununla eşleşmez (giriş her zaman reddedilir).
 */
const NO_PASSWORD = '!parola-belirlenmedi';
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function usage() {
  return [
    'Kullanım:',
    '  node scripts/platform-admin.js liste',
    '  node scripts/platform-admin.js olustur <e-posta> --ad "Ad Soyad" [--rol yonetici|destek|operasyon]   (işletmesiz yönetici)',
    '  node scripts/platform-admin.js parola-baglantisi <e-posta>   (yeni "parolanı belirle" bağlantısı)',
    '  node scripts/platform-admin.js ekle <e-posta> [--rol yonetici|destek|operasyon]   (varsayılan: destek)',
    '  node scripts/platform-admin.js 2fa-sifirla <e-posta>',
    '  node scripts/platform-admin.js kaldir <e-posta>',
  ].join('\n');
}

function parseArgs(argv) {
  const [command, ...rest] = argv;
  const opts = { command, email: undefined, role: 'destek', fullName: undefined };
  for (let i = 0; i < rest.length; i++) {
    if (rest[i] === '--rol') opts.role = rest[++i];
    else if (rest[i] === '--ad') opts.fullName = rest[++i];
    else if (!opts.email) opts.email = rest[i];
    else throw new Error(`Beklenmeyen değer: ${rest[i]}\n${usage()}`);
  }
  if (!COMMANDS.includes(command)) throw new Error(usage());
  if (command !== 'liste' && !opts.email) throw new Error(`E-posta gerekli.\n${usage()}`);
  if (!Object.hasOwn(ROLES, opts.role)) throw new Error(`Rol "yonetici", "destek" ya da "operasyon" olmalı.\n${usage()}`);
  if (command === 'olustur') {
    opts.email = opts.email.trim().toLowerCase();
    if (!EMAIL.test(opts.email) || opts.email.length > 254) throw new Error(`Geçerli bir e-posta yazın.\n${usage()}`);
    opts.fullName = (opts.fullName ?? '').trim();
    if (opts.fullName.length < 2 || opts.fullName.length > 120) throw new Error(`--ad "Ad Soyad" gerekli (2-120 karakter).\n${usage()}`);
  }
  return opts;
}

/**
 * Parola sıfırlama altyapısıyla aynı jeton: `<kayıt>.<gizli>`; veritabanında
 * yalnız gizli değerin SHA-256 özeti durur, bağlantı bir kez kullanılır
 * (apps/api/src/auth/password-reset.service.ts). Bağlantı yalnız standart
 * çıktıya yazılır; işlem kaydına ve günlüğe girmez.
 */
async function issuePasswordLink(tx, userId) {
  const secret = randomBytes(32).toString('base64url');
  const secretHash = createHash('sha256').update(secret).digest('hex');
  // Önceki kullanılmamış bağlantılar geçersiz: elde tek geçerli bağlantı kalır.
  await tx.$executeRawUnsafe('UPDATE "password_reset_tokens" SET "used_at" = now() WHERE "user_id" = $1::uuid AND "used_at" IS NULL', userId);
  const rows = await tx.$queryRawUnsafe(
    `INSERT INTO "password_reset_tokens" ("id", "user_id", "secret_hash", "expires_at", "created_at")
     VALUES (gen_random_uuid(), $1::uuid, $2, now() + make_interval(mins => $3::int), now()) RETURNING "id"`,
    userId,
    secretHash,
    LINK_MINUTES,
  );
  const [owner] = await tx.$queryRaw`SELECT user_id FROM platform_hq_owner`;
  const base = owner ? (owner.user_id === userId ? 'https://hq.roofpos.com' : 'https://team.roofpos.com') : linkBase();
  return `${base}/sifre-yenile#${rows[0].id}.${secret}`;
}

/**
 * Bağlantı platform ekibine gider: personel adresi (`STAFF_SITE_ADDRESS`,
 * ör. crm.alanadi.com) ayarlıysa orası, değilse müşteri adresi (`APP_URL`).
 * Aynı kural API'de `platformStaffUrl` (src/mail/mail.ts).
 */
function linkBase(env = process.env) {
  const staff = (env.STAFF_SITE_ADDRESS ?? '').trim().replace(/\/+$/, '');
  if (staff) return /^https?:\/\//i.test(staff) ? staff : `https://${staff}`;
  return (env.APP_URL ?? 'http://localhost:5173').replace(/\/+$/, '');
}

/**
 * HQ sahibi bağlandıktan sonra yönetime yalnız iki kapıdan girilir: sahip HQ'dan,
 * destek ve operasyon @roofpos.com adresiyle Team'den (src/platform/portal.ts).
 * Hiçbir kapıdan giremeyecek kişiye yetki ya da parola bağlantısı verilmez.
 */
async function assertPortalAccess(tx, { userId, email, role }) {
  const [owner] = await tx.$queryRaw`SELECT user_id FROM platform_hq_owner`;
  if (!owner) return;
  if (owner.user_id === userId) {
    if (role !== 'ADMIN') throw new Error('Şirket sahibinin rolü değiştirilemez; HQ girişi kapanır.');
    return;
  }
  if (role === 'ADMIN') throw new Error('HQ yalnız şirket sahibine açık. Bu kişi için "destek" ya da "operasyon" rolünü seçin.');
  if (!/^[^@\s]+@roofpos\.com$/i.test(email)) throw new Error(`${email} Team girişini kullanamaz: @roofpos.com adresi gerekli.`);
}

async function hasMembership(tx, userId) {
  const rows = await tx.$queryRawUnsafe('SELECT 1 FROM "memberships" WHERE "user_id" = $1::uuid LIMIT 1', userId);
  return rows.length > 0;
}

async function log(tx, action, accountMeta) {
  await tx.$executeRawUnsafe(
    `INSERT INTO "platform_audit_logs" ("id", "actor_user_id", "action", "target_type", "target_id", "meta", "created_at")
     VALUES (gen_random_uuid(), NULL, $1, 'platform_admin', $2::uuid, $3::jsonb, now())`,
    action,
    accountMeta.userId,
    JSON.stringify({ cli: true, ...accountMeta.meta }),
  );
}

async function findUser(tx, email) {
  const rows = await tx.$queryRawUnsafe('SELECT "id", "full_name", "email" FROM "users" WHERE lower("email") = lower($1)', email.trim());
  if (!rows.length) throw new Error(`${email} adresiyle kayıtlı kişi yok. Kişi önce ürüne normal yoldan üye olmalı.`);
  return rows[0];
}

async function run(databaseUrl, opts, out = console.log) {
  const db = new PrismaClient({ datasourceUrl: databaseUrl });
  try {
    if (opts.command === 'liste') {
      const rows = await db.$queryRawUnsafe(
        `SELECT u."email", u."full_name", a."role"::text AS role, a."totp_enabled_at", a."disabled_at", a."last_session_at"
         FROM "platform_admins" a JOIN "users" u ON u."id" = a."user_id" ORDER BY a."created_at"`,
      );
      if (!rows.length) out('Platform yöneticisi yok.');
      for (const r of rows) {
        const state = r.disabled_at ? 'kaldırıldı' : r.totp_enabled_at ? '2FA açık' : '2FA kurulmadı';
        out(`${r.email}\t${r.full_name}\t${Object.keys(ROLES).find(key => ROLES[key] === r.role)}\t${state}`);
      }
      return rows;
    }
    return await db.$transaction(async (tx) => {
      if (opts.command === 'olustur') {
        const taken = await tx.$queryRawUnsafe('SELECT 1 FROM "users" WHERE lower("email") = lower($1)', opts.email);
        if (taken.length) {
          throw new Error(`${opts.email} adresiyle kayıtlı bir kişi var. Yönetici yapmak için "ekle" komutunu kullanın.`);
        }
        const role = ROLES[opts.role];
        await assertPortalAccess(tx, { email: opts.email, role });
        // Kişi hiçbir hesaba üye olmadan açılır; e-posta betiği çalıştıranın
        // beyanıyla doğrulanmış sayılır (bağlantı yine de yalnız bu kişiye verilmeli).
        const created = await tx.$queryRawUnsafe(
          `INSERT INTO "users" ("id", "email", "full_name", "password_hash", "email_verified_at", "created_at", "updated_at")
           VALUES (gen_random_uuid(), $1, $2, $3, now(), now(), now()) RETURNING "id", "email"`,
          opts.email,
          opts.fullName,
          NO_PASSWORD,
        );
        const user = created[0];
        await tx.$executeRawUnsafe(
          `INSERT INTO "platform_admins" ("id", "user_id", "role", "created_at", "updated_at")
           VALUES (gen_random_uuid(), $1::uuid, $2::"PlatformRole", now(), now())`,
          user.id,
          role,
        );
        const link = await issuePasswordLink(tx, user.id);
        await log(tx, 'cli.admin_created', { userId: user.id, meta: { role, withoutAccount: true } });
        out(`${user.email} işletmesiz platform yöneticisi olarak açıldı (${opts.role}).`);
        out(`Parolayı belirleme bağlantısı (${LINK_MINUTES} dakika geçerli, tek kullanımlık; yalnız bu kişiye iletin):`);
        out(link);
        out('Parola belirlendikten sonra giriş yapıp /yonetim adresinde iki adımlı doğrulamayı kuracak.');
        return { userId: user.id, role, link };
      }
      const user = await findUser(tx, opts.email);
      if (opts.command === 'parola-baglantisi') {
        // Yalnız işletmesiz yöneticiler için: üyeliği olan kişi kendi e-postasıyla "parolamı unuttum" kullanır.
        const admin = await tx.$queryRawUnsafe('SELECT "role"::text AS "role" FROM "platform_admins" WHERE "user_id" = $1::uuid AND "disabled_at" IS NULL', user.id);
        if (!admin.length) throw new Error(`${user.email} etkin bir platform yöneticisi değil.`);
        await assertPortalAccess(tx, { userId: user.id, email: user.email, role: admin[0].role });
        if (await hasMembership(tx, user.id)) {
          throw new Error(`${user.email} bir işletme hesabına üye. Parolası için giriş ekranındaki "Parolamı unuttum" kullanılmalı.`);
        }
        const link = await issuePasswordLink(tx, user.id);
        await log(tx, 'cli.password_link', { userId: user.id, meta: {} });
        out(`Parolayı belirleme bağlantısı (${LINK_MINUTES} dakika geçerli, tek kullanımlık; önceki bağlantılar geçersiz):`);
        out(link);
        return { userId: user.id, link };
      }
      if (opts.command === 'ekle') {
        const role = ROLES[opts.role];
        await assertPortalAccess(tx, { userId: user.id, email: user.email, role });
        const existing = await tx.$queryRawUnsafe('SELECT "id", "disabled_at" FROM "platform_admins" WHERE "user_id" = $1::uuid', user.id);
        if (existing.length) {
          // Yeniden eklenen (kaldırılmış) kişinin 2FA'sı sıfırlanır: yeniden kurar.
          const wasDisabled = !!existing[0].disabled_at;
          await tx.$executeRawUnsafe(
            `UPDATE "platform_admins" SET "role" = $2::"PlatformRole", "disabled_at" = NULL, "updated_at" = now()
               ${wasDisabled ? ', "totp_secret" = NULL, "totp_pending_secret" = NULL, "totp_enabled_at" = NULL, "totp_last_step" = NULL' : ''}
             WHERE "user_id" = $1::uuid`,
            user.id,
            role,
          );
        } else {
          await tx.$executeRawUnsafe(
            `INSERT INTO "platform_admins" ("id", "user_id", "role", "created_at", "updated_at")
             VALUES (gen_random_uuid(), $1::uuid, $2::"PlatformRole", now(), now())`,
            user.id,
            role,
          );
        }
        await log(tx, 'cli.admin_added', { userId: user.id, meta: { role } });
        out(`${user.email} platform yöneticisi (${opts.role}). İlk girişte /yonetim adresinde iki adımlı doğrulamayı kuracak.`);
        return { userId: user.id, role };
      }
      const existing = await tx.$queryRawUnsafe('SELECT "id" FROM "platform_admins" WHERE "user_id" = $1::uuid', user.id);
      if (!existing.length) throw new Error(`${user.email} platform yöneticisi değil.`);
      if (opts.command === '2fa-sifirla') {
        await tx.$executeRawUnsafe(
          `UPDATE "platform_admins" SET "totp_secret" = NULL, "totp_pending_secret" = NULL, "totp_enabled_at" = NULL,
             "totp_last_step" = NULL, "updated_at" = now() WHERE "user_id" = $1::uuid`,
          user.id,
        );
        await log(tx, 'cli.2fa_reset', { userId: user.id, meta: {} });
        out(`${user.email} için iki adımlı doğrulama sıfırlandı. Bir sonraki girişte yeniden kuracak.`);
        return { userId: user.id };
      }
      // kaldir
      await tx.$executeRawUnsafe('UPDATE "platform_admins" SET "disabled_at" = now(), "updated_at" = now() WHERE "user_id" = $1::uuid', user.id);
      await tx.$executeRawUnsafe(
        'UPDATE "platform_view_sessions" SET "ended_at" = now() WHERE "admin_user_id" = $1::uuid AND "ended_at" IS NULL',
        user.id,
      );
      await log(tx, 'cli.admin_removed', { userId: user.id, meta: {} });
      out(`${user.email} artık platform yöneticisi değil. Açık oturumları hemen geçersiz.`);
      return { userId: user.id };
    });
  } finally {
    await db.$disconnect();
  }
}

module.exports = { run, parseArgs, linkBase };

if (require.main === module) {
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error('DATABASE_URL (tablo sahibi bağlantısı) gerekli.');
    process.exit(1);
  }
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
  run(url, opts).catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
}
