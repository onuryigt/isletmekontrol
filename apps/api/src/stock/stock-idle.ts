/**
 * Rafta bekleyen para (docs/sozlesme/rafta-bekleyen-para.md): son haftalarda hiç
 * çıkmayan ya da aylarca yetecek kadar duran mal, tutarı ve ne yapılabileceği.
 * Kullanım bol tarafından tutulur (zayi ve sayım eksiği de sayılır): gerçekte
 * kullanılan mala "fazla" denmesin. Yalnız okur.
 */
import { Prisma } from '@prisma/client';

import { addDays } from '../common/clock';
import type { Tx } from '../db/prisma.service';
import { skippedBase } from '../purchasing/order-line-links';
import { OPEN_ORDER, orderNo } from '../purchasing/purchasing';
import { convertQuantity } from './stock';
import { dbDay, iso, type StockBranch, todayIn, unitMap } from './stock-common';
import { moveTo } from './stock-lot-leftover';
import { daysUntil } from './stock-lots';

/** Kullanıma bakılan geçmiş. */
export const WINDOW_DAYS = 60;
/** Bu kadar günlük mal olağandır; fazlası raftaki paradır. */
export const KEEP_DAYS = 60;
/** Ancak bundan uzun yetecek mal söylenir: sınırdaki küçük fark gürültüdür. */
const TELL_DAYS = 90;
/** Öteki şubeye, bu sürede bitirebileceği kadar önerilir. */
const MOVE_DAYS = 30;
/** Mal dönemde bundan az gün durduysa hızı bilinmez: bir iki günlük çıkış aylara yayılmaz. */
const MIN_HELD_DAYS = 14;
/** Gelen mal, elde kalanı en az dört katına çıkardıysa yeni bir başlangıçtır: önceki günler bu malın hızını göstermez. */
const RESTART_SHARE = 0.25;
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
  /** Malın rafta bulunduğu gün: biten, henüz gelmemiş ya da yalnız dibi kalmış malın günleri hızı düşürmesin. */
  heldDays: number;
  /** O günlerdeki çıkış. */
  heldUsed: number;
  /** Dönemde gelen miktar: dün gelen mal 60 gündür beklemiyordur. */
  arrived: number;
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
  if (f.used <= 0) {
    const old = r3(f.quantity - Math.max(0, f.arrived));
    return old > 0 ? { kind: f.everUsed ? 'STOPPED' : 'NEVER', perDay: 0, lasts: null, excess: old } : null;
  }
  if (f.heldDays < MIN_HELD_DAYS || f.heldUsed <= 0) return null;
  const perDay = f.heldUsed / f.heldDays;
  const lasts = Math.floor(f.quantity / perDay);
  return lasts > TELL_DAYS ? { kind: 'SLOW', perDay: r3(perDay), lasts, excess: r3(f.quantity - perDay * KEEP_DAYS) } : null;
}

const keyOf = (branchId: string, productId: string) => `${branchId}|${productId}`;

export interface StockDay {
  net: number;
  arrived: number;
  used: number;
}

/**
 * Bugünkü miktardan geriye gidilerek malın bulunduğu gün sayısı, o günlerdeki çıkış ve dönemde gelen miktar.
 * Dipte kalanın üstüne yeni mal geldiyse sayım o günde biter. `back`: kaç gün önce.
 */
export function held(quantity: number, days: ReadonlyMap<number, StockDay> | undefined): { heldDays: number; heldUsed: number; arrived: number } {
  let balance = quantity;
  let heldDays = 0;
  let heldUsed = 0;
  let arrived = 0;
  let counting = true;
  for (let back = 0; back < WINDOW_DAYS; back += 1) {
    const d = days?.get(back);
    const before = balance - (d?.net ?? 0);
    if (counting) {
      if (balance > 0.0005 || before > 0.0005 || (d && d.net < 0)) heldDays += 1;
      heldUsed += d?.used ?? 0;
    }
    if (d && d.arrived > 0 && before <= (before + d.arrived) * RESTART_SHARE) counting = false;
    arrived += d?.arrived ?? 0;
    balance = before;
  }
  return { heldDays, heldUsed: r3(heldUsed), arrived: r3(arrived) };
}

