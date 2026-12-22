/**
 * Genel bakış: günlük satış kartları ve personel maliyetinin ciroya oranı.
 *
 * Üç gün karşılaştırılır: seçilen gün (varsayılan bugün), bir önceki gün ve
 * geçen haftanın aynı günü. Seçilen gün bugünse önceki günler için "aynı
 * saate kadar" rakamları da verilir; yarım günü tam günle kıyaslamamak için.
 *
 * Yetki:
 *  - Satış rakamları SALES_VIEW kapsamındaki şubelerden gelir.
 *  - Personel maliyeti PAYROLL_VIEW kapsamındaki şubelerden gelir.
 *  - Oran yalnızca iki izinle birden görülen şubelerde hesaplanır; böylece
 *    ciroyu göremeyen maliyet oranından ciroyu, ücreti göremeyen oranından
 *    maliyeti çıkaramaz (oran, iki izni de olmayana hiç gösterilmez).
 *  - İkisi de yoksa 403.
 * Ciro satışın kayıtlı iş gününe yazılır ve ciro dışı tutarı saymaz (satış
 * raporlarıyla aynı). Gün verilmezse her şubenin süren iş günü alınır: kesim
 * saatinden önce hâlâ önceki gündür. Personel süresi her şubenin kendi saat dilimindeki
 * takvim gününden gelir. Arşivlenmiş şubeler dahil edilmez.
 *
 * Üç günün satışlarında birden çok para birimi varsa satış ve hedef null
 * gelir, seçilen gün para birimi başına verilir. Maliyetin birimi işletme
 * ayarıdır; satışın biriminden farklıysa oran hesaplanmaz.
 */
import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { readLayer } from '../pos/settings';
import { Prisma } from '@prisma/client';

import { Access } from '../access/access';
import { PrismaService, Tx } from '../db/prisma.service';
import { localClock, recordedClock, recordedDayShift, zonedInstant } from '../common/clock';
import { costRatio, LaborFigures, laborFor, RateBook } from '../payroll/cost';
import { dayStartIn } from '../reports/period';
import { expectedShare, expectedSoFar } from '../sales/intraday';
import { achievement, targetOn, weekdayIndex } from '../sales/targets';
import { branchHourlyProfile } from '../sales/targets.service';
import { dayIn, parseDay } from '../workforce/dates';
import { BREAK_SELECT } from '../workforce/breaks';
import { type CurrencyInfo, NO_CURRENCY, resolve, settingDiffers } from '../sales/currency';
import { currencyTotals, FOUND_CURRENCIES, isMixed, laborCurrency, NO_SALES_MONEY, type SalesMoney } from './overview-currency';

const DAY = 86_400_000;
const DEFAULT_TZ = 'Europe/Istanbul';

export interface OverviewQuery {
  day?: string;
  businessId?: string;
  branchId?: string;
}

interface OvBranch {
  id: string;
  name: string;
  businessId: string;
  businessName: string;
  timezone: string;
  /** Kayıtlı iş gününün kayması (dakika) ve şu an süren iş günü. */
  shift: number;
  today: string;
  /** İşletmenin bugünkü para birimi ayarı. */
  currency: string;
}

export const DAY_KEYS = ['day', 'previousDay', 'lastWeek'] as const;
export type DayKey = (typeof DAY_KEYS)[number];
const SAME_TIME_KEYS = ['previousDaySameTime', 'lastWeekSameTime'] as const;
type SameTimeKey = (typeof SAME_TIME_KEYS)[number];
type WindowKey = DayKey | SameTimeKey;

export interface SalesFigures {
  net: number;
  gross: number;
  returns: number;
  receipts: number;
  avgBasket: number;
  cancelledCount: number;
}

/**
 * Ortalama sepetin tabanı (işletme ayarıyla cari/ikram adisyonları dışarıda
 * kalabilir). Yanıt biçimini değiştirmemek için rakamların dışında tutulur.
 */
