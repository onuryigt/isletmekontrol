/**
 * Pano (51. aşama): dönem seçicisine bağlı kartlar.
 *
 *  - `period`: seçilen dönemin ve önceki eşit dönemin satışı (şube şube ve
 *    gün gün), şube bazında personel maliyeti ve ciroya oranı, son 8 haftanın
 *    eğilimi ve özet cümlesi. Satış, dönem kaç gün olursa olsun saat saat de
 *    gelir; açık masa sayısı dönemden bağımsız, şu ana aittir.
 *  - `freshness`: kasa kaynaklarından son verinin ne zaman geldiği; kaynak
 *    kaynak ve şube şube.
 *  - `pulse`: kabuktaki canlı şerit için hafif sayılar (içerideki kişi,
 *    bugünkü net ciro).
 *
 * Yetki genel bakışla aynıdır: satış SALES_VIEW, maliyet PAYROLL_VIEW
 * kapsamındaki şubelerden gelir; oran yalnızca iki izinle birden görülen
 * şubelerde hesaplanır. Arşivlenmiş şube ve işletmeler sayılmaz. "Bugün"
 * şubenin süren kayıtlı iş günüdür: kesim saatinden önce hâlâ önceki gündür.
 *
 * Birden çok para birimi varsa satış, eğilim ve canlı ciro null gelir; dönem
 * para birimi başına verilir (bkz. overview-currency.ts).
 */
import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { Access } from '../access/access';
import { everyDay, recordedClock, recordedDayShift } from '../common/clock';
import { PrismaService, Tx } from '../db/prisma.service';
import { costRatio, laborFor, RateBook } from '../payroll/cost';
import { dayStartIn } from '../reports/period';
import { dayIn } from '../workforce/dates';
import { BREAK_SELECT } from '../workforce/breaks';
import { comparable, type CurrencyInfo, NO_CURRENCY, resolve } from '../sales/currency';
import { syncStateOf } from '../pos-hub/sync-state';
import { readLayer } from '../pos/settings';
import { WorkingDay, weekSpans } from '../settings/working-hours';
import { MISSING_CLOCK_OUT_HOURS } from './attention';
import { basketBasis } from './overview.service';
import { currencyTotals, FOUND_CURRENCIES, isMixed, laborCurrency, NO_SALES_MONEY, type SalesMoney } from './overview-currency';
import { addDays, branchFreshness, branchMovers, changePct, eachDay, freshnessOf, FreshnessSource, fromDay, mondayOf, PeriodPreset, periodsFor, ResolvedPeriod, trendSummary, WeekPoint } from './period-range';

const DEFAULT_TZ = 'Europe/Istanbul';
const TREND_WEEKS = 8;
const HOUR = 3_600_000;

export interface PanoQuery {
  preset?: PeriodPreset;
  from?: string;
  to?: string;
  businessId?: string;
  branchId?: string;
}

export interface PeriodQuery extends PanoQuery {
  /** Şube karşılaştırmasında aynı kaldı sayılacak en büyük değişim, yüzde. */
  flatPct?: number;
}

interface PBranch {
  id: string;
  name: string;
  businessId: string;
  businessName: string;
  timezone: string;
  /** Süren kayıtlı iş günü ve takvim günü. */
  today: string;
  calendar: string;
  /** İşletmenin bugünkü para birimi ayarı. */
  currency: string;
}
type PeriodOf = (b: PBranch) => ResolvedPeriod;

interface Win {
  start: Date;
  end: Date;
}

/** İşaretli bit sayısı (haftanın satış olan günleri). */
const bitCount = (v: number) => v.toString(2).replace(/0/g, '').length;
const num = (v: unknown) => (v === null || v === undefined ? 0 : Number(v));

@Injectable()
export class PanoService {
  constructor(private readonly db: PrismaService) {}

  private async branches(tx: Tx, access: Access, permission: string, q: PanoQuery, now: Date): Promise<PBranch[] | null> {
    const scope = access.scopeOf(permission);
    if (!scope || scope === 'OWN') return null;
    const where = access.branchWhere(permission);
    if (!where) return null;
    const rows = await tx.branch.findMany({
      where: { AND: [where, { archivedAt: null, business: { archivedAt: null } }] },
      include: { business: { select: { name: true, timezone: true, currency: true } }, salesTarget: { select: { openHour: true, closeHour: true } } },
      orderBy: [{ business: { name: 'asc' } }, { name: 'asc' }],
    });
    let list = rows.map((b) => {
      const timezone = b.timezone ?? b.business.timezone ?? DEFAULT_TZ;
      return {
        id: b.id, name: b.name, businessId: b.businessId, businessName: b.business.name, timezone,
        today: recordedClock(now, timezone, recordedDayShift(b.dayCutoffHour, b.salesTarget)).day, calendar: dayIn(now, timezone), currency: b.business.currency,
      };
    });
    if (q.businessId) list = list.filter((b) => b.businessId === q.businessId);
    if (q.branchId) list = list.filter((b) => b.id === q.branchId);
    return list;
  }

