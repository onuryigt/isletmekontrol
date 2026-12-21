import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';

import { BankService } from './bank.service';
import { ChequesService } from './cheques.service';
import { MoneyDocs } from './money-docs';
import { TaxCalendarService } from './tax-calendar.service';
import { TreasuryController } from './treasury.controller';
import { TreasuryService } from './treasury.service';

/**
 * Vergi takvimi hatırlatmaları. `FINANCE_JOBS_INTERVAL_MINUTES` verilmezse
 * kapalıdır (gider ve kasa işleriyle aynı ayar). Eşik işareti koşullu
 * yazıldığı için birden fazla sunucuda açık olsa da bildirim bir kez gider.
 */
@Injectable()
export class TreasuryScheduler implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger('TreasuryJobs');
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(private readonly taxes: TaxCalendarService) {}

  onApplicationBootstrap() {
    const minutes = Number(process.env.FINANCE_JOBS_INTERVAL_MINUTES ?? 0);
    if (!Number.isFinite(minutes) || minutes <= 0) return;
    this.timer = setInterval(() => void this.tick(), minutes * 60_000);
    this.timer.unref();
  }

  onApplicationShutdown() {
    if (this.timer) clearInterval(this.timer);
  }

  async tick() {
    if (this.running) return;
    this.running = true;
    try {
      const sent = await this.taxes.runReminders();
      if (sent) this.logger.log(`${sent} vergi takvimi hatırlatması gönderildi.`);
    } catch (e) {
      this.logger.error(`Vergi takvimi işleri çalışmadı: ${(e as Error).message}`);
    } finally {
      this.running = false;
    }
  }
}

/** Banka, çek/senet, hazine, vergi takvimi: app.module.ts bunları tek satırla ekler. */
export const TREASURY_CONTROLLERS = [TreasuryController];
export const TREASURY_PROVIDERS = [MoneyDocs, ChequesService, BankService, TaxCalendarService, TreasuryService, TreasuryScheduler];
