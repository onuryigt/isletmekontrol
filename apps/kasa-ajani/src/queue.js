// Dosya kuyruğu: panele gidecek her gönderim önce diske yazılır, gönderilince silinir.
// Bağlantı koparsa ya da kaynak duraklatılmışsa veri kaybolmaz; sırası korunur.
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** Önce geçici dosyaya yazar, sonra adını değiştirir (yarım dosya kalmaz). */
export function writeAtomic(file, data) {
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, data, { flush: true });
  renameSync(tmp, file);
}

export class FileQueue {
  constructor(dir, max = 5000) {
    this.dir = dir;
    this.rejectedDir = join(dir, '..', 'hatali');
    this.max = max;
    mkdirSync(this.dir, { recursive: true });
  }

  list() {
    if (!existsSync(this.dir)) return [];
    return readdirSync(this.dir)
      .filter((f) => f.endsWith('.json'))
      .sort();
  }

  get length() {
    return this.list().length;
  }

  /** @param {{ endpoint: string, body: unknown, kaynak?: string }} item */
  push(item) {
    const files = this.list();
    if (files.length >= this.max) {
      const e = new Error(`Kuyruk dolu (${this.max} gönderim). Panel bağlantısını kontrol edin.`);
      e.code = 'QUEUE_FULL';
      throw e;
    }
    // Saat geri alınsa veya ajan aynı milisaniyede yeniden başlasa da yeni
    // kayıt, diskteki son kayıtla çakışmamalı ve onun önüne geçmemeli.
    const format = /^(\d{15})-(\d{6})\.json$/;
    const disk = files.findLast(f => format.test(f)) ?? '';
    const last = format.exec(this.lastWritten > disk ? this.lastWritten : disk);
    let stamp = Date.now();
    let seq = 1;
    if (last && Number(last[1]) >= stamp) {
      stamp = Number(last[1]);
      seq = Number(last[2]) + 1;
      if (seq >= 1_000_000) { stamp++; seq = 0; }
    }
    const name = `${String(stamp).padStart(15, '0')}-${String(seq).padStart(6, '0')}.json`;
    writeAtomic(join(this.dir, name), JSON.stringify({ ...item, olusturma: new Date().toISOString() }));
    this.lastWritten = name;
    return name;
  }

  read(name) {
    return JSON.parse(readFileSync(join(this.dir, name), 'utf8'));
  }

  remove(name) {
    rmSync(join(this.dir, name), { force: true });
  }

  /** Panelin reddettiği gönderim ayrı klasöre taşınır; ret nedeni yanına yazılır. */
  reject(name, reason) {
    mkdirSync(this.rejectedDir, { recursive: true });
    renameSync(join(this.dir, name), join(this.rejectedDir, name));
    writeAtomic(join(this.rejectedDir, `${name}.neden.txt`), String(reason));
  }

  rejectedCount() {
    if (!existsSync(this.rejectedDir)) return 0;
    return readdirSync(this.rejectedDir).filter((f) => f.endsWith('.json')).length;
  }
}
