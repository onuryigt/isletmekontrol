// Sahte yazıcı: donanım olmadan denemek için. Basılan belgenin metin görünümünü
// `kasa-ajani-veri/sahte-yazici/<işKimliği>.txt` dosyasına yazar.
//
// kip: success (varsayılan), paper_out, offline, timeout, flaky (bir başarılı bir OFFLINE).
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { PrintError } from '../hata.js';

const FAILS = {
  paper_out: () => new PrintError('PAPER_OUT', 'Sahte yazıcı: kağıt bitti.'),
  offline: () => new PrintError('OFFLINE', 'Sahte yazıcı: çevrimdışı.'),
  timeout: () => new PrintError('TIMEOUT', 'Sahte yazıcı: zaman aşımı.'),
};

/**
 * @param {{ ad?: string, kip?: string, gecikmeMs?: number }} p
 * @param {{ dir: string }} o
 */
export function createSahteDriver(p, o) {
  const kip = String(p.kip ?? 'success');
  let n = 0;
  return {
    name: 'sahte',
    describe: () => `sahte (${kip})`,
    /** @param {Buffer} bytes @param {{ jobId?: string, text?: string }} meta */
    async send(bytes, meta = {}) {
      n++;
      if (p.gecikmeMs) await new Promise((r) => setTimeout(r, Number(p.gecikmeMs)));
      if (FAILS[kip]) throw FAILS[kip]();
      if (kip === 'flaky' && n % 2 === 0) throw FAILS.offline();
      mkdirSync(o.dir, { recursive: true });
      const base = String(meta.jobId ?? `yazici-${Date.now()}`).replace(/[^\w.-]/g, '_');
      if (meta.text !== undefined) writeFileSync(join(o.dir, `${base}.txt`), meta.text);
      else appendFileSync(join(o.dir, `${base}.log`), `${new Date().toISOString()} ${bytes.length} bayt: ${bytes.toString('hex').slice(0, 64)}\n`);
    },
  };
}