  private async checkFilter(tx: Tx, q: PanoQuery) {
    if (q.businessId && !(await tx.business.findUnique({ where: { id: q.businessId }, select: { id: true } }))) throw new NotFoundException('İşletme bulunamadı.');
    if (q.branchId && !(await tx.branch.findUnique({ where: { id: q.branchId }, select: { id: true } }))) throw new NotFoundException('Şube bulunamadı.');
  }

  /** Bir şubenin gün aralığı: [from günü başı, to+1 günü başı); bugünse en çok şu an. */
  private win(b: PBranch, from: string, to: string, now: Date): Win {
    const start = dayStartIn(fromDay(from), b.timezone);
    let end = dayStartIn(fromDay(addDays(to, 1)), b.timezone);
    if (end > now) end = now;
    return { start, end };
  }

  async period(access: Access, q: PeriodQuery, now = new Date()) {
    const canSales = access.has('SALES_VIEW');
    const canPay = access.has('PAYROLL_VIEW');
    if (!canSales && !canPay) throw new ForbiddenException('Satış ya da personel maliyeti görme yetkiniz yok.');
    return this.db.run(access, async (tx) => {
      await this.checkFilter(tx, q);
      const salesBranches = canSales ? await this.branches(tx, access, 'SALES_VIEW', q, now) : null;
      const payBranches = canPay ? await this.branches(tx, access, 'PAYROLL_VIEW', q, now) : null;
      if (!salesBranches && !payBranches) throw new ForbiddenException('Satış ya da personel maliyetini yönetici olarak görme yetkiniz yok.');
      const timeZone = (salesBranches?.[0] ?? payBranches?.[0])?.timezone ?? DEFAULT_TZ;
      const r = periodsFor(q.preset ?? 'today', [...(salesBranches ?? []), ...(payBranches ?? [])], dayIn(now, timeZone), { from: q.from, to: q.to });
      if ('error' in r) throw new BadRequestException(r.error);
      const p = r.period;

      const read = salesBranches ? await this.sales(tx, salesBranches, p, r.of, now) : null;
      const info = read && salesBranches ? resolve(read.found, salesBranches.map((b) => b.currency)) : NO_CURRENCY;
      const mixed = isMixed(info);
      const money: SalesMoney = mixed && salesBranches
        ? { ...info, currencyTotals: await currencyTotals(tx, salesBranches.map((b) => ({ branchId: b.id, from: r.of(b).from, to: r.of(b).to, until: now }))) }
        : { ...NO_SALES_MONEY, ...info };
      const sales = mixed ? null : (read?.figures ?? null);
      const paid = payBranches ? await this.labor(tx, payBranches, r.of, now, sales, info.currency) : null;
      const trend = salesBranches && !mixed ? await this.trend(tx, salesBranches, now, timeZone, r.today, info, q.flatPct) : null;
      return {
        period: p,
        timeZone,
        asOf: now.toISOString(),
        sameTimeCompared: p.includesToday,
        sales,
        labor: paid?.labor ?? null,
        trend,
        openNow: salesBranches ? await this.openNow(tx, salesBranches.map((b) => b.id)) : null,
        ...money,
        laborCurrency: paid?.info.currency ?? null,
        laborCurrencies: paid?.info.currencies ?? [],
      };
    }, { snapshot: true });
  }

  /** Şu an açık masa ve adisyon. Bizim kasada adisyondan, dış kasada henüz kapanmamış fişten; aynı masadaki birkaç fiş tek masadır. */
  private async openNow(tx: Tx, branchIds: string[]): Promise<{ tables: number; tickets: number }> {
    const [row] = await tx.$queryRaw<{ tables: number; tickets: number }[]>(Prisma.sql`
      SELECT COUNT(DISTINCT o.branch_id::text || ':' || o.table_ref)::int AS tables, COUNT(*)::int AS tickets
      FROM (
        SELECT t.branch_id, t.table_id::text AS table_ref FROM pos_tickets t
        WHERE t.branch_id = ANY(${branchIds}::uuid[]) AND t.status = 'OPEN'
        UNION ALL
        SELECT s.branch_id, s.source_id::text || ':' || s.table_key FROM sales s JOIN sales_sources src ON src.id = s.source_id
        WHERE s.branch_id = ANY(${branchIds}::uuid[]) AND s.status = 'OPEN' AND src.kind <> 'POS'
      ) o`);
    return { tables: num(row?.tables), tickets: num(row?.tickets) };
  }