const basketOf = new WeakMap<SalesFigures, { gross: number; receipts: number }>();

/** İşletme ayarı açıksa ortalama sepet cari hesaba yazılan ve tamamı ikram adisyonlar olmadan hesaplanır. */
export function basketBasis(gross: number, receipts: number, plainGross: number, plainReceipts: number, exclude: boolean) {
  const g = exclude ? plainGross : gross;
  const r = exclude ? plainReceipts : receipts;
  return { basketGross: g, basketReceipts: r, avgBasket: r ? Math.round(g / r) : 0 };
}

function withBasket(fig: SalesFigures, gross: number, receipts: number): SalesFigures {
  basketOf.set(fig, { gross, receipts });
  return fig;
}

export type LaborDay = Omit<LaborFigures, 'missingRate'> & {
  /** Personel maliyeti / net ciro (%), yalnızca ciro da görülebiliyorsa. */
  ratio: number | null;
};

const num = (v: unknown) => (v === null || v === undefined ? 0 : Number(v));
const emptySales = (): SalesFigures => ({ net: 0, gross: 0, returns: 0, receipts: 0, avgBasket: 0, cancelledCount: 0 });

function addSales(a: SalesFigures, b: SalesFigures): SalesFigures {
  const gross = a.gross + b.gross;
  const receipts = a.receipts + b.receipts;
  const ba = basketOf.get(a) ?? { gross: a.gross, receipts: a.receipts };
  const bb = basketOf.get(b) ?? { gross: b.gross, receipts: b.receipts };
  const basketGross = ba.gross + bb.gross;
  const basketReceipts = ba.receipts + bb.receipts;
  return withBasket({
    net: a.net + b.net,
    gross,
    returns: a.returns + b.returns,
    receipts,
    avgBasket: basketReceipts ? Math.round(basketGross / basketReceipts) : 0,
    cancelledCount: a.cancelledCount + b.cancelledCount,
  }, basketGross, basketReceipts);
}

@Injectable()
export class OverviewService {
  constructor(private readonly db: PrismaService) {}

  /**
   * İzinle kapsanan, filtreye uyan aktif şubeler. Filtre bu izinle
   * kapsanmıyorsa null (o bölüm gösterilmez).
   */
  private async branches(tx: Tx, access: Access, permission: string, q: OverviewQuery, now: Date): Promise<OvBranch[] | null> {
    const where = access.branchWhere(permission);
    if (!where) return null;
    const rows = await tx.branch.findMany({
      where: { AND: [where, { archivedAt: null, business: { archivedAt: null } }] },
      include: { business: { select: { name: true, timezone: true, currency: true } }, salesTarget: { select: { openHour: true, closeHour: true } } },
      orderBy: [{ business: { name: 'asc' } }, { name: 'asc' }],
    });
    let list: OvBranch[] = rows.map((b) => {
      const timezone = b.timezone ?? b.business.timezone;
      const shift = recordedDayShift(b.dayCutoffHour, b.salesTarget);
      return { id: b.id, name: b.name, businessId: b.businessId, businessName: b.business.name, timezone, shift, today: recordedClock(now, timezone, shift).day, currency: b.business.currency };
    });
    if (q.businessId) {
      list = list.filter((b) => b.businessId === q.businessId);
      if (!list.length && !access.coversBusiness(permission, q.businessId)) return null;
    }
    if (q.branchId) {
      list = list.filter((b) => b.id === q.branchId);
      if (!list.length) return null;
    }
    return list;
  }

