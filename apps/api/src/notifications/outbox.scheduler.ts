import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';

import { NotificationsService } from './notifications.service';

/**
 * Sessiz saatlerde bekletilen bildirimleri gönderen zamanlayıcı.
 * `NOTIFICATION_OUTBOX_INTERVAL_MINUTES` verilmezse kapalıdır (testler
 * için). Önerilen: 5. Birden fazla sunucuda açık olsa da her bildirim bir
 * kez gider (satırlar alınırken silinir).
 */
@Injectable()
export class NotificationOutboxScheduler implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger('Notifications');
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(private readonly notifications: NotificationsService) {}

  onApplicationBootstrap() {
    const minutes = Number(process.env.NOTIFICATION_OUTBOX_INTERVAL_MINUTES ?? 0);
    if (!Number.isFinite(minutes) || minutes <= 0) return;
    this.timer = setInterval(() => void this.tick(), minutes * 60_000);
    this.timer.unref();
    this.logger.log(`Sessiz saatte bekleyen bildirimler her ${minutes} dakikada bir gönderilecek.`);
  }

  onApplicationShutdown() {
    if (this.timer) clearInterval(this.timer);
  }

  async tick() {
    if (this.running) return;
    this.running = true;
    try {
      const r = await this.notifications.releaseDue();
      if (r.delivered || r.dropped) this.logger.log(`${r.people} kişiye ${r.delivered} bekleyen bildirim gönderildi, ${r.dropped} atlandı.`);
    } catch (e) {
      this.logger.error(`Bekleyen bildirimler gönderilemedi: ${(e as Error).message}`);
    } finally {
      this.running = false;
    }
  }
}
