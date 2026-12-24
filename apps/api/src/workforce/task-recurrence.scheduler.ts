import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';

import { FixedShiftsService } from './fixed-shifts.service';
import { TaskRecurrencesService } from './task-recurrences.service';

/**
 * Tekrarlı görevlerin günlük üretimi (31. aşama). Her çalışmada, kurala
 * uyan ve bugünün görevi henüz açılmamış kurallar için görev açılır; aynı
 * gün için ikinci görev açılmaz (veritabanı tekil anahtarı). Gece yarısından
 * sonraki ilk çalışmada yeni günün görevleri gelir. Aynı çalışmada sabit
 * mesaisi olanların bu ve sonraki haftası da tamamlanır (haftada bir kez).
 *
 * `TASK_RECURRENCE_INTERVAL_MINUTES` verilmezse kapalıdır (testler için).
 * Önerilen: 15. Birden fazla sunucu varsa yalnızca birinde açılmalı.
 */
@Injectable()
export class TaskRecurrenceScheduler implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger('TaskRecurrence');
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(
    private readonly recurrences: TaskRecurrencesService,
    private readonly fixedShifts: FixedShiftsService,
  ) {}

  onApplicationBootstrap() {
    const minutes = Number(process.env.TASK_RECURRENCE_INTERVAL_MINUTES ?? 0);
    if (!Number.isFinite(minutes) || minutes <= 0) return;
    this.timer = setInterval(() => void this.tick(), minutes * 60_000);
    this.timer.unref();
    // Açılışta bir kez: sunucu gece kapalıysa bugünün görevleri beklemesin.
    setTimeout(() => void this.tick(), 10_000).unref();
    this.logger.log(`Tekrarlı görevler her ${minutes} dakikada bir kontrol edilecek.`);
  }

  onApplicationShutdown() {
    if (this.timer) clearInterval(this.timer);
  }

  async tick() {
    if (this.running) return;
    this.running = true;
    try {
      const created = await this.recurrences.generateDue();
      if (created) this.logger.log(`${created} tekrarlı görev açıldı.`);
    } catch (e) {
      this.logger.error(`Tekrarlı görev üretimi çalışmadı: ${(e as Error).message}`);
    }
    try {
      const made = await this.fixedShifts.generateDue();
      if (made.shifts || made.tasks) this.logger.log(`Sabit mesaiden ${made.shifts} vardiya, ${made.tasks} görev oluştu.`);
    } catch (e) {
      this.logger.error(`Sabit mesai üretimi çalışmadı: ${(e as Error).message}`);
    } finally {
      this.running = false;
    }
  }
}