/** `shown`: listelenecek şubeler; `reachable`: aynı işletmede kişinin gördüğü, mal gönderilebilecek şubeler. `db.run` içinde çağrılır. */
export async function idleStock(tx: Tx, shown: readonly StockBranch[], reachable: readonly StockBranch[], now = new Date()) {
  const branchOf = new Map([...reachable, ...shown].map((b) => [b.id, b]));
  const empty = { windowDays: WINDOW_DAYS, keepDays: KEEP_DAYS, count: 0, value: 0, stockValue: 0, unknownBranches: [] as string[], items: [] as IdleItem[] };
  if (!shown.length) return empty;
  const branchIds = [...branchOf.keys()];
  const levels = await tx.stockLevel.findMany({
    where: { quantity: { not: 0 }, product: { archivedAt: null, lastCost: { gt: 0 } }, warehouse: { branchId: { in: branchIds }, archivedAt: null } },
    select: { quantity: true, warehouse: { select: { id: true, name: true, branchId: true } }, product: { select: { id: true, name: true, unitId: true, lastCost: true, minShipDays: true, unit: { select: { abbreviation: true } } } } },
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
  // Bir depo eksideyse mal öteki depodan kullanılmış ama taşınmamıştır: şubede gerçekte duran, ikisinin toplamıdır.
  const mine = [...stock.values()].filter((s) => shownIds.has(s.branchId) && s.quantity > 0);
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
  const likely = usable.filter((s) => idleOf({ quantity: s.quantity, used: useOf.get(keyOf(s.branchId, s.product.id))?.used ?? 0, tracked: true, everUsed: true, heldDays: WINDOW_DAYS, heldUsed: useOf.get(keyOf(s.branchId, s.product.id))?.used ?? 0, arrived: 0 }));
  const unknownBranches = shown.filter((b) => gaps.has(b.id)).map((b) => b.name);
  if (!likely.length) return { ...empty, stockValue, unknownBranches };
  const productIds = [...new Set(likely.map((s) => s.product.id))];
  const pairs = Prisma.join(likely.map((s) => Prisma.sql`(${s.branchId}::uuid, ${s.product.id}::uuid, ${addDays(todayIn(branchOf.get(s.branchId)!.tz, now), 1 - WINDOW_DAYS)}::date)`));
  const [past, daily, lots, transfers, orderLines, recipeLines, units] = await Promise.all([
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
    tx.$queryRaw<{ branch_id: string; product_id: string; back: number; net: number; arrived: number; used: number }[]>(Prisma.sql`
      WITH p(branch_id, product_id, since) AS (VALUES ${pairs})
      SELECT p.branch_id::text, p.product_id::text, (p.since + ${WINDOW_DAYS - 1}::int - m.business_date)::int AS back, SUM(m.quantity)::float8 AS net,
        COALESCE(SUM(m.quantity) FILTER (WHERE m.type IN ('PURCHASE', 'PURCHASE_REVERSAL', 'PRODUCTION_OUTPUT', 'PRODUCTION_REVERSAL', 'OPENING')
          OR ((m.type = 'TRANSFER_IN' OR (m.type = 'TRANSFER_REVERSAL' AND m.quantity < 0)) AND t.source_branch_id IS DISTINCT FROM t.target_branch_id)), 0)::float8 AS arrived,
        COALESCE(-SUM(m.quantity) FILTER (WHERE m.type IN ('SALE', 'SALE_REVERSAL', 'WASTE', 'WASTE_REVERSAL', 'PRODUCTION_CONSUME')
          OR (m.type IN ('COUNT_CORRECTION', 'ADJUSTMENT') AND m.quantity < 0)
          OR (m.type = 'TRANSFER_OUT' AND t.source_branch_id IS DISTINCT FROM t.target_branch_id)), 0)::float8 AS used
      FROM p JOIN stock_warehouses w ON w.branch_id = p.branch_id AND w.archived_at IS NULL
      JOIN stock_movements m ON m.product_id = p.product_id AND m.warehouse_id = w.id AND m.created_at >= p.since - interval '1 day' AND m.business_date >= p.since
      LEFT JOIN stock_transfers t ON m.source_type = 'STOCK_TRANSFER' AND t.id = m.source_id
      GROUP BY 1, 2, 3`),
    tx.stockLot.findMany({
      where: { productId: { in: productIds }, warehouseId: { in: likely.map((s) => s.warehouse.id) }, remaining: { gt: 0 } },
      select: { productId: true, warehouseId: true, expiryDate: true, remaining: true, recallId: true, quarantinedAt: true },
    }),
    tx.stockTransferLine.findMany({
      where: { OR: [{ productId: { in: productIds } }, { targetProductId: { in: productIds } }], transfer: { status: { in: ['PREPARING', 'IN_TRANSIT'] }, OR: [{ sourceBranchId: { in: branchIds } }, { targetBranchId: { in: branchIds } }] } },
      select: { productId: true, baseQuantity: true, targetProductId: true, targetQuantity: true, transfer: { select: { status: true, sourceBranchId: true, targetBranchId: true } } },
    }),
    tx.purchaseOrderLine.findMany({
      where: { productId: { in: productIds }, order: { branchId: { in: branchIds }, status: { in: [...OPEN_ORDER] } } },
      select: { id: true, productId: true, unitId: true, quantity: true, receivedQuantity: true, order: { select: { id: true, number: true, branchId: true, orderDate: true } } },
      orderBy: { order: { orderDate: 'desc' } },
    }),
    tx.stockRecipeLine.findMany({ where: { productId: { in: productIds }, recipe: { archivedAt: null, ignored: false } }, select: { productId: true }, distinct: ['productId'] }),
    unitMap(tx),
  ]);
  // Faturası onaylanınca stoğa giren ama teslimi yazılmayan sipariş yolda değildir.
  const lineIds = orderLines.map((l) => l.id);
  const [links, skippedRows] = lineIds.length
    ? await Promise.all([
        tx.purchaseInvoiceLineLink.groupBy({ by: ['orderLineId'], where: { orderLineId: { in: lineIds } }, _sum: { stockedQuantity: true } }),
        tx.purchaseReceiptLine.findMany({ where: { orderLineId: { in: lineIds }, receipt: { status: 'ACTIVE' } }, select: { orderLineId: true, stockSkipped: true, rejectedStocked: true } }),
      ])
    : [[], []];
  const skipped = await skippedBase(tx, skippedRows);
  const invoiced = new Map(links.map((l) => [l.orderLineId, Number(l._sum.stockedQuantity ?? 0) - Number(skipped.get(l.orderLineId) ?? 0)]));
  const daysOf = new Map<string, Map<number, StockDay>>();
  for (const d of daily) {
    const key = keyOf(d.branch_id, d.product_id);
    if (!daysOf.has(key)) daysOf.set(key, new Map());
    daysOf.get(key)!.set(d.back, d);
  }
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

  const waiting = orderLines.flatMap((l) => {
    const from = units.get(l.unitId);
    const unit = units.get(likely.find((s) => s.product.id === l.productId)!.product.unitId)!;
    const left = l.quantity.sub(l.receivedQuantity);
    if (!left.gt(0) || !from || from.family !== unit.family) return [];
    const quantity = r3(Number(convertQuantity(left, from, unit)) - Math.max(0, invoiced.get(l.id) ?? 0));
    return quantity > 0 ? [{ key: keyOf(l.order.branchId, l.productId), order: l.order, quantity }] : [];
  });
  for (const w of waiting) add(coming, w.key, w.quantity);

  const found = likely
    .flatMap((s) => {
      const key = keyOf(s.branchId, s.product.id);
      const p = pastOf.get(key);
      const idle = idleOf({ quantity: r3(s.quantity - (promised.get(key) ?? 0)), used: useOf.get(key)?.used ?? 0, tracked: !!p?.tracked, everUsed: !!p?.last_out, ...held(s.quantity, daysOf.get(key)) });
      const value = idle ? worth(s, idle.excess) : 0;
      return idle && value >= MIN_VALUE ? [{ s, key, p: p!, idle, value }] : [];
    })
    .sort((a, b) => b.value - a.value || a.s.product.name.localeCompare(b.s.product.name, 'tr') || a.s.branchId.localeCompare(b.s.branchId));

  const items = found.slice(0, LIMIT).map(({ s, key, p, idle, value }): IdleItem => {
    const branch = branchOf.get(s.branchId)!;
    const unit = units.get(s.product.unitId)!;
    let onOrder = 0;
    let order: { id: string; no: string } | null = null;
    for (const w of waiting) {
      if (w.key !== key) continue;
      onOrder += w.quantity;
      order ??= { id: w.order.id, no: orderNo(w.order.number) };
    }
    const others = reachable
      .filter((b) => b.id !== s.branchId && b.businessId === branch.businessId && !gaps.has(b.id))
      .map((b) => {
        const k = keyOf(b.id, s.product.id);
        // Girişi yazılmamış şubenin eksisi boş yer değildir: en az sıfır sayılır.
        return { branchId: b.id, perDay: r3(Math.max(0, useOf.get(k)?.own ?? 0) / WINDOW_DAYS), stock: Math.max(0, stock.get(k)?.quantity ?? 0) + (coming.get(k) ?? 0) };
      });
    // Sevk en yakın tarihli partiden düşer: o partinin ömrü yetmiyorsa önerilmez, tarihi geçen önce raftan kalkar.
    const own = lots.filter((l) => l.productId === s.product.id && l.warehouseId === s.warehouse.id);
    const blocked = own.filter((l) => l.recallId || l.quarantinedAt).reduce((a, l) => a + Number(l.remaining), 0);
    const today = todayIn(branch.tz, now);
    const dated = own.filter((l) => !l.recallId && !l.quarantinedAt && l.expiryDate);
    const expired = r3(Math.min(s.quantity, dated.filter((l) => iso(l.expiryDate!) < today).reduce((a, l) => a + Number(l.remaining), 0)));
    const life = dated.length ? Math.min(...dated.map((l) => daysUntil(l.expiryDate!, dbDay(today)))) : null;
    const sendable = expired > 0 || (life !== null && life < (s.product.minShipDays ?? 0)) ? 0 : Math.min(idle.excess, s.warehouse.quantity - blocked, s.quantity);
    let move = sendable > 0 ? moveTo(sendable, Math.min(MOVE_DAYS, life ?? MOVE_DAYS), null, others) : null;
    // Taneyle sayılan mal bölünmez.
    if (move && unit.family === 'PIECE') move = Math.floor(move.quantity) > 0 ? { ...move, quantity: Math.floor(move.quantity) } : null;
    // Şubenin boş yeri bir kez dağıtılır.
    if (move) add(coming, keyOf(move.branchId, s.product.id), move.quantity);
    return {
      product: { id: s.product.id, name: s.product.name, unitId: s.product.unitId, unit: s.product.unit.abbreviation },
      branch: { id: branch.id, name: branch.name, businessId: branch.businessId },
      warehouse: { id: s.warehouse.id, name: s.warehouse.name },
      quantity: r3(s.quantity),
      ...idle,
      value,
      expired,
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
  /** Deponun son kullanma günü geçmiş partilerinde kalan. */
  expired: number;
  lastOut: string | null;
  lastIn: string | null;
  inRecipe: boolean;
  /** Yolda daha varsa: kalan miktar ve en yeni sipariş. */
  onOrder: { id: string; no: string; quantity: number } | null;
  moveTo: { branch: { id: string; name: string }; quantity: number; perDay: number } | null;
}
