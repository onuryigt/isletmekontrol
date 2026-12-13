import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { PrismaService } from '../db/prisma.service';
import { API_LOG_RETENTION_DAYS } from './api-access.service';

/**
 * İstek kaydı ve kasa olay günlüğü satırları 90 gün tutulur; günlük sayaçlar
 * kalır. `API_LOG_PRUNE_HOURS` verilmezse kapalıdır (testler için). Önerilen: 24.
 */
@Injectable()
export class ApiAccessScheduler implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger('ApiAccess');
  private timer?: NodeJS.Timeout;

  constructor(private readonly db: PrismaService) {}

  onApplicationBootstrap() {
    const hours = Number(process.env.API_LOG_PRUNE_HOURS ?? 0);
    if (!Number.isFinite(hours) || hours <= 0) return;
    this.timer = setInterval(() => void this.prune(), hours * 3_600_000);
    this.timer.unref();
  }

  onApplicationShutdown() {
    if (this.timer) clearInterval(this.timer);
  }

  async prune(now = new Date()) {
    try {
      const before = new Date(now.getTime() - API_LOG_RETENTION_DAYS * 86_400_000);
      const rows = await this.db.run({}, (tx) => tx.$queryRaw<{ n: number }[]>(Prisma.sql`SELECT api_logs_prune(${before}::timestamp) AS n`));
      const n = Number(rows[0]?.n ?? 0);
      if (n) this.logger.log(`${n} eski istek ve olay kaydı silindi.`);
      return n;
    } catch (e) {
      this.logger.error(`Eski kayıtlar silinemedi: ${(e as Error).message}`);
      return 0;
    }
  }
}