  private async sales(tx: Tx, branches: PBranch[], shown: ResolvedPeriod, periodOf: PeriodOf, now: Date) {
    const values: Prisma.Sql[] = [];
    for (const b of branches) {
      // Günleri satışın iş günü belirler; saat yalnız "şu ana kadar" ve "aynı saate kadar" için kesilir.
      const p = periodOf(b);
      const startOf = (day: string) => dayStartIn(fromDay(day), b.timezone).getTime();
      // Önceki dönemin son günü, süren günün geçen süresi kadar (gece yarısından sonra 24 saati aşar).
      const same = p.includesToday ? new Date(startOf(p.previous.to) + Math.max(0, now.getTime() - startOf(p.to))) : now;
      for (const [k, r, until, first] of [['cur', p, now, shown.from], ['prev', p.previous, same, shown.previous.from]] as const) {
        values.push(Prisma.sql`(${b.id}::uuid, ${b.timezone}::text, ${k}::text, ${first}::date - ${r.from}::date, ${r.from}::date, ${r.to}::date, (${until.toISOString()}::timestamptz AT TIME ZONE 'UTC'))`);
      }
    }
    type Fig = { net: number; receipts: number; gross: number; basketGross: number; basketReceipts: number };
    const per = new Map<string, { cur: Fig; prev: Fig }>();
    const daily = new Map<string, number>();
    const hourly = Array.from({ length: 24 }, (_, hour) => ({ hour, net: 0, receipts: 0, previousNet: 0 }));
    const found: string[] = [];
    if (values.length) {
      const rows = await tx.$queryRaw<{ branch_id: string; k: string; gross: number; returns: number; receipts: number; plain_gross: number; plain_receipts: number; currencies: string[] | null }[]>(Prisma.sql`
        WITH w(branch_id, tz, k, ahead, d1, d2, until) AS (VALUES ${Prisma.join(values)})
        SELECT w.branch_id, w.k,
          COALESCE(SUM(s.total - s.non_revenue_total) FILTER (WHERE s.status = 'COMPLETED' AND s.type = 'SALE'), 0)::float8 AS gross,
          COALESCE(SUM(s.total - s.non_revenue_total) FILTER (WHERE s.status = 'COMPLETED' AND s.type = 'RETURN'), 0)::float8 AS returns,
          COUNT(s.id) FILTER (WHERE s.status = 'COMPLETED' AND s.type = 'SALE')::int AS receipts,
          COALESCE(SUM(s.total - s.non_revenue_total) FILTER (WHERE s.status = 'COMPLETED' AND s.type = 'SALE' AND s.total > 0
            AND NOT EXISTS (SELECT 1 FROM sale_payments p WHERE p.sale_id = s.id AND p.method = 'ACCOUNT')), 0)::float8 AS plain_gross,
          COUNT(s.id) FILTER (WHERE s.status = 'COMPLETED' AND s.type = 'SALE' AND s.total > 0
            AND NOT EXISTS (SELECT 1 FROM sale_payments p WHERE p.sale_id = s.id AND p.method = 'ACCOUNT'))::int AS plain_receipts,
          ${FOUND_CURRENCIES} AS currencies
        FROM w JOIN sales s ON s.branch_id = w.branch_id AND s.business_date BETWEEN w.d1 AND w.d2 AND s.sold_at < w.until
        GROUP BY 1, 2`);
      // İşletme ayarı açıksa ortalama sepet cariye yazılan ve tamamı ikram adisyonlar olmadan (bkz. overview.service.ts).
      const businessIds = [...new Set(branches.map((b) => b.businessId))];
      const posSettings = await tx.posSettings.findMany({ where: { businessId: { in: businessIds } }, select: { businessId: true, settings: true } });
      const excluding = new Set(posSettings.filter((x) => readLayer(x.settings).averageExcludesAccountAndTreat === true).map((x) => x.businessId));
      const businessOf = new Map(branches.map((b) => [b.id, b.businessId]));
      for (const r of rows) {
        found.push(...(r.currencies ?? []));
        const zero: Fig = { net: 0, receipts: 0, gross: 0, basketGross: 0, basketReceipts: 0 };
        const m = per.get(r.branch_id) ?? { cur: zero, prev: { ...zero } };
        const gross = num(r.gross);
        const receipts = num(r.receipts);
        const basis = basketBasis(gross, receipts, num(r.plain_gross), num(r.plain_receipts), excluding.has(businessOf.get(String(r.branch_id)) ?? ''));
        m[r.k as 'cur' | 'prev'] = { net: gross - num(r.returns), receipts, gross, basketGross: basis.basketGross, basketReceipts: basis.basketReceipts };
        per.set(r.branch_id, m);
      }
      // Günü geride olan şubenin "bugün"ü, ekranda yazılan bugünün sütununa düşer.
      const days = await tx.$queryRaw<{ d: string; net: number }[]>(Prisma.sql`
        WITH w(branch_id, tz, k, ahead, d1, d2, until) AS (VALUES ${Prisma.join(values)})
        SELECT w.k || to_char(s.business_date + w.ahead, 'YYYY-MM-DD') AS d,
          SUM((CASE WHEN s.type = 'SALE' THEN 1 ELSE -1 END) * (s.total - s.non_revenue_total))::float8 AS net
        FROM w JOIN sales s ON s.branch_id = w.branch_id AND s.business_date BETWEEN w.d1 AND w.d2 AND s.sold_at < w.until AND s.status = 'COMPLETED'
        GROUP BY 1`);
      for (const d of days) daily.set(d.d, Math.round(num(d.net)));
      // Şubenin saatiyle; pencere ve koşul yukarıdakiyle aynıdır, saatlerin toplamı dönem cirosudur.
      const hours = await tx.$queryRaw<{ k: string; h: number; net: number; receipts: number }[]>(Prisma.sql`
        WITH w(branch_id, tz, k, ahead, d1, d2, until) AS (VALUES ${Prisma.join(values)})
        SELECT w.k, EXTRACT(HOUR FROM (s.sold_at AT TIME ZONE 'UTC') AT TIME ZONE w.tz)::int AS h,
          SUM((CASE WHEN s.type = 'SALE' THEN 1 ELSE -1 END) * (s.total - s.non_revenue_total))::float8 AS net,
          COUNT(*) FILTER (WHERE s.type = 'SALE')::int AS receipts
        FROM w JOIN sales s ON s.branch_id = w.branch_id AND s.business_date BETWEEN w.d1 AND w.d2 AND s.sold_at < w.until AND s.status = 'COMPLETED'
        GROUP BY 1, 2`);
      for (const r of hours) {
        const row = hourly[Number(r.h)];
        if (r.k === 'cur') Object.assign(row, { net: Math.round(num(r.net)), receipts: num(r.receipts) });
        else row.previousNet = Math.round(num(r.net));
      }
    }
    const empty: Fig = { net: 0, receipts: 0, gross: 0, basketGross: 0, basketReceipts: 0 };
    const rows = branches.map((b) => {
      const m = per.get(b.id) ?? { cur: empty, prev: empty };
      return {
        id: b.id,
        name: b.name,
        businessId: b.businessId,
        businessName: b.businessName,
        net: Math.round(m.cur.net),
        receipts: m.cur.receipts,
        avgBasket: m.cur.basketReceipts ? Math.round(m.cur.basketGross / m.cur.basketReceipts) : 0,
        previousNet: Math.round(m.prev.net),
        changePct: changePct(m.cur.net, m.prev.net),
      };
    });
    const net = rows.reduce((a, r) => a + r.net, 0);
    const previousNet = rows.reduce((a, r) => a + r.previousNet, 0);
    const receipts = rows.reduce((a, r) => a + r.receipts, 0);
    const basketGross = [...per.values()].reduce((a, m) => a + m.cur.basketGross, 0);
    const basketReceipts = [...per.values()].reduce((a, m) => a + m.cur.basketReceipts, 0);
    const prevDays = eachDay(shown.previous.from, shown.previous.to);
    const series = eachDay(shown.from, shown.to).map((d, i) => ({ day: d, net: daily.get(`cur${d}`) ?? 0, previousDay: prevDays[i] ?? null, previousNet: prevDays[i] ? (daily.get(`prev${prevDays[i]}`) ?? 0) : null }));
    const figures = {
      total: { net, previousNet, changePct: changePct(net, previousNet), receipts, avgBasket: basketReceipts ? Math.round(basketGross / basketReceipts) : 0 },
      branches: rows.sort((a, b) => b.net - a.net),
      daily: series,
      hourly,
    };
    return { figures, found };
  }

