/**
 * Stok neden eksiye düştü (docs/sozlesme/eksi-stok-nedeni.md).
 *
 * Kayıtta sıfırın altında görünen her malzeme için olası nedenler aranır: teslim
 * alınmamış sipariş ya da sevkiyat, yazılmamış üretim, aynı şubenin başka deposunda
 * duran mal, reçetede birim hatası, hiç girişi olmaması. Yalnız okur; kesin hüküm vermez.
 */
import { Prisma } from '@prisma/client';

import type { Tx } from '../db/prisma.service';
import { skippedBase } from '../purchasing/order-line-links';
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
  const [history, orderLines, transferLines, others, recipes, recipeLines, entries, counting, direct, received] = await Promise.all([
    // Son artıdan sonraki ilk hareket: eksi o gün başladı. Giriş, malı depoya sokan harekettir; elle düzeltme ve sayım giriş sayılmaz.
    tx.$queryRaw<{ warehouse_id: string; product_id: string; since: string | null; since_at: Date | null; in_day: string | null; in_quantity: number | null; in_type: string | null; produced: boolean; made_anywhere: boolean; counted: string | null }[]>(Prisma.sql`
      SELECT p.w::text AS warehouse_id, p.p::text AS product_id, to_char(f.business_date, 'YYYY-MM-DD') AS since, f.created_at AS since_at,
        to_char(i.business_date, 'YYYY-MM-DD') AS in_day, i.quantity::float8 AS in_quantity, i.type::text AS in_type,
        EXISTS (SELECT 1 FROM stock_movements m WHERE m.product_id = p.p AND m.type = 'PRODUCTION_OUTPUT') AS made_anywhere,
        EXISTS (SELECT 1 FROM stock_movements m WHERE m.product_id = p.p AND m.warehouse_id = p.w AND m.type = 'PRODUCTION_OUTPUT' AND m.created_at >= COALESCE(f.created_at, '-infinity')) AS produced,
        (SELECT to_char(MAX(c.count_date), 'YYYY-MM-DD') FROM stock_count_lines l JOIN stock_counts c ON c.id = l.count_id
          WHERE c.warehouse_id = p.w AND l.product_id = p.p AND c.status = 'APPROVED' AND c.archived_at IS NULL AND l.approved AND l.counted_quantity IS NOT NULL) AS counted
      FROM (VALUES ${pairs}) AS p(w, p)
      LEFT JOIN LATERAL (SELECT m.created_at FROM stock_movements m WHERE m.product_id = p.p AND m.warehouse_id = p.w AND m.balance_after >= 0 ORDER BY m.created_at DESC LIMIT 1) z ON true
      LEFT JOIN LATERAL (SELECT m.created_at, m.business_date FROM stock_movements m WHERE m.product_id = p.p AND m.warehouse_id = p.w AND m.created_at > COALESCE(z.created_at, '-infinity') ORDER BY m.created_at LIMIT 1) f ON true
      LEFT JOIN LATERAL (SELECT m.business_date, m.quantity, m.type FROM stock_movements m WHERE m.product_id = p.p AND m.warehouse_id = p.w AND m.quantity > 0 AND m.type IN ('PURCHASE', 'TRANSFER_IN', 'PRODUCTION_OUTPUT', 'OPENING')
        -- İptal edilen ya da onayı kaldırılan giriş sayılmaz.
        AND NOT EXISTS (SELECT 1 FROM stock_movements b WHERE b.source_id = m.source_id AND b.product_id = m.product_id AND b.warehouse_id = m.warehouse_id AND b.type IN ('PURCHASE_REVERSAL', 'TRANSFER_REVERSAL', 'PRODUCTION_REVERSAL') AND b.quantity < 0 AND b.created_at > m.created_at)
        ORDER BY m.created_at DESC LIMIT 1) i ON true`),
    tx.purchaseOrderLine.findMany({
      where: { productId: { in: productIds }, order: { warehouseId: { in: warehouseIds }, status: { in: [...OPEN_ORDER] } } },
      select: { productId: true, unitId: true, quantity: true, receivedQuantity: true, order: { select: { id: true, number: true, warehouseId: true, branchId: true, supplierId: true, orderDate: true, expectedDate: true, createdAt: true } } },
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
    // Teslim alma ekranından geçmeden, doğrudan giriş ya da faturayla stoğa giren mal (tedarikçisi belli olan).
    tx.$queryRaw<{ warehouse_id: string; product_id: string; supplier_id: string; invoice_id: string | null; quantity: number; created_at: Date }[]>(Prisma.sql`
      SELECT m.warehouse_id::text, m.product_id::text, COALESCE(e.supplier_id, v.party_id)::text AS supplier_id, COALESCE(e.invoice_id, v.id)::text AS invoice_id, SUM(m.quantity)::float8 AS quantity, MIN(m.created_at) AS created_at
      FROM stock_movements m
      LEFT JOIN stock_entries e ON m.source_type = 'STOCK_ENTRY' AND e.id = m.source_id
      LEFT JOIN ledger_invoices v ON m.source_type = 'INVOICE' AND v.id = m.source_id
      WHERE (m.warehouse_id, m.product_id) IN (${pairs}) AND m.type IN ('PURCHASE', 'PURCHASE_REVERSAL')
        AND COALESCE(e.supplier_id, v.party_id) IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM purchase_receipts r WHERE r.stock_entry_id = m.source_id OR m.source_id = ANY(r.late_entry_ids))
        AND m.created_at >= (SELECT MIN(o.created_at) FROM purchase_orders o JOIN purchase_order_lines l ON l.order_id = o.id WHERE o.warehouse_id = m.warehouse_id AND l.product_id = m.product_id AND o.status IN (${Prisma.join([...OPEN_ORDER])}))
      -- Her giriş iptaliyle birlikte tek kayıttır; iade gelen malı geri almaz.
      GROUP BY m.warehouse_id, m.product_id, 3, 4, m.source_type, m.source_id
      HAVING SUM(m.quantity) > 0
      ORDER BY MIN(m.created_at), m.source_id`),
    // Faturayla giren malı sonradan teslim alan sipariş satırları: o miktar siparişte zaten alınmış görünür.
    tx.purchaseReceiptLine.findMany({
      where: { productId: { in: productIds }, receipt: { status: 'ACTIVE', order: { warehouseId: { in: warehouseIds } } }, OR: [{ stockSkipped: { gt: 0 } }, { rejectedStocked: { gt: 0 } }] },
      select: { orderLineId: true, productId: true, stockSkipped: true, rejectedStocked: true, receipt: { select: { createdAt: true, order: { select: { warehouseId: true, supplierId: true, createdAt: true } } } } },
    }),
  ]);
  const usedBase = await skippedBase(tx, received);
  const linked = received.length ? await tx.purchaseInvoiceLineLink.findMany({ where: { orderLineId: { in: received.map((l) => l.orderLineId) } }, select: { orderLineId: true, invoiceId: true } }) : [];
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
      if (l.productId !== r.product.id || l.order.warehouseId !== r.warehouse.id || !left.gt(0) || from?.family !== unit.family || (l.order.expectedDate ? l.order.expectedDate > dbDay(today) : l.order.orderDate >= dbDay(today))) continue;
      // Stok eksiye düştükten sonra verilen sipariş de açıklamaz.
      if (past?.since && (iso(l.order.orderDate) > past.since || (iso(l.order.orderDate) === past.since && l.order.createdAt > past.since_at!))) continue;
      orders.set(l.order.id, { order: l.order, quantity: (orders.get(l.order.id)?.quantity ?? ZERO).add(convertQuantity(left, from, unit)) });
    }
    // Malı faturayla ya da doğrudan girişle stoğa girmiş sipariş "teslim alınmamış" sayılmaz. Her girişin kalanı ayrı
    // izlenir: eski siparişin kullandığı giriş, yeni siparişten sonra gelenden bir daha düşülmez.
    const byDate = (x: { order: (typeof orderLines)[number]['order'] }, y: { order: (typeof orderLines)[number]['order'] }) =>
      (x.order.expectedDate ?? x.order.orderDate).getTime() - (y.order.expectedDate ?? y.order.orderDate).getTime() || x.order.number - y.order.number;
    const pool = direct.filter((d) => d.warehouse_id === r.warehouse.id && d.product_id === r.product.id).map((d) => ({ ...d }));
    const use = (order: { supplierId: string; createdAt: Date }, want: number, by?: { until: Date; lineId: string }) => {
      let left = want;
      // Faturası bağlı teslim yalnız o faturayı kullanır: geç yazılan eski teslim yeni siparişin faturasını tüketmesin.
      const own = new Set(by && linked.filter((x) => x.orderLineId === by.lineId).map((x) => x.invoiceId));
      for (const d of own.size ? pool.filter((x) => !!x.invoice_id && own.has(x.invoice_id)) : pool) {
        if (d.supplier_id !== order.supplierId || d.created_at < order.createdAt || (by && d.created_at > by.until)) continue;
        const cut = Math.min(left, d.quantity);
        d.quantity -= cut;
        left -= cut;
      }
      return left;
    };
    // Teslimde kullanılmış giriş, siparişin kalanından bir daha düşülmez. Teslim yalnız kendinden önceki girişi kullanmıştır.
    const taken = new Map(received.filter((l) => l.productId === r.product.id && l.receipt.order.warehouseId === r.warehouse.id).sort((a, b) => a.receipt.createdAt.getTime() - b.receipt.createdAt.getTime()).map((l) => [l.orderLineId, l.receipt]));
    for (const [lineId, { order, createdAt }] of taken) use(order, Number(usedBase.get(lineId) ?? 0), { until: createdAt, lineId });
    const waiting = [...orders.values()].sort(byDate).flatMap(({ order, quantity }) => {
      const left = use(order, Number(quantity));
      return left > 0.00005 ? [{ order, quantity: Math.round(left * 10_000) / 10_000 }] : [];
    });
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
      branch: { id: branch.id, name: branch.name, businessId: branch.businessId },
      quantity: Number(r.quantity),
      value: r.value,
      since: past?.since ?? null,
      lastIn: past?.in_day ? { day: past.in_day, quantity: past.in_quantity! } : null,
      lastCount: past?.counted ?? null,
      /** Bu malzemeyi içeren süren sayım. */
      countId: counting.find((c) => c.productId === r.product.id && c.count.warehouseId === r.warehouse.id)?.countId ?? null,
      reasons: negativeReasons({
        short: Number(r.short),
        orders: waiting
          .map(({ order, quantity }) => ({ id: order.id, no: orderNo(order.number), supplierName: suppliers.get(order.supplierId) ?? '', quantity, expectedDate: order.expectedDate && iso(order.expectedDate) })),
        transfers: [...transfers.values()]
          .sort((a, b) => a.transfer.transferDate.getTime() - b.transfer.transferDate.getTime() || a.transfer.documentNo.localeCompare(b.transfer.documentNo))
          .map(({ transfer, quantity }) => ({ id: transfer.id, no: transfer.documentNo, from: `${transfer.sourceWarehouse.branch.name} · ${transfer.sourceWarehouse.name}`, quantity: Number(quantity), day: iso(transfer.transferDate) })),
        warehouses: others
          .filter((o) => o.productId === r.product.id && o.warehouse.branchId === branch.id && o.warehouse.id !== r.warehouse.id)
          .sort((a, b) => b.quantity.cmp(a.quantity) || a.warehouse.id.localeCompare(b.warehouse.id))
          .map((o) => ({ id: o.warehouse.id, name: o.warehouse.name, quantity: Number(o.quantity) })),
        // Açılış miktarı malın nereden geldiğini söylemez. Mal bu depoya üretimle geliyorsa (ya da hiçbir yerde üretimi yazılmamışsa) üretim beklenir; merkezde yapılıp gönderilende beklenmez.
        unproduced: made.has(r.product.id) && !usual && !past?.produced && (past?.in_day && past.in_type !== 'OPENING' ? past.in_type === 'PRODUCTION_OUTPUT' : !past?.made_anywhere && !transfers.size),
        // Tane ile sayılan malda birim karışmaz: tek alınan bütün bir pasta tek porsiyonda bitebilir.
        recipe: top && usual && unit.family !== 'PIECE' ? { ...top, usualEntry: median(usual) } : null,
        neverIn: !past?.in_day,
      }),
    };
  });
  return { count: ranked.length, items };
}
