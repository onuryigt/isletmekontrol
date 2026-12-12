import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';

import { ShiftRequestsService } from './shift-requests.service';

/**
 * Vardiya taleplerinin kendiliğinden kapanması (24. aşama): vardiyası başlayan
 * ya da süresinde yanıt almayan açık talepler kapanır, ilgililere bildirim
 * gider. `SHIFT_REQUEST_EXPIRY_INTERVAL_MINUTES` verilmezse kapalıdır
 * (testler için). Önerilen: 5. Birden fazla sunucu varsa yalnızca birinde
 * açılmalı; aynı talebin iki kez kapanmasını veritabanı koşulu da engeller.
 */
@Injectable()
export class ShiftRequestExpiryScheduler implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger('ShiftRequestExpiry');
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(private readonly requests: ShiftRequestsService) {}

  onApplicationBootstrap() {
    const minutes = Number(process.env.SHIFT_REQUEST_EXPIRY_INTERVAL_MINUTES ?? 0);
    if (!Number.isFinite(minutes) || minutes <= 0) return;
    this.timer = setInterval(() => void this.tick(), minutes * 60_000);
    this.timer.unref();
    this.logger.log(`Vardiya talepleri her ${minutes} dakikada bir süre kontrolünden geçecek.`);
  }

  onApplicationShutdown() {
    if (this.timer) clearInterval(this.timer);
  }

  async tick() {
    if (this.running) return;
    this.running = true;
    try {
      const closed = await this.requests.expireDue();
      if (closed) this.logger.log(`${closed} vardiya talebi kendiliğinden kapandı.`);
    } catch (e) {
      this.logger.error(`Vardiya talebi süre kontrolü çalışmadı: ${(e as Error).message}`);
    } finally {
      this.running = false;
    }
  }
}
