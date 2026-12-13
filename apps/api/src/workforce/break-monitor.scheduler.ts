import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';

import { BreakPolicyService } from './break-policy.service';

/**
 * Mola denetimi (41. aşama): süren molalarda günlük mola hakkı aşıldıysa ya
 * da mola unutulduysa çalışana ve yöneticiye bildirim gider.
 * `BREAK_MONITOR_INTERVAL_MINUTES` verilmezse kapalıdır (testler için);
 * önerilen: 5. Mola bitince aşım ayrıca hemen denetlenir, bu yüzden
 * zamanlayıcı kapalıyken de aşım bildirimi mola sonunda gider.
 */
@Injectable()
export class BreakMonitorScheduler implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger('BreakMonitor');
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(private readonly policy: BreakPolicyService) {}

  onApplicationBootstrap() {
    const minutes = Number(process.env.BREAK_MONITOR_INTERVAL_MINUTES ?? 0);
    if (!Number.isFinite(minutes) || minutes <= 0) return;
    this.timer = setInterval(() => void this.tick(), minutes * 60_000);
    this.timer.unref();
    this.logger.log(`Açık molalar her ${minutes} dakikada bir denetlenecek.`);
  }

  onApplicationShutdown() {
    if (this.timer) clearInterval(this.timer);
  }

  async tick() {
    if (this.running) return;
    this.running = true;
    try {
      const sent = await this.policy.monitorDue();
      if (sent) this.logger.log(`${sent} mola bildirimi gönderildi.`);
    } catch (e) {
      this.logger.error(`Mola denetimi çalışmadı: ${(e as Error).message}`);
    } finally {
      this.running = false;
    }
  }
}
