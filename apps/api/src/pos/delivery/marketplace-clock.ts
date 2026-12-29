import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { PrismaService, type Tx } from '../../db/prisma.service';
import { requirePairingBranch } from '../branch-availability';
import { bridgeMode, marketplaces } from './bridge';
import { posAddonEnabled } from '../branch-availability';
import { DeliveryDrivers, serverWatchEnabled, type Scope } from './drivers';
import { rememberCancellations } from './marketplace-cancellations';
import { recordReceipts } from './marketplace-receipts';
import { settings } from './settings';

async function eligible(tx: Tx, s: Scope) {
  await requirePairingBranch(tx, s.accountId, s.branchId);
  await tx.branch.findFirstOrThrow({
    where: { accountId: s.accountId, id: s.branchId, archivedAt: null, business: { archivedAt: null } },
    select: { id: true },
  });
}

/** Sorgu sürerken ayar değişti; sonraki turda yeni ayarla sorulur. */
const CHANGED = new Error('Bağlantı değişti.');

/** Read-only upstream. No staff credentials, ticket, payment or approval. */
@Injectable()
export class MarketplaceClock implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private running = false;
  private closed = false;
  constructor(private db: PrismaService, private drivers: DeliveryDrivers) {}

  onModuleInit() {
    if (process.env.NODE_ENV === 'test' || !bridgeMode()) return;
    this.timer = setInterval(() => void this.tick().catch(() =>
      Logger.error('Yemek platformu takip sırası okunamadı.')), 5000);
    this.timer.unref();
  }
  onModuleDestroy() { this.closed = true; clearInterval(this.timer); }

  async tick() {
    if (this.running || this.closed || !bridgeMode()) return;
    this.running = true;
    try {
      const jobs = await this.db.run({}, tx => tx.$queryRaw<(Scope & { platform: string })[]>`
        SELECT account_id AS "accountId",branch_id AS "branchId",platform FROM pos_marketplace_due()`);
      const consume = async () => {
        while (!this.closed && jobs.length) {
          const job = jobs.shift()!;
          await this.run(job.accountId, job.branchId, job.platform, false).catch(() =>
            Logger.error('Yemek platformu kontrolü tamamlanamadı.'));
        }
      };
      await Promise.all(Array.from({ length: Math.min(4, jobs.length) }, consume));
    } finally { this.running = false; }
  }

  async run(accountId: string, branchId: string, platform: string, immediate = true) {
    if (this.closed || !bridgeMode() || !marketplaces.includes(platform)) return;
    const s = { accountId, branchId };
    const lease = randomUUID();
    // Commit a short lease before network I/O. A crashed worker cannot block
    // the channel permanently, and a replaced worker cannot publish old data.
    const cfg = await this.db.run({ accountId }, async tx => {
      const c = (await settings(tx, s)).platforms[platform];
      if (!serverWatchEnabled(c, platform) || !await posAddonEnabled(tx, accountId, branchId, 'CHANNELS')) return;
      const claimed = await tx.$executeRaw`
        INSERT INTO pos_marketplace_runs AS r(account_id,branch_id,platform,remote_branch,lease,due_at)
        VALUES (${accountId}::uuid,${branchId}::uuid,${platform},${c.remoteBranch},${lease}::uuid,clock_timestamp()+interval '30 seconds')
        ON CONFLICT (account_id,branch_id,platform) DO UPDATE
        SET lease=EXCLUDED.lease,due_at=EXCLUDED.due_at,remote_branch=EXCLUDED.remote_branch,
            last_ok=CASE WHEN r.remote_branch=EXCLUDED.remote_branch THEN r.last_ok END
        WHERE r.due_at<=clock_timestamp() OR (${immediate} AND r.lease IS NULL)`;
      return claimed ? c : undefined;
    });
    if (!cfg) return;
    let received = false;
    try {
      await this.db.run({ accountId }, tx => eligible(tx, s));
      const provider = this.drivers.platform(s, cfg);
      if (!provider.pullBatch) throw new Error('Köprü sorgusu desteklenmiyor.');
      const batch = await provider.pullBatch();
      received = true;
      await this.db.run({ accountId }, async tx => {
        const current = (await settings(tx, s, true)).platforms[platform];
        if (!serverWatchEnabled(current, platform) || !isDeepStrictEqual(current, cfg)) throw CHANGED;
        await eligible(tx, s);
        const owned = await tx.$executeRaw`
          UPDATE pos_marketplace_runs SET lease=NULL,failed=false,last_ok=clock_timestamp(),due_at=clock_timestamp()+interval '30 seconds'
          WHERE account_id=${accountId}::uuid AND branch_id=${branchId}::uuid AND platform=${platform} AND lease=${lease}::uuid`;
        if (!owned) return;
        const stops = await rememberCancellations(tx, s, platform, cfg.remoteBranch, batch.cancellations);
        if (stops) {
          // Commit stops before parsing potentially invalid unrelated products.
          await tx.$executeRaw`UPDATE pos_marketplace_runs SET due_at=clock_timestamp()+interval '2 seconds'
            WHERE account_id=${accountId}::uuid AND branch_id=${branchId}::uuid AND platform=${platform}`;
        } else await recordReceipts(tx, s, platform, cfg.remoteBranch, batch.orders);
      });
    } catch (e) {
      // Yanıtın kendisi zaten yazıldı; burada yalnız bizim kaydedemediğimiz sipariş yazılır.
      if (received && e !== CHANGED) this.drivers.record?.(s, platform, { kind: 'ORDERS', ok: false, code: 'NOT_SAVED', message: null, orders: [], durationMs: 0 });
      await this.db.run({ accountId }, tx => tx.$executeRaw`
        UPDATE pos_marketplace_runs SET lease=NULL,failed=true,due_at=clock_timestamp()+interval '30 seconds'
        WHERE account_id=${accountId}::uuid AND branch_id=${branchId}::uuid AND platform=${platform} AND lease=${lease}::uuid`);
    }
  }
}
