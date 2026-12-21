import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';

import { PosStockOutAdminService } from './stock-out-admin.service';

/**
 * M20: zamanı gelen tükendi işaretlerini kaldırır ve şubenin kasalarına
 * `menu` olayı gönderir. `POS_STOCK_OUT_REOPEN_INTERVAL_MINUTES` verilmezse
 * kapalıdır (testler için); kapalıyken de işaret satış paketi ve panel
 * okunurken kalkar, yalnız kasalar bir sonraki yenilemede görür. Önerilen: 1.
 * Birden çok sunucuda aynı işaretin iki kez kaldırılmasını silme koşulu engeller.
 */
@Injectable()
export class PosStockOutReopenScheduler implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger('PosStockOutReopen');
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(private readonly stockOuts: PosStockOutAdminService) {}

  onApplicationBootstrap() {
    const minutes = Number(process.env.POS_STOCK_OUT_REOPEN_INTERVAL_MINUTES ?? 0);
    if (!Number.isFinite(minutes) || minutes <= 0) return;
    this.timer = setInterval(() => void this.tick(), minutes * 60_000);
    this.timer.unref();
    this.logger.log(`Zamanlı tükendi açılışı her ${minutes} dakikada bir denetlenecek.`);
  }

  onApplicationShutdown() {
    if (this.timer) clearInterval(this.timer);
  }

  async tick() {
    if (this.running) return;
    this.running = true;
    try {
      const n = await this.stockOuts.reopenDue();
      if (n) this.logger.log(`${n} şubede zamanı gelen tükendi işaretleri kalktı.`);
    } catch (e) {
      this.logger.error(`Zamanlı tükendi açılışı çalışmadı: ${(e as Error).message}`);
    } finally {
      this.running = false;
    }
  }
}
