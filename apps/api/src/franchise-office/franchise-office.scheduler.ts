import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { AccessService } from '../access/access.service';
import { PrismaService } from '../db/prisma.service';
import { monthBounds } from './franchise-fees';
import { FranchiseOfficeService } from './franchise-office.service';

const MIN_INTERVAL_MINUTES = 5;

/**
 * Dönem sonu ücret faturası taslakları. Zamanlanmış bildirimlerle aynı ayarla
 * açılır (`SCHEDULED_NOTICES_INTERVAL_MINUTES`; verilmezse kapalı). Ücret
 * kalemi olan her hesapta, bir önceki ay için o ayın hiç faturası yoksa hesap
 * sahibinin yetkisiyle taslaklar hazırlanır (kaynak "AUTO"). Kesme her zaman
 * elle yapılır; zamanlayıcı cariye yazmaz.
 */
@Injectable()
export class FranchiseOfficeScheduler implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger('FranchiseOffice');
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(
    private readonly db: PrismaService,
    private readonly accessService: AccessService,
    private readonly svc: FranchiseOfficeService,
  ) {}

  onApplicationBootstrap() {
    const minutes = Number(process.env.SCHEDULED_NOTICES_INTERVAL_MINUTES ?? 0);
    if (!Number.isFinite(minutes) || minutes <= 0) return;
    this.timer = setInterval(() => void this.tick(), Math.max(minutes, MIN_INTERVAL_MINUTES) * 60_000);
    this.timer.unref();
  }

  onApplicationShutdown() {
    if (this.timer) clearInterval(this.timer);
  }

  /** Dönen: taslak hazırlanan hesap sayısı. */
  async tick(now = new Date()): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    let done = 0;
    try {
      const accounts = await this.db.run({}, (tx) => tx.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT franchise_fee_account_ids AS id FROM franchise_fee_account_ids()`));
      const month = this.svc.previousMonth(now);
      const { start } = monthBounds(month);
      for (const { id } of accounts) {
        try {
          const already = await this.db.run({ accountId: id }, (tx) => tx.franchiseFeeBill.count({ where: { periodStart: new Date(`${start}T00:00:00Z`) } }));
          if (already) continue;
          const owner = await this.db.run({ accountId: id }, (tx) => tx.membership.findFirst({ where: { role: { isOwner: true } }, select: { userId: true }, orderBy: { createdAt: 'asc' } }));
          if (!owner) continue;
          const loaded = await this.accessService.load(owner.userId, id);
          if (!loaded.ok) continue;
          const r = await this.svc.generateBills(loaded.access, { month }, 'AUTO');
          if (r.created) done += 1;
        } catch (e) {
          this.logger.error(`Ücret faturası taslakları hazırlanamadı (${id}): ${(e as Error).message}`);
        }
      }
      if (done) this.logger.log(`${done} hesapta ${month} ücret faturası taslakları hazırlandı.`);
    } catch (e) {
      this.logger.error(`Ücret faturası zamanlayıcısı çalışmadı: ${(e as Error).message}`);
    } finally {
      this.running = false;
    }
    return done;
  }
}
