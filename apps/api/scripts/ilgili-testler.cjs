/**
 * Değişen dosyalarla ilgili veritabanı denemelerini seçer (docs/test-duzeni.md).
 *
 *   git diff --name-only <taban>...HEAD | node scripts/ilgili-testler.cjs > liste.txt
 *
 * Çıktı "HEPSI" ise seçim yapılmaz, bütün denemeler koşar. Yoksa satır başına bir deneme.
 *
 * CI'da: `--liste=<yol>` listeyi dosyaya yazar, çıktıya `parcalar=["1/2","2/2"]` satırı gelir; HEPSI'de dosya
 * yazılmaz ve altı parça açılır. Her parça scripts/db-paralel.cjs ile koşar.
 *
 * Seçilenler:
 *  - değişen deneme ve değişen yardımcı dosyayı kullanan denemeler,
 *  - değişen kaynak dosyayı ölçümde gerçekten çalıştıran denemeler (test/etki.json); dosya ölçümde
 *    yoksa (yeni dosya, yalnız alan tanımı) onu içe aktaranların denemeleri,
 *  - her zaman koşan para ve fiş denemeleri (scripts/para-fis-testleri.txt).
 * Emin olunamayan her şey HEPSI sayılır. Seçim yalnız birleştirme öncesini hızlandırır;
 * yayından önce bütün denemeler yine koşar.
 */
const { existsSync, readFileSync, readdirSync, writeFileSync } = require('node:fs');
const { basename, dirname, join, relative, resolve } = require('node:path');

const KOK = join(__dirname, '..');
const TAM_PARCA = 6;
/** Bir makinenin (üç işlem) dört dakikada bitirdiği ölçülmüş süre, saniye. */
const MAKINE = 3 * 240;
const parcaSayisi = (denemeler) => {
  const sureler = JSON.parse(readFileSync(join(KOK, 'test/sureler.json'), 'utf8'));
  return Math.min(TAM_PARCA, Math.ceil(denemeler.reduce((t, d) => t + (sureler[basename(d)] ?? 4), 0) / MAKINE));
};
/** Her denemeyi etkileyebilen dosyalar. */
const HERKES = [
  /^apps\/api\/(prisma|scripts)\//, /^apps\/api\/[^/]+$/, /^(package|package-lock)\.json$/, /^\.github\//,
  /^apps\/api\/src\/(db|config|common|access|auth)\//, /^apps\/api\/src\/[^/]+$/, /\.(module|parts|providers)\.ts$/,
  /^apps\/api\/test\/[^/]+\.(js|json)$/, /^apps\/api\/test\/(helpers|global-setup)\.ts$/,
];
/** Veritabanı denemelerinin görmediği dosyalar; çevirileri birim testindeki sözlük bekçisi denetler. */
const ILGISIZ = [/\.md$/, /^docs\//, /^apps\/(?!api\/)/, /^deploy\//, /^scripts\//, /\.spec\.ts$/, /^apps\/api\/src\/i18n\/locales\//, /^apps\/api\/scripts\/saat-/];

const gez = (klasor) => readdirSync(klasor, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? gez(join(klasor, d.name)) : d.name.endsWith('.ts') ? [join(klasor, d.name)] : []));
const adi = (yol) => relative(KOK, yol).split('\\').join('/');

/** Dosya → onu içe aktaranlar. */
function kullananlar() {
  const sonuc = new Map();
  const dosyalar = [...gez(join(KOK, 'src')), ...gez(join(KOK, 'test'))];
  for (const yol of dosyalar) {
    for (const m of readFileSync(yol, 'utf8').matchAll(/(?:from|import|require\(|import\()\s*['"](\.[^'"]+)['"]/g)) {
      const taban = resolve(dirname(yol), m[1]);
      const hedef = [taban + '.ts', join(taban, 'index.ts')].find((d) => existsSync(d));
      if (hedef) sonuc.set(adi(hedef), new Set([...(sonuc.get(adi(hedef)) ?? []), adi(yol)]));
    }
  }
  return { kullanan: sonuc, dosyalar: new Set(dosyalar.map(adi)) };
}

const denemeMi = (d) => d.endsWith('.e2e-spec.ts');

function sec(degisen, etki, { kullanan, dosyalar }, herZaman = []) {
  const kaynak = degisen.filter((d) => d.endsWith('.e2e-spec.ts') || !ILGISIZ.some((k) => k.test(d)));
  const herkes = kaynak.find((d) => !d.startsWith('apps/api/') || HERKES.some((k) => k.test(d)));
  if (herkes) return { hepsi: herkes };
  const secilen = new Set();
  /** Dosyanın denemelerini ekler; bulunamazsa false. */
  const ekle = (d, gorulen) => {
    if (gorulen.has(d)) return false;
    gorulen.add(d);
    if (denemeMi(d)) { secilen.add(d); return true; }
    const olculen = etki.dosyalar[d.slice('src/'.length)];
    if (d.startsWith('src/') && olculen) { for (const no of olculen) secilen.add('test/' + etki.denemeler[no]); }
    // Ölçümden sonra yazılmış denemeler haritada yoktur; dosyayı doğrudan kullananlar her durumda eklenir.
    const ust = [...(kullanan.get(d) ?? [])].filter((k) => !/\.(module|parts|providers|spec)\.ts$/.test(k) || denemeMi(k));
    const sonuclar = ust.filter((k) => !olculen || k.startsWith('test/')).map((k) => ekle(k, gorulen));
    return !!olculen || sonuclar.some(Boolean);
  };
  for (const d of kaynak.map((x) => x.slice('apps/api/'.length))) {
    // Silinen deneme koşmaz; silinen kaynağın kimde kullanıldığı ise artık okunamaz.
    if (!dosyalar.has(d)) { if (denemeMi(d)) continue; return { hepsi: d }; }
    if (!ekle(d, new Set())) return { hepsi: d };
  }
  const var_ = [...secilen].filter((d) => dosyalar.has(d));
  return { hepsi: null, ilgili: var_.length, denemeler: [...new Set([...var_, ...herZaman])].sort() };
}

const satirlar = (metin) => metin.split('\n').map((s) => s.trim()).filter((s) => s && !s.startsWith('#'));
const herZamanKosan = () => satirlar(readFileSync(join(__dirname, 'para-fis-testleri.txt'), 'utf8'));

module.exports = { sec, kullananlar, herZamanKosan };
if (require.main === module) main();
function main() {
  const etki = JSON.parse(readFileSync(join(KOK, 'test/etki.json'), 'utf8'));
  const r = sec(satirlar(readFileSync(0, 'utf8')), etki, kullananlar(), herZamanKosan());
  console.error(r.hepsi ? `Bütün denemeler koşacak: ${r.hepsi}` : `${r.denemeler.length} deneme koşacak, ${r.ilgili} tanesi değişiklikle ilgili`);
  const liste = process.argv.find((a) => a.startsWith('--liste='))?.slice(8);
  if (!liste) return console.log(r.hepsi ? 'HEPSI' : r.denemeler.join('\n'));
  if (!r.hepsi) writeFileSync(liste, r.denemeler.join('\n') + '\n');
  const n = r.hepsi ? TAM_PARCA : parcaSayisi(r.denemeler);
  console.log('parcalar=' + JSON.stringify(Array.from({ length: n }, (_, i) => `${i + 1}/${n}`)));
}
