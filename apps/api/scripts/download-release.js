/**
 * İndirme merkezine sunucudan sürüm yayımlar (yönetim ekranının komut
 * satırı karşılığı). Dosya akışla kopyalanır, SHA-256'sı burada hesaplanır.
 *
 * Kullanım (sunucuda, tablo sahibi bağlantısı ve UPLOAD_DIR ile):
 *   docker compose run --rm -v "$PWD/dist:/dist:ro" migrate \
 *     node scripts/download-release.js yayinla /dist/Kasa-Kurulum-Windows-x64.zip \
 *       --urun windows-kasa --surum 1.4.2 [--platform windows] [--ad "Windows kasa kurulumu"] \
 *       [--aciklama "..."] [--modul POS] [--not-dosyasi notlar.txt] [--guncel-degil]
 *   node scripts/download-release.js liste
 *   node scripts/download-release.js geri-cek --urun windows-kasa --surum 1.4.1 --gerekce "Hatalı paket"
 *
 * Bilinen ürünlerde (windows-kasa, android-kasa-telefonu, android-personel)
 * platform, ad ve gereken modül varsayılandan gelir. `--modul yok` gereksinimi
 * kaldırır. Her komut platform işlem kaydına yazılır.
 */
const { PrismaClient } = require('@prisma/client');
const { createHash, randomUUID } = require('node:crypto');
const { createReadStream, createWriteStream } = require('node:fs');
const { mkdir, readFile, rename, rm, stat } = require('node:fs/promises');
const { basename, join, resolve } = require('node:path');
const { pipeline } = require('node:stream/promises');

const KNOWN = {
  'windows-kasa': { platform: 'windows', name: 'Windows kasa kurulumu', sku: 'POS', summary: 'Kasa bilgisayarına kurulan satış ekranı ve uzak destek aracı.' },
  'android-kasa-telefonu': { platform: 'android', name: 'Kasa telefonu (arayan numara)', sku: 'ANDROID_CALLER_ID', summary: 'Arayan müşterinin kaydını kasada açan Android uygulaması.' },
  'android-personel': { platform: 'android', name: 'Personel uygulaması', sku: null, summary: 'Personelin vardiya, giriş-çıkış ve görevlerini gördüğü Android uygulaması.' },
};
const TYPES = { zip: 'application/zip', apk: 'application/vnd.android.package-archive', exe: 'application/vnd.microsoft.portable-executable', msi: 'application/x-msi' };
const PLATFORMS = ['windows', 'android', 'ios', 'linux', 'macos'];

function usage() {
  return [
    'Kullanım:',
    '  node scripts/download-release.js liste',
    '  node scripts/download-release.js yayinla <dosya> --urun <anahtar> --surum <sürüm> [--platform ..] [--ad ..] [--aciklama ..] [--modul <anahtar>|yok] [--not-dosyasi <yol>] [--guncel-degil]',
    '  node scripts/download-release.js geri-cek --urun <anahtar> --surum <sürüm> --gerekce <metin>',
  ].join('\n');
}

function parseArgs(argv) {
  const [command, ...rest] = argv;
  const opts = { command, file: undefined, current: true };
  const flags = { '--urun': 'product', '--surum': 'version', '--platform': 'platform', '--ad': 'name', '--aciklama': 'summary', '--modul': 'sku', '--not-dosyasi': 'notesFile', '--gerekce': 'reason' };
  for (let i = 0; i < rest.length; i++) {
    if (rest[i] === '--guncel-degil') opts.current = false;
    else if (flags[rest[i]]) opts[flags[rest[i]]] = rest[++i];
    else if (!opts.file && command === 'yayinla') opts.file = rest[i];
    else throw new Error(`Beklenmeyen değer: ${rest[i]}\n${usage()}`);
  }
  if (!['liste', 'yayinla', 'geri-cek'].includes(command)) throw new Error(usage());
  if (command !== 'liste' && (!opts.product || !opts.version)) throw new Error(`--urun ve --surum gerekli.\n${usage()}`);
  if (command === 'yayinla' && !opts.file) throw new Error(`Dosya yolu gerekli.\n${usage()}`);
  if (command === 'geri-cek' && !(opts.reason && opts.reason.trim().length >= 5)) throw new Error('--gerekce en az 5 karakter olmalı.');
  if (opts.product && !/^[a-z0-9][a-z0-9-]{1,58}[a-z0-9]$/.test(opts.product)) throw new Error('Ürün anahtarı küçük harf, rakam ve tire olmalı.');
  if (opts.version && !/^[0-9A-Za-z][0-9A-Za-z.+_-]{0,39}$/.test(opts.version)) throw new Error('Sürüm numarası geçersiz.');
  return opts;
}

function uploadRoot() {
  return resolve(process.env.UPLOAD_DIR || join(process.cwd(), 'data', 'uploads'));
}

function safeName(path) {
  const cleaned = basename(path).normalize('NFC').replace(/[^\p{L}\p{N}._ -]/gu, '').replace(/\s+/g, '-').replace(/^[.-]+/, '').slice(-120);
  const ext = (/\.([A-Za-z0-9]+)$/.exec(cleaned) || [])[1];
  if (!ext || !TYPES[ext.toLowerCase()]) throw new Error(`Uzantı izinli değil: ${Object.keys(TYPES).join(', ')}`);
  return { name: cleaned, ext: ext.toLowerCase() };
}

function magicOk(ext, head) {
  if (ext === 'zip' || ext === 'apk') return head.length >= 4 && head.readUInt32BE(0) === 0x504b0304;
  if (ext === 'exe') return head[0] === 0x4d && head[1] === 0x5a;
  return head.subarray(0, 8).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]));
}

