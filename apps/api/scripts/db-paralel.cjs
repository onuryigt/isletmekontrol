/**
 * Veritabanı denemelerini aynı makinede birkaç işlemde koşar; her işlemin kendi PostgreSQL'i vardır.
 *
 *   TEST_ADMIN_URLS="postgresql://…:5432/postgres postgresql://…:5433/postgres" \
 *     node scripts/db-paralel.cjs 2/6 [--files=liste.txt]
 *
 * 2/6: bütün denemelerin altıda birinin ikincisi. Dosyalar ölçülen süreye göre dağılır
 * (test/sureler.json), hiçbiri atlanmaz ve hiçbiri iki kez koşmaz. --files verilirse yalnız
 * listedekiler (satır başına bir yol) aynı biçimde dağıtılır.
 */
const { spawn } = require('node:child_process');
const { readFileSync, readdirSync } = require('node:fs');
const { dirname, join } = require('node:path');
const { dagit } = require('../test/dagitici.js');

const KOK = join(__dirname, '..');

/** Bu makinenin payı: her veritabanına bir dosya listesi. */
function paylar(dosyalar, [no, toplam], sayi) {
  const hepsi = dagit(dosyalar, toplam * sayi).map((b) => b.yollar);
  return hepsi.slice((no - 1) * sayi, no * sayi);
}

const oku = (args) => {
  const m = /^(\d+)\/(\d+)$/.exec(args[0] ?? '');
  const parca = m && [Number(m[1]), Number(m[2])];
  if (!parca || parca[0] < 1 || parca[0] > parca[1]) throw new Error('Kullanım: db-paralel.cjs <parça>/<toplam> [--files=liste.txt]');
  const liste = args.find((a) => a.startsWith('--files='))?.slice(8);
  const hepsi = readdirSync(join(KOK, 'test')).filter((f) => f.endsWith('.e2e-spec.ts')).map((f) => 'test/' + f);
  if (!liste) return { parca, dosyalar: hepsi };
  const secilen = [...new Set(readFileSync(liste, 'utf8').split('\n').map((s) => s.trim()).filter(Boolean))];
  const olmayan = secilen.filter((f) => !hepsi.includes(f));
  if (olmayan.length) throw new Error('Böyle bir deneme yok: ' + olmayan.join(', '));
  return { parca, dosyalar: secilen };
};

/**
 * Uzun koşan bir jest işleminin belleği her dosyada büyür; üçü birlikte 16 GB'lık makineyi doldurur.
 * Sınırı aşan işçi bir sonraki dosyadan önce yenilenir. (Bu ayar --runInBand ile çalışmaz.)
 */
const BELLEK = ['--maxWorkers=1', '--workerIdleMemoryLimit=1500MB'];

function kos(slot, url, dosyalar) {
  return new Promise((bitti) => {
    if (!dosyalar.length) return bitti(0);
    const p = spawn(process.execPath, [join(dirname(require.resolve('jest/package.json')), 'bin/jest.js'), ...BELLEK, '--selectProjects', 'db', '--runTestsByPath', ...dosyalar], {
      cwd: KOK, env: { ...process.env, TEST_ADMIN_URL: url, PGTEST_SLOT: String(slot) }, stdio: ['ignore', 'pipe', 'pipe'],
    });
    // Üç işlemin satırları birbirine karışmasın: her satır kendi numarasıyla basılır.
    for (const akis of [p.stdout, p.stderr]) {
      let kalan = '';
      akis.setEncoding('utf8').on('data', (d) => {
        const satirlar = (kalan + d).split('\n');
        kalan = satirlar.pop();
        for (const s of satirlar) process.stdout.write(`${slot}| ${s}\n`);
      }).on('end', () => kalan && process.stdout.write(`${slot}| ${kalan}\n`));
    }
    p.on('error', (e) => { console.error(e); bitti(1); });
    p.on('close', (kod, sinyal) => {
      if (sinyal) console.error(`${slot}| işlem ${sinyal} ile kapandı`);
      bitti(kod ?? 1);
    });
  });
}

async function main() {
  const adresler = (process.env.TEST_ADMIN_URLS ?? '').split(/\s+/).filter(Boolean);
  if (!adresler.length) throw new Error('TEST_ADMIN_URLS tanımlı değil.');
  const { parca, dosyalar } = oku(process.argv.slice(2));
  const isler = paylar(dosyalar, parca, adresler.length);
  const kodlar = await Promise.all(isler.map((liste, i) => kos(i + 1, adresler[i], liste)));
  console.log(isler.map((l, i) => `${i + 1}: ${l.length} dosya, ${kodlar[i] === 0 ? 'geçti' : 'KIRILDI'}`).join('\n'));
  process.exitCode = kodlar.every((k) => k === 0) ? 0 : 1;
}

module.exports = { paylar };
if (require.main === module) main().catch((e) => { console.error(e.message); process.exitCode = 1; });
