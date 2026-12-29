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
 * Şubenin saatiyle `checkHour` geçtiyse ve dünün kayıtlı iş günü bittiyse
 * (kesim saati) dünün net cirosu hedefle karşılaştırılır; sonuç `branch_sales_target_results`a bir kez yazılır
 * (aynı gün için ikinci kontrol bildirim göndermez). Yalnızca dün kontrol
 * edilir: zamanlayıcı günlerce kapalı kaldıysa eski günler için birikmiş
 * bildirim gönderilmez. Salt okunur ya da askıdaki hesaplara bildirim
 * gitmez.
 */
import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { BranchSalesTarget, Prisma } from '@prisma/client';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import {
  businessClock,
  crossesMidnight,
  hourInOpenHours,
  localClock,
  MINUTES_PER_DAY,
  recordedClock,
  recordedDayShift,
  roundTheClock,
  validOpenHours,
  zonedInstant,
} from '../common/clock';
import { effectiveAccountState } from '../billing/account-state';
import { PrismaService, Tx } from '../db/prisma.service';
import { isModuleEnabled } from '../modules/module-state';
import { NotificationsService } from '../notifications/notifications.service';
import { membersCoveringBranch } from '../notifications/recipients';
import { parseDay } from '../workforce/dates';
import { ImportSalesTargetsDto, SetSalesTargetDto } from './dto';
import { buildXlsx } from '../timesheet/xlsx';
import { EXPORT_HEADERS, ImportBranch, planImport } from './targets-io';
import { WEEKDAY_LABELS } from './targets';
import {
  expectedShare,
  expectedSoFar,
  formatDuration,
  formatMinute,
  isBehind,
  isOpenDay,
  noSalesGap,
  PROFILE_WEEKS,
} from './intraday';
import { achievement, evaluateTarget, formatTl, localDayHour, targetOn, TargetStatus, weekdayIndex } from './targets';
import { tmsg } from '../i18n/msg';
import { currencyCode, moneyUnit, resolve, settingDiffers, storedCurrencies } from './currency';

const VIEW = 'SALES_VIEW';
const MANAGE = 'SALES_MANAGE';
const DAY = 86_400_000;
const RECENT_DAYS = 7;
/** Kasa bağlantısı bu süre içinde veri göndermişse şube "canlı" sayılır. */
const LIVE_WINDOW_MS = 7 * DAY;

export type IntradayOutcome = {
  accountId: string;
  branchId: string;
  day: string;
  kind: 'BEHIND_TARGET' | 'NO_SALES';
  net: number;
  expected: number | null;
  notified: number;
};

export function toTargetView(t: BranchSalesTarget) {
  return {
    dailyAmounts: t.dailyAmounts,
    alertEnabled: t.alertEnabled,
    alertThresholdPct: t.alertThresholdPct,
    checkHour: t.checkHour,
    openHour: t.openHour,
    closeHour: t.closeHour,
    intradayEnabled: t.intradayEnabled,
    intradayThresholdPct: t.intradayThresholdPct,
    intradayFromHour: t.intradayFromHour,
    noSalesMinutes: t.noSalesMinutes,
    updatedAt: t.updatedAt,
  };
}

/** Şubenin kasa bağlantısı (API anahtarı) son günlerde veri göndermiş mi: gün içi uyarılar yalnızca bunlarda çalışır. */
export async function liveBranchIds(tx: Tx, branchIds: string[], now: Date): Promise<Set<string>> {
  if (!branchIds.length) return new Set();
  const keys = await tx.salesApiKey.findMany({
    where: { branchId: { in: branchIds }, revokedAt: null, lastUsedAt: { gte: new Date(now.getTime() - LIVE_WINDOW_MS) } },
    select: { branchId: true },
  });
  return new Set(keys.map((k) => k.branchId));
}

