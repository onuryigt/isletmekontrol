/**
 * Kampanya raporu: kampanyanın kasadaki kullanımı ve kapsamındaki ürünlerin
 * aynı uzunluktaki önceki döneme göre adet ve ciro farkı.
 *
 *  - Dönem, seçilen aralığın kampanyanın geçerli olduğu günleridir; önceki
 *    dönem hemen öncesindeki aynı sayıda gündür.
 *  - Kıyas kapsamdaki ürünlerin, kampanyanın şube ve satış türündeki bütün
 *    satışlarıdır (indirim almayan fişler dahil, iade düşülmüş): kampanyanın
 *    satışı artırıp artırmadığı yalnız indirimli fişlerden anlaşılmaz.
 *  - Karşılaştırılamıyorsa fark boş kalır ve nedeni yazılır.
 */
import { Prisma } from '@prisma/client';

import type { Tx } from '../db/prisma.service';
import { tmsg } from '../i18n/msg';
import { FEE_KEY } from '../pos/delivery-fee';
import { conditionsOf } from '../pos/promotions';
import { dayIn } from '../workforce/dates';
import { storedCurrencies } from './currency';
import { ITEM_UNITS } from './item-units';
import type { DayRange, SalesScope, ScopeBranch } from './sales-reports.service';

type Sql = Prisma.Sql;
const sql = Prisma.sql;
const DAY_MS = 86_400_000;
const MAX_CAMPAIGNS = 300;
const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00.000Z`) + n * DAY_MS).toISOString().slice(0, 10);
const num = (v: unknown) => (v === null || v === undefined ? 0 : Number(v));
const qty = (v: unknown) => Math.round(num(v) * 1000) / 1000;
const change = (now: number, before: number) => (before ? Math.round(((now - before) / Math.abs(before)) * 1000) / 10 : null);

export interface CampaignCtx {
  tx: Tx;
  accountId: string;
  scope: SalesScope;
  range: DayRange;
  today: string;
  currency: string | null;
  /** Fiş süzgeçleri (`s`: sales). */
  filters: Sql[];
}

export interface CampaignRow extends Record<string, unknown> {
  name: string;
  business: string;
  receipts: number;
  items: number;
  discount: number;
  receiptRevenue: number;
  quantity: number | null;
  prevQuantity: number | null;
  quantityDiff: number | null;
  quantityChange: number | null;
  revenue: number | null;
  prevRevenue: number | null;
  revenueDiff: number | null;
  revenueChange: number | null;
  compare: string;
}

interface Window {
  id: string;
  branches: ScopeBranch[];
  from: string;
  to: string;
  prevFrom: string;
  prevTo: string;
  days: number;
  /** Kampanya önceki dönemde de geçerliydi. */
  running: boolean;
  /** Kapsamdaki ürün anahtarları; null: bütün ürünler. */
  keys: string[] | null;
  orderTypes: string[];
}

const max = (a: string, b: string) => (a > b ? a : b);
const min = (a: string, b: string) => (a < b ? a : b);

export async function campaignRows(ctx: CampaignCtx): Promise<{ rows: CampaignRow[]; totals: { receipts: number; items: number; discount: number } }> {
  const { tx, scope, range } = ctx;
  const businessIds = [...new Set(scope.branches.map((b) => b.businessId))];
  const NOTES = sql`JOIN pos_tickets t ON t.account_id = s.account_id AND t.branch_id = s.branch_id AND t.sale_id = s.id
    CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(t.promo_notes) = 'array' THEN t.promo_notes ELSE '[]'::jsonb END) n`;
  const W = Prisma.join([sql`s.account_id = ${ctx.accountId}::uuid`, sql`s.branch_id = ANY(${scope.branchIds}::uuid[])`, sql`s.status = 'COMPLETED'`, ...ctx.filters], ' AND ');
  const IN_RANGE = sql`s.business_date BETWEEN ${range.fromDay}::date AND ${range.toDay}::date AND s.type = 'SALE' AND n->>'applied' = 'true'`;
  const [used, [distinct], promos] = await Promise.all([
    tx.$queryRaw<{ id: string; business: string; name: string; receipts: number; items: number; discount: number; revenue: number }[]>(sql`
      SELECT n->>'promotionId' AS id, s.business_id::text AS business, MAX(n->>'name') AS name, COUNT(DISTINCT s.id)::int AS receipts,
        COALESCE(SUM((n->>'quantity')::numeric), 0)::float8 AS items, COALESCE(SUM((n->>'amount')::numeric), 0)::float8 AS discount,
        COALESCE(SUM(s.total - s.non_revenue_total), 0)::float8 AS revenue
      FROM sales s ${NOTES} WHERE ${W} AND ${IN_RANGE} GROUP BY 1, 2`),
    tx.$queryRaw<{ n: number }[]>(sql`SELECT COUNT(DISTINCT s.id)::int AS n FROM sales s ${NOTES} WHERE ${W} AND ${IN_RANGE}`),
    tx.posPromotion.findMany({ where: { businessId: { in: businessIds } }, orderBy: [{ priority: 'desc' }, { name: 'asc' }] }),
  ]);
  const usage = new Map(used.map((u) => [u.id, u]));
  const totals = { receipts: num(distinct?.n), items: qty(used.reduce((a, u) => a + num(u.items), 0)), discount: used.reduce((a, u) => a + num(u.discount), 0) };

  // Kullanılanlar ve dönemde açık olanlar; kullanılmamış kapalı kampanya listelenmez.
  const plans: { promo: (typeof promos)[number]; window: Window | null }[] = [];
  for (const p of promos) {
    const branches = scope.branches.filter((b) => b.businessId === p.businessId && (!p.branchIds.length || p.branchIds.includes(b.id)));
    const tz = scope.branches.find((b) => b.businessId === p.businessId)?.timezone ?? 'Europe/Istanbul';
    const start = dayIn(p.startsAt && p.startsAt > p.createdAt ? p.startsAt : p.createdAt, tz);
    // Gece yarısı biten kampanya ertesi günü kapsamaz.
    const ends = [p.endsAt, p.archivedAt].flatMap((d) => (d ? [dayIn(new Date(d.getTime() - 1), tz)] : []));
    const from = max(range.fromDay, start);
    const to = [range.toDay, ctx.today, ...ends].reduce(min);
    const valid = branches.length > 0 && from <= to;
    if (!usage.has(p.id) && (!valid || !p.active || p.archivedAt)) continue;
    const days = Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS) + 1;
    plans.push({
      promo: p,
      window: valid ? { id: p.id, branches, from, to, prevFrom: addDays(from, -days), prevTo: addDays(from, -1), days, running: start < from, keys: null, orderTypes: p.orderTypes } : null,
    });
  }
  const shown = plans.sort((a, b) => Number(usage.has(b.promo.id)) - Number(usage.has(a.promo.id))).slice(0, MAX_CAMPAIGNS);
  await loadKeys(tx, businessIds, shown);

  const windows = shown.flatMap((x) => (x.window && x.window.keys?.length !== 0 ? [x.window] : []));
  const [sales, firstDays, currencies] = await Promise.all([
    windows.length ? scopeSales(ctx, W, windows) : [],
    tx.$queryRaw<{ branch: string; day: string }[]>(sql`
      SELECT x.id::text AS branch, to_char(f.day, 'YYYY-MM-DD') AS day FROM unnest(${scope.branchIds}::uuid[]) x(id)
      CROSS JOIN LATERAL (SELECT s.business_date AS day FROM sales s WHERE s.account_id = ${ctx.accountId}::uuid AND s.branch_id = x.id AND s.status = 'COMPLETED' ORDER BY s.business_date LIMIT 1) f`),
    storedCurrencies(tx, scope.branchIds, windows.map((w) => ({ fromDay: w.prevFrom, toDay: w.prevTo }))),
  ]);
  const bySales = new Map(sales.map((r) => [r.id, r]));
  const first = new Map(firstDays.map((r) => [r.branch, r.day]));
  const foreign = new Set(windows.filter((_, i) => currencies[i].some((c) => c !== ctx.currency)).map((w) => w.id));

  const rows = shown.map(({ promo, window }) => {
    const r = bySales.get(promo.id);
    const known = !!window && window.keys?.length !== 0;
    const reason = blocked(window, first, foreign);
    const quantity = known ? qty(r?.quantity) : null;
    const revenue = known ? num(r?.revenue) : null;
    const prevQuantity = reason ? null : qty(r?.prev_quantity);
    const prevRevenue = reason ? null : num(r?.prev_revenue);
    const compared = quantity !== null && revenue !== null && prevQuantity !== null && prevRevenue !== null;
    return {
      ...usageOf(usage.get(promo.id)),
      name: promo.name,
      business: scope.branches.find((b) => b.businessId === promo.businessId)?.businessName ?? '',
      quantity, prevQuantity, quantityDiff: compared ? qty(quantity - prevQuantity) : null, quantityChange: compared ? change(quantity, prevQuantity) : null,
      revenue, prevRevenue, revenueDiff: compared ? revenue - prevRevenue : null, revenueChange: compared ? change(revenue, prevRevenue) : null,
      compare: reason ?? compareText(window!),
    } satisfies CampaignRow;
  });
  const alive = new Set(promos.map((p) => p.id));
  const deleted = used.filter((u) => !alive.has(u.id)).map((u) => ({
    ...usageOf(u),
    name: u.name,
    business: scope.branches.find((b) => b.businessId === u.business)?.businessName ?? '',
    quantity: null, prevQuantity: null, quantityDiff: null, quantityChange: null, revenue: null, prevRevenue: null, revenueDiff: null, revenueChange: null,
    compare: tmsg('Karşılaştırılamıyor: kampanya silinmiş, kapsamındaki ürünler bilinmiyor.'),
  }));
  return { rows: [...rows, ...deleted].sort((a, b) => b.discount - a.discount || a.name.localeCompare(b.name, 'tr')), totals };
}

const usageOf = (u?: { receipts: number; items: number; discount: number; revenue: number }) => ({
  receipts: num(u?.receipts), items: qty(u?.items), discount: num(u?.discount), receiptRevenue: num(u?.revenue),
});

function compareText(w: Window): string {
  const vars = { gun: w.days, from: w.prevFrom, to: w.prevTo };
  return w.running ? tmsg('Önceki {gun} gün ({from} – {to}); kampanya o günlerde de geçerliydi', vars) : tmsg('Önceki {gun} gün ({from} – {to})', vars);
}

/** Önceki dönem yan yana konamıyorsa nedeni. */
function blocked(w: Window | null, first: Map<string, string>, foreign: Set<string>): string | null {
  if (!w) return tmsg('Karşılaştırılamıyor: kampanya bu dönemde bu şubelerde geçerli değil.');
  if (w.keys?.length === 0) return tmsg('Karşılaştırılamıyor: kampanyanın ürünleri artık menüde yok.');
  if (foreign.has(w.id)) return tmsg('Karşılaştırılamıyor: önceki dönem başka para biriminde.');
  // Önceki dönemin ortasında açılan şube, farkı olduğundan büyük gösterirdi.
  const late = w.branches.filter((b) => (first.get(b.id) ?? '') > w.prevFrom);
  if (late.length) return tmsg('Karşılaştırılamıyor: önceki dönemin tamamında satış kaydı olmayan şube var ({subeler}).', { subeler: late.map((b) => b.name).join(', ') });
  if (!w.branches.some((b) => first.has(b.id))) return tmsg('Karşılaştırılamıyor: önceki dönemde satış kaydı yok.');
  return null;
}

/** Kampanyanın ürün ve kategorileri → kapsamdaki satış anahtarları. Kapsam boşsa bütün ürünler. */
async function loadKeys(tx: Tx, businessIds: string[], plans: { promo: { itemIds: string[]; categoryIds: string[]; conditions: unknown }; window: Window | null }[]) {
  const scopes = plans.flatMap(({ promo, window }) => {
    if (!window) return [];
    const sides = conditionsOf(promo).flatMap((c) => [c.primary, c.secondary]);
    const itemIds = new Set(sides.length ? sides.flatMap((s) => s.itemIds) : promo.itemIds);
    const categoryIds = new Set(sides.length ? sides.flatMap((s) => s.categoryIds) : promo.categoryIds);
    return itemIds.size || categoryIds.size ? [{ window, itemIds, categoryIds }] : [];
  });
  if (!scopes.length) return;
  const items = await tx.posMenuItem.findMany({
    where: { businessId: { in: businessIds }, OR: [{ id: { in: scopes.flatMap((s) => [...s.itemIds]) } }, { menuCategoryId: { in: scopes.flatMap((s) => [...s.categoryIds]) } }] },
    select: { id: true, menuCategoryId: true, productKey: true },
  });
  for (const s of scopes) s.window.keys = [...new Set(items.filter((i) => s.itemIds.has(i.id) || (i.menuCategoryId && s.categoryIds.has(i.menuCategoryId))).map((i) => i.productKey))];
}

/** Kapsamdaki ürünlerin iki dönemdeki net adedi ve cirosu. */
function scopeSales(ctx: CampaignCtx, W: Sql, windows: Window[]) {
  const spec = JSON.stringify(windows.map((w) => ({ id: w.id, from: w.from, to: w.to, prev: w.prevFrom, branches: w.branches.map((b) => b.id), types: w.orderTypes, keys: w.keys })));
  const sign = (v: Sql) => sql`(CASE WHEN s.type = 'RETURN' THEN -(${v}) ELSE (${v}) END)`;
  const units = sign(ITEM_UNITS);
  const revenue = sign(sql`CASE WHEN i.non_revenue THEN 0 ELSE i.total END`);
  return ctx.tx.$queryRaw<{ id: string; quantity: number; revenue: number; prev_quantity: number; prev_revenue: number }[]>(sql`
    SELECT w.id::text AS id,
      COALESCE(SUM(${units}) FILTER (WHERE s.business_date >= w."from"), 0)::float8 AS quantity, COALESCE(SUM(${revenue}) FILTER (WHERE s.business_date >= w."from"), 0)::float8 AS revenue,
      COALESCE(SUM(${units}) FILTER (WHERE s.business_date < w."from"), 0)::float8 AS prev_quantity, COALESCE(SUM(${revenue}) FILTER (WHERE s.business_date < w."from"), 0)::float8 AS prev_revenue
    FROM jsonb_to_recordset(${spec}::jsonb) AS w(id uuid, "from" date, "to" date, prev date, branches uuid[], types text[], keys text[])
    JOIN sales s ON s.branch_id = ANY(w.branches) AND s.business_date BETWEEN w.prev AND w."to" AND (cardinality(w.types) = 0 OR s.order_type = ANY(w.types))
    JOIN sale_items i ON i.account_id = s.account_id AND i.sale_id = s.id AND i.product_key IS DISTINCT FROM ${FEE_KEY} AND (w.keys IS NULL OR i.product_key = ANY(w.keys))
    WHERE ${W} GROUP BY 1`);
}
