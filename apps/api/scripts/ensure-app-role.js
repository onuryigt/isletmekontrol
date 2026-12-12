/**
 * Kurulumda uygulama rolünü oluşturur ya da parolasını günceller, sonra
 * migration'ları çalıştıran betik (`db:migrate`) yetkileri verir.
 *
 * Sunucuda her `docker compose up` sırasında `migrate` servisi çalıştırır;
 * tekrar çalışması zararsızdır.
 *
 * Kullanım:
 *   DATABASE_URL=<tablo sahibi> APP_DB_ROLE=isletme_app APP_DB_PASSWORD=... \
 *     node scripts/ensure-app-role.js
 */
const { PrismaClient } = require('@prisma/client');

// Parola bağlantı adresinin (APP_DATABASE_URL) içine olduğu gibi yazılır:
// yalnızca harf ve rakam, kodlama sorunu çıkmasın.
const PASSWORD = /^[A-Za-z0-9]{24,}$/;
const ROLE = /^[a-z_][a-z0-9_]*$/;

function validate(role, password) {
  if (!ROLE.test(role)) throw new Error(`Geçersiz rol adı: ${role}`);
  if (!PASSWORD.test(password || '')) {
    throw new Error('APP_DB_PASSWORD en az 24 karakter olmalı ve yalnızca harf ile rakam içermeli (ör. `openssl rand -hex 24`).');
  }
}

async function ensureAppRole(databaseUrl, role, password) {
  validate(role, password);
  const db = new PrismaClient({ datasourceUrl: databaseUrl });
  try {
    const rows = await db.$queryRawUnsafe('SELECT 1 FROM pg_roles WHERE rolname = $1', role);
    // Parola yukarıda harf/rakam olarak doğrulandı; tırnak kaçışı gerekmez.
    const attrs = `LOGIN PASSWORD '${password}' NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE`;
    if (rows.length === 0) {
      await db.$executeRawUnsafe(`CREATE ROLE "${role}" ${attrs}`);
      return 'created';
    }
    await db.$executeRawUnsafe(`ALTER ROLE "${role}" ${attrs}`);
    return 'updated';
  } finally {
    await db.$disconnect();
  }
}

module.exports = { ensureAppRole, validate };

if (require.main === module) {
  const url = process.env.DATABASE_URL;
  const role = process.env.APP_DB_ROLE || 'isletme_app';
  if (!url) {
    console.error('DATABASE_URL gerekli');
    process.exit(1);
  }
  ensureAppRole(url, role, process.env.APP_DB_PASSWORD)
    .then((r) => console.log(`Uygulama rolü ${r === 'created' ? 'oluşturuldu' : 'güncellendi'}: ${role}`))
    .catch((e) => {
      console.error(e.message || e);
      process.exit(1);
    });
}