  /** Şube bazında personel maliyeti: gün gün hesaplanır (ücret o günde geçerli olandır). */
  private async labor(tx: Tx, branches: PBranch[], periodOf: PeriodOf, now: Date, sales: Awaited<ReturnType<PanoService['sales']>>['figures'] | null, salesCurrency: string | null) {
    if (!branches.length) return { info: NO_CURRENCY, labor: { total: { cost: 0, previousCost: 0, minutes: 0, changePct: null, ratio: null, previousRatio: null }, branches: [], missingRates: [] } };
    const ids = branches.map((b) => b.id);
    const lo = new Date(Math.min(...branches.map((b) => dayStartIn(fromDay(periodOf(b).previous.from), b.timezone).getTime())));
    const hi = new Date(Math.max(...branches.map((b) => this.win(b, periodOf(b).from, periodOf(b).to, now).end.getTime())));
    const [records, shifts] = await Promise.all([
      tx.attendanceRecord.findMany({
        where: { branchId: { in: ids }, clockInAt: { lt: hi }, OR: [{ clockOutAt: null }, { clockOutAt: { gt: lo } }] },
        select: { membershipId: true, branchId: true, clockInAt: true, clockOutAt: true, breaks: BREAK_SELECT },
      }),
      tx.shift.findMany({ where: { branchId: { in: ids }, startsAt: { lt: hi }, endsAt: { gt: lo } }, select: { membershipId: true, branchId: true, startsAt: true, endsAt: true } }),
    ]);
    const people = [...new Set([...records.map((r) => r.membershipId), ...shifts.map((s) => s.membershipId)])];
    const rates = people.length
      ? await tx.memberPayRate.findMany({ where: { membershipId: { in: people } }, select: { membershipId: true, payType: true, amount: true, monthlyHours: true, effectiveFrom: true } })
      : [];
    const book = new RateBook(rates);
    const missing = new Set<string>();
    const sum = (b: PBranch, from: string, to: string, recs: typeof records, shs: typeof shifts) => {
      let cost = 0;
      let minutes = 0;
      let plannedCost = 0;
      for (const d of eachDay(from, to)) {
        const w = this.win(b, d, d, now);
        if (w.end <= w.start) continue;
        const f = laborFor({ ...w, day: fromDay(d) }, recs, shs, book, now);
        f.missingRate.forEach((m) => missing.add(m));
        cost += f.cost;
        minutes += f.minutes;
        plannedCost += f.plannedCost;
      }
      return { cost, minutes, plannedCost };
    };
    const costs = new Map(branches.map((b) => {
      const recs = records.filter((r) => r.branchId === b.id);
      const shs = shifts.filter((s) => s.branchId === b.id);
      const p = periodOf(b);
      return [b.id, { cur: sum(b, p.from, p.to, recs, shs), prev: sum(b, p.previous.from, p.previous.to, recs, shs) }];
    }));
    const info = laborCurrency(branches, new Set([...costs].filter(([, { cur, prev }]) => cur.cost || cur.plannedCost || prev.cost).map(([id]) => id)));
    if (isMixed(info)) return { info, labor: null };
    // Oran yalnız aynı para biriminde anlamlıdır.
    if (info.currency !== salesCurrency) sales = null;
    const salesOf = new Map((sales?.branches ?? []).map((b) => [b.id, b]));
    const rows = branches.map((b) => {
      const { cur, prev } = costs.get(b.id)!;
      const s = salesOf.get(b.id);
      return {
        id: b.id,
        name: b.name,
        businessName: b.businessName,
        cost: cur.cost,
        minutes: cur.minutes,
        plannedCost: cur.plannedCost,
        previousCost: prev.cost,
        changePct: changePct(cur.cost, prev.cost),
        ratio: s ? costRatio(cur.cost, s.net) : null,
        previousRatio: s ? costRatio(prev.cost, s.previousNet) : null,
      };
    });
    const both = rows.filter((r) => salesOf.has(r.id));
    const cost = rows.reduce((a, r) => a + r.cost, 0);
    const previousCost = rows.reduce((a, r) => a + r.previousCost, 0);
    const names = missing.size ? await tx.membership.findMany({ where: { id: { in: [...missing] } }, select: { id: true, user: { select: { fullName: true } } } }) : [];
    const labor = {
      total: {
        cost,
        previousCost,
        minutes: rows.reduce((a, r) => a + r.minutes, 0),
        changePct: changePct(cost, previousCost),
        ratio: sales ? costRatio(both.reduce((a, r) => a + r.cost, 0), both.reduce((a, r) => a + (salesOf.get(r.id)?.net ?? 0), 0)) : null,
        previousRatio: sales ? costRatio(both.reduce((a, r) => a + r.previousCost, 0), both.reduce((a, r) => a + (salesOf.get(r.id)?.previousNet ?? 0), 0)) : null,
      },
      branches: rows.sort((a, b) => b.cost - a.cost),
      missingRates: names.map((m) => ({ membershipId: m.id, personName: m.user.fullName })).sort((a, b) => a.personName.localeCompare(b.personName, 'tr')),
    };
    return { info, labor };
  }

