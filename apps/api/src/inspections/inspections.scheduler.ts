import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';

import { InspectionsService } from './inspections.service';

/**
 * Zamanlanmış denetimler (44. aşama). Her çalışmada, kuralı bugüne düşen
 * zamanlamalar için o günün denetimi açılır (zamanlama + gün tekil; ikinci
 * denetim açılmaz) ve süresi geçen açık denetimler bir kez bildirilir.
 *
 * `INSPECTION_SCHEDULE_INTERVAL_MINUTES` verilmezse kapalıdır (testler için).
 * Önerilen: 15. Birden fazla sunucu varsa yalnızca birinde açılmalı.
 */
@Injectable()
export class InspectionsScheduler implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger('InspectionSchedule');
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(private readonly inspections: InspectionsService) {}

  onApplicationBootstrap() {
    const minutes = Number(process.env.INSPECTION_SCHEDULE_INTERVAL_MINUTES ?? 0);
    if (!Number.isFinite(minutes) || minutes <= 0) return;
    this.timer = setInterval(() => void this.tick(), minutes * 60_000);
    this.timer.unref();
    setTimeout(() => void this.tick(), 12_000).unref();
    this.logger.log(`Zamanlanmış denetimler her ${minutes} dakikada bir kontrol edilecek.`);
  }

  onApplicationShutdown() {
    if (this.timer) clearInterval(this.timer);
  }

  async tick() {
    if (this.running) return;
    this.running = true;
    try {
      const r = await this.inspections.generateDue();
      if (r.created || r.overdue) this.logger.log(`${r.created} denetim açıldı, ${r.overdue} geciken denetim bildirildi.`);
    } catch (e) {
      this.logger.error(`Zamanlanmış denetimler çalışmadı: ${(e as Error).message}`);
    } finally {
      this.running = false;
    }
  }
}
