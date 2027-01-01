import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';

import { DatabaseBusy, isBusy, poolSize, Turns, withPoolSize } from './pool';
import { currentDbContext, currentRequestMeta, DbContext, dbContextStorage, relayMarkStorage, requestMetaStorage } from './request-context';
import { noteWrite } from './write-mark';
import { applyTenantFilter } from './tenant-filter';
import { readLetterCase } from './tr-search';
import { isWide, wideRead } from './wide-read';

function buildClient(url?: string) {
  const base = new PrismaClient(url ? { datasourceUrl: withPoolSize(url) } : undefined);
  const extended = base.$extends({
    name: 'tenant-filter',
    query: {
      $allModels: {
        async $allOperations({ model, operation, args, query }) {
          const scope = (a: unknown) => applyTenantFilter(model, operation, a as any, currentDbContext()) as any;
          const scoped = scope(args);
          if (operation === 'findMany' && isWide(model, scoped)) return wideRead(scoped, (a) => query(a as any) as Promise<any>, scope) as any;
          return query(scoped);
        },
      },
    },
  });
  return { base, extended };
}

/** Süresi en az bu kadar uzatılan toplu işler, bağlantının eski sorgu planlarıyla başlamaz. */
const FRESH_PLANS_MS = 15_000;

type Extended = ReturnType<typeof buildClient>['extended'];
/** Bir `run` çağrısının içinde kullanılan işlem istemcisi. */
export type Tx = Omit<Extended, '$connect' | '$disconnect' | '$on' | '$transaction' | '$extends'>;

/**
 * Veritabanına tek giriş noktası.
 *
 * Her iş `run(ctx, tx => ...)` içinde yapılır: işlem açılır, oturumdaki
 * hesap ve kullanıcı PostgreSQL'e bildirilir (satır düzeyi güvenlik bunları
 * okur) ve sorgulara otomatik hesap filtresi eklenir.
 */
