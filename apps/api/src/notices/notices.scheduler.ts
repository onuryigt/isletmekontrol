import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';

import { AnnouncementsService } from './announcements.service';
import { NOTICE_KIND_CODES } from './reminders';
import { RemindersService } from './reminders.service';

/**
 * Zamanlanmış bildirimler (42. aşama): vardiya hatırlatmaları, geç kalma ve
 * çıkış unutma bildirimleri, görev hatırlatmaları ve zamanı gelen duyurular.
 * `SCHEDULED_NOTICES_INTERVAL_MINUTES` verilmezse kapalıdır (testler için);
 * önerilen: 1. Her hatırlatma günlüğe tekil bir anahtarla yazıldığı için
 * sunucu yeniden başlasa ya da iki sunucu aynı anda çalışsa da bir kez gider.
 */
@Injectable()
export class NoticesScheduler implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger('ScheduledNotices');
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(
    private readonly reminders: RemindersService,
    private readonly announcements: AnnouncementsService,
  ) {}

  onApplicationBootstrap() {
    const minutes = Number(process.env.SCHEDULED_NOTICES_INTERVAL_MINUTES ?? 0);
    if (!Number.isFinite(minutes) || minutes <= 0) return;
    this.timer = setInterval(() => void this.tick(), minutes * 60_000);
    this.timer.unref();
    this.logger.log(`Zamanlanmış bildirimler her ${minutes} dakikada bir denetlenecek.`);
  }

  onApplicationShutdown() {
    if (this.timer) clearInterval(this.timer);
  }

  async tick(now = new Date()) {
    if (this.running) return;
    this.running = true;
    try {
      const sent = await this.announcements.sendDue(now);
      const r = await this.reminders.runDue(now);
      const total = NOTICE_KIND_CODES.reduce((s, k) => s + r[k], 0);
      if (sent || total) this.logger.log(`${sent} duyuru ve ${total} hatırlatma gönderildi.`);
    } catch (e) {
      this.logger.error(`Zamanlanmış bildirimler çalışmadı: ${(e as Error).message}`);
    } finally {
      this.running = false;
    }
  }
}
