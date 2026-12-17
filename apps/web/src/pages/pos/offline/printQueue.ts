/**
 * POS-10b: kalıcı yazdırma kuyruğu sözleşmesi (docs/pos-cevrimdisi.md §17).
 *
 * Fişi ve mutfak fişini her zaman sunucu basar (POS-6 yazdırma kuyruğu ve
 * kasa köprüsü). Kesikken sunucuya ulaşılamadığı için bu cihazda yapılan
 * işlemin (ödeme, mutfağa gönderme) yazdırması bekler. Bu kuyruk o
 * yazdırmaları cihazda (IndexedDB `meta`) izler:
 *
 * - İş kimliği işlemden türer: `<clientOpId>:<tür>`. Sunucudaki yazdırma işleri
 *   aynı anahtarla tekildir (`PosPrintJob.dedupeKey` = `<clientOpId>:<yazıcı>:<tür>`):
 *   işlem iki kez gönderilse de fiş bir kez basılır.
 * - Durumlar: `waiting` (bekliyor: işlem sunucuya ulaşmadı), `sent`
 *   (gönderildi: sunucuda iş var, köprü basacak), `printed` (basıldı),
 *   `failed` (hata: yazıcı/köprü hatası; "Yeniden dene"), `none` (yazdırma
 *   yok: ayar kapalı ya da yazıcı tanımlı değil).
 * - Sürücü (`PrintDriver`) işin sunucudaki halini okur; testlerde sahte
 *   yazıcı (`FakePrinter`) kullanılır.
 * - Basılan / yazdırması olmayan işler 24 saat sonra listeden düşer; hatalı ve
 *   bekleyen iş kişi görene kadar kalır.
 */
import type { PosDb } from './idb';

export type PrintStatus = 'waiting' | 'sent' | 'printed' | 'failed' | 'none';
export type PrintKind = 'RECEIPT' | 'KITCHEN';

export const PRINT_STATUS_LABEL: Record<PrintStatus, string> = {
  waiting: 'Bekliyor',
  sent: 'Gönderildi',
  printed: 'Basıldı',
  failed: 'Hata',
  none: 'Yazdırma yok',
};

export const PRINT_KIND_LABEL: Record<PrintKind, string> = { RECEIPT: 'Fiş ve mutfak', KITCHEN: 'Mutfak fişi' };

export interface PrintJob {
  /** `<clientOpId>:<tür>`: sunucudaki işlerle aynı kökten (tekil). */
  id: string;
  opId: string;
  kind: PrintKind;
  ticketId: string;
  /** Ekranda: "Ç-2 · nakit ₺120,00". */
  label: string;
  status: PrintStatus;
  createdAt: string;
  updatedAt: string;
  error?: string | null;
  retryError?: string | null;
}

export const printJobId = (opId: string, kind: PrintKind) => `${opId}:${kind}`;

/** Sunucunun yazdırma işi durumları (POS-6) → cihazdaki durum. */
export function statusFromServer(applied: boolean, jobs: { status: string }[] | null | undefined): PrintStatus {
  if (!applied) return 'waiting';
  if (!jobs || !jobs.length) return 'none';
  if (jobs.some((j) => j.status === 'FAILED')) return 'failed';
  if (jobs.every((j) => j.status === 'CANCELLED')) return 'none';
  if (jobs.every((j) => j.status === 'PRINTED' || j.status === 'CANCELLED')) return 'printed';
  return 'sent';
}

/** İşin sunucudaki hali. */
export interface PrintDriver {
  check(job: PrintJob): Promise<{ status: PrintStatus; error?: string | null }>;
  retry?(job: PrintJob): Promise<PrintStatus | void>;
}

/** Testler için sahte yazıcı: işler sırayla `sent` → `printed` olur; `fail(id)` hata verdirir. */
export class FakePrinter implements PrintDriver {
  readonly calls: string[] = [];
  private applied = new Set<string>();
  private failing = new Set<string>();
  private printed = new Set<string>();
  /** Sunucu işlemi uyguladı (iş kuyruğa girdi). */
  apply(opId: string) {
    this.applied.add(opId);
  }
  fail(opId: string) {
    this.failing.add(opId);
  }
  print(opId: string) {
    this.printed.add(opId);
  }
  async check(job: PrintJob) {
    this.calls.push(`check:${job.id}`);
    if (!this.applied.has(job.opId)) return { status: 'waiting' as const };
    if (this.failing.has(job.opId)) return { status: 'failed' as const, error: 'Yazıcıya ulaşılamadı.' };
    return { status: this.printed.has(job.opId) ? ('printed' as const) : ('sent' as const) };
  }
  async retry(job: PrintJob) {
    this.calls.push(`retry:${job.id}`);
    this.failing.delete(job.opId);
  }
}

const KEEP_MS = 24 * 3600_000;
const FINAL: PrintStatus[] = ['printed', 'none'];

type Update = (rows: PrintJob[]) => PrintJob[];

export class PrintQueue {
  private jobs: PrintJob[] = [];
  private listeners = new Set<(jobs: PrintJob[]) => void>();
  private pending: Update[] = [];
  private retrying = new Set<string>();
  private chain: Promise<unknown> = Promise.resolve();
  readonly ready: Promise<void>;

