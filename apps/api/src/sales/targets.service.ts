/**
 * Şube ciro hedefleri ve hedefin altında kalınca uygulama içi bildirim.
 *
 * Yetki:
 *  - Hedefleri görmek: SALES_VIEW (şube kapsamı).
 *  - Hedef girmek/kaldırmak: SALES_MANAGE (şube kapsamı; hazır rollerde
 *    hesap sahibi ve işletme yöneticisi).
 *  - Bildirim: şubeyi SALES_VIEW ile kapsayan bütün aktif üyelere.
 *
 * Kontrol: zamanlayıcı her çalıştığında bildirimi açık hedeflere bakar.
 * Şubenin saatiyle `checkHour` geçtiyse dünün net cirosu hedefle
 * karşılaştırılır; sonuç `branch_sales_target_results`a bir kez yazılır
 * (aynı gün için ikinci kontrol bildirim göndermez). Yalnızca dün kontrol
 * edilir: zamanlayıcı günlerce kapalı kaldıysa eski günler için birikmiş
 * bildirim gönderilmez. Salt okunur ya da askıdaki hesaplara bildirim
 * gitmez.
 */
import { ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { BranchSalesTarget, Prisma } from '@prisma/client';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { effectiveAccountState } from '../billing/account-state';
import { PrismaService, Tx } from '../db/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { membersCoveringBranch } from '../notifications/recipients';
import { dayStartIn } from '../reports/period';
import { parseDay } from '../workforce/dates';
import { SetSalesTargetDto } from './dto';
import { achievement, evaluateTarget, formatTl, localDayHour, targetOn, TargetStatus } from './targets';

const VIEW = 'SALES_VIEW';
const MANAGE = 'SALES_MANAGE';
const DAY = 86_400_000;
const RECENT_DAYS = 7;

export function toTargetView(t: BranchSalesTarget) {
  return {
    dailyAmounts: t.dailyAmounts,
    alertEnabled: t.alertEnabled,
    alertThresholdPct: t.alertThresholdPct,
    checkHour: t.checkHour,
    updatedAt: t.updatedAt,
  };
}

/** Bir şubenin bir günkü net cirosu ve fiş sayısı (gün şubenin saat diliminde). */
export async function branchDaySales(tx: Tx, branchId: string, day: Date, timeZone: string) {
  const start = dayStartIn(day, timeZone);
  const end = dayStartIn(new Date(day.getTime() + DAY), timeZone);
  const rows = await tx.$queryRaw<{ gross: number; returns: number; receipts: number }[]>(Prisma.sql`
    SELECT
      COALESCE(SUM(total) FILTER (WHERE status = 'COMPLETED' AND type = 'SALE'), 0)::float8 AS gross,
      COALESCE(SUM(total) FILTER (WHERE status = 'COMPLETED' AND type = 'RETURN'), 0)::float8 AS returns,
      COUNT(*) FILTER (WHERE status = 'COMPLETED' AND type = 'SALE')::int AS receipts
    FROM sales
    WHERE branch_id = ${branchId}::uuid
      AND sold_at >= (${start.toISOString()}::timestamptz AT TIME ZONE 'UTC')
      AND sold_at < (${end.toISOString()}::timestamptz AT TIME ZONE 'UTC')`);
  const r = rows[0] ?? { gross: 0, returns: 0, receipts: 0 };
  return { net: Math.round(Number(r.gross) - Number(r.returns)), receipts: Number(r.receipts) };
}

@Injectable()
export class SalesTargetsService {
  private readonly logger = new Logger('SalesTargets');

  constructor(
    private readonly db: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  private async branch(tx: Tx, access: Access, permission: string, branchId: string) {
    const b = await tx.branch.findUnique({ where: { id: branchId }, include: { business: { select: { name: true, timezone: true, archivedAt: true } } } });
    if (!b) throw new NotFoundException('Şube bulunamadı.');
    if (!access.coversBranch(permission, { id: b.id, businessId: b.businessId })) {
      throw new ForbiddenException(permission === MANAGE ? 'Bu şubenin hedefini değiştiremezsiniz.' : 'Bu şubenin satışlarını göremezsiniz.');
    }
    return b;
  }

  /** Kapsamdaki aktif şubeler, hedefleri ve son günlerin sonuçları. */
  async list(access: Access) {
    const where = access.branchWhere(VIEW);
    if (!where) throw new ForbiddenException('Satışları görme yetkiniz yok.');
    return this.db.run(access, async (tx) => {
      const branches = await tx.branch.findMany({
        where: { AND: [where, { archivedAt: null, business: { archivedAt: null } }] },
        include: { business: { select: { name: true, timezone: true } }, salesTarget: true },
        orderBy: [{ business: { name: 'asc' } }, { name: 'asc' }],
      });
      const since = new Date(Date.now() - (RECENT_DAYS + 1) * DAY);
      const results = branches.length
        ? await tx.branchSalesTargetResult.findMany({
            where: { branchId: { in: branches.map((b) => b.id) }, day: { gte: since } },
            orderBy: { day: 'desc' },
          })
        : [];
      return branches.map((b) => ({
        branchId: b.id,
        branchName: b.name,
        businessId: b.businessId,
        businessName: b.business.name,
        timeZone: b.timezone ?? b.business.timezone,
        canManage: access.coversBranch(MANAGE, { id: b.id, businessId: b.businessId }),
        target: b.salesTarget ? toTargetView(b.salesTarget) : null,
        recent: results
          .filter((r) => r.branchId === b.id)
          .slice(0, RECENT_DAYS)
          .map((r) => ({
            day: r.day.toISOString().slice(0, 10),
            target: r.target,
            net: r.net,
            status: r.status,
            achievement: achievement(r.net, r.target),
          })),
      }));
    });
  }

  async set(access: Access, branchId: string, dto: SetSalesTargetDto) {
    return this.db.run(access, async (tx) => {
      const b = await this.branch(tx, access, MANAGE, branchId);
      if (b.archivedAt || b.business.archivedAt) throw new NotFoundException('Şube bulunamadı.');
      const dailyAmounts = dto.dailyAmounts.map((v) => Math.round(v * 100));
      const data = {
        dailyAmounts,
        alertEnabled: dto.alertEnabled ?? true,
        alertThresholdPct: dto.alertThresholdPct ?? 100,
        checkHour: dto.checkHour ?? 9,
        updatedById: access.userId,
      };
      const row = await tx.branchSalesTarget.upsert({
        where: { accountId_branchId: { accountId: access.accountId, branchId } },
        create: { accountId: access.accountId, branchId, ...data },
        update: data,
      });
      await audit(tx, access, {
        action: 'sales.target_set',
        entityType: 'BRANCH',
        entityId: branchId,
        meta: { alertEnabled: data.alertEnabled, alertThresholdPct: data.alertThresholdPct, checkHour: data.checkHour },
      });
      return toTargetView(row);
    });
  }

  async remove(access: Access, branchId: string) {
    return this.db.run(access, async (tx) => {
      await this.branch(tx, access, MANAGE, branchId);
      const r = await tx.branchSalesTarget.deleteMany({ where: { branchId } });
      if (!r.count) throw new NotFoundException('Bu şubenin hedefi yok.');
      await audit(tx, access, { action: 'sales.target_deleted', entityType: 'BRANCH', entityId: branchId });
      return { ok: true };
    });
  }

  /** Bütün hesaplarda zamanı gelen hedef kontrolleri. Zamanlayıcı ve testler çağırır. */
  async runDueChecks(now = new Date()) {
    const rows = await this.db.run({}, (tx) =>
      tx.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT sales_target_alert_account_ids AS id FROM sales_target_alert_account_ids()`),
    );
    const results: { accountId: string; branchId: string; day: string; status: TargetStatus; notified: number }[] = [];
    for (const { id } of rows) {
      try {
        results.push(...(await this.checkAccount(id, now)));
      } catch (e) {
        this.logger.error(`Hedef kontrolü hatası (${id}): ${(e as Error).message}`);
      }
    }
    return results;
  }

  async checkAccount(accountId: string, now = new Date()) {
    return this.db.run({ accountId }, async (tx) => {
      const account = await tx.account.findUnique({ where: { id: accountId } });
      if (!account) return [];
      const state = effectiveAccountState(account, now);
      if (state.status !== 'TRIAL' && state.status !== 'ACTIVE') return [];
      const targets = await tx.branchSalesTarget.findMany({
        where: { alertEnabled: true, branch: { archivedAt: null, business: { archivedAt: null } } },
        include: { branch: { include: { business: { select: { timezone: true } } } } },
      });
      const out: { accountId: string; branchId: string; day: string; status: TargetStatus; notified: number }[] = [];
      for (const t of targets) {
        const tz = t.branch.timezone ?? t.branch.business.timezone;
        const local = localDayHour(now, tz);
        if (local.hour < t.checkHour) continue;
        const day = new Date(parseDay(local.day)!.getTime() - DAY);
        const dayStr = day.toISOString().slice(0, 10);
        const target = targetOn(t.dailyAmounts, day);
        if (!target) continue;
        const done = await tx.branchSalesTargetResult.findUnique({ where: { branchId_day: { branchId: t.branchId, day } } });
        if (done) continue;
        const { net, receipts } = await branchDaySales(tx, t.branchId, day, tz);
        const status = evaluateTarget({ target, net, receipts, thresholdPct: t.alertThresholdPct });
        const created = await tx.branchSalesTargetResult.createMany({
          data: [{ accountId, branchId: t.branchId, day, target, net, receipts, status }],
          skipDuplicates: true,
        });
        if (!created.count) continue;
        let notified = 0;
        if (status === 'MISSED') {
          const recipients = await membersCoveringBranch(tx, accountId, VIEW, { id: t.branchId, businessId: t.branch.businessId });
          const dayLabel = new Intl.DateTimeFormat('tr-TR', { timeZone: 'UTC', day: 'numeric', month: 'long', weekday: 'long' }).format(day);
          notified = await this.notifications.notify(tx, accountId, {
            kind: 'SALES_TARGET_MISSED',
            title: `${t.branch.name}: ${dayLabel} cirosu hedefin altında`,
            body: `Net ciro ${formatTl(net)}, hedef ${formatTl(target)} (%${achievement(net, target).toLocaleString('tr-TR')}).`,
            entityType: 'BRANCH',
            entityId: t.branchId,
            link: `/panel?gun=${dayStr}&sube=${t.branchId}`,
            recipients,
          });
          await tx.branchSalesTargetResult.update({ where: { branchId_day: { branchId: t.branchId, day } }, data: { notifiedCount: notified } });
        }
        out.push({ accountId, branchId: t.branchId, day: dayStr, status, notified });
      }
      return out;
    });
  }
}