  async daily(access: Access, q: OverviewQuery, now = new Date()) {
    const canSales = access.has('SALES_VIEW');
    const canPay = access.has('PAYROLL_VIEW');
    if (!canSales && !canPay) throw new ForbiddenException('Satış ya da personel maliyeti görme yetkiniz yok.');
    return this.db.run(access, async (tx) => {
      if (q.businessId) {
        const b = await tx.business.findUnique({ where: { id: q.businessId }, select: { id: true } });
        if (!b) throw new NotFoundException('İşletme bulunamadı.');
      }
      if (q.branchId) {
        const b = await tx.branch.findUnique({ where: { id: q.branchId }, select: { id: true } });
        if (!b) throw new NotFoundException('Şube bulunamadı.');
      }
      const salesBranches = canSales ? await this.branches(tx, access, 'SALES_VIEW', q, now) : null;
      const payBranches = canPay ? await this.branches(tx, access, 'PAYROLL_VIEW', q, now) : null;
      if (!salesBranches && !payBranches) throw new ForbiddenException('Bu işletme ya da şubeyi göremezsiniz.');

      const timeZone = (salesBranches?.[0] ?? payBranches?.[0])?.timezone ?? DEFAULT_TZ;
      const all = [...(salesBranches ?? []), ...(payBranches ?? [])];
      const latest = (days: string[]) => days.reduce((a, d) => (d > a ? d : a), days[0] ?? dayIn(now, timeZone));
      const todayStr = latest(all.map((b) => b.today));
      const dayStr = q.day ?? todayStr;
      const dayDate = parseDay(dayStr);
      if (!dayDate) throw new BadRequestException('Tarih geçersiz (YYYY-AA-GG).');
      // Gece yarısından sonra takvimin bugünü seçilebilir; kesim saatine kadar boştur.
      if (dayStr > latest(all.map((b) => dayIn(now, b.timezone)))) throw new BadRequestException('Gelecekteki bir gün seçilemez.');
      const isToday = dayStr === todayStr;
      const datesOf = (day: Date): Record<DayKey, Date> => ({
        day,
        previousDay: new Date(day.getTime() - DAY),
        lastWeek: new Date(day.getTime() - 7 * DAY),
      });
      const dates = datesOf(dayDate);
      const windowsOf = (b: OvBranch) => {
        // Gün seçilmediyse her şube kendi süren iş günüyle sayılır.
        const dates = datesOf(q.day ? dayDate : parseDay(b.today)!);
        const w = {} as Record<WindowKey, { start: Date; end: Date; day: Date } | undefined>;
        for (const k of DAY_KEYS) {
          w[k] = { start: dayStartIn(dates[k], b.timezone), end: dayStartIn(new Date(dates[k].getTime() + DAY), b.timezone), day: dates[k] };
        }
        if (isToday) {
          const elapsed = Math.max(0, now.getTime() - w.day!.start.getTime());
          w.previousDaySameTime = { start: w.previousDay!.start, end: new Date(w.previousDay!.start.getTime() + elapsed), day: dates.previousDay };
          w.lastWeekSameTime = { start: w.lastWeek!.start, end: new Date(w.lastWeek!.start.getTime() + elapsed), day: dates.lastWeek };
        }
        return w;
      };

      const read = salesBranches ? await this.sales(tx, salesBranches, windowsOf, isToday) : null;
      const info = read && salesBranches ? resolve(read.found, salesBranches.map((b) => b.currency)) : NO_CURRENCY;
      const mixed = isMixed(info);
      const dayOf = (b: OvBranch) => windowsOf(b).day!.day.toISOString().slice(0, 10);
      const money: SalesMoney = mixed && salesBranches
        ? { ...info, currencyTotals: await currencyTotals(tx, salesBranches.map((b) => ({ branchId: b.id, from: dayOf(b), to: dayOf(b) }))) }
        : { ...NO_SALES_MONEY, ...info };
      const sales = mixed ? null : (read?.figures ?? null);
      const paid = payBranches ? await this.labor(tx, payBranches, windowsOf, now, sales, info.currency) : null;
      const target = sales && salesBranches ? await this.targets(tx, salesBranches, (b) => windowsOf(b).day!.day, sales, isToday ? now : null, info) : null;
      const hourly = sales && salesBranches ? await this.hourly(tx, salesBranches, windowsOf, isToday ? now : null) : null;

      return {
        day: dayStr,
        previousDay: dates.previousDay.toISOString().slice(0, 10),
        lastWeekDay: dates.lastWeek.toISOString().slice(0, 10),
        timeZone,
        isToday,
        asOf: now.toISOString(),
        sales: sales ? { ...sales, hourly } : null,
        labor: paid?.labor ?? null,
        target,
        ...money,
        laborCurrency: paid?.info.currency ?? null,
        laborCurrencies: paid?.info.currencies ?? [],
      };
    }, { snapshot: true });
  }