/**
 * Hedefin birimi saklanmaz, işletmenin para birimi ayarındadır. Günün satışları başka ya da
 * birden çok birimdeyse ciro hedefle kıyaslanamaz: null döner, yoksa tutarların yazısı.
 */
async function targetUnit(tx: Tx, branchId: string, day: string, setting: string): Promise<string | null> {
  const [found] = await storedCurrencies(tx, [branchId], [{ fromDay: day, toDay: day }]);
  const info = resolve(found, [setting]);
  return settingDiffers(info, [setting]) ? null : moneyUnit(info.currency);
}

/** Bir iş gününün şimdiye kadarki net cirosu ve fiş sayısı. */
export async function branchSalesSoFar(tx: Tx, branchId: string, day: string, now: Date) {
  const rows = await tx.$queryRaw<{ gross: number; returns: number; receipts: number }[]>(Prisma.sql`
    SELECT
      COALESCE(SUM(total - non_revenue_total) FILTER (WHERE status = 'COMPLETED' AND type = 'SALE'), 0)::float8 AS gross,
      COALESCE(SUM(total - non_revenue_total) FILTER (WHERE status = 'COMPLETED' AND type = 'RETURN'), 0)::float8 AS returns,
      COUNT(*) FILTER (WHERE status = 'COMPLETED' AND type = 'SALE')::int AS receipts
    FROM sales
    WHERE branch_id = ${branchId}::uuid
      AND business_date = ${day}::date
      AND sold_at <= (${now.toISOString()}::timestamptz AT TIME ZONE 'UTC')`);
  const r = rows[0] ?? { gross: 0, returns: 0, receipts: 0 };
  return { net: Math.round(Number(r.gross) - Number(r.returns)), receipts: Number(r.receipts) };
}

/** Son 24 saatteki en son satış anı; hangi iş gününe yazıldığına bakılmaz. */
async function lastSaleOf(tx: Tx, branchId: string, now: Date): Promise<Date | null> {
  const r = await tx.sale.aggregate({
    where: { branchId, status: 'COMPLETED', type: 'SALE', soldAt: { gt: new Date(now.getTime() - DAY), lte: now } },
    _max: { soldAt: true },
  });
  return r._max.soldAt;
}

/**
 * Şubenin aynı haftagününde son haftalardaki saatlik net cirosu ve satış
 * olan gün sayısı. Saatler kayıtlı iş gününün başından sayılır (0-47): gece
 * yarısından sonraki satış önceki iş günündeyse 24 ve üstü saattedir.
 */
export async function branchHourlyProfile(tx: Tx, branchId: string, dayStart: Date, timeZone: string, isoDow: number) {
  const from = new Date(dayStart.getTime() - PROFILE_WEEKS * 7 * DAY - DAY);
  const rows = await tx.$queryRaw<{ h: number; d: string; net: number }[]>(Prisma.sql`
    WITH b AS (
      SELECT (sold_at AT TIME ZONE 'UTC') AT TIME ZONE ${timeZone} AS local_at, business_date AS bday, type, total - non_revenue_total AS total
      FROM sales
      WHERE branch_id = ${branchId}::uuid
        AND status = 'COMPLETED'
        AND sold_at >= (${from.toISOString()}::timestamptz AT TIME ZONE 'UTC')
        AND sold_at < (${dayStart.toISOString()}::timestamptz AT TIME ZONE 'UTC')
    )
    SELECT FLOOR(EXTRACT(EPOCH FROM (local_at - bday::timestamp)) / 3600)::int AS h, to_char(bday, 'YYYY-MM-DD') AS d,
      SUM(CASE WHEN type = 'SALE' THEN total ELSE -total END)::float8 AS net
    FROM b
    WHERE EXTRACT(ISODOW FROM bday) = ${isoDow}
    GROUP BY 1, 2`);
  const hourly = new Array<number>(48).fill(0);
  const days = new Set<string>();
  for (const r of rows) {
    if (r.h >= 0 && r.h < 48) hourly[r.h] += Number(r.net);
    if (Number(r.net) > 0) days.add(r.d);
  }
  return { hourly, days: days.size };
}

