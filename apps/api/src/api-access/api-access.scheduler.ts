import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { PrismaService } from '../db/prisma.service';
import { API_LOG_RETENTION_DAYS } from './api-access.service';
import { WRITE_REQUEST_RETENTION_DAYS } from './catalog-write.service';
import { CHANNEL_REQUEST_RETENTION_DAYS } from '../pos/delivery/channel-requests';
import { WEBHOOK_RETENTION_DAYS } from './webhooks.service';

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
    this.timer = setInterval(() => void this.prune().then(() => this.pruneWebhooks()).then(() => this.pruneWriteRequests()).then(() => this.pruneChannelRequests()), hours * 3_600_000);
    this.timer.unref();
  }

  onApplicationShutdown() {
    if (this.timer) clearInterval(this.timer);
  }

  /** Dış sisteme giden olayların içeriği 30 gün tutulur; büyük birikim parça parça silinir. */
  pruneWebhooks(now = new Date()) {
    return this.pruneParts('Eski bildirim kayıtları', new Date(now.getTime() - WEBHOOK_RETENTION_DAYS * 86_400_000), (before) => Prisma.sql`SELECT webhook_deliveries_prune(${before}::timestamp) AS n`);
  }

  /** `Idempotency-Key` ile gelen yazma isteklerinin yanıtları 30 gün tutulur. */
  pruneWriteRequests(now = new Date()) {
    return this.pruneParts('Eski yazma istekleri', new Date(now.getTime() - WRITE_REQUEST_RETENTION_DAYS * 86_400_000), (before) => Prisma.sql`SELECT api_write_requests_prune(${before}::timestamp) AS n`);
  }

  /** Yemek platformuna giden isteklerin kaydı 30 gün tutulur. */
  pruneChannelRequests(now = new Date()) {
    return this.pruneParts('Eski platform istekleri', new Date(now.getTime() - CHANNEL_REQUEST_RETENTION_DAYS * 86_400_000), (before) => Prisma.sql`SELECT pos_channel_requests_prune(${before}::timestamp) AS n`);
  }

  private async pruneParts(what: string, before: Date, sql: (before: Date) => Prisma.Sql) {
    let total = 0;
    try {
      for (let n = -1; n !== 0; total += n) n = Number((await this.db.run({}, (tx) => tx.$queryRaw<{ n: number }[]>(sql(before))))[0]?.n ?? 0);
    } catch (e) {
      this.logger.error(`${what} silinemedi: ${(e as Error).message}`);
    }
    return total;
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
