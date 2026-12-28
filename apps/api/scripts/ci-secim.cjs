/**
 * CI'da hangi işlerin koşacağını yazar (docs/test-duzeni.md). Depo kökünde çalışır.
 *
 *   BASE_SHA=<PR tabanı> node apps/api/scripts/ci-secim.cjs >> "$GITHUB_OUTPUT"
 *
 * parcalar: veritabanı denemelerinin makineleri (["1/2","2/2"]); her biri scripts/db-paralel.cjs ile
 * koşar. Seçim yapıldıysa liste denemeler.txt'ye yazılır; dosya yoksa bütün denemeler koşar.
 * Taban verilmediyse (test/pos, main) ya da fark okunamazsa her şey koşar.
 */
const { execFileSync } = require('node:child_process');
const { readFileSync, writeFileSync } = require('node:fs');
const { basename, join } = require('node:path');
const { depodanSec } = require('./ilgili-testler.cjs');

const TAM_PARCA = 6;
/** Bir makinenin (üç kol) dört dakikada bitirdiği ölçülmüş süre, saniye. */
const MAKINE = 3 * 240;
const ORTAK = /^(package|package-lock)\.json$|^\.github\//;

function isler(degisen, secim, sureler) {
  const varsa = (...k) => !degisen || degisen.some((d) => [ORTAK, ...k].some((x) => x.test(d)));
  const denemeler = degisen && !secim.hepsi ? secim.denemeler : null;
  const sure = denemeler?.reduce((t, d) => t + (sureler[basename(d)] ?? 4), 0);
  return {
    denemeler,
    parca: denemeler ? Math.min(TAM_PARCA, Math.max(1, Math.ceil(sure / MAKINE))) : TAM_PARCA,
    deploy: varsa(/^deploy\//, /Dockerfile|\.dockerignore/, /compose[^/]*\.ya?ml$/, /^apps\/site\//, /^apps\/api\/(prisma\/|scripts\/|package\.json|src\/(main|bootstrap)\.ts)/, /^apps\/web\/(package\.json|vite\.config)/),
    mobile: varsa(/^apps\/mobile\//),
  };
}

/** Taslakta değişen dosyalar; taban yoksa ya da okunamıyorsa null. */
function degisenler(taban) {
  if (!taban) return null;
  try {
    return execFileSync('git', ['diff', '--name-only', '--no-renames', '-z', `${taban}...HEAD`], { encoding: 'utf8' }).split('\0').filter(Boolean);
  } catch (e) {
    console.error('Fark okunamadı, bütün testler koşacak: ' + e.message);
    return null;
  }
}

module.exports = { isler };
if (require.main === module) {
  const degisen = degisenler(process.env.BASE_SHA);
  const secim = degisen && depodanSec(degisen);
  const r = isler(degisen, secim, JSON.parse(readFileSync(join(__dirname, '../test/sureler.json'), 'utf8')));
  console.error(r.denemeler ? `${r.denemeler.length} deneme (${secim.ilgili} ilgili), ${r.parca} makine` : `Bütün denemeler koşacak: ${secim?.hepsi ?? 'taban yok'}`);
  if (r.denemeler) writeFileSync('denemeler.txt', r.denemeler.join('\n') + '\n');
  console.log('parcalar=' + JSON.stringify(Array.from({ length: r.parca }, (_, i) => `${i + 1}/${r.parca}`)));
  console.log(`deploy=${r.deploy}\nmobile=${r.mobile}`);
}
