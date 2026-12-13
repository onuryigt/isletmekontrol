import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';

import { WeeklySummaryService } from '../workforce/weekly-summary.service';

/** Haftalık özet bir saat penceresinde gider; daha sık denetlemeye gerek yok. */
const MIN_INTERVAL_MINUTES = 15;

/**
 * Haftalık kişisel özet bildirimi (53. aşama): pazartesi sabahı geçen
 * haftanın özeti. Zamanlanmış bildirimlerle aynı ayarla açılır
 * (`SCHEDULED_NOTICES_INTERVAL_MINUTES`; verilmezse kapalı), ama en sık
 * 15 dakikada bir denetler. Her gönderim `weekly_summary_sends` tablosuna
 * tekil anahtarla yazıldığı için iki sunucu aynı anda çalışsa da bir kez gider.
 */
@Injectable()
export class WeeklySummaryScheduler implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger('WeeklySummary');
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(private readonly summaries: WeeklySummaryService) {}

  onApplicationBootstrap() {
    const minutes = Number(process.env.SCHEDULED_NOTICES_INTERVAL_MINUTES ?? 0);
    if (!Number.isFinite(minutes) || minutes <= 0) return;
    const every = Math.max(minutes, MIN_INTERVAL_MINUTES);
    this.timer = setInterval(() => void this.tick(), every * 60_000);
    this.timer.unref();
  }

  onApplicationShutdown() {
    if (this.timer) clearInterval(this.timer);
  }

  async tick(now = new Date()) {
    if (this.running) return;
    this.running = true;
    try {
      const sent = await this.summaries.runDue(now);
      if (sent) this.logger.log(`${sent} haftalık özet bildirimi gönderildi.`);
    } catch (e) {
      this.logger.error(`Haftalık özet çalışmadı: ${(e as Error).message}`);
    } finally {
      this.running = false;
    }
  }
}
