/**
 * Mal gelmeden biter mi (docs/sozlesme/teslimden-once-biten.md): tedarikçinin
 * gerçek teslim alışkanlığı ve şubenin günlük kullanımıyla ürünün hangi gün
 * biteceği. Yalnız okur; önerilen miktarı değiştirmez.
 */
import type { Tx } from '../db/prisma.service';
import { iso } from '../stock/stock-common';
import { addDays, type DeliverySchedule, dayDiff, nextDeliveries } from './purchasing';

const HABIT_DAYS = 90;
/** Bundan az teslimle alışkanlık söylenmez. */
export const MIN_DELIVERIES = 3;

export interface Habit {
  /** Günü belli, teslim alınmış sipariş ve geç gelenleri. */
  timed: number;
  late: number;
  /** Yazılan güne göre ortanca gecikme; erken gelen 0. */
  delayDays: number;
  /** Siparişten teslime ortanca gün; teslim takvimi olmayan tedarikçide kullanılır. */
  leadDays: number | null;
}

/** Çift sayıda iki ortancanın geç olanı: risk küçük gösterilmez. */
const median = (list: number[]) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)];

export function habitOf(orders: { orderDate: string; expectedDate: string | null; receivedDate: string }[]): Habit | null {
  if (orders.length < MIN_DELIVERIES) return null;
  const delays = orders.flatMap((o) => (o.expectedDate ? [Math.max(0, dayDiff(o.expectedDate, o.receivedDate))] : []));
  const enough = delays.length >= MIN_DELIVERIES;
  return { timed: enough ? delays.length : 0, late: enough ? delays.filter((d) => d > 0).length : 0, delayDays: enough ? median(delays) : 0, leadDays: Math.max(0, median(orders.map((o) => dayDiff(o.orderDate, o.receivedDate)))) };
}

/** Bugün verilen siparişin gerçekte beklenen günü; ne takvim ne alışkanlık varsa bilinmez. */
export function arrivalOf(today: string, schedule: DeliverySchedule | null, habit: Habit | null): string | null {
  if (schedule) return addDays(nextDeliveries(today, schedule, 1).first, habit?.delayDays ?? 0);
  return habit?.leadDays != null ? addDays(today, habit.leadDays) : null;
}

export interface Arrival {
  day: string;
  quantity: number;
}

/** Teslim gününden önce malın bittiği ilk gün; yetiyorsa null. O gün gelen mal o gün kullanılabilir. */
export function runsOutOn(today: string, until: string, stock: number, daily: number, arrivals: Arrival[]): string | null {
  if (!(daily > 0)) return null;
  let left = Math.max(0, stock);
  for (let day = today; day < until; day = addDays(day, 1)) {
    for (const a of arrivals) if (a.day === day || (day === today && a.day < today)) left += a.quantity;
    left -= daily;
    if (left < -1e-6) return day;
  }
  return null;
}

/** Günü yazılmamış siparişte bu kadar gün sonra gecikme sorulur (tedarikçinin alışkanlığı bilinmiyorsa). */
const UNDATED_DAYS = 7;
/** Gelmezse biteceği gün bu kadar ileriye bakılarak aranır. */
export const OVERDUE_HORIZON = 60;

export interface OpenOrder {
  id: string;
  no: string;
  supplierId: string;
  quantity: number;
  orderDate: string;
  expectedDate: string | null;
  sent: boolean;
}

/**
 * Açık sipariş kaç gündür gecikti; gecikmediyse null. Günü yazılmamış sipariş,
 * tedarikçinin alıştığı süreden (bilinmiyorsa bir haftadan) sonra gecikmiş sayılır.
 */
export function overdueDays(o: Pick<OpenOrder, 'orderDate' | 'expectedDate'>, habit: Habit | null, today: string): number | null {
  const due = o.expectedDate ?? addDays(o.orderDate, Math.max(1, habit?.leadDays ?? UNDATED_DAYS));
  return due < today ? dayDiff(due, today) : null;
}

/** Tedarikçilerin son 90 gündeki teslim alışkanlığı, görülen şubelerin siparişlerinden. */
export async function deliveryHabits(tx: Tx, branchIds: string[], supplierIds: string[], today: string): Promise<Map<string, Habit>> {
  if (!supplierIds.length) return new Map();
  const orders = await tx.purchaseOrder.findMany({
    where: { branchId: { in: branchIds }, supplierId: { in: supplierIds }, status: { notIn: ['DRAFT', 'CANCELLED'] }, orderDate: { gte: new Date(`${addDays(today, -HABIT_DAYS)}T00:00:00Z`) } },
    // Tamamı geri çevrilen araç teslim sayılmaz.
    select: { supplierId: true, orderDate: true, expectedDate: true, receipts: { where: { status: 'ACTIVE', lines: { some: { quantity: { gt: 0 } } } }, select: { receiptDate: true }, orderBy: { receiptDate: 'asc' }, take: 1 } },
  });
  const of = new Map<string, Parameters<typeof habitOf>[0]>();
  for (const o of orders) {
    if (!o.receipts.length) continue;
    const list = of.get(o.supplierId) ?? [];
    list.push({ orderDate: iso(o.orderDate), expectedDate: o.expectedDate && iso(o.expectedDate), receivedDate: iso(o.receipts[0].receiptDate) });
    of.set(o.supplierId, list);
  }
  return new Map([...of].flatMap(([id, list]) => { const h = habitOf(list); return h ? [[id, h] as const] : []; }));
}
