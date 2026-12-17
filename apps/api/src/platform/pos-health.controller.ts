import { Controller, Get, Header, NotFoundException, Param, ParseUUIDPipe } from '@nestjs/common';

import { PrismaService, type Tx } from '../db/prisma.service';
import { bridgeMode, marketplaces } from '../pos/delivery/bridge';
import { PROVIDERS } from '../pos/delivery/delivery.dto';
import { deliveryDemoEnabled } from '../pos/delivery/drivers';
import { defaults, type Settings } from '../pos/delivery/settings';
import { fieldReport } from '../pos/onboarding/field-report';
import { CurrentPlatformAdmin, type PlatformActor, PlatformOnly } from './decorators';
import { platformAudit } from './platform-audit';

// No provider calls. Even a valid bridge configuration or a recent order cannot
// establish present connectivity. Only report the mode and actual timestamps.
function mode(cfg: Settings, platform: string) {
  const c = cfg.platforms[platform];
  if (!c) return 'unconfigured';
  if (!c.enabled) return 'disabled';
  if (!c.secret || !c.remoteBranch || c.platform !== platform) return 'unconfigured';
  if (c.driver !== 'bridge') return deliveryDemoEnabled() ? 'demo' : 'unconfigured';
  const origin = process.env.DELIVERY_BRIDGE_ORIGIN ?? '';
  return bridgeMode() && marketplaces.includes(platform) && URL.canParse(origin) &&
    origin.startsWith('https://') && new URL(origin).origin === origin ? 'bridge' : 'unconfigured';
}

async function diagnostics(tx: Tx, accountId: string) {
  const account = await tx.account.findUnique({ where: { id: accountId }, select: { id: true } });
  if (!account) throw new NotFoundException('Hesap bulunamadı.');
  const branches = await tx.branch.findMany({
    where: { accountId, archivedAt: null, business: { archivedAt: null } },
    select: { id: true, name: true, business: { select: { name: true } } },
    orderBy: [{ name: 'asc' }, { id: 'asc' }],
  });
  if (!branches.length) return [];
  const scope = { accountId, branchId: { in: branches.map(b => b.id) } };
  const paired = { ...scope, pairedAt: { not: null }, tokenHash: { not: null }, revokedAt: null };
  const [terminals, bridges, printers, jobs, payments, refunds, callers, configurations, orders] = await Promise.all([
    tx.posTerminal.findMany({
      where: paired, orderBy: { id: 'asc' },
      select: { branchId: true, id: true, pairedAt: true, lastSeenAt: true, lastSyncAt: true,
        releaseHealth: true, releaseSeenAt: true, releaseVersion: true },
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
  ]);
  return Promise.all(branches.map(async ({ id: branchId, name, business }) => {
    const here = (row: { branchId: string }) => row.branchId === branchId;
    const cfg = (configurations.find(here)?.settings as unknown as Settings | undefined) ?? defaults;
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
    return {
      branchId, name, businessName: business.name, field: await fieldReport(tx, accountId, branchId),
      terminals: terminals.filter(here).map(t => {
        const bridge = bridges.find(b => here(b) && b.terminalId === t.id);
        return {
          id: t.id, pairedAt: t.pairedAt, lastSeenAt: t.lastSeenAt, lastSyncAt: t.lastSyncAt,
          releaseVersion: t.releaseVersion, releaseSeenAt: t.releaseSeenAt,
          releaseHealth: t.releaseHealth === 'ok' || t.releaseHealth === 'error' ? t.releaseHealth : null,
          bridgeSeenAt: bridge?.lastSeenAt ?? bridge?.lastHelloAt ?? null,
        };
      }),
      printers: printers.filter(here).map(p => ({
        id: p.id, lastPrintedAt: p.lastPrintedAt, lastErrorAt: p.lastErrorAt, ...counts(p.id),
      })),
      printBacklog: total.backlog, printFailed: total.failed,
      paymentPending: pay?.pending ?? 0, voidPending: pay?.voids ?? 0,
      refundPending: refunds.find(here)?._count._all ?? 0,
      phoneOrders: cfg.branch.phone,
      callers: callers.filter(here).map(c => ({ id: c.id, pairedAt: c.pairedAt, lastSeenAt: c.lastSeenAt })),
      delivery: PROVIDERS.map(platform => ({
        platform, mode: mode(cfg, platform),
        lastOrderAt: orders.find(o => here(o) && o.platform === platform)?._max.createdAt ?? null,
      })),
    };
  }));
}

@Controller('platform/accounts/:id/pos-health')
export class PlatformPosHealthController {
  constructor(private db: PrismaService) {}

  @Get()
  @PlatformOnly('SUPPORT')
  @Header('Cache-Control', 'no-store')
  read(@CurrentPlatformAdmin() actor: PlatformActor, @Param('id', ParseUUIDPipe) accountId: string) {
    return this.db.run({ userId: actor.userId, accountId }, async tx => {
      const branches = await diagnostics(tx, accountId);
      await platformAudit(tx, actor.userId, { accountId, action: 'pos_health.viewed' });
      return { checkedAt: new Date(), branches };
    });
  }
}
