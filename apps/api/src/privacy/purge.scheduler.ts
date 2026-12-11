import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';

import { PrivacyService } from './privacy.service';

/**
 * Kapatılan hesapların kalıcı silinmesi. `ACCOUNT_PURGE_INTERVAL_MINUTES`
 * verilmezse kapalıdır (testler ve tek seferlik çalıştırmalar için).
 * Birden fazla sunucu çalışıyorsa yalnızca birinde açılmalı.
 */
@Injectable()
export class PurgeScheduler implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger('AccountPurge');
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(private readonly privacy: PrivacyService) {}

  onApplicationBootstrap() {
    const minutes = Number(process.env.ACCOUNT_PURGE_INTERVAL_MINUTES ?? 0);
    if (!Number.isFinite(minutes) || minutes <= 0) return;
    this.timer = setInterval(() => void this.tick(), minutes * 60_000);
    this.timer.unref();
    this.logger.log(`Kapatılan hesaplar her ${minutes} dakikada bir kontrol edilecek.`);
  }

  onApplicationShutdown() {
    if (this.timer) clearInterval(this.timer);
  }

  async tick() {
    if (this.running) return;
    this.running = true;
    try {
      await this.privacy.purgeDueAccounts();
    } catch (e) {
      this.logger.error(`Silme çalışmadı: ${(e as Error).message}`);
    } finally {
      this.running = false;
    }
  }
}
