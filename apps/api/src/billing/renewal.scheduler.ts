import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';

import { BillingService } from './billing.service';

/**
 * Yenileme zamanlayıcısı. `BILLING_RENEWAL_INTERVAL_MINUTES` verilmezse
 * kapalıdır (testler ve tek seferlik çalıştırmalar için). Birden fazla
 * sunucu çalışıyorsa yalnızca birinde açılmalı; aynı hesabın iki kez
 * çekilmesini hesap satırı kilidi ve "son deneme" zamanı da engeller.
 */
@Injectable()
export class RenewalScheduler implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger('BillingRenewal');
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(private readonly billing: BillingService) {}

  onApplicationBootstrap() {
    const minutes = Number(process.env.BILLING_RENEWAL_INTERVAL_MINUTES ?? 0);
    if (!Number.isFinite(minutes) || minutes <= 0) return;
    this.timer = setInterval(() => void this.tick(), minutes * 60_000);
    this.timer.unref();
    this.logger.log(`Abonelik yenileme her ${minutes} dakikada bir çalışacak.`);
  }

  onApplicationShutdown() {
    if (this.timer) clearInterval(this.timer);
  }

  async tick() {
    if (this.running) return;
    this.running = true;
    try {
      // Önce sonuçsuz çekimler: kapananlar aynı turda yenilemeyi serbest bırakır.
      const settled = Object.values(await this.billing.reconcileStuckPayments()).filter((r) => r === 'SUCCEEDED' || r === 'FAILED').length;
      if (settled) this.logger.log(`${settled} bekleyen ödeme sağlayıcı sonucuyla kapatıldı.`);
      const results = await this.billing.runDueRenewals();
      const n = Object.keys(results).length;
      if (n) this.logger.log(`${n} hesap için yenileme denendi.`);
    } catch (e) {
      this.logger.error(`Yenileme çalışmadı: ${(e as Error).message}`);
    } finally {
      this.running = false;
    }
  }
}
