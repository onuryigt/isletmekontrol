import { acceptsStagePass } from '../pos/delivery/channel-mode';
import { Controller, Get, Header, NotFoundException, Param, ParseUUIDPipe } from '@nestjs/common';

import { terminalQueue } from '../pos/terminal-queue';
import { effectiveAccountState } from '../billing/account-state';
import { RateLimit } from '../common/rate-limit';
import { branchBlocks } from '../modules/branch-policy';
import { loadModuleState } from '../modules/module-state';
import { PrismaService, type Tx } from '../db/prisma.service';
import { bridgeMode, marketplaces } from '../pos/delivery/bridge';
import { PROVIDERS } from '../pos/delivery/delivery.dto';
import { deliveryDemoEnabled } from '../pos/delivery/drivers';
import { defaults, type Settings } from '../pos/delivery/settings';
import { applyFieldScope, fieldReports } from '../pos/onboarding/field-report';
import { CurrentPlatformAdmin, type PlatformActor, PlatformOnly } from './decorators';
import { platformAudit } from './platform-audit';

// No provider calls. Even a valid bridge configuration or a recent order cannot
// establish present connectivity. Only report the mode and actual timestamps.
function mode(cfg: Settings, platform: string) {
  const c = cfg.platforms?.[platform];
  if (!c) return 'unconfigured';
  if (c.enabled === false) return 'disabled';
  if (c.enabled !== true || c.platform !== platform ||
      typeof c.secret !== 'string' || !/^p1\.[\w-]{16}\.[\w-]{22}\.[\w-]+$/.test(c.secret) ||
      typeof c.remoteBranch !== 'string' || !c.remoteBranch.trim()) return 'unconfigured';
  if (c.driver === undefined) return deliveryDemoEnabled() ? 'demo' : 'unconfigured';
  if (c.driver !== 'bridge' || !/^[a-zA-Z0-9_-]{1,80}$/.test(c.remoteBranch)) return 'unconfigured';
  const origin = process.env.DELIVERY_BRIDGE_ORIGIN ?? '';
  return bridgeMode() && marketplaces.includes(platform) && URL.canParse(origin) &&
    origin.startsWith('https://') && new URL(origin).origin === origin ? 'bridge' : 'unconfigured';
}

// A terminal id survives pairing to a different physical device.
function contact(paired: Date | null, now: Date, ...timestamps: (Date | null | undefined)[]) {
  let latest: Date | null = null;
  for (const time of timestamps) {
    if (paired && time && time >= paired && time <= now && (!latest || time > latest)) latest = time;
  }
  return latest;
}

