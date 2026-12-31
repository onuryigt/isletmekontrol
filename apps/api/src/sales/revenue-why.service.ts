/**
 * "Ciro neden değişti?": iki dönemin net ciro farkı ve nedenleri
 * (docs/sozlesme/ciro-neden-degisti.md). Yalnız okur.
 *
 * Fark üç parçaya kuruşu kuruşuna ayrılır: fiş sayısı, fiş ortalaması, iade.
 * Şube, kanal ve saat dökümlerinin her biri de farkın tamamını verir.
 */
import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import type { Access } from '../access/access';
import { addDays, localClock, recordedClock, recordedDayShift, zonedInstant } from '../common/clock';
import { PrismaService, type Tx } from '../db/prisma.service';
import { labelText } from '../i18n/label-text';
import { labelKeyOf } from './normalized';
import type { ReportPeriod } from '../reports/period';
import { sqlDay } from './day-sql';
import type { RevenueWhyQueryDto } from './dto';
import { ITEM_UNITS } from './item-units';
import { type DayRange, DONE, ITEM_REVENUE, ITEM_SIGNED, LOCAL, REVENUE, SalesReportsService, type SalesScope, shiftPeriod, SIGNED, SNAPSHOT } from './sales-reports.service';

const DAY = 86_400_000;
/** Kendi kasamızın her satışı "Satış ekranı" kanalındadır; ayrım sipariş türündedir. */
const OWN_TILL = Prisma.sql`(s.channel_key = ${labelKeyOf('Satış ekranı')} AND s.order_type IS NOT NULL)`;
const TOP = 6;
const TIMEOUT_MS = 30_000;

export interface WhySide {
  net: number;
  gross: number;
  returns: number;
  receipts: number;
  avgBasket: number;
  discount: number;
  cancelled: number;
  /** Satış yapılan gün sayısı. */
  days: number;
  /** Fiş başına ürün adedi. */
  itemsPerReceipt: number;
}
export interface WhyChange {
  key: string;
  name: string | null;
  before: number;
  after: number;
  diff: number;
}
export interface WhyDimension {
  items: WhyChange[];
  /** Listeye sığmayanlar: kaç tane ve toplam fark. */
  rest: { count: number; diff: number };
}

/** Farkı fiş sayısı, fiş ortalaması ve iadeye böler; toplamı her zaman net farktır. */
export function splitChange(before: Pick<WhySide, 'gross' | 'returns' | 'receipts'>, after: Pick<WhySide, 'gross' | 'returns' | 'receipts'>) {
  const gross = after.gross - before.gross;
  const avg = (s: typeof before) => s.gross / s.receipts;
  // Bir dönemde hiç fiş yoksa ortalama da yoktur: farkın hepsi fiş sayısındandır.
  const receipts = before.receipts && after.receipts ? Math.round((after.receipts - before.receipts) * ((avg(before) + avg(after)) / 2)) : gross;
  return { receipts, basket: gross - receipts, returns: before.returns - after.returns };
}

/** En çok değiştirenler önce; kalanı tek satırda toplanır. */
export function topChanges(rows: Omit<WhyChange, 'diff'>[], limit = TOP): WhyDimension {
  const all = rows.map((r) => ({ ...r, diff: r.after - r.before })).filter((r) => r.diff !== 0)
    .sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff) || a.key.localeCompare(b.key));
  const rest = all.slice(limit);
  return { items: all.slice(0, limit), rest: { count: rest.length, diff: rest.reduce((s, r) => s + r.diff, 0) } };
}

/** Kıyas dönemi ve kaç gün geride olduğu. `week`: haftanın günleri denk gelsin diye 7'nin katı. */
export function whyRange(p: ReportPeriod, compare: 'week' | 'previous' | 'lastYear'): DayRange & { shift: number } {
  const length = Math.round((p.lastDay.getTime() - p.firstDay.getTime()) / DAY) + 1;
  if (compare === 'week') {
    const shift = Math.ceil(length / 7) * 7;
    const back = (d: Date) => new Date(d.getTime() - shift * DAY).toISOString().slice(0, 10);
    return { fromDay: back(p.firstDay), toDay: back(p.lastDay), shift };
  }
  const r = shiftPeriod(p, compare);
  return { fromDay: r.fromDay, toDay: r.toDay, shift: Math.round((p.lastDay.getTime() - Date.parse(r.toDay)) / DAY) };
}