/** Bir şubenin kayıtlı iş günündeki net cirosu ve fiş sayısı (satış raporlarıyla aynı). */
export async function branchDaySales(tx: Tx, branchId: string, day: Date) {
  const rows = await tx.$queryRaw<{ gross: number; returns: number; receipts: number }[]>(Prisma.sql`
    SELECT
      COALESCE(SUM(total - non_revenue_total) FILTER (WHERE status = 'COMPLETED' AND type = 'SALE'), 0)::float8 AS gross,
      COALESCE(SUM(total - non_revenue_total) FILTER (WHERE status = 'COMPLETED' AND type = 'RETURN'), 0)::float8 AS returns,
      COUNT(*) FILTER (WHERE status = 'COMPLETED' AND type = 'SALE')::int AS receipts
    FROM sales
    WHERE branch_id = ${branchId}::uuid AND business_date = ${day.toISOString().slice(0, 10)}::date`);
  const r = rows[0] ?? { gross: 0, returns: 0, receipts: 0 };
  return { net: Math.round(Number(r.gross) - Number(r.returns)), receipts: Number(r.receipts) };
}

/**
 * Kapanış açılıştan küçükse şube gece yarısını geçerek çalışır (ör. 18–02).
 * O zaman dünün kontrolü kapanıştan önce yapılamaz.
 */
/** Gün içi kontrol saati verilmezse: 13:00 açık saatteyse o, değilse açılıştan bir saat sonra. */
export function defaultIntradayFrom(h: { openHour: number; closeHour: number }): number {
  if (!validOpenHours(h)) return 13;
  if (hourInOpenHours(13, h)) return 13;
  const next = (h.openHour + 1) % 24;
  return hourInOpenHours(next, h) ? next : h.openHour;
}

