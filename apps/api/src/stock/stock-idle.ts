/**
 * Rafta bekleyen para (docs/sozlesme/rafta-bekleyen-para.md): son haftalarda hiç
 * çıkmayan ya da aylarca yetecek kadar duran mal, tutarı ve ne yapılabileceği.
 * Kullanım bol tarafından tutulur (zayi ve sayım eksiği de sayılır): gerçekte
 * kullanılan mala "fazla" denmesin. Yalnız okur.
 */
import { Prisma } from '@prisma/client';

import { addDays } from '../common/clock';
import type { Tx } from '../db/prisma.service';
import { OPEN_ORDER, orderNo } from '../purchasing/purchasing';
import { convertQuantity } from './stock';
import { type StockBranch, todayIn, unitMap } from './stock-common';
import { moveTo } from './stock-lot-leftover';

/** Kullanıma bakılan geçmiş. */
export const WINDOW_DAYS = 60;
/** Bu kadar günlük mal olağandır; fazlası raftaki paradır. */
export const KEEP_DAYS = 60;
/** Ancak bundan uzun yetecek mal söylenir: sınırdaki küçük fark gürültüdür. */
const TELL_DAYS = 90;
/** Öteki şubeye, bu sürede bitirebileceği kadar önerilir. */
const MOVE_DAYS = 30;
/** Bundan küçük tutar (kuruş) uğraşmaya değmez. */
const MIN_VALUE = 5_000;
/** Satış günlerinin bu kadarından çoğu stoktan hiç düşülmediyse şubenin çıkışı bilinmiyordur. */
const MISSING_SHARE = 0.1;
export const LIMIT = 30;

const r3 = (n: number) => Math.round(n * 1000) / 1000;

export interface IdleFacts {
  quantity: number;
  /** Dönemdeki bütün çıkış (artı sayı). */
  used: number;
  /** Dönem başlamadan önce de burada hareketi vardı. */
  tracked: boolean;
  /** Bugüne dek satış, üretim ya da başka şubeye çıkışı oldu mu. */
  everUsed: boolean;
}
export interface Idle {
  /** `NEVER`: hiç çıkışı yazılmamış. `STOPPED`: eskiden çıkıyordu, dönemde çıkmadı. `SLOW`: çıkıyor ama çok var. */
  kind: 'NEVER' | 'STOPPED' | 'SLOW';
  perDay: number;
  /** Kaç gün yeter; çıkış yoksa null. */
  lasts: number | null;
  excess: number;
}

export function idleOf(f: IdleFacts): Idle | null {
  if (f.quantity <= 0 || !f.tracked) return null;
  if (f.used <= 0) return { kind: f.everUsed ? 'STOPPED' : 'NEVER', perDay: 0, lasts: null, excess: f.quantity };
  const perDay = f.used / WINDOW_DAYS;
  const lasts = Math.floor(f.quantity / perDay);
  return lasts > TELL_DAYS ? { kind: 'SLOW', perDay: r3(perDay), lasts, excess: r3(f.quantity - perDay * KEEP_DAYS) } : null;
}

const keyOf = (branchId: string, productId: string) => `${branchId}|${productId}`;