  /**
   * Son 8 hafta (bu hafta dahil) haftalık net ciro, özet cümlesi ve şube
   * hareketleri. Okunan haftaların hepsi kartın para biriminde değilse null.
   */
  private async trend(tx: Tx, branches: PBranch[], now: Date, timeZone: string, today: string, info: CurrencyInfo, flatPct = 0) {
    const thisMonday = mondayOf(today);
    const weeks = Array.from({ length: TREND_WEEKS + 1 }, (_, i) => addDays(thisMonday, -7 * (TREND_WEEKS - i)));
    const values: Prisma.Sql[] = [];
    const elapsed = now.getTime() - dayStartIn(fromDay(thisMonday), timeZone).getTime();
    for (const b of branches) {
      for (const w of weeks) {
        values.push(Prisma.sql`(${b.id}::uuid, ${w}::text, ${w}::date, ${addDays(w, 6)}::date, (${now.toISOString()}::timestamptz AT TIME ZONE 'UTC'))`);
      }
      // Geçen haftanın aynı anına kadar (bu haftayla adil karşılaştırma).
      const lw = addDays(thisMonday, -7);
      const s = dayStartIn(fromDay(lw), b.timezone);
      values.push(Prisma.sql`(${b.id}::uuid, ${'same'}::text, ${lw}::date, ${addDays(lw, 6)}::date, (${new Date(s.getTime() + elapsed).toISOString()}::timestamptz AT TIME ZONE 'UTC'))`);
    }
    const byWeek = new Map<string, number>();
    const byBranchWeek = new Map<string, { net: number; salesDays: number }>();
    if (values.length) {
      const rows = await tx.$queryRaw<{ branch_id: string; k: string; net: number | null; days: number | null; currencies: string[] | null }[]>(Prisma.sql`
        WITH w(branch_id, k, d1, d2, until) AS (VALUES ${Prisma.join(values)})
        SELECT w.branch_id, w.k, SUM((CASE WHEN s.type = 'SALE' THEN 1 ELSE -1 END) * (s.total - s.non_revenue_total)) FILTER (WHERE s.status = 'COMPLETED')::float8 AS net,
          BIT_OR(1 << (s.business_date - w.d1)) FILTER (WHERE s.status = 'COMPLETED' AND s.type = 'SALE') AS days,
          ${FOUND_CURRENCIES} AS currencies
        FROM w JOIN sales s ON s.branch_id = w.branch_id AND s.business_date BETWEEN w.d1 AND w.d2 AND s.sold_at < w.until
        GROUP BY 1, 2`);
      if (!comparable(info, rows.flatMap((r) => r.currencies ?? []))) return null;
      for (const r of rows) {
        byWeek.set(r.k, (byWeek.get(r.k) ?? 0) + num(r.net));
        byBranchWeek.set(`${r.branch_id}:${r.k}`, { net: num(r.net), salesDays: bitCount(num(r.days)) });
      }
    }
    const points: WeekPoint[] = weeks.map((w) => ({ week: w, net: Math.round(byWeek.get(w) ?? 0), partial: w === thisMonday }));
    const sameTime = changePct(byWeek.get(thisMonday) ?? 0, byWeek.get('same') ?? 0);
    const summary = trendSummary(points, sameTime);
    // Artan ve azalan şubeler (geçen tam hafta, bir önceki haftaya göre).
    const weekOf = (b: PBranch, back: number) => byBranchWeek.get(`${b.id}:${addDays(thisMonday, -7 * back)}`) ?? { net: 0, salesDays: 0 };
    const movers = branchMovers(
      branches.map((b) => {
        const last = weekOf(b, 1);
        const previous = weekOf(b, 2);
        return { id: b.id, name: b.name, businessName: b.businessName, net: Math.round(last.net), previousNet: Math.round(previous.net), salesDays: last.salesDays, previousSalesDays: previous.salesDays };
      }),
      thisMonday,
      flatPct,
    );
    const brief = (m?: { id: string; name: string; changePct: number }) => (m ? { id: m.id, name: m.name, changePct: m.changePct } : null);
    const up = brief(movers?.rising[0]);
    const down = brief(movers?.falling[0]);
    let sentence = summary.sentence;
    if (up) sentence += ` Geçen hafta en çok artan şube ${up.name} (%${up.changePct.toLocaleString('tr-TR')}).`;
    if (down) sentence += ` En çok düşen ${down.name} (%${Math.abs(down.changePct).toLocaleString('tr-TR')}).`;
    return { weeks: points, ...summary, sentence, topRiser: up, topFaller: down, movers };
  }

