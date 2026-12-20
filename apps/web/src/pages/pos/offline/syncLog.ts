/**
 * POS-10a: eşitleme günlüğü (IndexedDB, son 500 kayıt). Ne zaman koptu, kaç
 * işlem kuyruğa girdi, ne zaman gönderildi, çakışmalar, vazgeçilenler (kim,
 * ne zaman, hangi işlem), deneme kipi. Bir kesinti (ya da deneme) bitince
 * özet sunucuya gönderilir: `POST /pos/terminal/sync-reports`.
 */
import type { PosDb } from './idb';

export const SYNC_LOG_LIMIT = 500;
export const REPORT_DETAIL_LIMIT = 200;

export type SyncLogKind =
  | 'offline'
  | 'online'
  | 'queued'
  | 'sent'
  | 'opened'
  | 'conflict'
  | 'resolved'
  | 'discarded'
  | 'auth'
  | 'full'
  | 'test_start'
  | 'test_end'
  | 'report';

export interface SyncLogEntry {
  id?: number;
  at: string;
  kind: SyncLogKind;
  text: string;
}

/** Süren kesinti (meta'da kalıcı: sayfa yenilense de sayaçlar sürer). */
export interface Outage {
  startedAt: string;
  queued: number;
  sent: number;
  conflicts: number;
  discarded: number;
  test: boolean;
}

export interface SyncReport {
  startedAt: string;
  endedAt: string;
  queued: number;
  sent: number;
  conflicts: number;
  discarded: number;
  test: boolean;
  /** Sunucunun SyncLogItemDto biçimi (`type`, `message`; fazladan alan 400 alır). */
  detail: { at: string; type: SyncLogKind; message: string }[];
}

const OUTAGE_KEY = 'outage';
const COUNTER: Partial<Record<SyncLogKind, keyof Pick<Outage, 'queued' | 'sent' | 'conflicts' | 'discarded'>>> = { queued: 'queued', sent: 'sent', conflict: 'conflicts', discarded: 'discarded' };

export class SyncLog {
  private list: SyncLogEntry[] = [];
  /**
   * Depodaki kayıtların anahtarları (artan). Sınır aşılınca en eskiler bunlardan
   * silinir; bütün günlük yeniden okunmaz. Başka sekme de yazdıysa (sayı tutmaz)
   * bir kez tamamı okunup eşitlenir.
   */
  private keys: IDBValidKey[] = [];
  private outage: Outage | null = null;
  private listeners = new Set<(list: SyncLogEntry[]) => void>();
  private chain: Promise<unknown> = Promise.resolve();
  readonly ready: Promise<void>;

  constructor(
    private readonly db: PosDb,
    private readonly now: () => number = Date.now,
  ) {
    this.ready = Promise.all([this.db.getAll<SyncLogEntry>('synclog'), this.db.get<Outage>('meta', OUTAGE_KEY)])
      .then(([rows, outage]) => {
        this.keys = rows.map((e) => e.id!);
        this.list = rows.slice(-SYNC_LOG_LIMIT);
        this.outage = outage ?? null;
        this.emit();
      })
      .catch(() => undefined);
  }

  entries(): SyncLogEntry[] {
    return this.list;
  }

  currentOutage(): Outage | null {
    return this.outage;
  }

  subscribe(fn: (list: SyncLogEntry[]) => void): () => void {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }

  private emit() {
    for (const fn of [...this.listeners]) fn(this.list);
  }

  private serial(fn: () => Promise<unknown>) {
    const run = this.chain.then(fn, fn);
    this.chain = run.catch(() => undefined);
    return run;
  }

  /** Kayıt ekler; sürmekte olan kesintinin sayaçlarını artırır. */
  add(kind: SyncLogKind, text: string, count = 1): Promise<unknown> {
    const entry: SyncLogEntry = { at: new Date(this.now()).toISOString(), kind, text };
    this.list = [...this.list, entry].slice(-SYNC_LOG_LIMIT);
    const field = COUNTER[kind];
    if (this.outage && field) this.outage = { ...this.outage, [field]: this.outage[field] + count };
    this.emit();
    const outage = this.outage;
    return this.serial(async () => {
      await this.ready;
      this.keys.push(await this.db.put('synclog', entry));
      if (outage && field) await this.db.put('meta', outage, OUTAGE_KEY);
      const n = await this.db.count('synclog');
      if (n > SYNC_LOG_LIMIT) {
        // Bilinen anahtarlar depoyla aynı değilse (başka sekme) bir kez baştan oku.
        if (this.keys.length !== n) this.keys = (await this.db.getAll<SyncLogEntry>('synclog')).map((e) => e.id!);
        await this.db.delete('synclog', this.keys.splice(0, this.keys.length - SYNC_LOG_LIMIT));
      }
    });
  }

  /** Kesinti başladı (zaten sürüyorsa dokunmaz). */
  beginOutage(test: boolean): Outage {
    if (this.outage) {
      if (test && !this.outage.test) this.outage = { ...this.outage, test: true };
      return this.outage;
    }
    this.outage = { startedAt: new Date(this.now()).toISOString(), queued: 0, sent: 0, conflicts: 0, discarded: 0, test };
    const o = this.outage;
    void this.serial(() => this.db.put('meta', o, OUTAGE_KEY));
    return o;
  }

  /**
   * Kesinti bitti: rapor gövdesi (gönderilen sayısı dönüşte gönderilenleri de
   * kapsasın diye eşitleme bittiğinde çağrılır).
   */
  endOutage(): SyncReport | null {
    const o = this.outage;
    if (!o) return null;
    this.outage = null;
    void this.serial(() => this.db.delete('meta', OUTAGE_KEY));
    const detail = this.list
      .filter((e) => e.at >= o.startedAt)
      .slice(-REPORT_DETAIL_LIMIT)
      .map(({ at, kind, text }) => ({ at, type: kind, message: text.slice(0, 300) }));
    return { startedAt: o.startedAt, endedAt: new Date(this.now()).toISOString(), queued: o.queued, sent: o.sent, conflicts: o.conflicts, discarded: o.discarded, test: o.test, detail };
  }

  async clear(): Promise<void> {
    this.list = [];
    this.outage = null;
    this.emit();
    await this.serial(async () => {
      await this.db.clear('synclog');
      this.keys = [];
      await this.db.delete('meta', OUTAGE_KEY);
    });
  }
}