/**
 * Dönem sürüyorsa kıyas döneminde bu ana denk gelen an, şube şube: iş günü
 * şubenin kesim saatinde biter (04.00'te kapanan şubede gece 01.00 dünün
 * devamıdır) ve yaz saati değişse de duvar saati aynı kalır. Dönem bittiyse boş.
 */
export function runningCuts(branches: { id: string; timezone: string; dayShift: number }[], p: { toDay: string }, shift: number, now: Date): { id: string; at: Date }[] {
  return branches.flatMap((b) => {
    const { day } = recordedClock(now, b.timezone, b.dayShift);
    // Dönemi henüz başlamamış şube bitmiş sayılmaz: kıyas gününün de bu saatten sonrası dışarıda kalır.
    if (day > p.toDay) return [];
    const local = localClock(now, b.timezone);
    return [{ id: b.id, at: new Date(zonedInstant(addDays(local.day, -shift), local.minute, b.timezone).getTime() + (now.getTime() % 60_000)) }];
  });
}

const num = (v: unknown) => Number(v ?? 0);

@Injectable()
export class RevenueWhyService {
  constructor(private readonly db: PrismaService, private readonly reports: SalesReportsService) {}

  /** `against`: kıyas dönemini çağıran belirler (asistan, kendi yanıtındaki önceki dönemi verir). */
  why(access: Access, q: RevenueWhyQueryDto, now = new Date(), against?: { from: string; to: string }) {
    return this.db.run(access, async (tx) => {
      const scope = await this.reports.scope(tx, access, q, now);
      if (q.open) {
        scope.branches = scope.branches.filter((b) => !b.archived);
        scope.branchIds = scope.branches.map((b) => b.id);
      }
      const compare = q.compare ?? 'week';
      const { shift, ...range } = against
        ? { fromDay: against.from, toDay: against.to, shift: Math.round((scope.period.lastDay.getTime() - Date.parse(against.to)) / DAY) }
        : whyRange(scope.period, compare);
      const settings = new Map((await tx.branch.findMany({ where: { id: { in: scope.branchIds } }, select: { id: true, dayCutoffHour: true, salesTarget: { select: { openHour: true, closeHour: true } } } })).map((b) => [b.id, recordedDayShift(b.dayCutoffHour, b.salesTarget)]));
      const clocks = scope.branches.map((b) => ({ id: b.id, timezone: b.timezone, dayShift: settings.get(b.id) ?? 0 }));
      // Ana sayfadaki kart her şubenin kendi süren gününü toplar: gece 01.00'de biri 30, öteki 31 Aralık'tadır.
      const back = new Map(q.ownDay ? clocks.map((b) => [b.id, Math.max(0, Math.round((Date.parse(scope.period.toDay) - Date.parse(recordedClock(now, b.timezone, b.dayShift).day)) / DAY))]) : []);
      const most = Math.max(0, ...back.values());
      const wide = <T extends { fromDay: string }>(r: T): T => ({ ...r, fromDay: addDays(r.fromDay, -most) });
      const money = await this.reports.currency(tx, { ...scope, period: wide(scope.period) }, wide(range));
      const head = {
        period: { from: scope.period.fromDay, to: scope.period.toDay },
        previous: { from: range.fromDay, to: range.toDay },
        compare,
        currency: money.currency,
        comparable: money.comparable,
      };
      // Başka para birimindeki dönemle kıyas yapılmaz.
      if (!money.comparable) return { ...head, result: null };
      return { ...head, result: await this.result(tx, scope, range, runningCuts(clocks, scope.period, shift, now), !!q.sameTime, back) };
    }, { ...SNAPSHOT, timeoutMs: TIMEOUT_MS });
  }

