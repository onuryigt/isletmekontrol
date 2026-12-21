/**
 * HQ sahibini bağlar ve HQ/Team kapılarını açar. Migrate konteynerinde, tablo
 * sahibi bağlantısıyla çalışır; ADMIN rolü vermez.
 *
 *   check       hesabı ve iki adresi denetler, hiçbir şey yazmaz
 *   activate    denetler, sonra sahibi bağlar (eski yönetim adresi kapanır)
 *   deactivate  bağı kaldırır, eski yönetim adresi yeniden açılır
 */
const { PrismaClient } = require('@prisma/client');

const PORTALS = ['hq', 'team'];

async function probe(portal, origin, fetcher) {
  try {
    const res = await fetcher(`https://${portal}.roofpos.com/api/health/ready`, {
      headers: { Origin: origin }, redirect: 'error', signal: AbortSignal.timeout(10_000),
    });
    return { status: res.status, body: await res.json().catch(() => null) };
  } catch {
    return { status: 0, body: null };
  }
}

/**
 * İki adres gerçekten bu API'ye, doğru Host başlığıyla ulaşıyor mu. Yalnız 200
 * yetmez: adı tanımayan vekil boş gövdeyle 200 döner. API kendi kökenini kabul
 * edip ötekini PORTAL_DENIED ile reddediyorsa adresi doğru tanımış demektir.
 */
async function verifyPortals(fetcher = fetch) {
  for (const portal of PORTALS) {
    const host = `${portal}.roofpos.com`;
    const own = await probe(portal, `https://${host}`, fetcher);
    if (own.status !== 200 || own.body?.status !== 'ok' || own.body?.database !== 'ok') {
      throw Error(`${host} hazır değil (DNS, TLS ya da vekil). Değişiklik yapılmadı.`);
    }
    const other = await probe(portal, `https://${PORTALS.find(p => p !== portal)}.roofpos.com`, fetcher);
    if (other.status !== 403 || other.body?.code !== 'PORTAL_DENIED') {
      throw Error(`${host} API'ye kendi adıyla ulaşmıyor (Host başlığı). Değişiklik yapılmadı.`);
    }
  }
}

async function inTransaction(databaseUrl, email, work) {
  if (!databaseUrl || !/^[^@\s]+@theroofglobal\.com$/i.test(email || '')) throw Error('Geçerli bir yönetici e-postası gerekli.');
  const db = new PrismaClient({ datasourceUrl: databaseUrl });
  try {
    return await db.$transaction(async tx => {
      await tx.$executeRawUnsafe('LOCK TABLE platform_hq_owner IN EXCLUSIVE MODE');
      return work(tx);
    });
  } finally { await db.$disconnect(); }
}

/** Bütün yönetim oturumlarını kapatır (platform_staff_revoke destek görünümlerini de bitirir) ve kayda yazar. */
async function endSessions(tx, action, id) {
  await tx.$executeRaw`UPDATE platform_admins SET session_version = session_version + 1, totp_pending_secret = NULL, updated_at = now()`;
  await tx.$executeRaw`INSERT INTO platform_audit_logs (id, action, target_type, target_id, meta, created_at)
    VALUES (gen_random_uuid(), ${action}, 'platform_admin', ${id}::uuid, '{"cli":true}'::jsonb, now())`;
}

async function bindOwner(databaseUrl, email, apply = false, verify = verifyPortals) {
  const bind = write => inTransaction(databaseUrl, email, async tx => {
    const rows = await tx.$queryRaw`
      SELECT u.id FROM users u JOIN platform_admins a ON u.id = a.user_id
      WHERE lower(u.email) = lower(${email}) AND u.email_verified_at IS NOT NULL
        AND a.role = 'ADMIN' AND a.disabled_at IS NULL FOR UPDATE OF u, a`;
    if (rows.length !== 1) throw Error('E-posta doğrulanmış tek bir etkin yöneticiyle eşleşmedi.');
    const id = rows[0].id;
    const [owner] = await tx.$queryRaw`SELECT user_id, owner_email FROM platform_hq_owner`;
    if (owner && (owner.user_id !== id || owner.owner_email !== email.toLowerCase())) throw Error('HQ zaten başka bir kullanıcıya bağlı. Değişiklik yapılmadı.');
    if (owner) return 'HQ_ZATEN_ETKIN';
    if (!write) return 'HQ_KONTROL_OK';
    await tx.$executeRaw`INSERT INTO platform_hq_owner (user_id, owner_email) VALUES (${id}::uuid, lower(${email}))`;
    await endSessions(tx, 'hq.activated', id);
    return 'HQ_TEAM_ETKIN';
  });
  const state = await bind(false);
  if (state === 'HQ_ZATEN_ETKIN') return state;
  // Ağ denetimi işlemin dışında: tablo kilidi yanıt beklerken tutulmaz.
  await verify();
  return apply ? bind(true) : state;
}

/** Geri dönüş: e-posta bağlı sahiple aynı olmalı. Kişi ve rol kayıtlarına dokunmaz. */
async function releaseOwner(databaseUrl, email) {
  return inTransaction(databaseUrl, email, async tx => {
    const [owner] = await tx.$queryRaw`SELECT user_id, owner_email FROM platform_hq_owner`;
    if (!owner) return 'HQ_ZATEN_KAPALI';
    if (owner.owner_email !== email.toLowerCase()) throw Error('HQ başka bir kullanıcıya bağlı. Değişiklik yapılmadı.');
    await tx.$executeRaw`DELETE FROM platform_hq_owner`;
    await endSessions(tx, 'hq.deactivated', owner.user_id);
    return 'HQ_TEAM_KAPALI';
  });
}

module.exports = { bindOwner, releaseOwner, verifyPortals };
if (require.main === module) {
  const [, , command, email] = process.argv;
  const url = process.env.DATABASE_URL;
  const commands = {
    check: () => bindOwner(url, email),
    activate: () => bindOwner(url, email, true),
    deactivate: () => releaseOwner(url, email),
  };
  if (!Object.hasOwn(commands, command)) throw Error('roofpos-owner.js check|activate|deactivate <e-posta>');
  commands[command]().then(console.log).catch(error => {
    console.error(error.code || (error.constructor === Error ? error.message : 'HQ bağlanamadı.'));
    process.exitCode = 1;
  });
}