async function diagnostics(tx: Tx, accountId: string) {
  const account = await tx.account.findUnique({ where: { id: accountId }, select: { status: true, trialEndsAt: true, accessEndsAt: true, freeAccessFrom: true, freeAccessUntil: true, deletionScheduledFor: true } });
  if (!account) throw new NotFoundException('Hesap bulunamadı.');
  const branches = await tx.branch.findMany({
    where: { accountId, archivedAt: null, business: { archivedAt: null } },
    select: { id: true, name: true, business: { select: { name: true } } },
    orderBy: [{ name: 'asc' }, { id: 'asc' }],
  });
  if (!branches.length) return [];
  const scope = { accountId, branchId: { in: branches.map(b => b.id) } };
  const paired = { ...scope, pairedAt: { not: null }, tokenHash: { not: null }, revokedAt: null };
  const [terminals, revoked, bridges, printers, jobs, payments, refunds, callers, configurations, orders,
    fields, blocks, modules, pauses, labs] = await Promise.all([
    tx.posTerminal.findMany({
      where: paired, orderBy: { id: 'asc' },
      select: { branchId: true, id: true, pairedAt: true, lastSeenAt: true, lastSyncAt: true,
        queuePending:true, queuePayments:true, queueOldestAt:true, queueReportedAt:true,
        releaseHealth: true, releaseSeenAt: true, releaseVersion: true },
    }),
    // Once access is revoked, the device cannot report whether its queue was
    // reconciled. Keep its last observation separate from all live counters.
    tx.posTerminal.findMany({
      where: { ...scope, revokedAt: { not: null }, pairedAt: { not: null }, queuePending: { gt: 0 }, queueReportedAt: { not: null } },
      orderBy: [{ revokedAt: 'desc' }, { id: 'asc' }],
      select: { branchId: true, revokedAt: true, pairedAt: true, queuePending: true,
        queuePayments: true, queueReportedAt: true, queueOldestAt: true },
    }),
    tx.posBridge.findMany({ where: scope, select: { branchId: true, terminalId: true, lastSeenAt: true, lastHelloAt: true } }),
    tx.posPrinter.findMany({
      where: { ...scope, archivedAt: null, kind: 'PRINTER' }, orderBy: { id: 'asc' },
      select: { branchId: true, id: true, lastPrintedAt: true, lastErrorAt: true },
    }),
    tx.posPrintJob.groupBy({
      by: ['branchId', 'printerId', 'status'],
      where: { ...scope, status: { in: ['PENDING', 'DISPATCHED', 'FAILED'] } }, _count: { _all: true },
    }),
    // Keep the join inside the tenant transaction. Do not load payment details.
    tx.$queryRaw<{ branchId: string; pending: number; voids: number }[]>`
      SELECT t.branch_id AS "branchId",
             (count(*) FILTER (WHERE p.status = 'PENDING'))::int AS pending,
             (count(*) FILTER (WHERE p.status = 'PENDING_DEVICE_VOID'))::int AS voids
      FROM pos_ticket_payments p JOIN pos_tickets t ON p.ticket_id = t.id AND p.account_id = t.account_id
      WHERE p.account_id = ${accountId}::uuid AND p.status IN ('PENDING','PENDING_DEVICE_VOID')
      GROUP BY t.branch_id`,
    tx.posRefund.groupBy({
      by: ['branchId'], where: { ...scope, saleId: null, payments: { array_contains: [{ status: 'PENDING' }] } },
      _count: { _all: true },
    }),
    tx.posCallerDevice.findMany({
      where: paired, orderBy: { id: 'asc' }, select: { branchId: true, id: true, pairedAt: true, lastSeenAt: true },
    }),
    tx.posDeliverySettings.findMany({ where: scope, select: { branchId: true, settings: true } }),
    tx.posExternalOrder.groupBy({
      by: ['branchId', 'platform'], where: { ...scope, platform: { in: PROVIDERS } }, _max: { createdAt: true },
    }),
    fieldReports(tx, accountId, scope.branchId.in),
    branchBlocks(tx, accountId),
    loadModuleState(tx, accountId),
    tx.$queryRaw<{ branchId: string; key: string }[]>`
      SELECT branch_id AS "branchId", integration_key AS key FROM market_installations
      WHERE account_id=${accountId}::uuid AND NOT enabled AND integration_key IN ('ANDROID_CALLER_ID','QR_MENU')`,
    // Count only boolean successes. Check titles, keys and provider payloads
    // stay in the tenant database, including on malformed or older records.
    tx.$queryRaw<{
      branchId: string; platform: string; total: number; passed: number;
      localAt: Date | null; stage: string; stageAt: Date | null;
    }[]>`
      SELECT lab.branch_id AS "branchId", lab.platform, summary.total, summary.passed,
             lab.local_at AS "localAt", lab.stage, lab.stage_at AS "stageAt"
      FROM pos_channel_labs lab
      CROSS JOIN LATERAL (
        SELECT count(*)::int AS total,
               (count(*) FILTER (WHERE item->'passed' = 'true'::jsonb))::int AS passed
        FROM jsonb_array_elements(CASE WHEN jsonb_typeof(lab.checks) = 'array'
          THEN lab.checks ELSE '[]'::jsonb END) AS checks(item)
      ) summary
      WHERE lab.account_id = ${accountId}::uuid AND lab.branch_id = ANY(${scope.branchId.in}::uuid[])
        AND lab.platform = ANY(${marketplaces}::text[])`,
  ]);
  const now = new Date();
  const byChannel = new Map(labs.map(row => [row.branchId + ':' + row.platform, row]));
  const active = ['ACTIVE', 'TRIAL'].includes(effectiveAccountState(account, now).status) &&
    modules.active.includes('POS') && modules.active.includes('SALES');
  return branches.map(({ id: branchId, name, business }) => {
    const here = (row: { branchId: string }) => row.branchId === branchId;
    const cfg = (configurations.find(here)?.settings as unknown as Settings | undefined) ?? defaults;
    const posEnabled = active && !blocks.find(here)?.blocked.includes('POS');
    const phoneOrders = posEnabled && cfg.branch?.phone === true;
    const callerPaused = pauses.some(p => here(p) && p.key === 'ANDROID_CALLER_ID');
    const qrPaused = pauses.some(p => here(p) && p.key === 'QR_MENU');
    const pay = payments.find(here);
    const work = jobs.filter(here);
    const counts = (printerId?: string) => {
      let backlog = 0;
      let failed = 0;
      for (const job of work) {
        if (printerId && job.printerId !== printerId) continue;
        if (job.status === 'FAILED') failed += job._count._all;
        else backlog += job._count._all;
      }
      return { backlog, failed };
    };
    const total = counts();
    const revokedQueueReports = revoked.filter(here).flatMap(t => {
      if (!t.revokedAt || t.revokedAt > now) return [];
      const q = terminalQueue(t, t.revokedAt);
      return q ? [{ revokedAt: t.revokedAt, reportedAt: q.reportedAt, pending: q.pending, payments: q.payments }] : [];
    });
    return {
      branchId, name, businessName: business.name, field: applyFieldScope(fields.get(branchId) ?? [], cfg),
      ...(revokedQueueReports.length ? { revokedQueueReports } : {}),
      terminals: terminals.filter(here).map(t => {
        const bridge = bridges.find(b => here(b) && b.terminalId === t.id);
        const releaseSeenAt = contact(t.pairedAt, now, t.releaseSeenAt);
        return {
          id: t.id, pairedAt: t.pairedAt, queue:terminalQueue(t,now), lastSeenAt: contact(t.pairedAt, now, t.lastSeenAt),
          lastSyncAt: contact(t.pairedAt, now, t.lastSyncAt),
          releaseVersion: releaseSeenAt && t.releaseVersion && /^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/.test(t.releaseVersion)
            ? t.releaseVersion : null,
          releaseSeenAt,
          releaseHealth: releaseSeenAt && (t.releaseHealth === 'ok' || t.releaseHealth === 'error') ? t.releaseHealth : null,
          bridgeSeenAt: contact(t.pairedAt, now, bridge?.lastSeenAt, bridge?.lastHelloAt),
        };
      }),
      printers: printers.filter(here).map(p => ({
        id: p.id, lastPrintedAt: p.lastPrintedAt, lastErrorAt: p.lastErrorAt, ...counts(p.id),
      })),
      printBacklog: total.backlog, printFailed: total.failed,
      paymentPending: pay?.pending ?? 0, voidPending: pay?.voids ?? 0,
      refundPending: refunds.find(here)?._count._all ?? 0,
      posEnabled, phoneOrders, callerPaused, callerEnabled: phoneOrders && !callerPaused, qrPaused,
      callers: callers.filter(here).map(c => ({ id: c.id, pairedAt: c.pairedAt, lastSeenAt: contact(c.pairedAt, now, c.lastSeenAt) })),
      channelLabs: marketplaces.map(platform => {
        const row = byChannel.get(branchId + ':' + platform);
        const localAt = row?.localAt && row.localAt <= now && row.total > 0 ? row.localAt : null;
        const stageAt = localAt && row?.stageAt && row.stageAt >= localAt && row.stageAt <= now &&
          row.passed === row.total && (acceptsStagePass(row.stage) || row.stage === 'failed') ? row.stageAt : null;
        return {
          platform, total: localAt ? row!.total : 0, passed: localAt ? row!.passed : 0, localAt,
          stage: stageAt ? row!.stage : 'pending', stageAt,
        };
      }),
      delivery: PROVIDERS.map(platform => ({
        platform, mode: posEnabled ? mode(cfg, platform) : 'disabled',
        lastOrderAt: orders.find(o => here(o) && o.platform === platform)?._max.createdAt ?? null,
      })),
    };
  });
}

@Controller('platform/accounts/:id/pos-health')
export class PlatformPosHealthController {
  constructor(private db: PrismaService) {}

  @Get()
  @PlatformOnly('SUPPORT')
  @RateLimit({ name: 'platform-pos-health', limit: 30, windowSec: 60, by: ['user'] })
  @Header('Cache-Control', 'no-store')
  read(@CurrentPlatformAdmin() actor: PlatformActor, @Param('id', ParseUUIDPipe) accountId: string) {
    return this.db.run({ userId: actor.userId, accountId }, async tx => {
      const branches = await diagnostics(tx, accountId);
      await platformAudit(tx, actor.userId, { accountId, action: 'pos_health.viewed' });
      return { checkedAt: new Date(), branches };
    });
  }
}
