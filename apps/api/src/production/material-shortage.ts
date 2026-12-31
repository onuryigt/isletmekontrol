/**
 * Üretimde malzeme yetmezse (docs/sozlesme/uretimde-eksik-malzeme.md): eldekiyle
 * en çok ne kadar üretilir ve eksik nereden gelir. Yalnız okur.
 */
import { Prisma } from '@prisma/client';

import type { Access } from '../access/access';
import type { Tx } from '../db/prisma.service';
import { OPEN_ORDER, orderNo } from '../purchasing/purchasing';
import { convertQuantity, type Dec, dec, ZERO } from '../stock/stock';
import { effectiveCritical, loadBranchLevels } from '../stock/stock-branch-levels';
import { lineRemaining } from '../stock/stock-request-shipments';
import { iso, type StockBranch, todayIn, unitMap, visibleBranches } from '../stock/stock-common';

/** Başka deponun stoğunu ve bekleyen siparişi kim görür. */
const STOCK_READERS = ['STOCK_VIEW', 'STOCK_ENTRY', 'STOCK_MANAGE', 'STOCK_TRANSFER'] as const;

export interface ShortSource {
  productId: string;
  /** Malzemenin stok birimi; transfer bununla hazırlanır. */
  unitId: string;
  /** Kritik seviyesine inmeden verebilecek depo; en çok eksik kadar. */
  warehouse: { id: string; name: string; branchId: string; branchName: string; quantity: number } | null;
  /** Bu şubeye hazırlanan ya da yoldaki sevkiyat. */
  transfer: { quantity: number; plannedDate: string | null } | null;
  /** Bu şubenin bekleyen siparişlerinden günü en yakın olan; günü geçmişler sona kalır. */
  order: { id: string; no: string; supplierName: string; quantity: number; expectedDate: string | null } | null;
  /** Yarı mamulün kendi reçetesi: önce o üretilir. */
  recipeId: string | null;
}
export interface Shortage {
  /** Eldekiyle üretilebilecek en çok miktar (ürünün stok birimi). */
  canMake: number;
  /** En az üretime yeten malzeme. */
  limitedBy: string | null;
  /** Kişi başka depoyu ve siparişi göremiyorsa "yok" denmez. */
  searched: boolean;
  sources: ShortSource[];
}

/** İhtiyacı elle oranlayan üst sınır; adetli üründe tam sayıya, ötekinde dört haneye aşağı yuvarlanır. */
export function canMakeWith(quantity: Dec, items: { productId: string; need: Dec; have: Dec }[], whole: boolean, needAt?: (quantity: Dec) => ReadonlyMap<string, Dec>): { quantity: Dec; limitedBy: string | null } {
  let ratio = dec(1);
  let limitedBy: string | null = null;
  for (const i of items) {
    if (!i.need.gt(0)) continue;
    const r = i.have.gt(0) ? i.have.div(i.need) : ZERO;
    if (r.lt(ratio)) [ratio, limitedBy] = [r, i.productId];
  }
  // 3 = aşağı yuvarla.
  let most = quantity.mul(ratio).toDecimalPlaces(whole ? 0 : 4, 3);
  // İhtiyaç dört haneye yuvarlanmıştır, oran bir adet eksik kalabilir: bir fazlası reçetenin o adetteki ihtiyacıyla sınanır.
  const more = most.add(1);
  if (whole && more.lte(quantity)) {
    const need = needAt?.(more);
    if (items.every((i) => !i.need.gt(0) || (need ? (need.get(i.productId) ?? ZERO) : i.need.mul(more).div(quantity).toDecimalPlaces(4)).lte(i.have))) most = more;
  }
  return { quantity: most, limitedBy };
}

/**
 * Karantinadaki ve geri çağrılan parti yüzünden kullanılamayan miktar, "depo|ürün"
 * başına. Kural üretim kaydındakiyle (`refuseBlockedLots`) aynıdır: parti takibi
 * kapalı ürün etkilenmez, temiz partiler kadarı her zaman kullanılır. Engelli
 * partisi olan ürün, düşülecek miktarı sıfır olsa da listededir.
 */
