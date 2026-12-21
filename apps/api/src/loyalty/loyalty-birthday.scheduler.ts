import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';

import { LoyaltyBirthdayService } from './loyalty-birthday.service';

/**
 * k4-sadakat: sadakat üyelerine doğum günü kutlamasının otomatik gönderimi.
 *
 * `LOYALTY_BIRTHDAY_INTERVAL_MINUTES` verilmezse kapalıdır (testler için).
 * Önerilen: 30. Gönderim işletmenin yerel saatiyle 10:00–21:00 arasında yapılır;
 * birden fazla sunucu varsa da güvenlidir (üye başına yılda bir kayıt veritabanında tekil).
 */
@Injectable()
export class LoyaltyBirthdayScheduler implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger('LoyaltyBirthday');
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(private readonly birthday: LoyaltyBirthdayService) {}

  onApplicationBootstrap() {
    const minutes = Number(process.env.LOYALTY_BIRTHDAY_INTERVAL_MINUTES ?? 0);
    if (!Number.isFinite(minutes) || minutes <= 0) return;
    this.timer = setInterval(() => void this.tick(), minutes * 60_000);
    this.timer.unref();
    setTimeout(() => void this.tick(), 20_000).unref();
    this.logger.log(`Üye doğum günü kutlamaları her ${minutes} dakikada bir kontrol edilecek.`);
  }

  onApplicationShutdown() {
    if (this.timer) clearInterval(this.timer);
  }

  async tick(now = new Date()) {
    if (this.running) return 0;
    this.running = true;
    try {
      const n = await this.birthday.runAll(now);
      if (n) this.logger.log(`${n} üyeye doğum günü kutlaması gitti.`);
      return n;
    } catch (e) {
      this.logger.error(`Doğum günü kutlaması çalışmadı: ${(e as Error).message}`);
      return 0;
    } finally {
      this.running = false;
    }
  }
}