async function log(tx, action, targetId, meta, reason = null) {
  await tx.$executeRawUnsafe(
    `INSERT INTO "platform_audit_logs" ("id", "actor_user_id", "action", "target_type", "target_id", "reason", "meta", "created_at")
     VALUES (gen_random_uuid(), NULL, $1, 'download_release', $2, $3, $4::jsonb, now())`,
    action, targetId, reason, JSON.stringify({ cli: true, ...meta }),
  );
}

async function copyWithHash(src, dest) {
  const hash = createHash('sha256');
  let head = Buffer.alloc(0);
  const input = createReadStream(src);
  input.on('data', (c) => {
    hash.update(c);
    if (head.length < 16) head = Buffer.concat([head, c.subarray(0, 16 - head.length)]);
  });
  await pipeline(input, createWriteStream(dest, { flags: 'wx', mode: 0o640 }));
  return { sha256: hash.digest('hex'), head };
}

async function run(databaseUrl, opts, out = console.log) {
  const db = new PrismaClient({ datasourceUrl: databaseUrl });
  try {
    if (opts.command === 'liste') {
      const rows = await db.$queryRawUnsafe(`SELECT product_key, version, status, is_current, size_bytes, sha256, published_at FROM download_releases ORDER BY product_key, created_at DESC`);
      for (const r of rows) out(`${r.product_key}\t${r.version}\t${r.status}${r.is_current ? ' (güncel)' : ''}\t${r.size_bytes ?? '-'} bayt\t${r.sha256 ?? '-'}`);
      if (!rows.length) out('Kayıtlı sürüm yok.');
      return;
    }
    if (opts.command === 'geri-cek') {
      await db.$transaction(async (tx) => {
        const [r] = await tx.$queryRawUnsafe(`SELECT id, is_current, status FROM download_releases WHERE product_key=$1 AND version=$2 FOR UPDATE`, opts.product, opts.version);
        if (!r) throw new Error('Sürüm bulunamadı.');
        if (r.status !== 'PUBLISHED') throw new Error('Yalnız yayındaki sürüm geri çekilir.');
        await tx.$executeRawUnsafe(`UPDATE download_releases SET status='WITHDRAWN', is_current=false, withdrawn_at=now(), updated_at=now() WHERE id=$1::uuid`, r.id);
        if (r.is_current) {
          await tx.$executeRawUnsafe(`UPDATE download_releases SET is_current=true, updated_at=now() WHERE id=(SELECT id FROM download_releases WHERE product_key=$1 AND status='PUBLISHED' ORDER BY published_at DESC LIMIT 1)`, opts.product);
        }
        await log(tx, 'download.withdrawn', r.id, { productKey: opts.product, version: opts.version }, opts.reason.trim());
      });
      out(`${opts.product} ${opts.version} geri çekildi.`);
      return;
    }
    // yayinla
    const known = KNOWN[opts.product] || {};
    const platform = opts.platform || known.platform;
    if (!PLATFORMS.includes(platform)) throw new Error(`--platform gerekli: ${PLATFORMS.join(', ')}`);
    const name = (opts.name || known.name || '').trim();
    const summary = (opts.summary || known.summary || '').trim();
    if (name.length < 2 || summary.length < 2) throw new Error('--ad ve --aciklama gerekli (bilinmeyen ürün).');
    const sku = opts.sku === 'yok' ? null : (opts.sku ?? known.sku ?? null);
    const notes = opts.notesFile ? (await readFile(opts.notesFile, 'utf8')).trim().slice(0, 4000) : '';
    const file = safeName(opts.file);
    const size = (await stat(opts.file)).size;
    const max = (Number(process.env.DOWNLOAD_MAX_MB) || 200) * 1024 * 1024;
    if (size === 0 || size > max) throw new Error(`Dosya boyutu 1 bayt ile ${max} bayt arasında olmalı.`);

    const id = randomUUID();
    const root = resolve(uploadRoot(), 'platform', 'releases');
    await mkdir(root, { recursive: true, mode: 0o750 });
    const temp = join(root, `.yukleniyor-${id}`);
    const { sha256, head } = await copyWithHash(opts.file, temp);
    try {
      if (!magicOk(file.ext, head)) throw new Error('Dosyanın içeriği uzantısıyla uyuşmuyor.');
      await db.$transaction(async (tx) => {
        if (opts.current) await tx.$executeRawUnsafe(`UPDATE download_releases SET is_current=false, updated_at=now() WHERE product_key=$1 AND is_current`, opts.product);
        const [{ has }] = await tx.$queryRawUnsafe(`SELECT EXISTS (SELECT 1 FROM download_releases WHERE product_key=$1 AND is_current) AS has`, opts.product);
        await tx.$executeRawUnsafe(
          `INSERT INTO download_releases (id, product_key, platform, name, summary, version, notes, required_sku, status, is_current,
             file_name, content_type, size_bytes, sha256, published_at, created_at, updated_at)
           VALUES ($1::uuid,$2,$3,$4,$5,$6,$7,$8,'PUBLISHED',$9,$10,$11,$12,$13,now(),now(),now())`,
          id, opts.product, platform, name, summary, opts.version, notes, sku, !has, file.name, TYPES[file.ext], BigInt(size), sha256,
        );
        await log(tx, 'download.published', id, { productKey: opts.product, version: opts.version, sha256, sizeBytes: size });
        await rename(temp, join(root, `${id}.bin`));
      });
    } catch (e) {
      await rm(temp, { force: true });
      throw e;
    }
    out(`${opts.product} ${opts.version} yayımlandı.\nSHA-256: ${sha256}\nBoyut: ${size} bayt`);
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