export async function blockedStock(tx: Tx, productIds: string[]): Promise<Map<string, Dec>> {
  const lots = await tx.stockLot.findMany({ where: { productId: { in: productIds }, product: { trackLots: true }, remaining: { gt: 0 }, OR: [{ recallId: { not: null } }, { quarantinedAt: { not: null } }] }, select: { productId: true, warehouseId: true, remaining: true } });
  if (!lots.length) return new Map();
  const at = { warehouseId: { in: [...new Set(lots.map((l) => l.warehouseId))] }, productId: { in: [...new Set(lots.map((l) => l.productId))] } };
  const [all, levels] = await Promise.all([
    tx.stockLot.groupBy({ by: ['warehouseId', 'productId'], where: { ...at, remaining: { gt: 0 } }, _sum: { remaining: true } }),
    tx.stockLevel.findMany({ where: at, select: { warehouseId: true, productId: true, quantity: true } }),
  ]);
  const key = (x: { warehouseId: string; productId: string }) => `${x.warehouseId}|${x.productId}`;
  const held = new Map<string, Dec>();
  for (const l of lots) held.set(key(l), (held.get(key(l)) ?? ZERO).add(l.remaining));
  const level = new Map(levels.map((l) => [key(l), l.quantity]));
  const total = new Map(all.map((l) => [key(l), l._sum.remaining ?? ZERO]));
  return new Map([...held].map(([k, q]) => {
    const beyondClean = (level.get(k) ?? ZERO).sub((total.get(k) ?? ZERO).sub(q));
    return [k, Prisma.Decimal.max(ZERO, Prisma.Decimal.min(q, beyondClean))];
  }));
}

