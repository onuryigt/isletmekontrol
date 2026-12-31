/**
 * Sayım farkının nedeni (docs/sozlesme/sayim-farki-nedeni.md).
 *
 * Bir önceki onaylı sayımdan bu yana malzemeye giren ve çıkan miktarları
 * gruplar; toplamı her zaman beklenen miktardır. Ardından farkı açıklayabilecek
 * kayıtları arar. Yalnız okur: hiçbir şeyi düzeltmez, neden diye kesin hüküm vermez.
 */
import { NotFoundException } from '@nestjs/common';
import type { StockMovementType } from '@prisma/client';

import type { Access } from '../access/access';
import type { Tx } from '../db/prisma.service';
import { businessToday, finBranch } from '../finance/finance-common';
import { labelText } from '../i18n/label-text';
import { type Dec, dec, MOVEMENT_TYPES, type MovementType, num, roundQty, ZERO } from './stock';
import { countDiff } from './stock-calc';
import { coveredBranch, dbDay, iso, todayIn, unitMap } from './stock-common';

export type WhyGroup = 'PURCHASE' | 'SALE' | 'WASTE' | 'TRANSFER' | 'PRODUCTION' | 'ADJUSTMENT' | 'COUNT' | 'OTHER';

const GROUP_OF: Record<StockMovementType, WhyGroup> = {
  PURCHASE: 'PURCHASE', PURCHASE_REVERSAL: 'PURCHASE',
  SALE: 'SALE', SALE_REVERSAL: 'SALE',
  WASTE: 'WASTE', WASTE_REVERSAL: 'WASTE',
  TRANSFER_IN: 'TRANSFER', TRANSFER_OUT: 'TRANSFER', TRANSFER_REVERSAL: 'TRANSFER',
  PRODUCTION_CONSUME: 'PRODUCTION', PRODUCTION_OUTPUT: 'PRODUCTION', PRODUCTION_REVERSAL: 'PRODUCTION',
  OPENING: 'ADJUSTMENT', ADJUSTMENT: 'ADJUSTMENT', RESET: 'ADJUSTMENT',
  COUNT_CORRECTION: 'COUNT',
};
const GROUP_ORDER: WhyGroup[] = ['PURCHASE', 'TRANSFER', 'PRODUCTION', 'SALE', 'WASTE', 'ADJUSTMENT', 'COUNT', 'OTHER'];
/** Tek kaydı farka eş çıkarsa anlamlı olan türler: satış her fişte tekrar eder, eşitliği rastlantıdır. */
const SINGLE_TYPES: StockMovementType[] = ['PURCHASE', 'WASTE', 'TRANSFER_IN', 'TRANSFER_OUT', 'PRODUCTION_CONSUME', 'PRODUCTION_OUTPUT', 'ADJUSTMENT', 'OPENING'];
const DAY = 86_400_000;
const LIST = 5;

/**
 * Miktar başka birimle girilmiş olabilir mi: girilen sayı aynı ailenin başka
 * biriminde beklenene yüzde 2'den yakınsa o birim döner.
 */
export function unitSlip<U extends { id: string; family: string; ratio: Dec; archivedAt: Date | null }>(entered: Dec | null, enteredUnitId: string | null, expected: Dec, productUnitId: string, units: Map<string, U>): U | null {
  const own = units.get(productUnitId);
  const used = enteredUnitId ? units.get(enteredUnitId) : own;
  if (!entered || !own || !used || !entered.gt(0) || !expected.gt(0)) return null;
  const off = (u: U) => entered.mul(u.ratio).div(own.ratio).sub(expected).abs().div(expected);
  if (off(used).lt(0.2)) return null;
  const near = [...units.values()].filter((u) => u.family === own.family && u.id !== used.id && !u.archivedAt && !dec(u.ratio).eq(used.ratio) && off(u).lte(0.02));
  return near.sort((a, b) => off(a).cmp(off(b)))[0] ?? null;
}

