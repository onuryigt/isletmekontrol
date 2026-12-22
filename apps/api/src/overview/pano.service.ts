/**
 * Pano (51. aşama): dönem seçicisine bağlı kartlar.
 *
 *  - `period`: seçilen dönemin ve önceki eşit dönemin satışı (şube şube ve
 *    gün gün), şube bazında personel maliyeti ve ciroya oranı, son 8 haftanın
 *    eğilimi ve özet cümlesi.
 *  - `freshness`: kasa kaynaklarından son verinin ne zaman geldiği; kaynak
 *    kaynak ve şube şube.
 *  - `pulse`: kabuktaki canlı şerit için hafif sayılar (içerideki kişi,
 *    bugünkü net ciro).
 *
 * Yetki genel bakışla aynıdır: satış SALES_VIEW, maliyet PAYROLL_VIEW
 * kapsamındaki şubelerden gelir; oran yalnızca iki izinle birden görülen
 * şubelerde hesaplanır. Arşivlenmiş şube ve işletmeler sayılmaz.
 */
import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { Access } from '../access/access';
import { everyDay } from '../common/clock';
import { PrismaService, Tx } from '../db/prisma.service';
import { costRatio, laborFor, RateBook } from '../payroll/cost';
import { dayStartIn } from '../reports/period';
import { dayIn } from '../workforce/dates';
import { BREAK_SELECT } from '../workforce/breaks';
import { sourcePaused } from '../pos-hub/sync-state';
import { readLayer } from '../pos/settings';
import { WorkingDay, weekSpans } from '../settings/working-hours';
import { MISSING_CLOCK_OUT_HOURS } from './attention';
import { basketBasis } from './overview.service';
import { addDays, branchFreshness, branchMovers, changePct, eachDay, freshnessOf, FreshnessSource, fromDay, mondayOf, PeriodPreset, resolvePeriod, ResolvedPeriod, trendSummary, WeekPoint } from './period-range';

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