/** `have`: bu depoda üretime çıkabilen miktar; `blocked`: `blockedStock` sonucu; `needAt`: reçetenin bir miktardaki gerçek ihtiyacı; `elsewhere`: aynı şubenin depoları önerilmez (stoğu zaten sayılmış). */
export async function shortageOf(tx: Tx, access: Access, branch: StockBranch, warehouseId: string, quantity: Dec, whole: boolean, items: { productId: string; need: Dec; have: Dec }[], blocked: ReadonlyMap<string, Dec>, opts: { needAt?: (quantity: Dec) => ReadonlyMap<string, Dec>; elsewhere?: boolean } = {}): Promise<Shortage> {
  const missing = new Map(items.filter((i) => i.have.lt(i.need)).map((i) => [i.productId, i.need.sub(i.have.gt(0) ? i.have : ZERO)]));
  const ids = [...missing.keys()];
  const { businessId } = branch;
  const seen = (await visibleBranches(tx, access, STOCK_READERS, { businessId })).filter((b) => b.businessId === businessId);
  const branchIds = seen.map((b) => b.id);
  const here = branchIds.includes(branch.id);
  const [cards, units, recipes, levels, limits, moving, orders] = await Promise.all([
    tx.stockProduct.findMany({ where: { id: { in: ids } }, select: { id: true, unitId: true, criticalLevel: true, maxLevel: true } }),
    unitMap(tx),
    tx.stockRecipe.findMany({ where: { businessId, kind: 'SEMI', archivedAt: null, stockProductId: { in: ids }, lines: { some: {} } }, select: { id: true, stockProductId: true } }),
    tx.stockLevel.findMany({ where: { productId: { in: ids }, warehouse: { branchId: { in: branchIds }, archivedAt: null } }, select: { productId: true, quantity: true, warehouseId: true, warehouse: { select: { name: true, branchId: true } } } }),
    loadBranchLevels(tx, { branchIds, productIds: ids }),
    tx.stockTransferLine.findMany({
      where: { transfer: { status: { in: ['PREPARING', 'IN_TRANSIT'] } }, OR: [{ targetProductId: { in: ids }, transfer: { targetBranchId: branch.id } }, { productId: { in: ids }, transfer: { status: 'PREPARING', sourceBranchId: { in: branchIds } } }] },
      select: { productId: true, targetProductId: true, baseQuantity: true, targetQuantity: true, transfer: { select: { status: true, sourceWarehouseId: true, sourceBranchId: true, targetBranchId: true, targetWarehouseId: true, plannedAt: true } } },
    }),
    here ? tx.purchaseOrderLine.findMany({ where: { productId: { in: ids }, order: { businessId, branchId: branch.id, status: { in: [...OPEN_ORDER] } } }, select: { productId: true, unitId: true, quantity: true, receivedQuantity: true, order: { select: { id: true, number: true, supplierId: true, expectedDate: true } } } }) : [],
  ]);
  const held = new Map(blocked);
  const hold = (warehouse: string, product: string, q: Dec) => held.set(`${warehouse}|${product}`, (held.get(`${warehouse}|${product}`) ?? ZERO).add(q));
  // Hazırlanan sevkiyat stoktan henüz düşmedi ama sözü verildi.
  for (const l of moving) if (l.transfer.status === 'PREPARING') hold(l.transfer.sourceWarehouseId, l.productId, l.baseQuantity);

  // Onaylanıp daha gitmemiş talep de öyle.
  const promised = await tx.stockProductRequest.findMany({ where: { supplyBranchId: { in: branchIds }, status: { in: ['APPROVED', 'PARTIAL'] } }, select: { id: true, supplyWarehouseId: true } });
  if (promised.length) {
    const from = new Map(promised.map((r) => [r.id, r.supplyWarehouseId]));
    for (const l of await tx.stockProductRequestLine.findMany({ where: { requestId: { in: [...from.keys()] }, productId: { in: ids } } })) {
      const unit = units.get(cards.find((c) => c.id === l.productId)!.unitId)!;
      hold(from.get(l.requestId)!, l.productId, convertQuantity(lineRemaining(l), units.get(l.unitId)!, unit));
    }
  }

  // Günü geçmiş sipariş, günü belli olanı gizlemez: ne zaman geleceği bilinmez.
  const today = todayIn(branch.tz);
  const overdue = (o: { expectedDate: Date | null }) => !!o.expectedDate && iso(o.expectedDate) < today;
  const suppliers = new Map((orders.length ? await tx.ledgerParty.findMany({ where: { id: { in: orders.map((o) => o.order.supplierId) } }, select: { id: true, name: true } }) : []).map((s) => [s.id, s.name]));
  const branchName = new Map(seen.map((b) => [b.id, b.name]));
  const sources = cards.map((card): ShortSource => {
    const short = missing.get(card.id)!;
    const free = levels.filter((l) => l.productId === card.id).map((l) => ({ ...l, free: l.quantity.sub(held.get(`${l.warehouseId}|${card.id}`) ?? ZERO) }));
    const best = free
      .filter((l) => l.warehouseId !== warehouseId && !(opts.elsewhere && l.warehouse.branchId === branch.id))
      .map((l) => {
        // Kritik seviye şubenindir: aynı şubedeki depodan almak şubeyi eksiltmez.
        const same = l.warehouse.branchId === branch.id;
        const critical = effectiveCritical(limits, l.warehouse.branchId, card.id, card) ?? ZERO;
        const spare = same ? l.free : free.filter((x) => x.warehouse.branchId === l.warehouse.branchId).reduce((s, x) => s.add(x.free), ZERO).sub(critical);
        const give = [l.free, spare, short].reduce((a, b) => (b.lt(a) ? b : a)).toDecimalPlaces(4, 3);
        return { l, same, give };
      })
      .filter((x) => x.give.gt(0))
      .sort((a, b) => Number(b.give.gte(short)) - Number(a.give.gte(short)) || Number(b.same) - Number(a.same) || b.give.cmp(a.give))[0];
    // Şubenin öteki deposuna gelen de sayılır; bu depodan çıkan sayılmaz.
    const coming = moving.filter((l) => l.targetProductId === card.id && l.transfer.targetBranchId === branch.id && l.transfer.sourceBranchId !== branch.id);
    const days = coming.map((l) => l.transfer.plannedAt).filter((d): d is Date => !!d).sort((a, b) => a.getTime() - b.getTime());
    const open = orders
      .flatMap((o) => {
        const from = units.get(o.unitId);
        const to = units.get(card.unitId);
        const left = o.quantity.sub(o.receivedQuantity);
        return o.productId === card.id && left.gt(0) && from && to && from.family === to.family ? [{ order: o.order, quantity: convertQuantity(left, from, to) }] : [];
      })
      .sort((a, b) => Number(overdue(a.order)) - Number(overdue(b.order)) || (a.order.expectedDate?.getTime() ?? Infinity) - (b.order.expectedDate?.getTime() ?? Infinity) || a.order.number - b.order.number)[0];
    return {
      productId: card.id,
      unitId: card.unitId,
      warehouse: best ? { id: best.l.warehouseId, name: best.l.warehouse.name, branchId: best.l.warehouse.branchId, branchName: branchName.get(best.l.warehouse.branchId) ?? '', quantity: Number(best.give) } : null,
      transfer: coming.length ? { quantity: Number(coming.reduce((s, l) => s.add(l.targetQuantity), ZERO)), plannedDate: days[0] ? days[0].toISOString() : null } : null,
      order: open ? { id: open.order.id, no: orderNo(open.order.number), supplierName: suppliers.get(open.order.supplierId) ?? '', quantity: Number(open.quantity), expectedDate: open.order.expectedDate && iso(open.order.expectedDate) } : null,
      recipeId: recipes.find((r) => r.stockProductId === card.id)?.id ?? null,
    };
  });
  const most = canMakeWith(quantity, items, whole, opts.needAt);
  return { canMake: Number(most.quantity), limitedBy: most.limitedBy, searched: here, sources };
}
