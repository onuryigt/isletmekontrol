import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { PrismaService } from '../db/prisma.service';
import { AiRunsService } from './runs.service';

const EVERY_MS = 60_000;

/**
 * Yarıda kalan asistan yanıtlarını dakikada bir toplar. Yanıt istek anında
 * hazırlanmaya başlar; zamanlayıcı yalnız sunucu yeniden başlarken kalanlar
 * içindir. Zamanlanmış bildirimlerle aynı ayarla açılır
 * (`SCHEDULED_NOTICES_INTERVAL_MINUTES`; verilmezse kapalı).
 */
@Injectable()
export class AiRunsScheduler implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger('AiRuns');
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(
    private readonly db: PrismaService,
    private readonly runs: AiRunsService,
  ) {}

  onApplicationBootstrap() {
    if (!(Number(process.env.SCHEDULED_NOTICES_INTERVAL_MINUTES ?? 0) > 0)) return;
    this.timer = setInterval(() => void this.tick(), EVERY_MS);
    this.timer.unref();
  }

  onApplicationShutdown() {
    if (this.timer) clearInterval(this.timer);
  }

  async tick(now = new Date()) {
    if (this.running) return;
    this.running = true;
    try {
      const accounts = await this.db.run({}, (tx) => tx.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT ai_run_account_ids AS id FROM ai_run_account_ids()`));
      for (const { id } of accounts) {
        try {
          await this.runs.runAccount(id, now);
        } catch (e) {
          this.logger.error(`Asistan işleri toplanamadı (${id}): ${(e as Error).message}`);
        }
      }
    } catch (e) {
      this.logger.error(`Asistan zamanlayıcısı çalışmadı: ${(e as Error).message}`);
    } finally {
      this.running = false;
    }
  }
}