  /**
   * Kasa kaynaklarının veri tazeliği (SALES_VIEW kapsamındaki şubeler): kaynak
   * kaynak ve şube başına tek satır. İşletme düzeyindeki kaynağın adı ve hatası
   * yalnız işletmenin tamamını görene gider; şubesini gören müdür durumu görür.
   * `branchIds` yalnız dönecek şube satırlarını seçer: yetkiyi genişletmez, sayıları değiştirmez.
   */
  freshness(access: Access, q: PanoQuery, branchIds?: readonly string[], now = new Date()) {
    if (!access.has('SALES_VIEW')) throw new ForbiddenException('Satışları görme yetkiniz yok.');
    return this.db.run(access, async (tx) => {
      const branches = (await this.branches(tx, access, 'SALES_VIEW', q, now)) ?? [];
      const ids = branches.map((b) => b.id);
      const businessIds = [...new Set(branches.map((b) => b.businessId))];
      if (!ids.length) return { asOf: now.toISOString(), sources: [], counts: { FRESH: 0, LATE: 0, STALE: 0, NEVER: 0, ERROR: 0 }, ...branchFreshness([], now) };
      const rows = await tx.salesSource.findMany({
        where: { archivedAt: null, OR: [{ branchId: { in: ids } }, { branchId: null, businessId: { in: businessIds } }] },
        select: { id: true, name: true, kind: true, branchId: true, businessId: true, lastDataAt: true, staleAfterMinutes: true, lastSyncError: true, syncFailures: true, lastSyncOkAt: true, pausedAt: true, syncState: true, createdAt: true },
        orderBy: { name: 'asc' },
      });
      const nameOf = new Map(branches.map((b) => [b.id, b.name]));
      const wholeBusiness = new Set(businessIds.filter((id) => access.coversBusiness('SALES_VIEW', id)));
      const sources = rows.filter((s) => s.branchId || wholeBusiness.has(s.businessId)).map((s) => {
        const state = freshnessOf(s, now);
        return {
          id: s.id,
          name: s.name,
          kind: s.kind,
          branchName: s.branchId ? (nameOf.get(s.branchId) ?? null) : null,
          lastDataAt: s.lastDataAt?.toISOString() ?? null,
          minutesSince: s.lastDataAt ? Math.floor((now.getTime() - s.lastDataAt.getTime()) / 60_000) : null,
          staleAfterMinutes: s.staleAfterMinutes,
          state,
          error: state === 'ERROR' ? (s.lastSyncError ?? '').slice(0, 200) : null,
        };
      });
      const order = { ERROR: 0, STALE: 1, NEVER: 2, LATE: 3, FRESH: 4 } as const;
      sources.sort((a, b) => order[a.state] - order[b.state] || a.name.localeCompare(b.name, 'tr'));
      const counts = { FRESH: 0, LATE: 0, STALE: 0, NEVER: 0, ERROR: 0 };
      for (const s of sources) counts[s.state] += 1;

      // Şube satırları: son satış (hangi kaynaktan geldiğiyle) ve çalışma saatleri.
      const [lastSales, targets, weekRows] = await Promise.all([
        tx.$queryRaw<{ branch_id: string; sold_at: Date; source_id: string }[]>(Prisma.sql`
          SELECT b.branch_id, l.sold_at, l.source_id
          FROM (VALUES ${Prisma.join(ids.map((id) => Prisma.sql`(${id}::uuid)`))}) AS b(branch_id)
          CROSS JOIN LATERAL (
            SELECT s.sold_at, s.source_id FROM sales s
            WHERE s.branch_id = b.branch_id AND s.status = 'COMPLETED' AND s.sold_at <= (${now.toISOString()}::timestamptz AT TIME ZONE 'UTC')
            ORDER BY s.sold_at DESC LIMIT 1
          ) l`),
        tx.branchSalesTarget.findMany({ where: { branchId: { in: ids } }, select: { branchId: true, openHour: true, closeHour: true } }),
        tx.branchWorkingHours.findMany({ where: { branchId: { in: ids } }, select: { branchId: true, weekday: true, closed: true, openMinute: true, closeMinute: true } }),
      ]);
      const lastSaleOf = new Map(lastSales.map((s) => [s.branch_id, s]));
      // Ayarlardaki haftalık saat önce gelir (kapalı günü bilir); girilmemişse ciro hedefinin saati.
      const weekOf = new Map<string, WorkingDay[]>();
      for (const { branchId, ...d } of weekRows) weekOf.set(branchId, [...(weekOf.get(branchId) ?? []), d]);
      const targetOf = new Map(targets.map((t) => [t.branchId, t]));
      const hoursOf = (branchId: string) => {
        const week = weekOf.get(branchId);
        if (week?.length === 7) return weekSpans(week);
        const target = targetOf.get(branchId);
        return target ? everyDay(target) : null;
      };
      const sourceOf = new Map<string, FreshnessSource>();
      const boundTo = new Map<string, FreshnessSource[]>();
      for (const { id, branchId, ...s } of rows) {
        const source: FreshnessSource = { ...s, businessWide: !branchId, paused: !!s.pausedAt || (s.kind === 'PULL' && syncStateOf(s.syncState).paused) };
        sourceOf.set(id, source);
        if (branchId) boundTo.set(branchId, [...(boundTo.get(branchId) ?? []), source]);
      }
      const perBranch = branchFreshness(
        branches.map((b) => {
          const last = lastSaleOf.get(b.id);
          return {
            id: b.id,
            name: b.name,
            businessName: b.businessName,
            timeZone: b.timezone,
            hours: hoursOf(b.id),
            lastSaleAt: last?.sold_at ?? null,
            sources: boundTo.get(b.id) ?? [],
            lastSaleSource: last ? (sourceOf.get(last.source_id) ?? null) : null,
            seesBusinessSources: wholeBusiness.has(b.businessId),
          };
        }),
        now,
        branchIds,
      );
      return { asOf: now.toISOString(), sources, counts, ...perBranch };
    });
  }

