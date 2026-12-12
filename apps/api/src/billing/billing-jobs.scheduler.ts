import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';

import { BillingNoticeService } from './billing-notice.service';

/**
 * Abonelik e-postaları ve fatura tekrar denemeleri zamanlayıcısı.
 * `BILLING_JOBS_INTERVAL_MINUTES` verilmezse kapalıdır (testler için).
 * Önerilen: 15. Birden fazla sunucuda açık olsa da aynı e-posta iki kez
 * gitmez (satır işaretlenerek alınır), ama tek sunucuda açmak yeterli.
 */
@Injectable()
export class BillingJobsScheduler implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger('BillingJobs');
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(private readonly notices: BillingNoticeService) {}

  onApplicationBootstrap() {
    const minutes = Number(process.env.BILLING_JOBS_INTERVAL_MINUTES ?? 0);
    if (!Number.isFinite(minutes) || minutes <= 0) return;
    this.timer = setInterval(() => void this.tick(), minutes * 60_000);
    this.timer.unref();
    this.logger.log(`Abonelik e-postaları ve fatura denemeleri her ${minutes} dakikada bir çalışacak.`);
  }

  onApplicationShutdown() {
    if (this.timer) clearInterval(this.timer);
  }

  async tick() {
    if (this.running) return;
    this.running = true;
    try {
      const r = await this.notices.runAll();
      if (r.sent || r.invoices || r.failed) {
        this.logger.log(`Abonelik işleri: ${r.sent} e-posta gönderildi, ${r.invoices} fatura kesildi, ${r.failed} e-posta tekrar denenecek.`);
      }
    } catch (e) {
      this.logger.error(`Abonelik işleri çalışmadı: ${(e as Error).message}`);
    } finally {
      this.running = false;
    }
  }
}
