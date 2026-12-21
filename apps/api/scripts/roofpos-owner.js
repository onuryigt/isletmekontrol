/** Run in the migrate container as the database owner. Never assigns ADMIN. */
const { PrismaClient } = require('@prisma/client');

async function bindOwner(databaseUrl, email, apply = false) {
  if (!databaseUrl || !/^[^@\s]+@theroofglobal\.com$/i.test(email || '')) throw Error('Geçerli bir yönetici e-postası gerekli.');
  const db = new PrismaClient({ datasourceUrl: databaseUrl });
  try {
    return await db.$transaction(async tx => {
      await tx.$executeRawUnsafe('LOCK TABLE platform_hq_owner IN EXCLUSIVE MODE');
      const rows = await tx.$queryRaw`
        SELECT u.id FROM users u JOIN platform_admins a ON u.id = a.user_id
        WHERE lower(u.email) = lower(${email}) AND u.email_verified_at IS NOT NULL
          AND a.role = 'ADMIN' AND a.disabled_at IS NULL FOR UPDATE OF u, a`;
      if (rows.length !== 1) throw Error('E-posta doğrulanmış tek bir etkin yöneticiyle eşleşmedi.');
      const id = rows[0].id;
      const [owner] = await tx.$queryRaw`SELECT user_id, owner_email FROM platform_hq_owner`;
      if (owner && (owner.user_id !== id || owner.owner_email !== email.toLowerCase())) throw Error('HQ zaten başka bir kullanıcıya bağlı. Değişiklik yapılmadı.');
      if (owner) return 'HQ_ZATEN_ETKIN';
      if (!apply) return 'HQ_KONTROL_OK';
      await tx.$executeRaw`INSERT INTO platform_hq_owner (user_id, owner_email) VALUES (${id}::uuid, lower(${email}))`;
      await tx.$executeRaw`UPDATE platform_admins SET session_version = session_version + 1, totp_pending_secret = NULL, updated_at = now()`;
      // platform_staff_revoke also ends all open support views.
      await tx.$executeRaw`INSERT INTO platform_audit_logs (id, action, target_type, target_id, meta, created_at)
        VALUES (gen_random_uuid(), 'hq.activated', 'platform_admin', ${id}::uuid, '{"cli":true}'::jsonb, now())`;
      return 'HQ_TEAM_ETKIN';
    });
  } finally { await db.$disconnect(); }
}
module.exports = { bindOwner };
if (require.main === module) {
  const [, , command, email] = process.argv;
  if (!['check', 'activate'].includes(command)) throw Error('roofpos-owner.js check|activate <e-posta>');
  bindOwner(process.env.DATABASE_URL, email, command === 'activate').then(console.log).catch(error => {
    console.error(error.code || (error.constructor === Error ? error.message : 'HQ bağlanamadı.'));
    process.exitCode = 1;
  });
}
