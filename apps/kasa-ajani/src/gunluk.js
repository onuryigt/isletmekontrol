// Çalışma günlüğü (gunluk.log): satır başına zaman damgası; 2 MB'ı geçince .1'e taşınır.
import { appendFileSync, renameSync, statSync } from 'node:fs';

const LOG_MAX_BYTES = 2_000_000;

export function createLog(file, { quiet = false, now = () => Date.now() } = {}) {
  return (message) => {
    const line = `${new Date(now()).toISOString()} ${message}`;
    if (!quiet) console.log(line);
    try {
      try {
        if (statSync(file).size > LOG_MAX_BYTES) renameSync(file, `${file}.1`);
      } catch {
        // Günlük dosyası henüz yok.
      }
      appendFileSync(file, `${line}\n`);
    } catch {
      // Günlüğe yazılamaması çalışmayı durdurmaz.
    }
  };
}