  constructor(
    private readonly db: PosDb,
    private readonly key = 'printq',
    private readonly now: () => number = () => Date.now(),
  ) {
    this.ready = this.db
      .get<PrintJob[]>('meta', key)
      .then((rows) => {
        this.jobs = Array.isArray(rows) ? rows : [];
        this.emit();
      })
      .catch(() => undefined);
  }

  list(): PrintJob[] {
    return this.jobs;
  }

  subscribe(fn: (jobs: PrintJob[]) => void): () => void {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }

  private emit() {
    this.jobs = [...this.jobs];
    for (const fn of [...this.listeners]) fn(this.jobs);
  }

  /** Sekmeler aynı anlık görüntüyü ezmesin: yalnız değişikliği, deponun son
   * hali üzerine uygula. Geçici yazma hatasında bellekte tut ve sonraki
   * işlemde bekleyen değişiklikleri de aynı işlemde yeniden dene. */
  private update(change?: Update): Promise<PrintJob[]> {
    const run = this.chain.then(async () => {
      const changes = change ? [...this.pending, change] : this.pending;
      try {
        this.jobs = await this.db.updateMeta<PrintJob[]>(this.key, rows =>
          changes.reduce((jobs, fn) => fn(jobs), Array.isArray(rows) ? rows : []));
        this.pending = [];
      } catch {
        if (change) this.jobs = change(this.jobs);
        this.pending = changes;
      }
      this.emit();
      return this.jobs;
    });
    this.chain = run.catch(() => undefined);
    return run;
  }

  /** İş ekler (aynı kimlik varsa dokunmaz: tekil). */
  async add(job: Omit<PrintJob, 'status' | 'createdAt' | 'updatedAt'> & { status?: PrintStatus }): Promise<PrintJob> {
    await this.ready;
    const at = new Date(this.now()).toISOString();
    const stored: PrintJob = { ...job, status: job.status ?? 'waiting', createdAt: at, updatedAt: at };
    const rows = await this.update(jobs => jobs.some(j => j.id === stored.id) ? jobs : [...jobs, stored]);
    return rows.find(j => j.id === stored.id)!;
  }

  /** İstemci kimlikli adisyon sunucuda başka kimlik aldıysa. */
  async rewriteTicket(from: string, to: string) {
    await this.ready;
    await this.update(jobs => jobs.map(j => j.ticketId === from ? { ...j, ticketId: to } : j));
  }

  /** Sonuçlanmamış işlerin sunucudaki halini okur; eski bitmiş işleri düşürür. */
  async refresh(driver: PrintDriver): Promise<void> {
    await this.ready;
    const changes = new Map<string, { before: PrintJob; after: PrintJob }>();
    for (const j of this.jobs) {
      if (FINAL.includes(j.status) || this.retrying.has(j.id)) continue;
      try {
        const r = await driver.check(j);
        if (this.retrying.has(j.id)) continue;
        const retryError = r.status === 'failed' ? j.retryError : null;
        const error = retryError ?? r.error ?? null;
        if (r.status !== j.status || error !== (j.error ?? null)) {
          changes.set(j.id, { before: j, after: { ...j, status: r.status, error, retryError, updatedAt: new Date(this.now()).toISOString() } });
        }
      } catch {
        // Ağ: sonra yeniden.
      }
    }
    const now = this.now();
    const expired = (j: PrintJob) => FINAL.includes(j.status) && now - Date.parse(j.updatedAt) > KEEP_MS;
    if (!changes.size && !this.jobs.some(expired)) {
      if (this.pending.length) await this.update();
      return;
    }
    await this.update(jobs => jobs.map(j => {
      const change = changes.get(j.id);
      // Geciken yanıt, sonradan basılmış veya yeniden denenmiş işi geriye götürmesin.
      if (!change || j.createdAt !== change.before.createdAt || FINAL.includes(j.status)) return j;
      if (change.after.status !== 'printed' && (j.updatedAt !== change.before.updatedAt || j.status !== change.before.status)) return j;
      return { ...change.after, ticketId: j.ticketId };
    }).filter(j => !expired(j)));
  }

  /** Hatalı işi yeniden dene (sunucudaki işi kuyruğa geri koyar). */
  async retry(id: string, driver: PrintDriver): Promise<void> {
    await this.ready;
    const job = this.jobs.find((x) => x.id === id);
    if (!job || job.status !== 'failed' || !driver.retry || this.retrying.has(id)) return;
    this.retrying.add(id);
    try {
      let status: PrintStatus = 'sent';
      let error: string | null = null;
      try {
        status = (await driver.retry(job)) ?? 'sent';
      } catch (e) {
        status = 'failed';
        error = e instanceof Error && e.message ? e.message : 'Yazdırma yeniden denenemedi.';
      }
      const updatedAt = new Date(this.now()).toISOString();
      await this.update(jobs => jobs.map(j => j.id === id && j.status === 'failed' && j.updatedAt === job.updatedAt
        ? { ...j, status, error, retryError: error, updatedAt } : j));
    } finally {
      this.retrying.delete(id);
    }
  }

  /** Kişi gördü: listeden kaldır (yalnız bitmiş ya da hatalı iş). */
  async dismiss(id: string): Promise<void> {
    await this.ready;
    if (this.retrying.has(id)) return;
    await this.update(jobs => jobs.filter(j => j.id !== id || j.status === 'waiting' || j.status === 'sent'));
  }

  async clear(): Promise<void> {
    await this.ready;
    await this.update(() => []);
  }
}
