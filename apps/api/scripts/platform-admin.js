/**
 * Platform yöneticilerini (süper yönetici / destek ekibi) yönetir.
 *
 * Uygulamada varsayılan bir yönetici ya da parola YOKTUR. ADMIN yetkisi yalnızca
 * sunucuda, veritabanı sahibi bağlantısıyla bu betikle verilir. Kişinin önce
 * ürüne normal yoldan üye olmuş olması gerekir (e-posta + parola). Yönetici
 * ilk girişte iki adımlı doğrulamayı (doğrulayıcı uygulama) kurar.
 *
 * Kullanım (sunucuda):
 *   docker compose run --rm migrate node scripts/platform-admin.js liste
 *   docker compose run --rm migrate node scripts/platform-admin.js ekle ad@ornek.com --rol yonetici
 *   docker compose run --rm migrate node scripts/platform-admin.js ekle destek@ornek.com --rol destek
 *   docker compose run --rm migrate node scripts/platform-admin.js 2fa-sifirla ad@ornek.com
 *   docker compose run --rm migrate node scripts/platform-admin.js kaldir ad@ornek.com
 *
 * Roller: yonetici (ADMIN, askıya alma dahil her şey), destek (SUPPORT, teknik
 * görüntüleme), operasyon (OPERATIONS, deneme ve fatura işlemleri).
 * Her komut platform işlem kaydına yazılır.
 */
const { PrismaClient } = require('@prisma/client');

const ROLES = { yonetici: 'ADMIN', destek: 'SUPPORT', operasyon: 'OPERATIONS' };

function usage() {
  return [
    'Kullanım:',
    '  node scripts/platform-admin.js liste',
    '  node scripts/platform-admin.js ekle <e-posta> [--rol yonetici|destek|operasyon]   (varsayılan: destek)',
    '  node scripts/platform-admin.js 2fa-sifirla <e-posta>',
    '  node scripts/platform-admin.js kaldir <e-posta>',
  ].join('\n');
}

function parseArgs(argv) {
  const [command, ...rest] = argv;
  const opts = { command, email: undefined, role: 'destek' };
  for (let i = 0; i < rest.length; i++) {
    if (rest[i] === '--rol') opts.role = rest[++i];
    else if (!opts.email) opts.email = rest[i];
    else throw new Error(`Beklenmeyen değer: ${rest[i]}\n${usage()}`);
  }
  if (!['liste', 'ekle', '2fa-sifirla', 'kaldir'].includes(command)) throw new Error(usage());
  if (command !== 'liste' && !opts.email) throw new Error(`E-posta gerekli.\n${usage()}`);
  if (!Object.hasOwn(ROLES, opts.role)) throw new Error(`Rol "yonetici", "destek" ya da "operasyon" olmalı.\n${usage()}`);
  return opts;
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
      const user = await findUser(tx, opts.email);
      if (opts.command === 'ekle') {
        const role = ROLES[opts.role];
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

module.exports = { run, parseArgs };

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
