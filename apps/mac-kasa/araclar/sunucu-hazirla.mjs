// Deneme sunucusunun çalışma klasörünü hazırlar: derlenmiş API ve web, yalnız gereken npm
// paketleri, PostgreSQL ve yazıcı köprüsü. Depo kökünde, "npm ci" ve derlemeden sonra koşar.
//
//   node apps/mac-kasa/araclar/sunucu-hazirla.mjs <hedef klasör> <@embedded-postgres paketinin klasörü>
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { dirname, join, posix, resolve } from 'node:path';

const [hedefArg, pgArg] = process.argv.slice(2);
if (!hedefArg || !pgArg) throw Error('Hedef ve PostgreSQL klasörünü verin.');
const hedef = resolve(hedefArg);
if (existsSync(hedef)) throw Error(`${hedef} zaten var.`);

// npm kilidinden çalışma bağımlılıkları (api + prisma komutu). Node'un arama kuralı izlenir.
const kilit = JSON.parse(readFileSync('package-lock.json', 'utf8')).packages;
const paketler = new Set();
function bul(kimden, ad) {
  for (let yer = kimden; ; yer = posix.dirname(yer)) {
    const aday = (yer === '.' || yer === '' ? '' : yer + '/') + 'node_modules/' + ad;
    if (kilit[aday]) return aday;
    if (yer === '.' || yer === '') return null;
  }
}
function ekle(kimden, adlar, zorunlu) {
  for (const ad of adlar) {
    const yol = bul(kimden, ad);
    if (!yol) { if (zorunlu) throw Error(`${ad} kilitte yok (${kimden}).`); continue; }
    if (paketler.has(yol)) continue;
    if (!existsSync(yol)) { if (zorunlu) throw Error(`${yol} kurulu değil.`); continue; }
    paketler.add(yol);
    const p = kilit[yol];
    ekle(yol, Object.keys(p.dependencies ?? {}).filter((a) => !p.optionalDependencies?.[a]), true);
    ekle(yol, [...Object.keys(p.optionalDependencies ?? {}), ...Object.keys(p.peerDependencies ?? {})], false);
  }
}
ekle('apps/api', Object.keys(kilit['apps/api'].dependencies), true);
ekle('apps/api', ['prisma'], true);

const kopya = (yol, o = {}) => {
  mkdirSync(dirname(join(hedef, yol)), { recursive: true });
  cpSync(yol, join(hedef, yol), { recursive: true, ...o });
};
// Paketin iç node_modules klasörü ayrı listelenir; yalnız gerekenler gelir.
for (const yol of paketler) kopya(yol, { filter: (k) => k === yol || !k.slice(yol.length).startsWith('/node_modules') });
kopya('node_modules/.prisma');
for (const yol of ['package.json', 'apps/api/package.json', 'apps/api/prisma', 'apps/api/assets', 'apps/api/scripts/apply-app-role.js',
  'apps/kasa-ajani/package.json', 'apps/kasa-ajani/src', 'scripts/pos-demo.mjs', 'apps/mac-kasa/sunucu', 'apps/mac-kasa/package.json']) kopya(yol);
const haritasiz = { filter: (k) => !/\.(map|tsbuildinfo)$/.test(k) };
kopya('apps/api/dist', haritasiz);
kopya('apps/web/dist', haritasiz);

const pg = join(hedef, 'postgres');
for (const k of ['bin', 'lib', 'share']) cpSync(join(pgArg, 'native', k), join(pg, k), { recursive: true, filter: (y) => !y.endsWith('.a') && !y.includes('/lib/pgxs') });
// npm sembolik bağ taşımaz; paket bunları ayrı listede verir.
const baglar = join(pgArg, 'native/pg-symlinks.json');
if (existsSync(baglar)) {
  for (const { source, target } of JSON.parse(readFileSync(baglar, 'utf8'))) {
    // source gerçek dosyadır, target ona giden bağdır.
    const gercek = join(pg, posix.relative('native', source)), bag = join(pg, posix.relative('native', target));
    if (!existsSync(gercek)) continue;
    rmSync(bag, { force: true });
    symlinkSync(posix.relative(dirname(bag), gercek), bag);
  }
}
console.log(`${paketler.size} paket, ${hedef}`);
