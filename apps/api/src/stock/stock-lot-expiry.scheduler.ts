/**
 * Son kullanma engeli zamanlayıcısı: partinin son kullanma tarihi şubenin
 * saat dilimindeki gün dönümünde geçince satış ekranı parti engeli
 * kendiliğinden konur (giriş, satış ya da karantina olmasa da). Son günlerde
 * tarihi dolan partisi olan hesaplar SECURITY DEFINER fonksiyonla bulunur;
 * eşitleme her hesabın kendi bağlamında (RLS altında) çalışır ve idempotenttir.
 * `LOT_EXPIRY_SYNC_INTERVAL_MINUTES` verilmezse kapalıdır (testler için);
 * önerilen 30. Birden fazla sunucuda yalnız birinde açılmalı.
 */
import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown, Optional } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { PrismaService } from '../db/prisma.service';
import { isModuleEnabled } from '../modules/module-state';
import { PosEventsService } from '../pos/events.service';
import { syncLotBlocks } from './stock-lot-blocks';

@Injectable()
export class LotExpiryScheduler implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger('LotExpiry');
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(
    private readonly db: PrismaService,
    @Optional() private readonly events?: PosEventsService,
  ) {}

  onApplicationBootstrap() {
    const minutes = Number(process.env.LOT_EXPIRY_SYNC_INTERVAL_MINUTES ?? 0);
    if (!Number.isFinite(minutes) || minutes <= 0) return;
    this.timer = setInterval(() => void this.tick(), minutes * 60_000);
    this.timer.unref();
    this.logger.log(`Son kullanma engeli her ${minutes} dakikada bir eşitlenecek.`);
  }

  onApplicationShutdown() {
    if (this.timer) clearInterval(this.timer);
  }

  async tick() {
    if (this.running) return;
    this.running = true;
    try {
      const n = await this.runAll();
      if (n) this.logger.log(`${n} şubede son kullanma engeli değişti.`);
    } catch (e) {
      this.logger.error(`Son kullanma eşitlemesi çalışmadı: ${(e as Error).message}`);
    } finally {
      this.running = false;
    }
  }

  /** Bütün aday hesaplar; değişen şube sayısını döner. */
  async runAll(): Promise<number> {
    const rows = await this.db.run({}, (tx) => tx.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT stock_lot_expiry_account_ids AS id FROM stock_lot_expiry_account_ids()`));
    let changed = 0;
    for (const { id } of rows) {
      try {
        changed += (await this.syncAccount(id)).length;
      } catch (e) {
        this.logger.error(`Son kullanma eşitlemesi hatası (${id}): ${(e as Error).message}`);
      }
    }
    return changed;
  }

  /** Bir hesabın bütün işletmelerinde parti engelini eşitler; değişen şubeleri döner. */
  async syncAccount(accountId: string): Promise<string[]> {
    const changed = await this.db.run({ accountId }, async (tx) => {
      if (!(await isModuleEnabled(tx, 'STOCK'))) return [];
      const businesses = await tx.business.findMany({ where: { archivedAt: null }, select: { id: true } });
      if (!businesses.length) return [];
      return (await syncLotBlocks(tx, accountId, { businessIds: businesses.map((b) => b.id) })).changedBranchIds;
    });
    if (changed.length) this.events?.publish(changed, { type: 'menu' });
    return changed;
  }
}
