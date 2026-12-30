import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';

import { ReservationMailService } from './mail.service';

/**
 * Misafirin rezervasyon e-postalarını gönderir, süresi dolan adresleri siler. Canlıda dakikada bir çalışır;
 * `POS_RESERVATION_MAIL_INTERVAL_MINUTES` ile değişir (0: kapalı). Testte ve geliştirmede kendiliğinden çalışmaz.
 */
@Injectable()
export class ReservationMailScheduler implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger('PosReservationMail');
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(private readonly mails: ReservationMailService) {}

  onApplicationBootstrap() {
    const minutes = Number(process.env.POS_RESERVATION_MAIL_INTERVAL_MINUTES ?? (process.env.NODE_ENV === 'production' ? 1 : 0));
    if (!Number.isFinite(minutes) || minutes <= 0) return;
    this.timer = setInterval(() => void this.tick(), minutes * 60_000);
    this.timer.unref();
    this.logger.log(`Rezervasyon e-postaları her ${minutes} dakikada bir denetlenecek.`);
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
