import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';

import { ReservationMailService } from './mail.service';
import { mailInterval } from './reservation-mail';

/**
 * Misafirin rezervasyon e-postalarını gönderir, süresi dolan adresleri siler. Kasa uyarılarıyla aynı aralıkta çalışır
 * (`POS_TILL_WARN_INTERVAL_MINUTES`); kapalıysa sayfa da e-posta sormaz (`canMail`).
 */
@Injectable()
export class ReservationMailScheduler implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger('PosReservationMail');
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(private readonly mails: ReservationMailService) {}

  onApplicationBootstrap() {
    const minutes = mailInterval();
    if (!minutes) return;
    this.timer = setInterval(() => void this.tick(), minutes * 60_000);
    this.timer.unref();
  }

  onApplicationShutdown() {
    if (this.timer) clearInterval(this.timer);
  }

  async tick() {
    if (this.running) return;
    this.running = true;
    try {
      const n = await this.mails.run();
      if (n) this.logger.log(`${n} rezervasyon e-postası gitti.`);
    } catch (e) {
      this.logger.error(`Rezervasyon e-postaları denetimi çalışmadı: ${(e as Error).message}`);
    } finally {
      this.running = false;
    }
  }
}
