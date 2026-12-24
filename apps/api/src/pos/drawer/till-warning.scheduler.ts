import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';

import { OpenTicketNoticeService } from './open-ticket-notice.service';
import { TillCashService } from './till-cash.service';
import { TillWarningService } from './till-warning.service';

/**
 * İş günü bittiği halde açık kalan kasayı ve adisyonu, kasada biriken nakdi yöneticiye bir kez bildirir.
 * `POS_TILL_WARN_INTERVAL_MINUTES` verilmezse kapalıdır (testler için); kapalıyken
 * de uyarı satış ekranında, panelde ve ana sayfada görünür. Önerilen: 5.
 */
@Injectable()
export class TillWarningScheduler implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger('PosTillWarning');
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(private readonly warnings: TillWarningService, private readonly cash: TillCashService, private readonly tickets: OpenTicketNoticeService) {}

  onApplicationBootstrap() {
    const minutes = Number(process.env.POS_TILL_WARN_INTERVAL_MINUTES ?? 0);
    if (!Number.isFinite(minutes) || minutes <= 0) return;
    this.timer = setInterval(() => void this.tick(), minutes * 60_000);
    this.timer.unref();
    this.logger.log(`Açık kalan kasalar her ${minutes} dakikada bir denetlenecek.`);
  }

  onApplicationShutdown() {
    if (this.timer) clearInterval(this.timer);
  }

  async tick() {
    if (this.running) return;
    this.running = true;
    try {
      const n = await this.warnings.run();
      if (n) this.logger.log(`${n} açık kasa için bildirim gitti.`);
    } catch (e) {
      this.logger.error(`Açık kasa denetimi çalışmadı: ${(e as Error).message}`);
    }
    try {
      const n = await this.tickets.run();
      if (n) this.logger.log(`${n} açık adisyon bildirildi.`);
    } catch (e) {
      this.logger.error(`Açık adisyon denetimi çalışmadı: ${(e as Error).message}`);
    }
    try {
      const n = await this.cash.run();
      if (n) this.logger.log(`${n} kasa için nakit sınırı bildirimi gitti.`);
    } catch (e) {
      this.logger.error(`Kasadaki nakit denetimi çalışmadı: ${(e as Error).message}`);
    } finally {
      this.running = false;
    }
  }
}