  /**
   * Kabuktaki canlı şerit: şu an içeride olan kişi (ATTENDANCE_VIEW
   * yönetici kapsamı) ve süren iş gününün net cirosu (SALES_VIEW yönetici kapsamı).
   * İzni olmayan alan null döner; ikisi de yoksa şerit gösterilmez. Bugünün
   * satışlarında birden çok para birimi varsa ciro null'dır.
   */
  pulse(access: Access, now = new Date()) {
    return this.db.run(access, async (tx) => {
      const presence = await this.branches(tx, access, 'ATTENDANCE_VIEW', {}, now);
      const sales = await this.branches(tx, access, 'SALES_VIEW', {}, now);
      let inside: number | null = null;
      if (presence) {
        inside = presence.length
          ? await tx.attendanceRecord.count({
              where: { branchId: { in: presence.map((b) => b.id) }, clockOutAt: null, clockInAt: { gt: new Date(now.getTime() - MISSING_CLOCK_OUT_HOURS * HOUR), lte: now } },
            })
          : 0;
      }
      let todayNet: number | null = null;
      let lastSaleAt: string | null = null;
      let info = NO_CURRENCY;
      if (sales) {
        const settings = sales.map((b) => b.currency);
        info = resolve([], settings);
        todayNet = 0;
        if (sales.length) {
          const values = sales.map((b) => Prisma.sql`(${b.id}::uuid, ${b.today}::date)`);
          const [row] = await tx.$queryRaw<{ net: number | null; last: Date | null; currencies: string[] | null }[]>(Prisma.sql`
            WITH w(branch_id, d) AS (VALUES ${Prisma.join(values)})
            SELECT SUM((CASE WHEN s.type = 'SALE' THEN 1 ELSE -1 END) * (s.total - s.non_revenue_total)) FILTER (WHERE s.status = 'COMPLETED')::float8 AS net,
              MAX(s.sold_at) FILTER (WHERE s.status = 'COMPLETED') AS last, ${FOUND_CURRENCIES} AS currencies
            FROM w JOIN sales s ON s.branch_id = w.branch_id AND s.business_date = w.d`);
          info = resolve(row?.currencies ?? [], settings);
          todayNet = isMixed(info) ? null : Math.round(num(row?.net));
          lastSaleAt = row?.last ? new Date(row.last).toISOString() : null;
        }
      }
      return { asOf: now.toISOString(), inside, todayNet, lastSaleAt, currency: info.currency, currencies: info.currencies };
    });
  }
}
