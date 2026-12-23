const { basename } = require('node:path');
const Sequencer = require('@jest/test-sequencer').default;
const sureler = require('./sureler.json');

/** Süresi yazılmamış dosya için varsayılan (saniye). */
const VARSAYILAN = 4;
const sure = (yol) => sureler[basename(yol)] ?? VARSAYILAN;

/** Dosyaları bölümlere eşit süreyle dağıtır: en uzun dosya, o an en boş bölüme gider. */
function dagit(yollar, bolum) {
  const bolumler = Array.from({ length: bolum }, () => ({ toplam: 0, yollar: [] }));
  const sirali = [...yollar].sort((a, b) => sure(b) - sure(a) || (a < b ? -1 : a > b ? 1 : 0));
  for (const yol of sirali) {
    const hedef = bolumler.reduce((x, y) => (y.toplam < x.toplam ? y : x));
    hedef.toplam += sure(yol);
    hedef.yollar.push(yol);
  }
  return bolumler;
}

class Dagitici extends Sequencer {
  shard(tests, { shardIndex, shardCount }) {
    const secilen = new Set(dagit(tests.map((t) => t.path), shardCount)[shardIndex - 1].yollar);
    return tests.filter((t) => secilen.has(t.path));
  }
}
module.exports = Dagitici;
module.exports.dagit = dagit;