  private async result(tx: Tx, scope: SalesScope, range: DayRange, cuts: { id: string; at: Date }[], sameTime: boolean, back: ReadonlyMap<string, number>) {
    // Günü geride olan şubeler kendi günleriyle, ayrı satırda.
    const groups = new Map<number, string[]>();
    for (const id of scope.branchIds) groups.set(back.get(id) ?? 0, [...(groups.get(back.get(id) ?? 0) ?? []), id]);
    if (!groups.size) groups.set(0, []);
    const side = (n: number, r: DayRange) => Prisma.join([...groups].map(([days, ids]) => Prisma.sql`(${n}::int, ${sqlDay(addDays(r.fromDay, -days))}, ${sqlDay(addDays(r.toDay, -days))}, ${ids}::uuid[])`));
    // Kıyas döneminde bu saatten sonraki satış; dönem bittiyse hiçbiri.
    const late = cuts.length ? Prisma.sql`(w.side = 0 AND EXISTS (SELECT 1 FROM (VALUES ${Prisma.join(cuts.map((c) => Prisma.sql`(${c.id}::uuid, ${c.at.toISOString()}::timestamp)`))}) c(branch_id, at) WHERE c.branch_id = s.branch_id AND s.sold_at > c.at))` : Prisma.sql`false`;
    const sales = Prisma.sql`(VALUES ${side(1, scope.period)}, ${side(0, range)}) w(side, first_day, last_day, branch_ids)
      JOIN sales s ON s.business_date >= w.first_day AND s.business_date <= w.last_day AND s.branch_id = ANY(w.branch_ids)${sameTime ? Prisma.sql` AND NOT ${late}` : Prisma.empty}`;

    // Aynı ürün kodu iki işletmede iki ayrı üründür.
    const businesses = new Map(scope.branches.map((b) => [b.businessId, b.businessName]));
    const many = businesses.size > 1;

    const totals = await tx.$queryRaw<Record<string, unknown>[]>(Prisma.sql`
      SELECT w.side, s.branch_id::text AS branch_id,
        COALESCE(SUM(${REVENUE}) FILTER (WHERE ${DONE} AND s.type = 'SALE'), 0)::float8 AS gross,
        COALESCE(SUM(${REVENUE}) FILTER (WHERE ${DONE} AND s.type = 'RETURN'), 0)::float8 AS returns,
        COUNT(*) FILTER (WHERE ${DONE} AND s.type = 'SALE')::int AS receipts,
        COALESCE(SUM(s.discount_total) FILTER (WHERE ${DONE} AND s.type = 'SALE'), 0)::float8 AS discount,
        COALESCE(SUM(s.total) FILTER (WHERE s.status = 'CANCELLED'), 0)::float8 AS cancelled,
        COALESCE(ARRAY_AGG(DISTINCT s.business_date::text) FILTER (WHERE ${DONE} AND s.type = 'SALE'), '{}') AS days
      FROM ${sales} GROUP BY 1, 2`);
    const hours = await tx.$queryRaw<Record<string, unknown>[]>(Prisma.sql`
      SELECT EXTRACT(HOUR FROM ${LOCAL})::int::text AS key, NULL AS name,
        COALESCE(SUM(${SIGNED}) FILTER (WHERE w.side = 0), 0)::float8 AS before, COALESCE(SUM(${SIGNED}) FILTER (WHERE w.side = 1), 0)::float8 AS after
      FROM ${sales} JOIN branches br ON br.id = s.branch_id JOIN businesses b ON b.id = s.business_id WHERE ${DONE} GROUP BY 1`);
    const channels = await tx.$queryRaw<Record<string, unknown>[]>(Prisma.sql`
      SELECT CASE WHEN ${OWN_TILL} THEN s.order_type ELSE COALESCE(NULLIF(s.channel_key, ''), s.order_type, '') END AS key, MAX(CASE WHEN ${OWN_TILL} THEN NULL ELSE NULLIF(BTRIM(s.channel), '') END) AS name,
        COALESCE(SUM(${SIGNED}) FILTER (WHERE w.side = 0), 0)::float8 AS before, COALESCE(SUM(${SIGNED}) FILTER (WHERE w.side = 1), 0)::float8 AS after
      FROM ${sales} WHERE ${DONE} GROUP BY 1`);
    const products = await tx.$queryRaw<Record<string, unknown>[]>(Prisma.sql`
      SELECT ${many ? Prisma.sql`s.business_id::text || ':' ||` : Prisma.empty} COALESCE(NULLIF(i.product_key, ''), i.name) AS key, MAX(i.name) AS name, s.business_id::text AS business_id,
        COALESCE(SUM(${ITEM_SIGNED(ITEM_REVENUE)}) FILTER (WHERE w.side = 0), 0)::float8 AS before, COALESCE(SUM(${ITEM_SIGNED(ITEM_REVENUE)}) FILTER (WHERE w.side = 1), 0)::float8 AS after,
        COALESCE(SUM(${ITEM_SIGNED(ITEM_UNITS)}) FILTER (WHERE w.side = 0), 0)::float8 AS before_qty, COALESCE(SUM(${ITEM_SIGNED(ITEM_UNITS)}) FILTER (WHERE w.side = 1), 0)::float8 AS after_qty,
        COALESCE(SUM(${ITEM_UNITS}) FILTER (WHERE w.side = 0 AND s.type = 'SALE'), 0)::float8 AS before_sold, COALESCE(SUM(${ITEM_UNITS}) FILTER (WHERE w.side = 1 AND s.type = 'SALE'), 0)::float8 AS after_sold
      FROM ${sales} JOIN sale_items i ON i.sale_id = s.id WHERE ${DONE} GROUP BY 1, s.business_id`);

    const sideOf = (n: 0 | 1): WhySide => {
      const rows = totals.filter((r) => num(r.side) === n);
      const sum = (k: string) => rows.reduce((a, r) => a + num(r[k]), 0);
      const units = products.reduce((a, r) => a + num(n ? r.after_sold : r.before_sold), 0);
      const [gross, returns, receipts] = [sum('gross'), sum('returns'), sum('receipts')];
      return {
        net: gross - returns, gross, returns, receipts, avgBasket: receipts ? Math.round(gross / receipts) : 0, discount: sum('discount'), cancelled: sum('cancelled'),
        days: new Set(rows.flatMap((r) => r.days as string[])).size,
        itemsPerReceipt: receipts ? Math.round((units / receipts) * 10) / 10 : 0,
      };
    };
    const before = sideOf(0);
    const after = sideOf(1);
    const at = (branchId: string, n: number) => totals.find((r) => r.branch_id === branchId && num(r.side) === n);
    const branchNet = (branchId: string, n: number) => num(at(branchId, n)?.gross) - num(at(branchId, n)?.returns);
    const branchDays = (branchId: string, n: number) => ((at(branchId, n)?.days as string[]) ?? []).length;
    const seen = scope.branches.filter((b) => at(b.id, 0) || at(b.id, 1));
    const change = (r: Record<string, unknown>) => ({ key: String(r.key), name: r.name ? (labelText(String(r.name)) ?? String(r.name)) : null, before: num(r.before), after: num(r.after) });
    const quantity = new Map(products.map((r) => [String(r.key), { before: num(r.before_qty), after: num(r.after_qty) }]));
    const topProducts = topChanges(products.map((r) => { const c = change(r); return many ? { ...c, name: [c.name, businesses.get(String(r.business_id))].filter(Boolean).join(' · ') } : c; }));

    // Süren gün: kıyas döneminde bu saatten sonra yapılan satış henüz bu dönemde yok.
    const [later] = cuts.length && !sameTime ? await tx.$queryRaw<{ net: number }[]>(Prisma.sql`
      SELECT COALESCE(SUM(${SIGNED}), 0)::float8 AS net FROM ${sales} WHERE ${DONE} AND ${late}`) : [];
    return {
      before, after, diff: after.net - before.net,
      split: splitChange(before, after),
      branches: topChanges(seen.map((b) => ({ key: b.id, name: b.name, before: branchNet(b.id, 0), after: branchNet(b.id, 1) }))),
      channels: topChanges(channels.map(change)),
      hours: topChanges(hours.map(change)),
      products: { ...topProducts, items: topProducts.items.map((i) => ({ ...i, beforeQty: quantity.get(i.key)!.before, afterQty: quantity.get(i.key)!.after })) },
      hints: {
        /** Kıyas döneminde bu saatten sonra yapılan net satış; dönem bittiyse ya da saat eşitlendiyse 0. */
        laterSales: num(later?.net),
        /** Öncekinden az gün satış yapan şubeler. */
        fewerDays: seen.map((b) => ({ branchId: b.id, name: b.name, before: branchDays(b.id, 0), after: branchDays(b.id, 1) })).filter((b) => b.after < b.before).sort((a, b) => b.before - b.after - (a.before - a.after)).slice(0, TOP),
      },
    };
  }
}