  /**
   * Seçilen günün ciro hedefleri (şube hedefi tanımlanmışsa). Toplam hedef
   * yalnızca hedefi olan şubelerin cirosuyla karşılaştırılır. Hedef işletme
   * ayarındaki birimdedir; satışların biriminden farklıysa kart gelmez.
   *
   * Bugün seçiliyse her şube için "bu saate kadar beklenen" ciro da
   * hesaplanır: günlük hedefin, şubenin son haftalardaki aynı günde bu saate
   * kadar yaptığı payı (gün içi hedef uyarısıyla aynı hesap, bkz.
   * sales/intraday.ts). Seçilen iş günü henüz başlamadıysa beklenen 0'dır.
   */
  private async targets(
    tx: Tx,
    branches: OvBranch[],
    dayOf: (b: OvBranch) => Date,
    sales: NonNullable<Awaited<ReturnType<OverviewService['sales']>>>['figures'],
    now: Date | null,
    info: CurrencyInfo,
  ) {
    const rows = await tx.branchSalesTarget.findMany({
      where: { branchId: { in: branches.map((b) => b.id) } },
      select: { branchId: true, dailyAmounts: true, openHour: true, closeHour: true },
    });
    const net = new Map(sales.branches.map((b) => [b.id, b.day.net]));
    const branchOf = new Map(branches.map((b) => [b.id, b]));
    const list: { branchId: string; target: number; net: number; achievement: number; expectedNow: number | null }[] = [];
    for (const r of rows) {
      const b = branchOf.get(r.branchId)!;
      const day = dayOf(b);
      const target = targetOn(r.dailyAmounts, day);
      if (target === null) continue;
      const n = net.get(r.branchId) ?? 0;
      let expectedNow: number | null = null;
      if (now) {
        const dayStr = day.toISOString().slice(0, 10);
        const local = recordedClock(now, b.timezone, b.shift);
        if (local.day !== dayStr) {
          expectedNow = local.day < dayStr ? 0 : target;
        } else {
          const profile = await branchHourlyProfile(tx, r.branchId, zonedInstant(dayStr, b.shift, b.timezone), b.timezone, weekdayIndex(day) + 1);
          expectedNow = expectedSoFar(target, expectedShare(r, local.minute, profile.hourly, profile.days, b.shift));
        }
      }
      list.push({ branchId: r.branchId, target, net: n, achievement: achievement(n, target), expectedNow });
    }
    if (!list.length || settingDiffers(info, list.map((r) => branchOf.get(r.branchId)!.currency))) return null;
    const target = list.reduce((a, r) => a + r.target, 0);
    const n = list.reduce((a, r) => a + r.net, 0);
    const expectedNow = now ? list.reduce((a, r) => a + (r.expectedNow ?? 0), 0) : null;
    return { target, net: n, achievement: achievement(n, target), expectedNow, branches: list };
  }

