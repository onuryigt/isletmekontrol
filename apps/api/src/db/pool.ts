import { Prisma } from '@prisma/client';

/** Veritabanı bağlantı sayısı: adresteki `connection_limit`, yoksa `DB_POOL_SIZE`, yoksa 15 (PostgreSQL varsayılanı 100, deneme sunucusu 40 bağlantı verir). */
export function poolSize(url = '', configured = process.env.DB_POOL_SIZE): number {
  const size = Number(/[?&]connection_limit=(\d+)/.exec(url)?.[1] ?? configured);
  return Number.isInteger(size) && size > 0 ? size : 15;
}

export function withPoolSize(url: string): string {
  return /[?&]connection_limit=/.test(url) ? url : `${url}${url.includes('?') ? '&' : '?'}connection_limit=${poolSize(url)}`;
}

/** Sıra ya da kilit süresinde gelmedi: bu veritabanı işlemi hiçbir şey yazmadı, istek yeniden denenebilir (503 `BUSY`). */
export class DatabaseBusy extends Error {
  constructor(cause?: unknown) {
    super('Veritabanı sırası ya da kilidi zamanında alınamadı.', { cause });
    this.name = 'DatabaseBusy';
  }
}

const textOf = (e: unknown) => (e instanceof Error ? e.message : '');
/** 40P01 / P2034: iki işlem birbirini bekliyordu, PostgreSQL birini geri aldı. */
export const isDeadlock = (e: unknown): boolean =>
  (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2034') || /\bE?40P01\b|deadlock detected/.test(textOf(e)) || (e instanceof DatabaseBusy && isDeadlock(e.cause));

/** P2028: işlem başlayamadı ya da süresi doldu. P2024: bağlantı boşalmadı. 55P03: kilit süresi doldu. */
export const isBusy = (e: unknown) =>
  (e instanceof Prisma.PrismaClientKnownRequestError && ['P2024', 'P2028'].includes(e.code)) || /\bE?55P03\b/.test(textOf(e)) || isDeadlock(e);

/** Bir isteğin bağlantı sırasında geçirdiği toplam süre (bkz. `Turns.run`). */
export interface QueueTime {
  since: number;
  ms: number;
  /** Şu an bekleyen işlem sayısı ve ilkinin başladığı an: yan yana bekleyenler süreyi bir kez harcar. */
  waiting?: number;
  from?: number;
}

const STUCK_MS = 10_000;

interface Waiting {
  keys: Keys;
  start: () => void;
}
type Keys = { account: string; branch?: string };

/**
 * Bağlantıların paylaşımı. Kilit bekleyen istekler bütün bağlantıları alıp
 * öteki işletmeleri durdurmasın diye fazlası bağlantı almadan, geliş sırasıyla
 * bekler. Kurallar:
 *
 * - Şube bağlantıların en çok üçte birini, hesap üçte ikisini tutar.
 * - İkinci ve sonraki bağlantı boş kalanla orantılıdır (şube boş kalanın üçte
 *   ikisine, hesap iki katına kadar): birkaç işletme birden kilitlenirse payları
 *   küçülür, yeni gelen işletmeye yer kalır.
 * - Kısa süre önce kilitte kalmış şube ya da hesap son çeyreğe giremez; orası
 *   kilitlenmemiş işletmelerindir.
 * - Beşte biri (en az bir) ayrılır: işlem içinden açılan işlem sıra beklemez ve
 *   hep yer bulur. Yoksa dıştaki işlemler bağlantıları doldurup içtekini beklerdi.
 *
 * Kasa ekranı isteği 10 saniyede keser. Sıra (istek başına toplam 4 sn) ve kilit
 * (5 sn) bunun altında kalır ki ödeme isteği "sonuç bilinmiyor" yerine kesin
 * yanıt alsın.
 */
export class Turns {
  private readonly limits: { branch: number; account: number };
  private readonly capacity: number;
  private readonly healthy: number;
  /** Kilitte kalan şube ya da hesap ve bu işaretin bittiği an. */
  private readonly stuck = new Map<string, number>();
  private readonly active = new Map<string, number>();
  private readonly queue: Waiting[] = [];
  private total = 0;

  constructor(size: number, private readonly waitMs = 4_000) {
    this.limits = { branch: Math.ceil(size / 3), account: Math.max(1, Math.floor((size * 2) / 3)) };
    this.capacity = Math.max(1, size - Math.max(1, Math.floor(size / 5)));
    this.healthy = Math.floor(this.capacity / 4);
  }

  /** `spent` verilirse aynı isteğin art arda işlemleri bekleme süresini paylaşır. */
  async run<T>(scope: { accountId?: string; branchId?: string; userId?: string }, work: () => Promise<T>, spent?: QueueTime): Promise<T> {
    // Hesabı daha bilinmeyen iş (giriş, dış bildirim) kişiye, o da yoksa ortak paya yazılır.
    const keys: Keys = {
      account: scope.accountId ? `hesap:${scope.accountId}` : scope.userId ? `kisi:${scope.userId}` : 'ortak',
      branch: scope.branchId && `sube:${scope.branchId}`,
    };
    if (this.fits(keys)) this.take(keys);
    else await this.wait(keys, spent);
    try {
      return await work();
    } catch (e) {
      if (isBusy(e)) this.stuck.set(keys.branch ?? keys.account, Date.now() + STUCK_MS);
      throw e;
    } finally {
      this.release(keys);
    }
  }

  /** İşlem içinden açılan işlem: ayrılan paydan, sırasız. */
  async nested<T>(work: () => Promise<T>): Promise<T> {
    this.total++;
    try {
      return await work();
    } finally {
      this.total--;
      this.admit();
    }
  }

  private fits({ account, branch }: Keys): boolean {
    const free = this.capacity - this.total;
    if (free <= (this.isStuck(branch ?? account) ? this.healthy : 0)) return false;
    const held = this.active.get(account) ?? 0, inBranch = branch ? (this.active.get(branch) ?? 0) : 0;
    return held < this.limits.account && (held === 0 || held < free * 2) && inBranch < this.limits.branch && (inBranch === 0 || inBranch * 3 < free * 2);
  }

  private isStuck(key: string): boolean {
    const until = this.stuck.get(key);
    if (until === undefined) return false;
    if (until > Date.now()) return true;
    this.stuck.delete(key);
    return false;
  }

  private take(keys: Keys) {
    this.total++;
    for (const key of [keys.account, keys.branch]) if (key) this.active.set(key, (this.active.get(key) ?? 0) + 1);
  }

  private release(keys: Keys) {
    this.total--;
    for (const key of [keys.account, keys.branch]) {
      if (!key) continue;
      const left = (this.active.get(key) ?? 1) - 1;
      if (left) this.active.set(key, left);
      else this.active.delete(key);
    }
    this.admit();
  }

  /** Boşalan yere sıradakiler geçer; sırası gelen yerini hemen alır ki araya yeni gelen giremesin. */
  private admit() {
    for (let i = 0; i < this.queue.length && this.total < this.capacity; ) {
      const next = this.queue[i];
      if (!this.fits(next.keys)) {
        i++;
        continue;
      }
      this.queue.splice(i, 1);
      this.take(next.keys);
      next.start();
    }
  }

  /** Yer ayrılınca biter; süresi dolarsa hiçbir şey ayrılmadan `DatabaseBusy` verir. */
  private wait(keys: Keys, spent?: QueueTime): Promise<void> {
    const from = Date.now();
    // İstemcinin çoktan bıraktığı uzun istekte (içe aktarma) eski bekleme sayılmaz.
    if (spent && from - spent.since > 10_000) Object.assign(spent, { since: from, ms: 0, from });
    if (spent && !spent.waiting) spent.from = from;
    const used = spent ? spent.ms + from - spent.from! : 0;
    if (spent) spent.waiting = (spent.waiting ?? 0) + 1;
    return new Promise<void>((resolve, reject) => {
      const done = () => {
        clearTimeout(timer);
        if (spent && --spent.waiting! === 0) spent.ms += Date.now() - spent.from!;
      };
      const waiting: Waiting = { keys, start: () => { done(); resolve(); } };
      const timer = setTimeout(() => {
        this.queue.splice(this.queue.indexOf(waiting), 1);
        done();
        reject(new DatabaseBusy());
      }, Math.max(0, this.waitMs - used));
      this.queue.push(waiting);
    });
  }
}
