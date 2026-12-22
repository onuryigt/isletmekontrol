import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';

import { ClosingsService } from './closings.service';
import { FinanceControlsService } from './controls/controls.service';
import { RecurringCostsService } from './recurring.service';
import { RequestKeysService } from './request-keys.service';

/**
 * Gider ve kasa zamanlayıcısı: sabit maliyetlerin beklenen ödemelerini
 * üretir, girilmeyen gün sonu kapanışlarını hatırlatır ve eski istek
 * anahtarlarını siler.
 * `FINANCE_JOBS_INTERVAL_MINUTES` verilmezse kapalıdır (testler için).
 * Önerilen: 15. Birden fazla sunucuda açık olsa da zarar vermez: beklenen
 * ödeme ve hatırlatma tekil kayıtlarla bir kez oluşur.
 */
@Injectable()
export class FinanceScheduler implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger('FinanceJobs');
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(
    private readonly recurring: RecurringCostsService,
    private readonly closings: ClosingsService,
    private readonly controls: FinanceControlsService,
    private readonly requestKeys: RequestKeysService,
  ) {}

  onApplicationBootstrap() {
    const minutes = Number(process.env.FINANCE_JOBS_INTERVAL_MINUTES ?? 0);
    if (!Number.isFinite(minutes) || minutes <= 0) return;
    this.timer = setInterval(() => void this.tick(), minutes * 60_000);
    this.timer.unref();
    this.logger.log(`Gider ve kasa işleri her ${minutes} dakikada bir çalışacak.`);
  }

  onApplicationShutdown() {
    if (this.timer) clearInterval(this.timer);
  }

  async tick() {
    if (this.running) return;
    this.running = true;
    try {
      const gen = await this.recurring.generateAll();
      if (gen.created) this.logger.log(`${gen.created} beklenen ödeme üretildi (${gen.accounts} hesap).`);
      const reminders = await this.closings.runReminders();
      if (reminders.length) this.logger.log(`${reminders.length} şube için gün sonu hatırlatması gönderildi.`);
      // u-muhasebe B13: vadesi gelen taksit ve ödeme sözü.
      const due = await this.controls.runDueReminders();
      if (due.length) this.logger.log(`${due.length} vade hatırlatması gönderildi.`);
      const keys = await this.requestKeys.purgeExpired();
      if (keys) this.logger.log(`${keys} eski istek anahtarı silindi.`);
    } catch (e) {
      this.logger.error(`Gider ve kasa işleri çalışmadı: ${(e as Error).message}`);
    } finally {
      this.running = false;
    }
  }
}