  /**
   * Saatlik net ciro: seçilen iş günü ve geçen haftanın aynı günü, şubenin
   * saatiyle (0-23; gece yarısını geçen satış 1, 2 gibi kendi saatindedir).
   * Bugün seçiliyse `currentHour` şu anki saattir (grafikte henüz bitmemiş saat).
   * Gece yarısından sonra süren iş gününde null'dır: akşam saatleri gelecek değildir.
   */
  private async hourly(
    tx: Tx,
    branches: OvBranch[],
    windowsOf: (b: OvBranch) => Partial<Record<WindowKey, { day: Date }>>,
    now: Date | null,
  ) {
    const keys: DayKey[] = ['day', 'lastWeek'];
    const out: Record<'day' | 'lastWeek', number[]> = { day: new Array<number>(24).fill(0), lastWeek: new Array<number>(24).fill(0) };
    const values: Prisma.Sql[] = [];
    let currentHour: number | null = null;
    for (const b of branches) {
      const w = windowsOf(b);
      for (const k of keys) {
        values.push(Prisma.sql`(${b.id}::uuid, ${k}::text, ${b.timezone}::text, ${w[k]!.day.toISOString().slice(0, 10)}::date)`);
      }
      if (now && b === branches[0]) {
        const local = localClock(now, b.timezone);
        currentHour = local.day === w.day!.day.toISOString().slice(0, 10) ? Math.floor(local.minute / 60) : null;
      }
    }
    if (values.length) {
      const rows = await tx.$queryRaw<{ k: string; h: number; net: number }[]>(Prisma.sql`
        WITH w(branch_id, k, tz, d) AS (VALUES ${Prisma.join(values)})
        SELECT w.k, EXTRACT(HOUR FROM (s.sold_at AT TIME ZONE 'UTC') AT TIME ZONE w.tz)::int AS h,
          SUM((CASE WHEN s.type = 'SALE' THEN 1 ELSE -1 END) * (s.total - s.non_revenue_total))::float8 AS net
        FROM w JOIN sales s ON s.branch_id = w.branch_id AND s.business_date = w.d AND s.status = 'COMPLETED'
        GROUP BY 1, 2`);
      for (const r of rows) {
        const series = out[r.k as 'day' | 'lastWeek'];
        if (series) series[Number(r.h)] += Math.round(Number(r.net));
      }
    }
    return { ...out, currentHour };
  }

