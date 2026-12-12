import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';

import { PosSyncService } from './pos-sync.service';

/**
 * Kasa bağlantı merkezi zamanlayıcısı: zamanı gelen kasa bağlantılarından
 * satış çeker, tazelik ve Z mutabakatı uyarılarını gönderir.
 * `POS_HUB_INTERVAL_MINUTES` verilmezse kapalıdır (testler için). Önerilen: 5.
 * Birden fazla sunucu varsa yalnızca birinde açılmalı.
 */
@Injectable()
export class PosHubScheduler implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger('PosHub');
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(private readonly sync: PosSyncService) {}

  onApplicationBootstrap() {
    const minutes = Number(process.env.POS_HUB_INTERVAL_MINUTES ?? 0);
    if (!Number.isFinite(minutes) || minutes <= 0) return;
    this.timer = setInterval(() => void this.tick(), minutes * 60_000);
    this.timer.unref();
    this.logger.log(`Kasa bağlantı merkezi her ${minutes} dakikada bir çalışacak.`);
  }

  onApplicationShutdown() {
    if (this.timer) clearInterval(this.timer);
  }

  async tick() {
    if (this.running) return;
    this.running = true;
    try {
      const r = await this.sync.runDue();
      const failed = r.synced.filter((s) => s.status === 'FAILED').length;
      if (r.synced.length || r.stale || r.zMismatches) {
        this.logger.log(`${r.synced.length} kasa bağlantısı çalıştı (${failed} hatalı), ${r.stale} gecikme, ${r.zMismatches} Z farkı uyarısı.`);
      }
    } catch (e) {
      this.logger.error(`Kasa bağlantı merkezi çalışmadı: ${(e as Error).message}`);
    } finally {
      this.running = false;
    }
  }
}
