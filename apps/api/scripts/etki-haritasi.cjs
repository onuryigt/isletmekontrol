/**
 * Hangi deneme hangi kaynak dosyayı gerçekten çalıştırıyor: test/etki.json'u yeniler.
 *
 *   ETKI_KLASORU=/tmp/etki … node scripts/db-paralel.cjs 1/1   (bütün denemeler, kayıtla)
 *   node scripts/etki-haritasi.cjs /tmp/etki
 *
 * Her uygulama açılışında çalışan işlevler ve denemelerin çoğunun geçtiği ortak yol (kayıt, giriş,
 * yetki) ayırt edici değildir; seçimde sayılmaz, onları seçilen her deneme zaten koşar.
 */
const { readFileSync, readdirSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');

/** Denemelerin bu kadarında çalışan işlev ortak sayılır. */
const ORTAK = 0.5;
/** Dosya yüklenirken çalışanlar; hangi denemenin önce yüklediği rastlantıdır. */
const YUKLEME = /^(Object\.<anonymous>|<|__)/;

function haritala(kayitlar) {
  const denemeler = Object.keys(kayitlar).sort();
  const sayac = new Map();
  for (const d of denemeler) {
    for (const [dosya, islevler] of Object.entries(kayitlar[d])) {
      for (const i of islevler) if (!YUKLEME.test(i)) sayac.set(dosya + '#' + i, (sayac.get(dosya + '#' + i) ?? 0) + 1);
    }
  }
  const dosyalar = {};
  denemeler.forEach((d, no) => {
    for (const [dosya, islevler] of Object.entries(kayitlar[d])) {
      const ozgu = islevler.some((i) => (sayac.get(dosya + '#' + i) ?? Infinity) <= ORTAK * denemeler.length);
      if (ozgu) (dosyalar[dosya] ??= []).push(no);
    }
  });
  return { denemeler, dosyalar: Object.fromEntries(Object.entries(dosyalar).sort(([a], [b]) => (a < b ? -1 : 1))) };
}

module.exports = { haritala };
if (require.main === module) {
  const klasor = process.argv[2];
  const kayitlar = Object.fromEntries(readdirSync(klasor).map((f) => [f.replace(/\.json$/, ''), JSON.parse(readFileSync(join(klasor, f), 'utf8'))]));
  const h = haritala(kayitlar);
  const satirlar = Object.entries(h.dosyalar).map(([d, n]) => `    ${JSON.stringify(d)}: [${n.join(',')}]`);
  writeFileSync(join(__dirname, '../test/etki.json'), `{\n  "denemeler": ${JSON.stringify(h.denemeler)},\n  "dosyalar": {\n${satirlar.join(',\n')}\n  }\n}\n`);
  console.log(`${h.denemeler.length} deneme, ${satirlar.length} kaynak dosya`);
}
