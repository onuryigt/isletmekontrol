/**
 * Stok neden eksiye düştü (docs/sozlesme/eksi-stok-nedeni.md).
 *
 * Kayıtta sıfırın altında görünen her malzeme için olası nedenler aranır: teslim
 * alınmamış sipariş ya da sevkiyat, yazılmamış üretim, aynı şubenin başka deposunda
 * duran mal, reçetede birim hatası, hiç girişi olmaması. Yalnız okur; kesin hüküm vermez.
 */
import { Prisma } from '@prisma/client';

import type { Tx } from '../db/prisma.service';
import { OPEN_ORDER, orderNo } from '../purchasing/purchasing';
import { convertQuantity, type Dec, ZERO } from './stock';
import { dbDay, iso, type StockBranch, todayIn, unitMap } from './stock-common';

export const LIMIT = 30;
const ENTRY_DAYS = 180;
const DAY_MS = 86_400_000;
/** Bir porsiyon, olağan alışın bu kadarını tek başına bitiriyorsa birimi yanlış olabilir. */
const PORTION_SHARE = 0.5;

export interface NegativeFacts {
  /** Eksik miktar (artı sayı, stok birimi). */
  short: number;
  /** Günü gelmiş, teslim alınmamış siparişler; en eskisi başta. */
  orders: { id: string; no: string; supplierName: string; quantity: number; expectedDate: string | null }[];
  /** Kaynaktan çıkmış, bu depoda teslim alınmamış sevkiyatlar; en eskisi başta. */
  transfers: { id: string; no: string; from: string; quantity: number; day: string }[];
  /** Aynı şubenin malı duran öteki deposu; en çok olanı başta. */
  warehouses: { id: string; name: string; quantity: number }[];
  /** Kendi reçetesi olan, satın alınmayan ve bu depoya üretimi `since`den beri yazılmamış yarı mamul. */
  unproduced: boolean;
  /** Bir porsiyonu en çok kullanan menü reçetesi ve malzemenin olağan giriş miktarı. */
  recipe: { id: string; name: string; perPortion: number; usualEntry: number } | null;
  /** Bu depoya bugüne dek hiç giren olmadı. */
  neverIn: boolean;
}
export type NegativeReason =
  | ({ kind: 'recipe' } & NonNullable<NegativeFacts['recipe']>)
  | ({ kind: 'order'; covers: boolean; more: number } & NegativeFacts['orders'][number])
  | ({ kind: 'transfer'; covers: boolean; more: number } & NegativeFacts['transfers'][number])
  | { kind: 'production' }
  | ({ kind: 'warehouse'; covers: boolean } & NegativeFacts['warehouses'][number])
  | { kind: 'neverIn' };

/**
 * Nedenler, en olası olanı başta. Reçete hatası öne geçer: düzelmeden yazılan her giriş yine erir.
 * Eksiği tek başına kapatan kayıt, kapatmayandan önce gelir.
 */
export function negativeReasons(f: NegativeFacts): NegativeReason[] {
  const out: NegativeReason[] = [];
  if (f.recipe && f.recipe.usualEntry > 0 && f.recipe.perPortion >= f.recipe.usualEntry * PORTION_SHARE) out.push({ kind: 'recipe', ...f.recipe });
  const total = (list: readonly { quantity: number }[]) => list.reduce((s, x) => s + x.quantity, 0);
  const found: (NegativeReason & { covers: boolean })[] = [];
  if (f.orders.length) found.push({ kind: 'order', covers: total(f.orders) >= f.short, more: f.orders.length - 1, ...f.orders[0] });
  if (f.transfers.length) found.push({ kind: 'transfer', covers: total(f.transfers) >= f.short, more: f.transfers.length - 1, ...f.transfers[0] });
  if (f.warehouses.length) found.push({ kind: 'warehouse', covers: f.warehouses[0].quantity >= f.short, ...f.warehouses[0] });
  if (f.unproduced) out.push({ kind: 'production' });
  out.push(...found.filter((x) => x.covers), ...found.filter((x) => !x.covers));
  // Başka bir kayıt bulunduysa "hiç giriş yok" onun sonucudur, ayrıca söylenmez.
  if (!out.length && f.neverIn) out.push({ kind: 'neverIn' });
  return out;
}

