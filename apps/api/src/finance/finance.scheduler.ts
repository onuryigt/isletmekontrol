import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';

import { ClosingsService } from './closings.service';
import { ExpenseBudgetsService } from './expense-budgets.service';
import { FinanceControlsService } from './controls/controls.service';
import { InvoiceBatchService } from './e-belge/invoice-batch.service';
import { RecurringCostsService } from './recurring.service';

/**
 * Gider ve kasa zamanlayıcısı: sabit maliyetlerin beklenen ödemelerini
 * üretir, girilmeyen gün sonu kapanışlarını ve yaklaşan vadeleri hatırlatır,
 * yarıda kalan toplu fatura okumasını tamamlar.
 * `FINANCE_JOBS_INTERVAL_MINUTES` verilmezse kapalıdır (testler için).
 * Önerilen: 15. Birden fazla sunucuda açık olsa da zarar vermez: beklenen
 * ödeme ve hatırlatma tekil kayıtlarla bir kez oluşur.
 */
@Injectable()
export class FinanceScheduler implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger('FinanceJobs');
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(
    private readonly recurring: RecurringCostsService,
    private readonly closings: ClosingsService,
    private readonly controls: FinanceControlsService,
    private readonly batches: InvoiceBatchService,
    private readonly budgets: ExpenseBudgetsService,
  ) {}

  onApplicationBootstrap() {
    const minutes = Number(process.env.FINANCE_JOBS_INTERVAL_MINUTES ?? 0);
    if (!Number.isFinite(minutes) || minutes <= 0) return;
    this.timer = setInterval(() => void this.tick(), minutes * 60_000);
    this.timer.unref();
    this.logger.log(`Gider ve kasa işleri her ${minutes} dakikada bir çalışacak.`);
  }

  onApplicationShutdown() {
    if (this.timer) clearInterval(this.timer);
  }

  async tick() {
    if (this.running) return;
    this.running = true;
    // Bir işteki hata ötekileri durdurmaz.
    const step = async (work: () => Promise<string | null>) => {
      try {
        const done = await work();
        if (done) this.logger.log(done);
      } catch (e) {
        this.logger.error(`Gider ve kasa işleri çalışmadı: ${(e as Error).message}`);
      }
    };
    try {
      await step(async () => {
        const gen = await this.recurring.generateAll();
        return gen.created ? `${gen.created} beklenen ödeme üretildi (${gen.accounts} hesap).` : null;
      });
      await step(async () => {
        const n = (await this.closings.runReminders()).length;
        return n ? `${n} şube için gün sonu hatırlatması gönderildi.` : null;
      });
      // u-muhasebe B13: vadesi gelen taksit, ödeme sözü ve alış faturası.
      await step(async () => {
        const n = (await this.controls.runDueReminders()).length;
        return n ? `${n} vade hatırlatması gönderildi.` : null;
      });
      await step(async () => {
        const n = (await this.budgets.runChecks()).length;
        return n ? `${n} şubeye gider bütçesi bildirimi gönderildi.` : null;
      });
      await step(async () => {
        const n = await this.batches.resumeUnfinished();
        return n ? `${n} yarım kalan fatura okuma partisi tamamlandı.` : null;
      });
    } finally {
      this.running = false;
    }
  }
}