export function validateHours(d: { openHour: number; closeHour: number; intradayFromHour: number; noSalesMinutes: number; checkHour: number }) {
  const hours = { openHour: d.openHour, closeHour: d.closeHour };
  if (!validOpenHours(hours)) throw new BadRequestException('Açılış ve kapanış saati aynı olamaz.');
  if (!hourInOpenHours(d.intradayFromHour, hours)) {
    throw new BadRequestException('Gün içi kontrol saati açılış ile kapanış arasında olmalı.');
  }
  if (crossesMidnight(hours) && d.checkHour < d.closeHour) {
    throw new BadRequestException('Şube gece yarısından sonra kapandığı için dünün kontrol saati kapanıştan sonra olmalı.');
  }
  if (d.noSalesMinutes !== 0 && d.noSalesMinutes < 30) throw new BadRequestException('Satış yok uyarısı en az 30 dakika olmalı (0: kapalı).');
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
        include: { business: { select: { name: true, timezone: true, currency: true } }, salesTarget: true },
        orderBy: [{ business: { name: 'asc' } }, { name: 'asc' }],
      });
      const since = new Date(Date.now() - (RECENT_DAYS + 1) * DAY);
      const results = branches.length
        ? await tx.branchSalesTargetResult.findMany({
            where: { branchId: { in: branches.map((b) => b.id) }, day: { gte: since } },
            orderBy: { day: 'desc' },
          })
        : [];
      const alerts = branches.length
        ? await tx.branchSalesAlert.findMany({
            where: { branchId: { in: branches.map((b) => b.id) }, day: { gte: since } },
            orderBy: { createdAt: 'desc' },
          })
        : [];
      const live = await liveBranchIds(tx, branches.map((b) => b.id), new Date());
      // İşletmenin birimi değiştiyse önceki birimde satışı olan günlerin sonucu yeni birimle gösterilmez.
      const other = branches.length
        ? await tx.$queryRaw<{ key: string }[]>(Prisma.sql`
            SELECT DISTINCT s.branch_id::text || ':' || to_char(s.business_date, 'YYYY-MM-DD') AS key
            FROM sales s JOIN branches b ON b.id = s.branch_id JOIN businesses w ON w.id = b.business_id
            WHERE s.branch_id = ANY(${branches.map((b) => b.id)}::uuid[]) AND s.business_date >= ${since.toISOString().slice(0, 10)}::date
              AND upper(trim(s.currency)) <> upper(trim(w.currency))`)
        : [];
      const foreign = new Set(other.map((r) => r.key));
      const sameUnit = (r: { branchId: string; day: Date }) => !foreign.has(`${r.branchId}:${r.day.toISOString().slice(0, 10)}`);
      return branches.map((b) => ({
        branchId: b.id,
        branchName: b.name,
        businessId: b.businessId,
        businessName: b.business.name,
        timeZone: b.timezone ?? b.business.timezone,
        canManage: access.coversBranch(MANAGE, { id: b.id, businessId: b.businessId }),
        /** Hedefin, sonuçların ve uyarıların birimi. */
        currency: currencyCode(b.business.currency),
        target: b.salesTarget ? toTargetView(b.salesTarget) : null,
        recent: results
          .filter((r) => r.branchId === b.id && sameUnit(r))
          .slice(0, RECENT_DAYS)
          .map((r) => ({
            day: r.day.toISOString().slice(0, 10),
            target: r.target,
            net: r.net,
            status: r.status,
            achievement: achievement(r.net, r.target),
          })),
        /** Kasa bağlantısı son 7 günde veri gönderdi mi (gün içi uyarılar yalnızca bunda çalışır). */
        live: live.has(b.id),
        alerts: alerts
          .filter((a) => a.branchId === b.id && sameUnit(a))
          .slice(0, 10)
          .map((a) => ({ day: a.day.toISOString().slice(0, 10), kind: a.kind, net: a.net, expected: a.expected, at: a.createdAt })),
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
        openHour: dto.openHour ?? 9,
        closeHour: dto.closeHour ?? 23,
        intradayEnabled: dto.intradayEnabled ?? false,
        intradayThresholdPct: dto.intradayThresholdPct ?? 80,
        intradayFromHour: dto.intradayFromHour ?? defaultIntradayFrom({ openHour: dto.openHour ?? 9, closeHour: dto.closeHour ?? 23 }),
        noSalesMinutes: dto.noSalesMinutes ?? 0,
        updatedById: access.userId,
      };
      validateHours(data);
      const row = await tx.branchSalesTarget.upsert({
        where: { accountId_branchId: { accountId: access.accountId, branchId } },
        create: { accountId: access.accountId, branchId, ...data },
        update: data,
      });
      await audit(tx, access, {
        action: 'sales.target_set',
        entityType: 'BRANCH',
        entityId: branchId,
        meta: {
          alertEnabled: data.alertEnabled,
          alertThresholdPct: data.alertThresholdPct,
          checkHour: data.checkHour,
          openHour: data.openHour,
          closeHour: data.closeHour,
          intradayEnabled: data.intradayEnabled,
          intradayThresholdPct: data.intradayThresholdPct,
          intradayFromHour: data.intradayFromHour,
          noSalesMinutes: data.noSalesMinutes,
        },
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

  /** İçe aktarma ve dışa aktarma için kapsamdaki aktif şubeler. */
  private async ioBranches(tx: Tx, access: Access) {
    const where = access.branchWhere(VIEW);
    if (!where) throw new ForbiddenException('Satışları görme yetkiniz yok.');
    return tx.branch.findMany({
      where: { AND: [where, { archivedAt: null, business: { archivedAt: null } }] },
      include: { business: { select: { name: true, timezone: true, currency: true } }, salesTarget: true },
      orderBy: [{ business: { name: 'asc' } }, { name: 'asc' }],
    });
  }

  /**
   * Hedefleri Excel'e aktarır. İkinci sayfada her şubenin son 4 haftadaki
   * aynı günün gerçekleşen ortalama net cirosu, işletmenin para biriminde
   * yer alır; başka birimdeki satış ortalamaya girmez.
   */
  async exportTargets(access: Access, now = new Date()) {
    return this.db.run(access, async (tx) => {
      const branches = await this.ioBranches(tx, access);
      const tl = (k: number) => Math.round(k) / 100;
      const targetRows = branches.map((b) => [
        b.business.name,
        b.name,
        b.id,
        ...(b.salesTarget ? b.salesTarget.dailyAmounts.map(tl) : WEEKDAY_LABELS.map(() => 0)),
        b.salesTarget?.alertThresholdPct ?? 100,
      ]);
      const from = new Date(now.getTime() - 28 * DAY);
      const actualRows = [];
      for (const b of branches) {
        const tz = b.timezone ?? b.business.timezone;
        const rows = await tx.$queryRaw<{ dow: number; net: number }[]>(Prisma.sql`
          SELECT EXTRACT(ISODOW FROM business_date)::int AS dow,
            (COALESCE(SUM(total - non_revenue_total) FILTER (WHERE type = 'SALE'), 0) - COALESCE(SUM(total - non_revenue_total) FILTER (WHERE type = 'RETURN'), 0))::float8 AS net
          FROM sales
          WHERE branch_id = ${b.id}::uuid AND status = 'COMPLETED' AND upper(trim(currency)) = ${currencyCode(b.business.currency)}
            AND sold_at >= (${from.toISOString()}::timestamptz AT TIME ZONE 'UTC')
            AND sold_at < (${now.toISOString()}::timestamptz AT TIME ZONE 'UTC')
          GROUP BY 1`);
        const byDow = new Map(rows.map((r) => [Number(r.dow), Number(r.net)]));
        actualRows.push([b.business.name, b.name, ...WEEKDAY_LABELS.map((_, i) => tl((byDow.get(i + 1) ?? 0) / 4)), moneyUnit(b.business.currency)]);
      }
      const body = buildXlsx([
        { name: 'Ciro hedefleri', rows: [EXPORT_HEADERS, ...targetRows], widths: [22, 22, 38, ...WEEKDAY_LABELS.map(() => 14), 18] },
        { name: 'Son 4 hafta ortalaması', rows: [['İşletme', 'Şube', ...WEEKDAY_LABELS, 'Para birimi'], ...actualRows], widths: [22, 22, ...WEEKDAY_LABELS.map(() => 14), 12] },
      ]);
      return { filename: `ciro-hedefleri-${now.toISOString().slice(0, 10)}.xlsx`, body, rows: branches.length };
    });
  }

  /**
   * Dosyadan okunan tabloyla hedefleri günceller. `dryRun` ise yalnız
   * önizleme döner (yeni, değişen, aynı, hatalı satırlar). Uygularken hatalı
   * satır varsa hiçbir şey yazılmaz; saat ve gün içi uyarı ayarları korunur.
   */
  async importTargets(access: Access, dto: ImportSalesTargetsDto) {
    return this.db.run(access, async (tx) => {
      const branches = await this.ioBranches(tx, access);
      const list: ImportBranch[] = branches.map((b) => ({
        id: b.id,
        name: b.name,
        businessName: b.business.name,
        canManage: access.coversBranch(MANAGE, { id: b.id, businessId: b.businessId }),
        current: b.salesTarget ? { dailyAmounts: b.salesTarget.dailyAmounts, alertThresholdPct: b.salesTarget.alertThresholdPct } : null,
      }));
      const plan = planImport(dto.rows, list);
      if (plan.missingColumns.length) {
        throw new BadRequestException({ statusCode: 400, code: 'TARGET_IMPORT_COLUMNS', message: tmsg('Dosyada şu sütunlar yok: {sutunlar}.', { sutunlar: plan.missingColumns.join(', ') }) });
      }
      const summary = {
        created: plan.rows.filter((r) => r.status === 'NEW').length,
        changed: plan.rows.filter((r) => r.status === 'CHANGED').length,
        same: plan.rows.filter((r) => r.status === 'SAME').length,
        errors: plan.rows.filter((r) => r.status === 'ERROR').length,
      };
      if (dto.dryRun) return { applied: false, summary, rows: plan.rows };
      if (summary.errors) {
        throw new BadRequestException({ statusCode: 400, code: 'TARGET_IMPORT_ERRORS', message: tmsg('{sayi} satırda hata var; önce düzeltin.', { sayi: summary.errors }), rows: plan.rows });
      }
      for (const r of plan.rows) {
        if (r.status !== 'NEW' && r.status !== 'CHANGED') continue;
        const data = { dailyAmounts: r.dailyAmounts!, alertThresholdPct: r.alertThresholdPct!, updatedById: access.userId };
        await tx.branchSalesTarget.upsert({
          where: { accountId_branchId: { accountId: access.accountId, branchId: r.branchId! } },
          create: { accountId: access.accountId, branchId: r.branchId!, ...data },
          update: data,
        });
      }
      await audit(tx, access, { action: 'sales.targets_imported', entityType: 'BRANCH', entityId: null, meta: { ...summary, fileName: dto.fileName ?? null } });
      return { applied: true, summary, rows: plan.rows };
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
      // Satış ve kasa modülü kapalıysa hedef kontrolü ve uyarılar çalışmaz.
      if (!(await isModuleEnabled(tx, 'SALES'))) return [];
      const targets = await tx.branchSalesTarget.findMany({
        where: { alertEnabled: true, branch: { archivedAt: null, business: { archivedAt: null } } },
        include: { branch: { include: { business: { select: { timezone: true, currency: true } } } } },
      });
      const out: { accountId: string; branchId: string; day: string; status: TargetStatus; notified: number }[] = [];
      for (const t of targets) {
        const tz = t.branch.timezone ?? t.branch.business.timezone;
        const local = localDayHour(now, tz);
        if (local.hour < t.checkHour) continue;
        const day = new Date(parseDay(local.day)!.getTime() - DAY);
        const dayStr = day.toISOString().slice(0, 10);
        // Kesim saati gelmeden dünün iş günü sürer: eksik rakam kesin sonuç yazılmaz.
        if (recordedClock(now, tz, recordedDayShift(t.branch.dayCutoffHour, t)).day <= dayStr) continue;
        const target = targetOn(t.dailyAmounts, day);
        if (!target) continue;
        const done = await tx.branchSalesTargetResult.findUnique({ where: { branchId_day: { branchId: t.branchId, day } } });
        if (done) continue;
        // Kıyaslanamayan güne sonuç yazılmaz: ne "tuttu" ne "altında" denir.
        const unit = await targetUnit(tx, t.branchId, dayStr, t.branch.business.currency);
        if (unit === null) continue;
        const { net, receipts } = await branchDaySales(tx, t.branchId, day);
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
            body: `Net ciro ${formatTl(net, unit)}, hedef ${formatTl(target, unit)} (%${achievement(net, target).toLocaleString('tr-TR')}).`,
            entityType: 'BRANCH',
            entityId: t.branchId,
            branchId: t.branchId,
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

  /** Bütün hesaplarda gün içi uyarılar. Zamanlayıcı ve testler çağırır. */
  async runIntradayChecks(now = new Date()) {
    const rows = await this.db.run({}, (tx) =>
      tx.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT sales_target_alert_account_ids AS id FROM sales_target_alert_account_ids()`),
    );
    const results: IntradayOutcome[] = [];
    for (const { id } of rows) {
      try {
        results.push(...(await this.checkIntraday(id, now)));
      } catch (e) {
        this.logger.error(`Gün içi kontrol hatası (${id}): ${(e as Error).message}`);
      }
    }
    return results;
  }

  /**
   * Bir hesabın şubelerinde gün içi kontrol. Yalnızca açık saatte, açık
   * günde ve kasa bağlantısı canlı olan şubelerde çalışır. Her uyarı
   * `branch_sales_alerts`a bir kez yazılır; aynı uyarı ikinci kez gitmez.
   */
  async checkIntraday(accountId: string, now = new Date()): Promise<IntradayOutcome[]> {
    return this.db.run({ accountId }, async (tx) => {
      const account = await tx.account.findUnique({ where: { id: accountId } });
      if (!account) return [];
      const state = effectiveAccountState(account, now);
      if (state.status !== 'TRIAL' && state.status !== 'ACTIVE') return [];
      // Satış ve kasa modülü kapalıysa hedef kontrolü ve uyarılar çalışmaz.
      if (!(await isModuleEnabled(tx, 'SALES'))) return [];
      const targets = await tx.branchSalesTarget.findMany({
        where: {
          OR: [{ intradayEnabled: true }, { noSalesMinutes: { gt: 0 } }],
          branch: { archivedAt: null, business: { archivedAt: null } },
        },
        include: { branch: { include: { business: { select: { timezone: true, currency: true } } } } },
      });
      const live = await liveBranchIds(tx, targets.map((t) => t.branchId), now);
      const out: IntradayOutcome[] = [];
      for (const t of targets) {
        if (!live.has(t.branchId)) continue;
        const tz = t.branch.timezone ?? t.branch.business.timezone;
        const hours = { openHour: t.openHour, closeHour: t.closeHour };
        const venue = businessClock(now, tz, hours);
        if (!venue.open) continue;
        // Ciro ve hedef kayıtlı iş gününe göredir: kesim saatinden önce hâlâ önceki gündür.
        const shift = recordedDayShift(t.branch.dayCutoffHour, hours);
        const local = recordedClock(now, tz, shift);
        const day = parseDay(local.day)!;
        const weekday = weekdayIndex(day);
        const sofar = await branchSalesSoFar(tx, t.branchId, local.day, now);
        const recipients = () => membersCoveringBranch(tx, accountId, VIEW, { id: t.branchId, businessId: t.branch.businessId });
        const link = (d: string) => `/panel?gun=${d}&sube=${t.branchId}`;

        const target = targetOn(t.dailyAmounts, day);
        const fromMinute = t.intradayFromHour * 60 + (t.intradayFromHour * 60 < shift ? MINUTES_PER_DAY : 0);
        if (t.intradayEnabled && target && local.minute >= fromMinute) {
          const key = { branchId_day_kind_ref: { branchId: t.branchId, day, kind: 'BEHIND_TARGET' as const, ref: '' } };
          if (!(await tx.branchSalesAlert.findUnique({ where: key }))) {
            const profile = await branchHourlyProfile(tx, t.branchId, zonedInstant(local.day, shift, tz), tz, weekday + 1);
            const share = expectedShare(hours, local.minute, profile.hourly, profile.days, shift);
            const expected = expectedSoFar(target, share);
            const behind = isBehind({ net: sofar.net, receipts: sofar.receipts, expected, thresholdPct: t.intradayThresholdPct });
            const unit = behind ? await targetUnit(tx, t.branchId, local.day, t.branch.business.currency) : null;
            if (unit !== null) {
              const created = await tx.branchSalesAlert.createMany({
                data: [{ accountId, branchId: t.branchId, day, kind: 'BEHIND_TARGET', ref: '', net: sofar.net, expected }],
                skipDuplicates: true,
              });
              if (created.count) {
                const notified = await this.notifications.notify(tx, accountId, {
                  kind: 'SALES_BEHIND_TARGET',
                  title: `${t.branch.name}: bugünkü ciro hedefin gerisinde`,
                  body:
                    `Saat ${formatMinute(local.minute)} itibarıyla net ciro ${formatTl(sofar.net, unit)}, bu saate kadar beklenen ${formatTl(expected, unit)} ` +
                    `(%${achievement(sofar.net, expected).toLocaleString('tr-TR')}). Günlük hedef ${formatTl(target, unit)}.`,
                  entityType: 'BRANCH',
                  entityId: t.branchId,
                  branchId: t.branchId,
                  link: link(local.day),
                  recipients: await recipients(),
                });
                await tx.branchSalesAlert.update({ where: key, data: { notifiedCount: notified } });
                out.push({ accountId, branchId: t.branchId, day: local.day, kind: 'BEHIND_TARGET', net: sofar.net, expected, notified });
              }
            }
          }
        }

        // Sessizlik şubenin açıldığı günde aranır; hep açık şubede açılış yoktur, kayıtlı iş günü kullanılır.
        const allDay = roundTheClock(hours);
        const open = allDay ? local : venue;
        const openDay = parseDay(open.day)!;
        if (t.noSalesMinutes > 0 && isOpenDay(t.dailyAmounts, weekdayIndex(openDay))) {
          const lastSaleAt = await lastSaleOf(tx, t.branchId, now);
          const last = lastSaleAt ? (allDay ? recordedClock(lastSaleAt, tz, shift) : businessClock(lastSaleAt, tz, hours)) : null;
          const daysAgo = last ? (openDay.getTime() - parseDay(last.day)!.getTime()) / DAY : 0;
          // Hep açık şubede gün dönümü satışı kesmez: dün de açıksa sessizlik son satıştan sayılır.
          const through = allDay && isOpenDay(t.dailyAmounts, weekdayIndex(new Date(openDay.getTime() - DAY)));
          const gap = noSalesGap({
            hours,
            minuteOfDay: open.minute,
            lastSaleMinute: last && (daysAgo === 0 || through) ? last.minute - daysAgo * MINUTES_PER_DAY : null,
            lastSaleAt,
            limitMinutes: t.noSalesMinutes,
            span: allDay ? { open: last && through ? -Infinity : shift, close: Infinity } : undefined,
          });
          // Gün dönümünde aynı sessizlik için yeniden bildirim gitmez.
          const told = gap?.since === 'sale' && (await tx.branchSalesAlert.findFirst({ where: { branchId: t.branchId, kind: 'NO_SALES', ref: gap.ref }, select: { id: true } }));
          if (gap && !told) {
            const { net } = open.day === local.day ? sofar : await branchSalesSoFar(tx, t.branchId, open.day, now);
            const created = await tx.branchSalesAlert.createMany({
              data: [{ accountId, branchId: t.branchId, day: openDay, kind: 'NO_SALES', ref: gap.ref, net, expected: null }],
              skipDuplicates: true,
            });
            if (created.count) {
              const body =
                gap.since === 'open'
                  ? `Açılıştan (${formatMinute(allDay ? shift : t.openHour * 60)}) beri hiç satış gelmedi. Kasa ya da bağlantı sorunu olabilir.`
                  : `Son satış saat ${formatMinute(localClock(lastSaleAt!, tz).minute)}. Kasa ya da bağlantı sorunu olabilir.`;
              const notified = await this.notifications.notify(tx, accountId, {
                kind: 'SALES_NO_ACTIVITY',
                title: `${t.branch.name}: ${formatDuration(gap.silentMinutes)} satış yok`,
                body,
                entityType: 'BRANCH',
                entityId: t.branchId,
                branchId: t.branchId,
                link: link(open.day),
                recipients: await recipients(),
              });
              await tx.branchSalesAlert.update({
                where: { branchId_day_kind_ref: { branchId: t.branchId, day: openDay, kind: 'NO_SALES', ref: gap.ref } },
                data: { notifiedCount: notified },
              });
              out.push({ accountId, branchId: t.branchId, day: open.day, kind: 'NO_SALES', net, expected: null, notified });
            }
          }
        }
      }
      return out;
    });
  }
}