const median = (list: number[]) => {
  const s = [...list].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const push = <K, V>(m: Map<K, V[]>, k: K, v: V) => {
  const list = m.get(k);
  if (list) list.push(v);
  else m.set(k, [v]);
};

/** `branches` stok görme izninin süzgecinden geçmiş olmalı; `db.run` içinde çağrılır. */
export async function negativeStock(tx: Tx, branches: readonly StockBranch[], warehouseId: string | undefined, now = new Date()) {
  const branchOf = new Map(branches.map((b) => [b.id, b]));
  const levels = await tx.stockLevel.findMany({
    where: { quantity: { lt: 0 }, product: { archivedAt: null }, warehouse: { branchId: { in: branches.map((b) => b.id) }, archivedAt: null, ...(warehouseId ? { id: warehouseId } : {}) } },
    select: { quantity: true, warehouse: { select: { id: true, name: true, branchId: true } }, product: { select: { id: true, name: true, unitId: true, lastCost: true, unit: { select: { abbreviation: true } } } } },
  });
  const ranked = levels
    .map((l) => {
      const short = l.quantity.neg();
      const value = l.product.lastCost?.gt(0) ? Math.round(Number(short.mul(l.product.lastCost))) : null;
      return { ...l, short, value };
    })
    .sort((a, b) => (b.value ?? -1) - (a.value ?? -1) || a.product.name.localeCompare(b.product.name, 'tr') || a.warehouse.id.localeCompare(b.warehouse.id));
  const rows = ranked.slice(0, LIMIT);
  if (!rows.length) return { count: 0, items: [] };

  const productIds = [...new Set(rows.map((r) => r.product.id))];
  const warehouseIds = [...new Set(rows.map((r) => r.warehouse.id))];
  const branchIds = [...new Set(rows.map((r) => r.warehouse.branchId))];
  const pairs = Prisma.join(rows.map((r) => Prisma.sql`(${r.warehouse.id}::uuid, ${r.product.id}::uuid)`));
  const units = await unitMap(tx);
  const [history, orderLines, transferLines, others, recipes, recipeLines, entries, counting] = await Promise.all([
    // Son artıdan sonraki ilk hareket: eksi o gün başladı. Giriş, malı depoya sokan harekettir; elle düzeltme ve sayım giriş sayılmaz.
    tx.$queryRaw<{ warehouse_id: string; product_id: string; since: string | null; in_day: string | null; in_quantity: number | null; produced: boolean; counted: string | null }[]>(Prisma.sql`
      SELECT p.w::text AS warehouse_id, p.p::text AS product_id, to_char(f.business_date, 'YYYY-MM-DD') AS since,
        to_char(i.business_date, 'YYYY-MM-DD') AS in_day, i.quantity::float8 AS in_quantity,
        EXISTS (SELECT 1 FROM stock_movements m WHERE m.product_id = p.p AND m.warehouse_id = p.w AND m.type = 'PRODUCTION_OUTPUT' AND m.created_at >= COALESCE(f.created_at, '-infinity')) AS produced,
        (SELECT to_char(MAX(c.count_date), 'YYYY-MM-DD') FROM stock_count_lines l JOIN stock_counts c ON c.id = l.count_id
          WHERE c.warehouse_id = p.w AND l.product_id = p.p AND c.status = 'APPROVED' AND c.archived_at IS NULL AND l.approved AND l.counted_quantity IS NOT NULL) AS counted
      FROM (VALUES ${pairs}) AS p(w, p)
      LEFT JOIN LATERAL (SELECT m.created_at FROM stock_movements m WHERE m.product_id = p.p AND m.warehouse_id = p.w AND m.balance_after >= 0 ORDER BY m.created_at DESC LIMIT 1) z ON true
      LEFT JOIN LATERAL (SELECT m.created_at, m.business_date FROM stock_movements m WHERE m.product_id = p.p AND m.warehouse_id = p.w AND m.created_at > COALESCE(z.created_at, '-infinity') ORDER BY m.created_at LIMIT 1) f ON true
      LEFT JOIN LATERAL (SELECT m.business_date, m.quantity FROM stock_movements m WHERE m.product_id = p.p AND m.warehouse_id = p.w AND m.quantity > 0 AND m.type IN ('PURCHASE', 'TRANSFER_IN', 'PRODUCTION_OUTPUT', 'OPENING') ORDER BY m.created_at DESC LIMIT 1) i ON true`),
    tx.purchaseOrderLine.findMany({
      where: { productId: { in: productIds }, order: { warehouseId: { in: warehouseIds }, status: { in: [...OPEN_ORDER] } } },
      select: { productId: true, unitId: true, quantity: true, receivedQuantity: true, order: { select: { id: true, number: true, warehouseId: true, branchId: true, supplierId: true, orderDate: true, expectedDate: true } } },
    }),
    tx.stockTransferLine.findMany({
      where: { targetProductId: { in: productIds }, transfer: { status: 'IN_TRANSIT', targetWarehouseId: { in: warehouseIds } } },
      select: { targetProductId: true, targetQuantity: true, transfer: { select: { id: true, documentNo: true, transferDate: true, targetWarehouseId: true, sourceWarehouse: { select: { name: true, branch: { select: { name: true } } } } } } },
    }),
    tx.stockLevel.findMany({ where: { quantity: { gt: 0 }, productId: { in: productIds }, warehouse: { branchId: { in: branchIds }, archivedAt: null } }, select: { productId: true, quantity: true, warehouse: { select: { id: true, name: true, branchId: true } } } }),
    tx.stockRecipe.findMany({ where: { kind: 'SEMI', archivedAt: null, stockProductId: { in: productIds }, lines: { some: {} } }, select: { stockProductId: true } }),
    tx.stockRecipeLine.findMany({
      where: { productId: { in: productIds }, optionId: null, recipe: { kind: 'MENU', archivedAt: null, ignored: false } },
      select: { productId: true, baseQuantity: true, recipe: { select: { id: true, name: true, yieldQuantity: true } } },
    }),
    tx.stockMovement.findMany({ where: { productId: { in: productIds }, branchId: { in: branchIds }, type: 'PURCHASE', quantity: { gt: 0 }, createdAt: { gte: new Date(now.getTime() - ENTRY_DAYS * DAY_MS) } }, select: { productId: true, branchId: true, quantity: true }, orderBy: { createdAt: 'desc' }, take: 5000 }),
    tx.stockCountLine.findMany({ where: { productId: { in: productIds }, count: { warehouseId: { in: warehouseIds }, archivedAt: null, status: { in: ['OPEN', 'SUBMITTED'] } } }, select: { productId: true, countId: true, count: { select: { warehouseId: true } } } }),
  ]);
  const suppliers = new Map((orderLines.length ? await tx.ledgerParty.findMany({ where: { id: { in: orderLines.map((l) => l.order.supplierId) } }, select: { id: true, name: true } }) : []).map((s) => [s.id, s.name]));
  const pastOf = new Map(history.map((h) => [`${h.warehouse_id}|${h.product_id}`, h]));
  const made = new Set(recipes.map((r) => r.stockProductId));
  const bought = new Map<string, number[]>();
  for (const e of entries) push(bought, `${e.branchId}|${e.productId}`, Number(e.quantity));
  const largest = new Map<string, { id: string; name: string; perPortion: number }>();
  for (const l of recipeLines) {
    const perPortion = l.recipe.yieldQuantity.gt(0) ? Number(l.baseQuantity.div(l.recipe.yieldQuantity)) : 0;
    if (perPortion > (largest.get(l.productId)?.perPortion ?? 0)) largest.set(l.productId, { id: l.recipe.id, name: l.recipe.name, perPortion });
  }

  const items = rows.map((r) => {
    const branch = branchOf.get(r.warehouse.branchId)!;
    const today = todayIn(branch.tz, now);
    const past = pastOf.get(`${r.warehouse.id}|${r.product.id}`);
    const unit = units.get(r.product.unitId)!;
    const orders = new Map<string, { order: (typeof orderLines)[number]['order']; quantity: Dec }>();
    for (const l of orderLines) {
      const from = units.get(l.unitId);
      const left = l.quantity.sub(l.receivedQuantity);
      // Günü gelmemiş sipariş bugünkü eksiyi açıklamaz.
      if (l.productId !== r.product.id || l.order.warehouseId !== r.warehouse.id || !left.gt(0) || from?.family !== unit.family || (l.order.expectedDate ?? l.order.orderDate) > dbDay(today)) continue;
      orders.set(l.order.id, { order: l.order, quantity: (orders.get(l.order.id)?.quantity ?? ZERO).add(convertQuantity(left, from, unit)) });
    }
    const transfers = new Map<string, { transfer: (typeof transferLines)[number]['transfer']; quantity: Dec }>();
    for (const l of transferLines) {
      if (l.targetProductId !== r.product.id || l.transfer.targetWarehouseId !== r.warehouse.id) continue;
      transfers.set(l.transfer.id, { transfer: l.transfer, quantity: (transfers.get(l.transfer.id)?.quantity ?? ZERO).add(l.targetQuantity) });
    }
    const usual = bought.get(`${branch.id}|${r.product.id}`);
    const top = largest.get(r.product.id);
    return {
      product: { id: r.product.id, name: r.product.name, unitId: r.product.unitId, unit: r.product.unit.abbreviation },
      warehouse: { id: r.warehouse.id, name: r.warehouse.name },
      branch: { id: branch.id, name: branch.name },
      quantity: Number(r.quantity),
      value: r.value,
      since: past?.since ?? null,
      lastIn: past?.in_day ? { day: past.in_day, quantity: past.in_quantity! } : null,
      lastCount: past?.counted ?? null,
      /** Bu malzemeyi içeren süren sayım. */
      countId: counting.find((c) => c.productId === r.product.id && c.count.warehouseId === r.warehouse.id)?.countId ?? null,
      reasons: negativeReasons({
        short: Number(r.short),
        orders: [...orders.values()]
          .sort((a, b) => (a.order.expectedDate ?? a.order.orderDate).getTime() - (b.order.expectedDate ?? b.order.orderDate).getTime() || a.order.number - b.order.number)
          .map(({ order, quantity }) => ({ id: order.id, no: orderNo(order.number), supplierName: suppliers.get(order.supplierId) ?? '', quantity: Number(quantity), expectedDate: order.expectedDate && iso(order.expectedDate) })),
        transfers: [...transfers.values()]
          .sort((a, b) => a.transfer.transferDate.getTime() - b.transfer.transferDate.getTime() || a.transfer.documentNo.localeCompare(b.transfer.documentNo))
          .map(({ transfer, quantity }) => ({ id: transfer.id, no: transfer.documentNo, from: `${transfer.sourceWarehouse.branch.name} · ${transfer.sourceWarehouse.name}`, quantity: Number(quantity), day: iso(transfer.transferDate) })),
        warehouses: others
          .filter((o) => o.productId === r.product.id && o.warehouse.branchId === branch.id && o.warehouse.id !== r.warehouse.id)
          .sort((a, b) => b.quantity.cmp(a.quantity) || a.warehouse.id.localeCompare(b.warehouse.id))
          .map((o) => ({ id: o.warehouse.id, name: o.warehouse.name, quantity: Number(o.quantity) })),
        unproduced: made.has(r.product.id) && !usual && !past?.produced,
        // Tane ile sayılan malda birim karışmaz: tek alınan bütün bir pasta tek porsiyonda bitebilir.
        recipe: top && usual && unit.family !== 'PIECE' ? { ...top, usualEntry: median(usual) } : null,
        neverIn: !past?.in_day,
      }),
    };
  });
  return { count: ranked.length, items };
}