interface PBranch {
  id: string;
  name: string;
  businessId: string;
  businessName: string;
  timezone: string;
}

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

  private async branches(tx: Tx, access: Access, permission: string, q: PanoQuery): Promise<PBranch[] | null> {
    const scope = access.scopeOf(permission);
    if (!scope || scope === 'OWN') return null;
    const where = access.branchWhere(permission);
    if (!where) return null;
    const rows = await tx.branch.findMany({
      where: { AND: [where, { archivedAt: null, business: { archivedAt: null } }] },
      include: { business: { select: { name: true, timezone: true } } },
      orderBy: [{ business: { name: 'asc' } }, { name: 'asc' }],
    });
    let list = rows.map((b) => ({ id: b.id, name: b.name, businessId: b.businessId, businessName: b.business.name, timezone: b.timezone ?? b.business.timezone ?? DEFAULT_TZ }));
    if (q.businessId) list = list.filter((b) => b.businessId === q.businessId);
    if (q.branchId) list = list.filter((b) => b.id === q.branchId);
    return list;
  }

  private async checkFilter(tx: Tx, q: PanoQuery) {
    if (q.businessId && !(await tx.business.findUnique({ where: { id: q.businessId }, select: { id: true } }))) throw new NotFoundException('İşletme bulunamadı.');
    if (q.branchId && !(await tx.branch.findUnique({ where: { id: q.branchId }, select: { id: true } }))) throw new NotFoundException('Şube bulunamadı.');
  }

  private resolve(q: PanoQuery, timeZone: string, now: Date): ResolvedPeriod {
    const r = resolvePeriod(q.preset ?? 'today', dayIn(now, timeZone), { from: q.from, to: q.to });
    if ('error' in r) throw new BadRequestException(r.error);
    return r;
  }

  /** Bir şubenin gün aralığı: [from günü başı, to+1 günü başı); bugünse en çok şu an. */
  private win(b: PBranch, from: string, to: string, now: Date, capAt?: number): Win {
    const start = dayStartIn(fromDay(from), b.timezone);
    let end = dayStartIn(fromDay(addDays(to, 1)), b.timezone);
    if (end > now) end = now;
    if (capAt !== undefined) {
      // Önceki dönemin son günü: bugünün geçen süresi kadar.
      const lastStart = dayStartIn(fromDay(to), b.timezone);
      end = new Date(Math.min(end.getTime(), lastStart.getTime() + capAt));
    }
    return { start, end };
  }

  async period(access: Access, q: PanoQuery, now = new Date()) {
    const canSales = access.has('SALES_VIEW');
    const canPay = access.has('PAYROLL_VIEW');
    if (!canSales && !canPay) throw new ForbiddenException('Satış ya da personel maliyeti görme yetkiniz yok.');
    return this.db.run(access, async (tx) => {
      await this.checkFilter(tx, q);
      const salesBranches = canSales ? await this.branches(tx, access, 'SALES_VIEW', q) : null;
      const payBranches = canPay ? await this.branches(tx, access, 'PAYROLL_VIEW', q) : null;
      if (!salesBranches && !payBranches) throw new ForbiddenException('Satış ya da personel maliyetini yönetici olarak görme yetkiniz yok.');
      const timeZone = (salesBranches?.[0] ?? payBranches?.[0])?.timezone ?? DEFAULT_TZ;
      const p = this.resolve(q, timeZone, now);
      const todayStart = dayStartIn(fromDay(dayIn(now, timeZone)), timeZone);
      const elapsed = p.includesToday ? Math.max(0, now.getTime() - todayStart.getTime()) : undefined;

      const sales = salesBranches ? await this.sales(tx, salesBranches, p, now, elapsed) : null;
      const labor = payBranches ? await this.labor(tx, payBranches, p, now, sales) : null;
      const trend = salesBranches ? await this.trend(tx, salesBranches, now, timeZone) : null;
      return {
        period: p,
        timeZone,
        asOf: now.toISOString(),
        sameTimeCompared: p.includesToday,
        sales,
        labor,
        trend,
      };
    });
  }

  private async sales(tx: Tx, branches: PBranch[], p: ResolvedPeriod, now: Date, elapsed: number | undefined) {
    const values: Prisma.Sql[] = [];
    for (const b of branches) {
      const cur = this.win(b, p.from, p.to, now);
      const prev = this.win(b, p.previous.from, p.previous.to, now, elapsed);
      for (const [k, w] of [['cur', cur], ['prev', prev]] as const) {
        values.push(Prisma.sql`(${b.id}::uuid, ${k}::text, ${b.timezone}::text, (${w.start.toISOString()}::timestamptz AT TIME ZONE 'UTC'), (${w.end.toISOString()}::timestamptz AT TIME ZONE 'UTC'))`);
      }
    }
    type Fig = { net: number; receipts: number; gross: number; basketGross: number; basketReceipts: number };
    const per = new Map<string, { cur: Fig; prev: Fig }>();
    const daily = new Map<string, number>();
    if (values.length) {
      const rows = await tx.$queryRaw<{ branch_id: string; k: string; gross: number; returns: number; receipts: number; plain_gross: number; plain_receipts: number }[]>(Prisma.sql`
        WITH w(branch_id, k, tz, ws, we) AS (VALUES ${Prisma.join(values)})
        SELECT w.branch_id, w.k,
          COALESCE(SUM(s.total) FILTER (WHERE s.type = 'SALE'), 0)::float8 AS gross,
          COALESCE(SUM(s.total) FILTER (WHERE s.type = 'RETURN'), 0)::float8 AS returns,
          COUNT(s.id) FILTER (WHERE s.type = 'SALE')::int AS receipts,
          COALESCE(SUM(s.total) FILTER (WHERE s.type = 'SALE' AND s.total > 0
            AND NOT EXISTS (SELECT 1 FROM sale_payments p WHERE p.sale_id = s.id AND p.method = 'ACCOUNT')), 0)::float8 AS plain_gross,
          COUNT(s.id) FILTER (WHERE s.type = 'SALE' AND s.total > 0
            AND NOT EXISTS (SELECT 1 FROM sale_payments p WHERE p.sale_id = s.id AND p.method = 'ACCOUNT'))::int AS plain_receipts
        FROM w JOIN sales s ON s.branch_id = w.branch_id AND s.sold_at >= w.ws AND s.sold_at < w.we AND s.status = 'COMPLETED'
        GROUP BY 1, 2`);
      // İşletme ayarı açıksa ortalama sepet cariye yazılan ve tamamı ikram adisyonlar olmadan (bkz. overview.service.ts).
      const businessIds = [...new Set(branches.map((b) => b.businessId))];
      const posSettings = await tx.posSettings.findMany({ where: { businessId: { in: businessIds } }, select: { businessId: true, settings: true } });
      const excluding = new Set(posSettings.filter((x) => readLayer(x.settings).averageExcludesAccountAndTreat === true).map((x) => x.businessId));
      const businessOf = new Map(branches.map((b) => [b.id, b.businessId]));
      for (const r of rows) {
        const zero: Fig = { net: 0, receipts: 0, gross: 0, basketGross: 0, basketReceipts: 0 };
        const m = per.get(r.branch_id) ?? { cur: zero, prev: { ...zero } };
        const gross = num(r.gross);
        const receipts = num(r.receipts);
        const basis = basketBasis(gross, receipts, num(r.plain_gross), num(r.plain_receipts), excluding.has(businessOf.get(String(r.branch_id)) ?? ''));
        m[r.k as 'cur' | 'prev'] = { net: gross - num(r.returns), receipts, gross, basketGross: basis.basketGross, basketReceipts: basis.basketReceipts };
        per.set(r.branch_id, m);
      }
      const days = await tx.$queryRaw<{ d: string; net: number }[]>(Prisma.sql`
        WITH w(branch_id, k, tz, ws, we) AS (VALUES ${Prisma.join(values)})
        SELECT to_char((s.sold_at AT TIME ZONE 'UTC') AT TIME ZONE w.tz, 'YYYY-MM-DD') AS d,
          SUM(CASE WHEN s.type = 'SALE' THEN s.total ELSE -s.total END)::float8 AS net
        FROM w JOIN sales s ON s.branch_id = w.branch_id AND s.sold_at >= w.ws AND s.sold_at < w.we AND s.status = 'COMPLETED'
        GROUP BY 1`);
      for (const d of days) daily.set(d.d, Math.round(num(d.net)));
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
    const prevDays = eachDay(p.previous.from, p.previous.to);
    const series = eachDay(p.from, p.to).map((d, i) => ({ day: d, net: daily.get(d) ?? 0, previousDay: prevDays[i] ?? null, previousNet: prevDays[i] ? (daily.get(prevDays[i]!) ?? 0) : null }));
    return {
      total: { net, previousNet, changePct: changePct(net, previousNet), receipts, avgBasket: basketReceipts ? Math.round(basketGross / basketReceipts) : 0 },
      branches: rows.sort((a, b) => b.net - a.net),
      daily: series,
    };
  }

  /** Şube bazında personel maliyeti: gün gün hesaplanır (ücret o günde geçerli olandır). */
  private async labor(tx: Tx, branches: PBranch[], p: ResolvedPeriod, now: Date, sales: Awaited<ReturnType<PanoService['sales']>> | null) {
    if (!branches.length) return { total: { cost: 0, previousCost: 0, minutes: 0, changePct: null, ratio: null, previousRatio: null }, branches: [], missingRates: [] };
    const ids = branches.map((b) => b.id);
    const lo = new Date(Math.min(...branches.map((b) => this.win(b, p.previous.from, p.previous.to, now).start.getTime())));
    const hi = new Date(Math.max(...branches.map((b) => this.win(b, p.from, p.to, now).end.getTime())));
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
    const salesOf = new Map((sales?.branches ?? []).map((b) => [b.id, b]));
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
    const rows = branches.map((b) => {
      const recs = records.filter((r) => r.branchId === b.id);
      const shs = shifts.filter((s) => s.branchId === b.id);
      const cur = sum(b, p.from, p.to, recs, shs);
      const prev = sum(b, p.previous.from, p.previous.to, recs, shs);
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
    return {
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
  }

  /** Son 8 hafta (bu hafta dahil) haftalık net ciro ve özet cümlesi. */
  private async trend(tx: Tx, branches: PBranch[], now: Date, timeZone: string) {
    const today = dayIn(now, timeZone);
    const thisMonday = mondayOf(today);
    const weeks = Array.from({ length: TREND_WEEKS + 1 }, (_, i) => addDays(thisMonday, -7 * (TREND_WEEKS - i)));
    const values: Prisma.Sql[] = [];
    const elapsed = now.getTime() - dayStartIn(fromDay(thisMonday), timeZone).getTime();
    for (const b of branches) {
      for (const w of weeks) {
        const win = this.win(b, w, addDays(w, 6), now);
        values.push(Prisma.sql`(${b.id}::uuid, ${w}::text, (${win.start.toISOString()}::timestamptz AT TIME ZONE 'UTC'), (${win.end.toISOString()}::timestamptz AT TIME ZONE 'UTC'))`);
      }
      // Geçen haftanın aynı anına kadar (bu haftayla adil karşılaştırma).
      const lw = addDays(thisMonday, -7);
      const s = dayStartIn(fromDay(lw), b.timezone);
      values.push(Prisma.sql`(${b.id}::uuid, ${'same'}::text, (${s.toISOString()}::timestamptz AT TIME ZONE 'UTC'), (${new Date(s.getTime() + elapsed).toISOString()}::timestamptz AT TIME ZONE 'UTC'))`);
    }
    const byWeek = new Map<string, number>();
    const byBranchWeek = new Map<string, { net: number; salesDays: number }>();
    if (values.length) {
      const rows = await tx.$queryRaw<{ branch_id: string; k: string; net: number; days: number | null }[]>(Prisma.sql`
        WITH w(branch_id, k, ws, we) AS (VALUES ${Prisma.join(values)})
        SELECT w.branch_id, w.k, SUM(CASE WHEN s.type = 'SALE' THEN s.total ELSE -s.total END)::float8 AS net,
          BIT_OR(1 << LEAST(6, FLOOR(EXTRACT(EPOCH FROM (s.sold_at - w.ws)) / 86400))::int) FILTER (WHERE s.type = 'SALE') AS days
        FROM w JOIN sales s ON s.branch_id = w.branch_id AND s.sold_at >= w.ws AND s.sold_at < w.we AND s.status = 'COMPLETED'
        GROUP BY 1, 2`);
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
   */
  freshness(access: Access, q: PanoQuery, now = new Date()) {
    if (!access.has('SALES_VIEW')) throw new ForbiddenException('Satışları görme yetkiniz yok.');
    return this.db.run(access, async (tx) => {
      const branches = (await this.branches(tx, access, 'SALES_VIEW', q)) ?? [];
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
        // Durdurulan kaynak veri göndermez; önceki bağlantı hatası artık uyarı değildir.
        const paused = sourcePaused(s);
        const state = freshnessOf(paused ? { ...s, lastSyncError: null } : s, now);
        return {
          id: s.id,
          name: s.name,
          kind: s.kind,
          branchName: s.branchId ? (nameOf.get(s.branchId) ?? null) : null,
          lastDataAt: s.lastDataAt?.toISOString() ?? null,
          minutesSince: s.lastDataAt ? Math.floor((now.getTime() - s.lastDataAt.getTime()) / 60_000) : null,
          staleAfterMinutes: s.staleAfterMinutes,
          state,
          paused,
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
        const source: FreshnessSource = { ...s, businessWide: !branchId, paused: sourcePaused(s) };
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
      );
      return { asOf: now.toISOString(), sources, counts, ...perBranch };
    });
  }

  /**
   * Kabuktaki canlı şerit: şu an içeride olan kişi (ATTENDANCE_VIEW
   * yönetici kapsamı) ve bugünkü net ciro (SALES_VIEW yönetici kapsamı).
   * İzni olmayan alan null döner; ikisi de yoksa şerit gösterilmez.
   */
  pulse(access: Access, now = new Date()) {
    return this.db.run(access, async (tx) => {
      const presence = await this.branches(tx, access, 'ATTENDANCE_VIEW', {});
      const sales = await this.branches(tx, access, 'SALES_VIEW', {});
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
      if (sales) {
        todayNet = 0;
        if (sales.length) {
          const values = sales.map((b) => {
            const start = dayStartIn(fromDay(dayIn(now, b.timezone)), b.timezone);
            return Prisma.sql`(${b.id}::uuid, (${start.toISOString()}::timestamptz AT TIME ZONE 'UTC'))`;
          });
          const [row] = await tx.$queryRaw<{ net: number | null; last: Date | null }[]>(Prisma.sql`
            WITH w(branch_id, ws) AS (VALUES ${Prisma.join(values)})
            SELECT SUM(CASE WHEN s.type = 'SALE' THEN s.total ELSE -s.total END)::float8 AS net, MAX(s.sold_at) AS last
            FROM w JOIN sales s ON s.branch_id = w.branch_id AND s.sold_at >= w.ws AND s.status = 'COMPLETED'`);
          todayNet = Math.round(num(row?.net));
          lastSaleAt = row?.last ? new Date(row.last).toISOString() : null;
        }
      }
      return { asOf: now.toISOString(), inside, todayNet, lastSaleAt };
    });
  }
}
