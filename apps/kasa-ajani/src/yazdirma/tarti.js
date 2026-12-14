// Terazi (tartı) okuyucuları. Seri kapı Node'da ek paket olmadan okunamadığı için:
//
// - sahte: sabit değer döner (deneme için).
// - dosya: başka bir programın (ör. terazinin kendi yazılımı ya da seri kapı köprüsü)
//   yazdığı dosyanın son satırını okur.
// - stdin: ajanın standart girdisine gelen satırları okur
//   (ör. Linux'ta `cat /dev/ttyUSB0 | node bin/kasa-ajani.js --kopru`).
//
// Satır biçimi esnektir: "ST,GS,+  1.250kg", "1,25 kg", "1250 g", "US,GS,+0.400kg".
// "US" (unstable) ya da "?" içeren satır kararsız sayılır.
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

import { PrintError } from './hata.js';

/** Terazi satırını { weightKg, stable } yapar; sayı yoksa null. */
export function parseScaleLine(line) {
  const s = String(line ?? '').trim();
  const m = /([-+]?)\s*(\d+(?:[.,]\d+)?)\s*(kg|g)?/i.exec(s);
  if (!m) return null;
  let value = Number(m[2].replace(',', '.'));
  if (m[1] === '-') value = -value;
  if ((m[3] ?? '').toLowerCase() === 'g') value /= 1000;
  return { weightKg: Math.round(value * 1000) / 1000, stable: !/\bUS\b|\?/i.test(s) };
}

/**
 * @param {{ baglanti: 'sahte' | 'dosya' | 'stdin', agirlikKg?: number, kararli?: boolean, yol?: string }} t
 * @param {{ stdin?: NodeJS.ReadableStream, onReading?: (r: { weightKg: number, stable: boolean }) => void }} o
 */
export function createScale(t, o = {}) {
  if (t.baglanti === 'sahte') {
    return { name: 'sahte', read: async () => ({ weightKg: Number(t.agirlikKg ?? 0.5), stable: t.kararli !== false }), close() {} };
  }
  if (t.baglanti === 'dosya') {
    return {
      name: 'dosya',
      async read() {
        let text;
        try {
          text = readFileSync(String(t.yol), 'utf8');
        } catch (e) {
          throw new PrintError('OFFLINE', `Terazi dosyası okunamadı (${t.yol}): ${e.code ?? e.message}`);
        }
        const lines = text.split(/\r?\n/).filter((l) => l.trim());
        const r = parseScaleLine(lines.at(-1));
        if (!r) throw new PrintError('DRIVER_ERROR', 'Terazi dosyasında ağırlık okunamadı.');
        return r;
      },
      close() {},
    };
  }
  if (t.baglanti === 'stdin') {
    let last = null;
    const rl = createInterface({ input: o.stdin ?? process.stdin });
    rl.on('line', (line) => {
      const r = parseScaleLine(line);
      if (!r) return;
      last = r;
      o.onReading?.(r);
    });
    return {
      name: 'stdin',
      async read() {
        if (!last) throw new PrintError('OFFLINE', 'Teraziden henüz okuma gelmedi.');
        return last;
      },
      close: () => rl.close(),
    };
  }
  throw new PrintError('UNSUPPORTED', `Bilinmeyen terazi bağlantısı: ${t.baglanti}`);
}
