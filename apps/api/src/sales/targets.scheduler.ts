import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';

import { SalesBudgetsService } from './budgets.service';
import { SalesTargetsService } from './targets.service';

/**
 * Ciro hedefi kontrolü zamanlayıcısı: dünün sonucu ve gün içi uyarılar
 * (hedefin gerisinde, satış yok). `SALES_TARGET_CHECK_INTERVAL_MINUTES`
 * verilmezse kapalıdır (testler için). Önerilen: 15. Birden fazla sunucu
 * varsa yalnızca birinde açılmalı; aynı gün için ikinci bildirimi sonuç
 * tablosundaki tekil kayıt da engeller.
 */
@Injectable()
export class SalesTargetScheduler implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger('SalesTargets');
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(
    private readonly targets: SalesTargetsService,
    private readonly budgets: SalesBudgetsService,
  ) {}

  onApplicationBootstrap() {
    const minutes = Number(process.env.SALES_TARGET_CHECK_INTERVAL_MINUTES ?? 0);
    if (!Number.isFinite(minutes) || minutes <= 0) return;
    this.timer = setInterval(() => void this.tick(), minutes * 60_000);
    this.timer.unref();
    this.logger.log(`Ciro hedefi kontrolü her ${minutes} dakikada bir çalışacak.`);
  }

  onApplicationShutdown() {
    if (this.timer) clearInterval(this.timer);
  }

  async tick() {
    if (this.running) return;
    this.running = true;
    try {
      const results = await this.targets.runDueChecks();
      const missed = results.filter((r) => r.status === 'MISSED').length;
      if (results.length) this.logger.log(`${results.length} şube-gün kontrol edildi, ${missed} hedef altında.`);
      const alerts = await this.targets.runIntradayChecks();
      if (alerts.length) this.logger.log(`${alerts.length} gün içi uyarı gönderildi.`);
      // u-rapor-isletme: aylık bütçe sapma uyarısı (şube-ay başına bir kez).
      const budget = await this.budgets.runBudgetChecks();
      if (budget.length) this.logger.log(`${budget.length} şubeye bütçe sapma uyarısı gönderildi.`);
    } catch (e) {
      this.logger.error(`Hedef kontrolü çalışmadı: ${(e as Error).message}`);
    } finally {
      this.running = false;
    }
  }
}