export async function countLineWhy(tx: Tx, access: Access, countId: string, productId: string, expectedNow: (warehouseId: string, at: Date) => Promise<Dec>) {
  const count = await tx.stockCount.findUnique({ where: { id: countId }, include: { lines: { where: { productId }, include: { product: { select: { name: true, unitId: true, lastCost: true } } } } } });
  if (!count) throw new NotFoundException('Sayım bulunamadı.');
  // Beklenen miktar kör sayımda gizlidir; bu uç bütünüyle onu anlatır.
  const branch = await coveredBranch(tx, access, count.branchId, ['STOCK_VIEW']);
  const line = count.lines[0];
  if (!line) throw new NotFoundException('Ürün bu sayımda yok.');
  const { warehouseId } = count;
  const units = await unitMap(tx);
  const at = count.snapshotAt ?? new Date();
  const expected = count.snapshotAt && line.expectedQuantity ? line.expectedQuantity : await expectedNow(warehouseId, at);
  const counted = line.countedQuantity;
  const d = counted ? countDiff(counted, expected, count.status === 'OPEN' ? line.product.lastCost : line.unitCost) : null;
  const diff = d ? dec(d.diff) : null;

  const past = await tx.stockCountLine.findMany({
    where: { productId, approved: true, countedQuantity: { not: null }, count: { warehouseId, id: { not: countId }, status: 'APPROVED', archivedAt: null, snapshotAt: { lt: at } } },
    include: { count: { select: { id: true, countDate: true, snapshotAt: true } } },
    orderBy: { count: { snapshotAt: 'desc' } },
    take: LIST,
  });
  const before = past[0] ?? null;
  const since = before?.count.snapshotAt ?? null;
  const start = before?.countedQuantity ?? ZERO;
  const inWindow = {
    warehouseId, productId, createdAt: { lte: at, ...(since ? { gt: since } : {}) },
    // Önceki sayımın kendi düzeltmesi başlangıç miktarının içindedir.
    ...(before ? { NOT: { sourceType: 'STOCK_COUNT', sourceId: before.count.id } } : {}),
  };
  const sums = await tx.stockMovement.groupBy({ by: ['type'], where: inWindow, _sum: { quantity: true }, _count: { _all: true }, _min: { businessDate: true }, _max: { businessDate: true } });
  const groups = new Map<WhyGroup, { quantity: Dec; records: number; from?: string; to?: string }>();
  for (const s of sums) {
    const g = groups.get(GROUP_OF[s.type]) ?? { quantity: ZERO, records: 0 };
    // Belge günleri: geriye tarihli kayıt da grubun listesinde görünsün.
    const from = iso(s._min.businessDate!);
    const to = iso(s._max.businessDate!);
    groups.set(GROUP_OF[s.type], {
      quantity: g.quantity.add(s._sum.quantity ?? ZERO), records: g.records + s._count._all,
      from: g.from && g.from < from ? g.from : from, to: g.to && g.to > to ? g.to : to,
    });
  }
  const rest = roundQty(expected.sub(start).sub([...groups.values()].reduce((a, g) => a.add(g.quantity), ZERO)));
  if (!rest.isZero()) groups.set('OTHER', { quantity: rest, records: 0 });

  // Sayım anından sonra yazılmış, belge günü sayımdan önceki kayıtlar: mal raftaydı ya da çıkmıştı, defterde yoktu.
  // Gün, şubenin iş günüdür: gece yarısından sonra gönderilen sayım hâlâ önceki güne aittir.
  const site = await finBranch(tx, count.branchId);
  const atDay = dbDay(businessToday(site, at));
  const after = { warehouseId, productId, createdAt: { gt: at }, type: { not: 'COUNT_CORRECTION' as const } };
  // Önceki sayımdan da eskiyse o sayımda zaten sayılmıştır, bu farkı açıklamaz.
  const lateWhere = { ...after, businessDate: { lt: atDay, ...(since ? { gte: dbDay(businessToday(site, since)) } : {}) } };
  const lateSum = count.snapshotAt ? ((await tx.stockMovement.aggregate({ where: lateWhere, _sum: { quantity: true } }))._sum.quantity ?? ZERO) : ZERO;
  const lateRows = count.snapshotAt ? await tx.stockMovement.findMany({ where: lateWhere, orderBy: { createdAt: 'asc' }, take: LIST }) : [];
  const left = diff ? roundQty(diff.sub(lateSum)) : null;
  const open = left && !left.isZero() ? left : null;
  const row = (m: (typeof lateRows)[number]) => ({
    id: m.id, type: m.type, typeLabel: labelText(MOVEMENT_TYPES[m.type as MovementType].label), quantity: Number(m.quantity),
    businessDate: iso(m.businessDate), createdAt: m.createdAt, createdByName: m.createdByName,
  });

  // Aynı gün, sayımdan sonra girilen kayıt: malın sayımdan önce mi sonra mı geldiği bilinmez, toplama katılmaz.
  const sameDay = open && count.snapshotAt
    ? await tx.stockMovement.findMany({ where: { ...after, businessDate: { gte: atDay, lte: dbDay(todayIn(branch.tz, at)) }, type: { in: ['PURCHASE', 'WASTE', 'TRANSFER_IN', 'TRANSFER_OUT'] }, quantity: open.gt(0) ? { gt: 0 } : { lt: 0 } }, orderBy: { createdAt: 'asc' }, take: LIST })
    : [];

  const equal = open ? await tx.stockMovement.findMany({ where: { ...inWindow, type: { in: SINGLE_TYPES }, quantity: open.neg() }, orderBy: { createdAt: 'desc' }, take: 20 }) : [];
  const undone = equal.length
    ? await tx.stockMovement.groupBy({ by: ['sourceId'], where: { warehouseId, productId, sourceId: { in: equal.flatMap((m) => m.sourceId ?? []) } }, _sum: { quantity: true } })
    : [];
  const cancelled = new Set(undone.filter((u) => u._sum.quantity?.isZero()).map((u) => u.sourceId));
  const same = equal.filter((m) => !m.sourceId || !cancelled.has(m.sourceId));

  // Yolda görünen transfer: mal gelmiş, teslim alınmamış olabilir. Yalnız fazla çıkan malzemede anlamlıdır.
  const transit = open?.gt(0)
    ? await tx.stockTransferLine.findMany({
        where: { targetProductId: productId, transfer: { targetWarehouseId: warehouseId, status: 'IN_TRANSIT', OR: [{ sentAt: { lte: at } }, { sentAt: null, createdAt: { lte: at } }] } },
        include: { transfer: { select: { id: true, documentNo: true } } }, take: LIST,
      })
    : [];

  // Aynı şubenin başka deposunda ters yönde fark: mal yer değiştirmiş, transferi yazılmamış olabilir.
  const siblings = open
    ? await tx.stockCountLine.findMany({
        where: {
          productId, countedQuantity: { not: null }, expectedQuantity: { not: null },
          count: { branchId: count.branchId, warehouseId: { not: warehouseId }, archivedAt: null, status: { not: 'OPEN' }, countDate: { gte: new Date(count.countDate.getTime() - DAY), lte: new Date(count.countDate.getTime() + DAY) } },
        },
        include: { count: { select: { id: true, countDate: true, warehouse: { select: { name: true } } } } }, take: 50,
      })
    : [];
  const elsewhere = siblings
    .map((l) => ({ countId: l.count.id, warehouseName: l.count.warehouse.name, countDate: iso(l.count.countDate), diff: Number(l.countedQuantity!.sub(l.expectedQuantity!)) }))
    .filter((l) => open && l.diff !== 0 && Math.sign(l.diff) !== open.cmp(0));

  const slip = open ? unitSlip(line.enteredQuantity, line.enteredUnitId, expected, line.product.unitId, units) : null;
  const history = past.map((l) => ({ countId: l.count.id, countDate: iso(l.count.countDate), counted: num(l.countedQuantity), diff: num(l.correction) }));

  return {
    countId, productId, productName: line.product.name, unit: units.get(line.product.unitId)?.abbreviation ?? '',
    status: count.status, warehouseId, branchId: count.branchId, at,
    counted: num(counted), expected: Number(expected), diff: num(diff), diffAmount: d?.amount ?? null,
    /** Bir önceki onaylı sayım. Boşsa malzeme bu depoda ilk kez sayılıyor, hareketler ilk kayıttan başlar. */
    since: before ? { countId: before.count.id, countDate: iso(before.count.countDate), at: since } : null,
    start: Number(start),
    groups: GROUP_ORDER.flatMap((key) => {
      const g = groups.get(key);
      return g && (!g.quantity.isZero() || (g.records && key !== 'COUNT')) ? [{ key, quantity: Number(g.quantity), records: g.records, from: g.from ?? null, to: g.to ?? null, types: (Object.keys(GROUP_OF) as StockMovementType[]).filter((t) => GROUP_OF[t] === key) }] : [];
    }),
    late: { quantity: Number(lateSum), items: lateRows.map(row) },
    /** Geç yazılan kayıtlar da sayılınca kalan fark. */
    unexplained: num(left),
    hints: {
      sameDay: sameDay.map(row),
      equal: same.slice(0, LIST).map(row),
      inTransit: transit.map((l) => ({ transferId: l.transfer.id, documentNo: l.transfer.documentNo, quantity: Number(l.targetQuantity) })),
      otherWarehouses: elsewhere.slice(0, LIST),
      unit: slip ? { entered: Number(line.enteredQuantity), enteredUnit: units.get(line.enteredUnitId ?? line.product.unitId)?.abbreviation ?? '', unit: slip.abbreviation } : null,
    },
    history,
  };
}