/** `shown`: listelenecek şubeler; `reachable`: aynı işletmede kişinin gördüğü, mal gönderilebilecek şubeler. `db.run` içinde çağrılır. */
export async function idleStock(tx: Tx, shown: readonly StockBranch[], reachable: readonly StockBranch[], now = new Date()) {
  const branchOf = new Map([...reachable, ...shown].map((b) => [b.id, b]));
  const empty = { windowDays: WINDOW_DAYS, keepDays: KEEP_DAYS, count: 0, value: 0, stockValue: 0, unknownBranches: [] as string[], items: [] as IdleItem[] };
  if (!shown.length) return empty;
  const branchIds = [...branchOf.keys()];
  const levels = await tx.stockLevel.findMany({
    where: { quantity: { gt: 0 }, product: { archivedAt: null, lastCost: { gt: 0 } }, warehouse: { branchId: { in: branchIds }, archivedAt: null } },
    select: { quantity: true, warehouse: { select: { id: true, name: true, branchId: true } }, product: { select: { id: true, name: true, unitId: true, lastCost: true, unit: { select: { abbreviation: true } } } } },
  });
  const shownIds = new Set(shown.map((b) => b.id));
  const stock = new Map<string, { branchId: string; product: (typeof levels)[number]['product']; quantity: number; warehouse: { id: string; name: string; quantity: number } }>();
  for (const l of levels) {
    const key = keyOf(l.warehouse.branchId, l.product.id);
    const quantity = Number(l.quantity);
    const s = stock.get(key);
    if (!s) stock.set(key, { branchId: l.warehouse.branchId, product: l.product, quantity, warehouse: { id: l.warehouse.id, name: l.warehouse.name, quantity } });
    else {
      s.quantity += quantity;
      if (quantity > s.warehouse.quantity) s.warehouse = { id: l.warehouse.id, name: l.warehouse.name, quantity };
    }
  }
  const mine = [...stock.values()].filter((s) => shownIds.has(s.branchId));
  const worth = (s: { product: { lastCost: Prisma.Decimal | null } }, q: number) => Math.round(q * Number(s.product.lastCost));
  const stockValue = mine.reduce((a, s) => a + worth(s, s.quantity), 0);
  if (!mine.length) return empty;

  const windows = [...branchOf.values()].map((b) => Prisma.sql`(${b.id}::uuid, ${addDays(todayIn(b.tz, now), 1 - WINDOW_DAYS)}::date)`);
  // Kendi deposu içinde taşınan mal kullanılmış sayılmaz. Artı sayım farkı ve üretim iptali düşülmez: kullanım bol tutulur.
  const uses = await tx.$queryRaw<{ branch_id: string; product_id: string; used: number; own: number }[]>(Prisma.sql`
    WITH b(branch_id, since) AS (VALUES ${Prisma.join(windows)})
    SELECT m.branch_id::text, m.product_id::text,
      -SUM(m.quantity)::float8 AS used,
      COALESCE(-SUM(m.quantity) FILTER (WHERE m.type IN ('SALE', 'SALE_REVERSAL', 'PRODUCTION_CONSUME')), 0)::float8 AS own
    FROM b JOIN stock_movements m ON m.branch_id = b.branch_id AND m.created_at >= b.since - interval '1 day' AND m.business_date >= b.since
    LEFT JOIN stock_transfers t ON m.type = 'TRANSFER_OUT' AND m.source_type = 'STOCK_TRANSFER' AND t.id = m.source_id
    WHERE (m.type IN ('SALE', 'SALE_REVERSAL', 'WASTE', 'WASTE_REVERSAL', 'PRODUCTION_CONSUME')
        OR (m.type IN ('COUNT_CORRECTION', 'ADJUSTMENT') AND m.quantity < 0)
        OR (m.type = 'TRANSFER_OUT' AND t.source_branch_id IS DISTINCT FROM t.target_branch_id))
    GROUP BY 1, 2`);
  const useOf = new Map(uses.map((u) => [keyOf(u.branch_id, u.product_id), u]));
  // Satışı stoktan düşülmemiş şubede çıkış eksik görünür: o şubeye "kullanılmıyor" denmez.
  // Tek eksik fiş şubeyi karartmaz: o fişte biten mal burada zaten çok durmuyordur.
  // Günler gruplanarak okunur: boş günü tek tek aramak bütün fişleri taratıyor.
  const days = await tx.$queryRaw<{ branch_id: string; sold: number; missing: number }[]>(Prisma.sql`
    WITH b(branch_id, since) AS (VALUES ${Prisma.join(windows)}),
      s AS (SELECT s.branch_id, s.business_date FROM b JOIN sales s ON s.branch_id = b.branch_id AND s.business_date >= b.since AND s.business_date < b.since + ${WINDOW_DAYS - 1}::int GROUP BY 1, 2),
      y AS (SELECT y.branch_id, y.business_date FROM b JOIN stock_sale_syncs y ON y.branch_id = b.branch_id AND y.business_date >= b.since GROUP BY 1, 2)
    SELECT s.branch_id::text, COUNT(*)::int AS sold, COUNT(*) FILTER (WHERE y.branch_id IS NULL)::int AS missing
    FROM s LEFT JOIN y USING (branch_id, business_date) GROUP BY 1`);
  const gaps = new Set(days.filter((d) => d.missing > d.sold * MISSING_SHARE).map((d) => d.branch_id));

  const usable = mine.filter((s) => !gaps.has(s.branchId) && worth(s, s.quantity) >= MIN_VALUE);
  // Önce yalnız olası satırlar: geçmiş her ürün için okunmaz.
  const likely = usable.filter((s) => idleOf({ quantity: s.quantity, used: useOf.get(keyOf(s.branchId, s.product.id))?.used ?? 0, tracked: true, everUsed: true }));
  const unknownBranches = shown.filter((b) => gaps.has(b.id)).map((b) => b.name);
  if (!likely.length) return { ...empty, stockValue, unknownBranches };
  const productIds = [...new Set(likely.map((s) => s.product.id))];
  const pairs = Prisma.join(likely.map((s) => Prisma.sql`(${s.branchId}::uuid, ${s.product.id}::uuid, ${addDays(todayIn(branchOf.get(s.branchId)!.tz, now), 1 - WINDOW_DAYS)}::date)`));
  const [past, transfers, orderLines, recipeLines, units] = await Promise.all([
    tx.$queryRaw<{ branch_id: string; product_id: string; tracked: boolean; last_out: string | null; last_in: string | null }[]>(Prisma.sql`
      WITH p(branch_id, product_id, since) AS (VALUES ${pairs})
      SELECT p.branch_id::text, p.product_id::text, COALESCE(BOOL_OR(m.business_date < p.since), false) AS tracked,
        to_char(MAX(m.business_date) FILTER (WHERE m.type IN ('SALE', 'PRODUCTION_CONSUME')
          OR (m.type = 'TRANSFER_OUT' AND t.source_branch_id IS DISTINCT FROM t.target_branch_id)), 'YYYY-MM-DD') AS last_out,
        to_char(MAX(m.business_date) FILTER (WHERE m.quantity > 0 AND (m.type IN ('PURCHASE', 'PRODUCTION_OUTPUT', 'OPENING')
          OR (m.type = 'TRANSFER_IN' AND t.source_branch_id IS DISTINCT FROM t.target_branch_id))), 'YYYY-MM-DD') AS last_in
      FROM p JOIN stock_warehouses w ON w.branch_id = p.branch_id
      JOIN stock_movements m ON m.product_id = p.product_id AND m.warehouse_id = w.id
      LEFT JOIN stock_transfers t ON m.source_type = 'STOCK_TRANSFER' AND t.id = m.source_id
      GROUP BY 1, 2`),
    tx.stockTransferLine.findMany({
      where: { OR: [{ productId: { in: productIds } }, { targetProductId: { in: productIds } }], transfer: { status: { in: ['PREPARING', 'IN_TRANSIT'] }, OR: [{ sourceBranchId: { in: branchIds } }, { targetBranchId: { in: branchIds } }] } },
      select: { productId: true, baseQuantity: true, targetProductId: true, targetQuantity: true, transfer: { select: { status: true, sourceBranchId: true, targetBranchId: true } } },
    }),
    tx.purchaseOrderLine.findMany({
      where: { productId: { in: productIds }, order: { branchId: { in: [...shownIds] }, status: { in: [...OPEN_ORDER] } } },
      select: { productId: true, unitId: true, quantity: true, receivedQuantity: true, order: { select: { id: true, number: true, branchId: true, orderDate: true } } },
      orderBy: { order: { orderDate: 'desc' } },
    }),
    tx.stockRecipeLine.findMany({ where: { productId: { in: productIds }, recipe: { archivedAt: null, ignored: false } }, select: { productId: true }, distinct: ['productId'] }),
    unitMap(tx),
  ]);
  const pastOf = new Map(past.map((p) => [keyOf(p.branch_id, p.product_id), p]));
  const inRecipe = new Set(recipeLines.map((l) => l.productId));
  const promised = new Map<string, number>();
  const coming = new Map<string, number>();
  const add = (m: Map<string, number>, k: string, n: number) => m.set(k, (m.get(k) ?? 0) + n);
  for (const l of transfers) {
    if (l.transfer.sourceBranchId === l.transfer.targetBranchId) continue;
    if (l.transfer.status === 'PREPARING') add(promised, keyOf(l.transfer.sourceBranchId, l.productId), Number(l.baseQuantity));
    if (l.targetProductId) add(coming, keyOf(l.transfer.targetBranchId, l.targetProductId), Number(l.targetQuantity));
  }

  const found = likely
    .flatMap((s) => {
      const key = keyOf(s.branchId, s.product.id);
      const p = pastOf.get(key);
      const idle = idleOf({ quantity: r3(s.quantity - (promised.get(key) ?? 0)), used: useOf.get(key)?.used ?? 0, tracked: !!p?.tracked, everUsed: !!p?.last_out });
      const value = idle ? worth(s, idle.excess) : 0;
      return idle && value >= MIN_VALUE ? [{ s, key, p: p!, idle, value }] : [];
    })
    .sort((a, b) => b.value - a.value || a.s.product.name.localeCompare(b.s.product.name, 'tr') || a.s.branchId.localeCompare(b.s.branchId));

  const items = found.slice(0, LIMIT).map(({ s, key, p, idle, value }): IdleItem => {
    const branch = branchOf.get(s.branchId)!;
    const unit = units.get(s.product.unitId)!;
    let onOrder = 0;
    let order: { id: string; no: string } | null = null;
    for (const l of orderLines) {
      const left = l.quantity.sub(l.receivedQuantity);
      const from = units.get(l.unitId);
      if (l.productId !== s.product.id || l.order.branchId !== s.branchId || !left.gt(0) || !from || from.family !== unit.family) continue;
      onOrder += Number(convertQuantity(left, from, unit));
      order ??= { id: l.order.id, no: orderNo(l.order.number) };
    }
    const others = reachable
      .filter((b) => b.id !== s.branchId && b.businessId === branch.businessId && !gaps.has(b.id))
      .map((b) => {
        const k = keyOf(b.id, s.product.id);
        return { branchId: b.id, perDay: r3(Math.max(0, useOf.get(k)?.own ?? 0) / WINDOW_DAYS), stock: (stock.get(k)?.quantity ?? 0) + (coming.get(k) ?? 0) };
      });
    const move = moveTo(Math.min(idle.excess, s.warehouse.quantity), MOVE_DAYS, null, others);
    // Şubenin boş yeri bir kez dağıtılır.
    if (move) add(coming, keyOf(move.branchId, s.product.id), move.quantity);
    return {
      product: { id: s.product.id, name: s.product.name, unitId: s.product.unitId, unit: s.product.unit.abbreviation },
      branch: { id: branch.id, name: branch.name, businessId: branch.businessId },
      warehouse: { id: s.warehouse.id, name: s.warehouse.name },
      quantity: r3(s.quantity),
      ...idle,
      value,
      lastOut: p.last_out,
      lastIn: p.last_in,
      inRecipe: inRecipe.has(s.product.id),
      onOrder: order && { ...order, quantity: r3(onOrder) },
      moveTo: move && { branch: { id: move.branchId, name: branchOf.get(move.branchId)!.name }, quantity: move.quantity, perDay: move.perDay },
    };
  });
  return { ...empty, count: found.length, value: found.reduce((a, f) => a + f.value, 0), stockValue, unknownBranches, items };
}

export interface IdleItem extends Idle {
  product: { id: string; name: string; unitId: string; unit: string };
  branch: { id: string; name: string; businessId: string };
  /** Malın en çok durduğu depo. */
  warehouse: { id: string; name: string };
  quantity: number;
  /** Fazlanın son alış maliyetiyle tutarı, kuruş. */
  value: number;
  lastOut: string | null;
  lastIn: string | null;
  inRecipe: boolean;
  /** Yolda daha varsa: kalan miktar ve en yeni sipariş. */
  onOrder: { id: string; no: string; quantity: number } | null;
  moveTo: { branch: { id: string; name: string }; quantity: number; perDay: number } | null;
}
