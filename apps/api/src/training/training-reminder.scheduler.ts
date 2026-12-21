import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';

import { TrainingSessionService } from './training-sessions.service';

/**
 * Eğitim oturumu hatırlatması (üstünlük turu, u-personel): 24 saat içinde
 * başlayacak oturumun davetlilerine bir kez "yarın eğitim" bildirimi.
 *
 * `TRAINING_REMINDER_INTERVAL_MINUTES` verilmezse kapalıdır (testler için).
 * Önerilen: 15. Birden fazla sunucu varsa da güvenlidir (damga koşullu atılır).
 */
@Injectable()
export class TrainingReminderScheduler implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger('TrainingReminder');
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(private readonly sessions: TrainingSessionService) {}

  onApplicationBootstrap() {
    const minutes = Number(process.env.TRAINING_REMINDER_INTERVAL_MINUTES ?? 0);
    if (!Number.isFinite(minutes) || minutes <= 0) return;
    this.timer = setInterval(() => void this.tick(), minutes * 60_000);
    this.timer.unref();
    setTimeout(() => void this.tick(), 15_000).unref();
    this.logger.log(`Eğitim hatırlatmaları her ${minutes} dakikada bir kontrol edilecek.`);
  }

  onApplicationShutdown() {
    if (this.timer) clearInterval(this.timer);
  }

  async tick() {
    if (this.running) return;
    this.running = true;
    try {
      const r = await this.sessions.sendReminders();
      if (r.sessions) this.logger.log(`${r.sessions} oturum için ${r.people} kişiye hatırlatma gitti.`);
    } catch (e) {
      this.logger.error(`Eğitim hatırlatması çalışmadı: ${(e as Error).message}`);
    } finally {
      this.running = false;
    }
  }
}