@Injectable()
export class PrismaService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PrismaService.name);
  /** Sunucu kapanıyor: yeni arka plan işi alınmaz. */
  closing = false;
  private readonly pending = new Set<Promise<unknown>>();
  private readonly base: PrismaClient;
  private readonly client: Extended;
  private readonly turns = new Turns(poolSize(process.env.APP_DATABASE_URL));

  constructor() {
    const { base, extended } = buildClient(process.env.APP_DATABASE_URL);
    this.base = base;
    this.client = extended;
  }

  async onModuleInit() {
    await this.base.$connect();
    await this.assertRowLevelSecurityEnforced();
    await readLetterCase(this.base);
  }

  /** Keep detached work alive while Nest shuts down. Does not delay an HTTP response. */
  trackBackground<T>(work: Promise<T>): Promise<T> {
    this.pending.add(work);
    const done = () => { this.pending.delete(work); };
    void work.then(done, done);
    return work;
  }

  /**
   * İşlem sonrası arka plan işlerinin bitmesini bekler; iş yeni iş doğurursa onu da.
   * Süre dolduğunda bitmemiş iş sayısını döndürür (0: hepsi bitti).
   */
  async settleBackground(timeoutMs = 8000): Promise<number> {
    const deadline = Date.now() + timeoutMs;
    while (this.pending.size && Date.now() < deadline) {
      let timer: NodeJS.Timeout | undefined;
      try {
        await Promise.race([
          Promise.allSettled([...this.pending]),
          new Promise<void>(resolve => { timer = setTimeout(resolve, Math.max(1, deadline - Date.now())); }),
        ]);
      } finally {
        if (timer) clearTimeout(timer);
      }
    }
    return this.pending.size;
  }

  async onModuleDestroy() {
    this.closing = true;
    // Do not disconnect underneath a post-commit drawer/print job. A job may
    // finish a nested transaction that schedules more work during shutdown.
    const left = await this.settleBackground();
    if (left) this.logger.warn('Kapanışta tamamlanamayan işlem sonrası görev sayısı ' + left);
    await this.base.$disconnect();
  }

  /**
   * Uygulamanın bağlandığı rol satır düzeyi güvenliği atlayabiliyorsa
   * (süper kullanıcı veya BYPASSRLS) açılmayı reddeder. Böyle bir rolle
   * hesaplar arası ayrım yalnızca uygulama koduna kalırdı.
   */
  async assertRowLevelSecurityEnforced() {
    const rows = await this.base.$queryRaw<{ rolsuper: boolean; rolbypassrls: boolean }[]>(
      Prisma.sql`SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`,
    );
    const role = rows[0];
    if (role && (role.rolsuper || role.rolbypassrls)) {
      if (process.env.ALLOW_RLS_BYPASS_ROLE === 'true') {
        this.logger.warn('Veritabanı rolü satır düzeyi güvenliği atlıyor (izin verildi).');
        return;
      }
      throw new Error(
        'APP_DATABASE_URL süper kullanıcı veya BYPASSRLS yetkili bir rolle bağlanıyor. ' +
          'Uygulama kısıtlı bir rolle çalışmalı (bkz. scripts/apply-app-role.js).',
      );
    }
  }

  /** Sağlık kontrolü: veritabanı sorguya cevap veriyor mu (hesap bağlamı gerekmez). */
  async ping(): Promise<void> {
    await this.base.$queryRaw`SELECT 1`;
  }

  /**
   * `timeoutMs`: uzun işler (ör. binlerce satışlık içe aktarma) için işlem
   * süresi. Varsayılan Prisma'nınki (5 sn).
   *
   * `snapshot`: birkaç sorgudan oluşan salt okunur raporlar için. Bütün
   * sorgular verinin aynı anını görür; araya kaydedilen satış rapora girmez.
   *
   * Kilit en çok 5 sn, süresi uzatılmış işlemde 8 sn beklenir: işin kendisi uzun
   * sürebilir ama kilit bekleyen bağlantıyı tutmamalı. Zamanında olmayan iş hiçbir
   * şey yazmadan `DatabaseBusy` verir.
   */
  async run<T>(ctx: DbContext, fn: (tx: Tx) => Promise<T>, opts: { timeoutMs?: number; snapshot?: boolean } = {}): Promise<T> {
    const afterCommit: (() => unknown)[] = [];
    const frozen: DbContext = { userId: ctx.userId, accountId: ctx.accountId, afterCommit };
    const start = () => dbContextStorage.run(frozen, () =>
      this.client.$transaction(async (tx) => {
        // Salt okunur görüntüleme isteği: ilk komut olarak işlemi salt okunur yap.
        if (currentRequestMeta().readOnly) await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');
        // Oturum saat dilimi UTC: sütunlar `timestamp without time zone` ve Prisma
        // onlara UTC yazar. SQL'deki now()/CURRENT_TIMESTAMP de UTC'ye çevrilsin;
        // sunucunun varsayılan dilimi (ör. Europe/Istanbul) zamanı kaydırmasın.
        // Yerel merkez: aktarılan işlem uygulanıyorsa olay tetikleyicisi taşıyan ana kasayı yazar.
        const relay = relayMarkStorage.getStore();
        await tx.$executeRaw`SELECT set_config('app.account_id', ${frozen.accountId ?? ''}, true), set_config('app.user_id', ${frozen.userId ?? ''}, true), set_config('TimeZone', 'UTC', true), set_config('lock_timeout', ${String(Math.min(opts.timeoutMs ?? 5000, 8000))}, true), set_config('app.relay_op_id', ${relay?.clientOpId.toLowerCase() ?? ''}, true), set_config('app.relay_terminal_id', ${relay?.relayTerminalId ?? ''}, true)`;
        // Bağlantı, tablo küçükken seçtiği planı hatırlar; binlerce satırlık yazımda yabancı anahtar
        // denetimi her satır için büyümüş tabloyu baştan tarar (50.000 satır: 16 sn, 17.000 üründe 50 sn).
        if ((opts.timeoutMs ?? 0) >= FRESH_PLANS_MS) await tx.$executeRawUnsafe('DISCARD PLANS');
        return fn(tx as Tx);
      }, {
        maxWait: 5_000,
        ...(opts.timeoutMs ? { timeout: opts.timeoutMs } : {}),
        ...(opts.snapshot ? { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead } : {}),
      }),
    );
    // İşlem içinden açılan işlem sıra beklemez: dıştaki yerini tutarken kendini beklerdi.
    const meta = requestMetaStorage.getStore();
    if (meta) meta.queued ??= { since: Date.now(), ms: 0 };
    const scope = { accountId: ctx.accountId, userId: ctx.userId, branchId: ctx.branchId ?? meta?.branchId };
    const result = await (currentDbContext()?.afterCommit ? this.turns.nested(start) : this.turns.run(scope, start, meta?.queued)).catch((e) => {
      throw isBusy(e) ? new DatabaseBusy(e) : e;
    });
    noteWrite(ctx.accountId);
    // İşlem kaydedildi: bekleyen işler isteği bekletmeden, ayrı çalışır. İstemci bunları
    // beklemez ve yeniden denemez; bu yüzden isteğin kalan sıra payı değil kendi payları vardır.
    for (const job of afterCommit) {
      const work = Promise.resolve()
        .then(() => (meta ? requestMetaStorage.run({ ...meta, queued: undefined }, job) : job()))
        .catch((e) => this.logger.error(`İşlem sonrası iş çalışmadı: ${(e as Error).message}`));
      this.trackBackground(work);
    }
    return result;
  }
}
