// Köprünün kalıcı dosyaları (docs/pos-6.md §3):
//
// - PrintQueue (`yazdirma-kuyrugu`): panelden gelen iş önce buraya yazılır, sonra
//   "alındı" (RECEIVED) onayı gider. Ajan kapanıp açılsa da iş kaybolmaz; yazıcı başına
//   geliş sırasıyla basılır. Basılan ya da hata veren iş kuyruktan çıkar (yeniden
//   denemeyi panel yönetir).
// - PrintedSet (`basilanlar.json`): basılmış iş kimlikleri (son 5000). Aynı iş yeniden
//   gelirse basılmadan "basıldı" onayı gider (çift baskı yok).
// - AckOutbox (`yazdirma-onay`): panele gidecek onaylar. Panele ulaşılamazsa onay
//   burada bekler, bağlantı gelince sırayla gönderilir.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { FileQueue, writeAtomic } from '../queue.js';

export class PrintQueue extends FileQueue {
  constructor(dir, max = 5000) {
    super(dir, max);
    this.rejectedDir = join(dir, '..', 'yazdirma-hatali');
  }

  /** İş kimliğiyle kuyruk dosyası; yoksa null. */
  find(jobId) {
    for (const name of this.list()) {
      try {
        if (this.read(name).job?.id === jobId) return name;
      } catch {
        // Bozuk dosya: işlenirken ayrılır.
      }
    }
    return null;
  }

  /**
   * İşi kuyruğa yazar. Aynı iş zaten kuyruktaysa sırası korunur, yeni denemenin bilgisi kaydedilir.
   * @returns {{ name: string, existed: boolean }}
   */
  add(job) {
    const name = this.find(job.id);
    if (name) {
      const item = this.read(name);
      // Yeni deneme (ör. yedek yazıcıya aktarılmış) eskisinin yerine geçer.
      if (Number(job.attempt) > Number(item.job.attempt ?? 0)) this.save(name, { ...item, job });
      return { name, existed: true };
    }
    return { name: this.push({ job, alindi: new Date().toISOString() }), existed: false };
  }

  save(name, item) {
    writeAtomic(join(this.dir, name), JSON.stringify(item));
  }
}

export class PrintedSet {
  constructor(file, max = 5000, pinned = new Set()) {
    this.pinned = pinned;
    this.file = file;
    this.max = max;
    this.ids = [];
    if (existsSync(file)) {
      try {
        const data = JSON.parse(readFileSync(file, 'utf8'));
        if (!Array.isArray(data) || !data.every(id => typeof id === 'string')) throw new Error('Geçersiz kayıt');
        this.ids = data;
      } catch {
        this.unreadable = true;
      }
    }
    this.set = new Set(this.ids);
  }

  has(id) {
    return this.set.has(id);
  }

  add(id) {
    if (this.set.has(id)) return;
    if (this.unreadable) throw new Error('Baskı geçmişi okunamadı.');
    // Onayı ulaşmamış iş, son 5000 kayıttan daha eski olsa bile korunur.
    const ids = [...this.ids, id];
    const recent = ids.length - this.max;
    const next = recent > 0 ? ids.filter((key, i) => i >= recent || this.pinned.has(key)) : ids;
    writeAtomic(this.file, JSON.stringify(next));
    // Disk hatasında bellekte sahte bir başarı bırakma.
    this.ids = next;
    this.set = new Set(next);
  }

  get size() {
    return this.ids.length;
  }
}

export class AckOutbox extends FileQueue {
  constructor(dir, max = 20_000) {
    super(dir, max);
    this.rejectedDir = join(dir, '..', 'yazdirma-onay-hatali');
    this.flushing = null;
  }

  /**
   * Sıradaki onayları gönderir. send(item) hata fırlatırsa: geçici hatada (ağ, 5xx)
   * durur, kalan onaylar bekler; kalıcı hatada (4xx: iş yok, eski deneme) onay atılır.
   * Aynı anda tek gönderim çalışır; çalışırken gelen onay da aynı turda gider.
   * @returns {Promise<{ sent: number, dropped: number, left: number }>}
   */
  flush(send, onDrop = () => {}) {
    if (this.flushing) {
      this.again = true;
      return this.flushing;
    }
    this.flushing = (async () => {
      // İlk adımı ertele: boş kutuda da `flushing` atandıktan sonra temizlenir.
      await null;
      let sent = 0;
      let dropped = 0;
      try {
        do {
          this.again = false;
          for (const name of this.list()) {
            let item;
            try {
              item = this.read(name);
            } catch (error) {
              // Kaydı silmek, kesinti sırasında basılmış bir işin tek kanıtını yok edebilir.
              return { sent, dropped, left: this.length, error };
            }
            try {
              await send(item);
              this.remove(name);
              sent++;
            } catch (e) {
              if (e?.retryable !== false) return { sent, dropped, left: this.length, error: e };
              this.remove(name);
              dropped++;
              onDrop(item, e);
            }
          }
        } while (this.again);
        return { sent, dropped, left: this.length };
      } finally {
        this.flushing = null;
      }
    })();
    return this.flushing;
  }
}
