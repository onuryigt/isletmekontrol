import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';

import { CurrencyRatesService } from './currency-rates.service';

/** Kendiliğinden güncellenen kurları yarım saatte bir Merkez Bankası listesiyle karşılaştırır. Testlerde kapalıdır. */
@Injectable()
export class CurrencyRatesScheduler implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private running = false;
  constructor(private readonly rates: CurrencyRatesService) {}

  onModuleInit() {
    if (process.env.NODE_ENV === 'test') return;
    this.timer = setInterval(() => void this.tick(), 30 * 60_000);
    this.timer.unref();
  }
  onModuleDestroy() { clearInterval(this.timer); }

  private async tick() {
    if (this.running) return;
    this.running = true;
    try {
      await this.rates.refreshDue();
    } catch {
      Logger.error('Kasa döviz kurları yeniden denenecek.');
    } finally { this.running = false; }
  }
}