  private async sales(
    tx: Tx,
    branches: OvBranch[],
    windowsOf: (b: OvBranch) => Partial<Record<WindowKey, { end: Date; day: Date }>>,
    isToday: boolean,
  ) {
    const keys: WindowKey[] = isToday ? [...DAY_KEYS, ...SAME_TIME_KEYS] : [...DAY_KEYS];
    const values: Prisma.Sql[] = [];
    for (const b of branches) {
      const w = windowsOf(b);
      for (const k of keys) {
        const x = w[k]!;
        // Tam günü iş günü belirler; yalnız "aynı saate kadar" rakamı saatle kesilir.
        const until = k === 'previousDaySameTime' || k === 'lastWeekSameTime' ? x.end.toISOString() : null;
        values.push(Prisma.sql`(${b.id}::uuid, ${k}::text, ${x.day.toISOString().slice(0, 10)}::date, (${until}::timestamptz AT TIME ZONE 'UTC'))`);
      }
    }
    const byBranch = new Map<string, Record<string, SalesFigures>>();
    let lastSaleAt: Date | null = null;
    const found: string[] = [];
    if (values.length) {
      const rows = await tx.$queryRaw<Record<string, unknown>[]>(Prisma.sql`
        WITH w(branch_id, k, d, until) AS (VALUES ${Prisma.join(values)})
        SELECT w.branch_id, w.k,
          COALESCE(SUM(s.total - s.non_revenue_total) FILTER (WHERE s.status = 'COMPLETED' AND s.type = 'SALE'), 0)::float8 AS gross,
          COALESCE(SUM(s.total - s.non_revenue_total) FILTER (WHERE s.status = 'COMPLETED' AND s.type = 'RETURN'), 0)::float8 AS returns,
          COUNT(s.id) FILTER (WHERE s.status = 'COMPLETED' AND s.type = 'SALE')::int AS receipts,
          COUNT(s.id) FILTER (WHERE s.status = 'CANCELLED')::int AS cancelled,
          COALESCE(SUM(s.total - s.non_revenue_total) FILTER (WHERE s.status = 'COMPLETED' AND s.type = 'SALE' AND s.total > 0
            AND NOT EXISTS (SELECT 1 FROM sale_payments p WHERE p.sale_id = s.id AND p.method = 'ACCOUNT')), 0)::float8 AS plain_gross,
          COUNT(s.id) FILTER (WHERE s.status = 'COMPLETED' AND s.type = 'SALE' AND s.total > 0
            AND NOT EXISTS (SELECT 1 FROM sale_payments p WHERE p.sale_id = s.id AND p.method = 'ACCOUNT'))::int AS plain_receipts,
          ${FOUND_CURRENCIES} AS currencies
        FROM w JOIN sales s ON s.branch_id = w.branch_id AND s.business_date = w.d AND (w.until IS NULL OR s.sold_at < w.until)
        GROUP BY 1, 2`);
      const businessIds = [...new Set(branches.map((b) => b.businessId))];
      const posSettings = await tx.posSettings.findMany({ where: { businessId: { in: businessIds } }, select: { businessId: true, settings: true } });
      const excluding = new Set(posSettings.filter((p) => readLayer(p.settings).averageExcludesAccountAndTreat === true).map((p) => p.businessId));
      const businessOf = new Map(branches.map((b) => [b.id, b.businessId]));
      for (const r of rows) {
        found.push(...((r.currencies as string[] | null) ?? []));
        const gross = num(r.gross);
        const returns = num(r.returns);
        const receipts = num(r.receipts);
        const exclude = excluding.has(businessOf.get(String(r.branch_id)) ?? '');
        const basis = basketBasis(gross, receipts, num(r.plain_gross), num(r.plain_receipts), exclude);
        const fig = withBasket({ net: gross - returns, gross, returns, receipts, avgBasket: basis.avgBasket, cancelledCount: num(r.cancelled) }, basis.basketGross, basis.basketReceipts);
        const id = String(r.branch_id);
        const m = byBranch.get(id) ?? {};
        m[String(r.k)] = fig;
        byBranch.set(id, m);
      }
      const last = await tx.sale.aggregate({ where: { branchId: { in: branches.map((b) => b.id) } }, _max: { soldAt: true } });
      lastSaleAt = last._max.soldAt ?? null;
    }
    type Row = Record<DayKey, SalesFigures> & Partial<Record<SameTimeKey, SalesFigures>>;
    const pick = (id: string): Row => {
      const m = byBranch.get(id) ?? {};
      const out = {} as Row;
      for (const k of keys) out[k] = m[k] ?? emptySales();
      return out;
    };
    const branchRows = branches.map((b) => ({ id: b.id, name: b.name, businessId: b.businessId, businessName: b.businessName, ...pick(b.id) }));
    const total = {} as Row;
    for (const k of keys) total[k] = branchRows.reduce((a, r) => addSales(a, r[k]!), emptySales());
    const figures = {
      lastSaleAt: lastSaleAt ? lastSaleAt.toISOString() : null,
      total: { ...total, previousDaySameTime: total.previousDaySameTime ?? null, lastWeekSameTime: total.lastWeekSameTime ?? null },
      branches: branchRows.map((r) => ({ ...r, previousDaySameTime: r.previousDaySameTime ?? null, lastWeekSameTime: r.lastWeekSameTime ?? null })),
    };
    return { figures, found };
  }

