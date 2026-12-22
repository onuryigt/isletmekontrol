import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { PrismaService } from '../../db/prisma.service';

/**
 * Yeni sürüm açılana dek çalışan eski sürüm, kapattığı gün için gün satırı yazmaz.
 * O günler veritabanı kuralında zaten kapalı sayılır; satırları burada tamamlanır.
 * İşlev yinelenebilir: her açılışta ve her sunucuda çalışması zararsızdır.
 */
@Injectable()
export class DrawerDayBackfill implements OnApplicationBootstrap {
  private readonly logger = new Logger('PosDrawerDays');

  constructor(private readonly db: PrismaService) {}

  async onApplicationBootstrap() {
    try {
      const n = await this.run();
      if (n) this.logger.log(`${n} kapanmış iş gününün satırı tamamlandı.`);
    } catch (e) {
      // Açılışı durdurmaz: kapanmış gün, satırı olmadan da kapalıdır.
      this.logger.error(`Kapanmış iş günleri tamamlanamadı: ${(e as Error).message}`);
    }
  }

  async run() {
    const [row] = await this.db.run({}, tx => tx.$queryRaw<{ n: number }[]>(Prisma.sql`SELECT pos_drawer_days_backfill() AS n`));
    return row.n;
  }
}
