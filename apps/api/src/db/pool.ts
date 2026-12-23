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

/** P2028: işlem başlayamadı ya da süresi doldu. P2024: bağlantı boşalmadı. 55P03: kilit süresi doldu. */
export const isBusy = (e: unknown) =>
  (e instanceof Prisma.PrismaClientKnownRequestError && ['P2024', 'P2028'].includes(e.code)) || (e instanceof Error && /\b55P03\b/.test(e.message));

/**
 * Bir şubenin ve bir hesabın aynı anda tutabileceği bağlantı sayısı. Şubenin
 * kasa kilidini bekleyen istekler bütün bağlantıları alıp öteki işletmeleri
 * durdurmasın diye fazlası bağlantı almadan, geliş sırasıyla bekler.
 *
 * Kasa ekranı isteği 10 saniyede keser. Sıra (4 sn) ve kilit (5 sn) bunun
 * altında kalır ki ödeme isteği "sonuç bilinmiyor" yerine kesin yanıt alsın.
 */
export class Turns {
  private readonly limits: { branch: number; account: number };
  private readonly lines = new Map<string, { active: number; queue: (() => void)[] }>();

  constructor(size: number, private readonly waitMs = 4_000) {
    this.limits = { branch: Math.ceil(size / 3), account: Math.max(1, Math.floor((size * 2) / 3)) };
  }

  async run<T>(scope: { accountId?: string; branchId?: string }, work: () => Promise<T>): Promise<T> {
    const { accountId, branchId } = scope;
    // İki sıranın bekleme süresi ortaktır.
    const until = Date.now() + this.waitMs;
    const inAccount = () => (accountId ? this.enter(`hesap:${accountId}`, this.limits.account, until, work) : work());
    return branchId ? this.enter(`sube:${branchId}`, this.limits.branch, until, inAccount) : inAccount();
  }

  private async enter<T>(key: string, limit: number, until: number, work: () => Promise<T>): Promise<T> {
    let line = this.lines.get(key);
    if (!line) this.lines.set(key, (line = { active: 0, queue: [] }));
    const { queue } = line;
    if (line.active < limit) line.active++;
    else {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          queue.splice(queue.indexOf(next), 1);
          reject(new DatabaseBusy());
        }, until - Date.now());
        const next = () => {
          clearTimeout(timer);
          resolve();
        };
        queue.push(next);
      });
    }
    try {
      return await work();
    } finally {
      // Yer boşalmaz, sıradakine geçer; araya yeni gelen giremez.
      const next = queue.shift();
      if (next) next();
      else if (--line.active === 0) this.lines.delete(key);
    }
  }
}