  private async labor(
    tx: Tx,
    branches: OvBranch[],
    windowsOf: (b: OvBranch) => Partial<Record<WindowKey, { start: Date; end: Date; day: Date }>>,
    now: Date,
    sales: Awaited<ReturnType<OverviewService['sales']>>['figures'] | null,
    salesCurrency: string | null,
  ) {
    const ids = branches.map((b) => b.id);
    const wins = new Map(branches.map((b) => [b.id, windowsOf(b)]));
    let from = Infinity;
    let to = -Infinity;
    for (const w of wins.values()) {
      for (const k of DAY_KEYS) {
        from = Math.min(from, w[k]!.start.getTime());
        to = Math.max(to, w[k]!.end.getTime());
      }
    }
    const lo = new Date(from);
    const hi = new Date(to);
    const [records, shifts] = ids.length
      ? await Promise.all([
          tx.attendanceRecord.findMany({
            where: { branchId: { in: ids }, clockInAt: { lt: hi }, OR: [{ clockOutAt: null }, { clockOutAt: { gt: lo } }] },
            select: { membershipId: true, branchId: true, clockInAt: true, clockOutAt: true, breaks: BREAK_SELECT },
          }),
          tx.shift.findMany({
            where: { branchId: { in: ids }, startsAt: { lt: hi }, endsAt: { gt: lo } },
            select: { membershipId: true, branchId: true, startsAt: true, endsAt: true },
          }),
        ])
      : [[], []];
    const people = [...new Set([...records.map((r) => r.membershipId), ...shifts.map((s) => s.membershipId)])];
    const rates = people.length
      ? await tx.memberPayRate.findMany({
          where: { membershipId: { in: people } },
          select: { membershipId: true, payType: true, amount: true, monthlyHours: true, effectiveFrom: true },
        })
      : [];
    const book = new RateBook(rates);
    const missing = new Set<string>();

    const empty = (): LaborDay => ({ cost: 0, minutes: 0, plannedCost: 0, plannedMinutes: 0, openRecords: 0, ratio: null });
    const costs = new Map(branches.map((b) => {
      const w = wins.get(b.id)!;
      const recs = records.filter((r) => r.branchId === b.id);
      const shs = shifts.filter((s) => s.branchId === b.id);
      return [b.id, DAY_KEYS.map((k) => laborFor(w[k]!, recs, shs, book, now))];
    }));
    const info = laborCurrency(branches, new Set([...costs].filter(([, days]) => days.some((f) => f.cost || f.plannedCost)).map(([id]) => id)));
    if (isMixed(info)) return { info, labor: null };
    // Oran yalnız aynı para biriminde anlamlıdır.
    if (info.currency !== salesCurrency) sales = null;
    const salesOf = new Map((sales?.branches ?? []).map((b) => [b.id, b]));
    const branchRows = branches.map((b) => {
      const row = { id: b.id, name: b.name, businessId: b.businessId, businessName: b.businessName } as {
        id: string;
        name: string;
        businessId: string;
        businessName: string;
      } & Record<DayKey, LaborDay>;
      for (const [i, k] of DAY_KEYS.entries()) {
        const fig = costs.get(b.id)![i];
        fig.missingRate.forEach((m) => missing.add(m));
        const s = salesOf.get(b.id);
        row[k] = {
          cost: fig.cost,
          minutes: fig.minutes,
          plannedCost: fig.plannedCost,
          plannedMinutes: fig.plannedMinutes,
          openRecords: fig.openRecords,
          ratio: s ? costRatio(fig.cost, s[k].net) : null,
        };
      }
      return row;
    });
    const total = {} as Record<DayKey, LaborDay>;
    for (const k of DAY_KEYS) {
      const t = empty();
      let ratioCost = 0;
      let ratioNet = 0;
      for (const r of branchRows) {
        const f = r[k];
        t.cost += f.cost;
        t.minutes += f.minutes;
        t.plannedCost += f.plannedCost;
        t.plannedMinutes += f.plannedMinutes;
        t.openRecords += f.openRecords;
        const s = salesOf.get(r.id);
        if (s) {
          ratioCost += f.cost;
          ratioNet += s[k].net;
        }
      }
      t.ratio = sales ? costRatio(ratioCost, ratioNet) : null;
      total[k] = t;
    }
    const names = missing.size
      ? await tx.membership.findMany({ where: { id: { in: [...missing] } }, select: { id: true, user: { select: { fullName: true } } } })
      : [];
    const labor = {
      total,
      branches: branchRows,
      missingRates: names
        .map((m) => ({ membershipId: m.id, personName: m.user.fullName }))
        .sort((a, b) => a.personName.localeCompare(b.personName, 'tr')),
    };
    return { info, labor };
  }
}
