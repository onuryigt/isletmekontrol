/**
 * Üretim (Kardo üstünlük turu, ikinci tur): saf hesaplar.
 *
 * İş emrinin malzeme ihtiyacı, parti (seferlik üretim) sayısı, hat kapasitesi,
 * iş emri durum geçişleri ve üretim maliyeti. Veritabanına dokunmaz.
 *
 * Miktarlar ürünlerin stok birimiyle, maliyetler stok birimi başına kuruşla
 * (ondalıklı) hesaplanır.
 */
import { Prisma } from '@prisma/client';

import { Dec, dec, roundCost, roundQty, ZERO } from '../stock/stock';

/** İş emrinin açıldığı andaki reçete (sonradan reçete değişse de iş emri aynı malzemeyi düşer). */
export interface RecipeSnapshot {
  yieldQuantity: string;
  lines: { productId: string; baseQuantity: string }[];
}

export const WORK_ORDER_STATUSES = {
  PLANNED: 'Planlandı',
  IN_PROGRESS: 'Üretimde',
  PAUSED: 'Durduruldu',
  COMPLETED: 'Tamamlandı',
  CANCELLED: 'İptal edildi',
  REVERSED: 'Geri alındı',
} as const;
export type WorkOrderStatus = keyof typeof WORK_ORDER_STATUSES;

export const WORK_ORDER_ACTIONS = ['start', 'record', 'stop', 'complete', 'reverse', 'cancel'] as const;
export type WorkOrderAction = (typeof WORK_ORDER_ACTIONS)[number];

export const VERSION_STATUSES = { PENDING: 'Onay bekliyor', APPROVED: 'Geçerli', REJECTED: 'Reddedildi', SUPERSEDED: 'Eski sürüm' } as const;
export type VersionStatus = keyof typeof VERSION_STATUSES;

export const MAX_PLAN_DAYS = 62;
export const MAX_PLAN_ITEMS = 300;
export const MAX_VERSION_LINES = 60;

/**
 * Hangi durumda hangi işlem yapılabilir. `produced`: iş emrine kaydedilmiş
 * üretim var mı (iptal yerine geri alma gerekir).
 */
export function allowedActions(status: WorkOrderStatus, produced: boolean): WorkOrderAction[] {
  switch (status) {
    case 'PLANNED':
      return ['start', 'cancel'];
    case 'IN_PROGRESS':
      return produced ? ['record', 'stop', 'complete', 'reverse'] : ['record', 'stop', 'complete', 'cancel'];
    case 'PAUSED':
      return produced ? ['start', 'complete', 'reverse'] : ['start', 'cancel'];
    case 'COMPLETED':
      return ['reverse'];
    default:
      return [];
  }
}

export function snapshotOf(yieldQuantity: Dec, lines: readonly { productId: string; baseQuantity: Dec }[]): RecipeSnapshot {
  return { yieldQuantity: yieldQuantity.toString(), lines: lines.map((l) => ({ productId: l.productId, baseQuantity: l.baseQuantity.toString() })) };
}

/** Snapshot'ı doğrular (JSON sütunundan okunan değer). */
export function readSnapshot(raw: unknown): RecipeSnapshot {
  const s = raw as RecipeSnapshot;
  if (!s || typeof s !== 'object' || !Array.isArray(s.lines) || !s.yieldQuantity) throw new Error('İş emrinin reçete kaydı bozuk.');
  return s;
}

/** Kaç sefer (parti) üretim gerekir: miktar / verim, yukarı yuvarlanır. */
export function batchesFor(quantity: Dec, yieldQuantity: Dec): number {
  if (yieldQuantity.lte(0)) return 0;
  return Number(quantity.div(yieldQuantity).toDecimalPlaces(0, Prisma.Decimal.ROUND_CEIL));
}

/** Hazırlık süresi (dakika): sefer sayısı × bir seferin süresi. Süre girilmemişse null. */
export function minutesFor(quantity: Dec, yieldQuantity: Dec, batchMinutes: number | null | undefined): number | null {
  if (!batchMinutes) return null;
  return batchesFor(quantity, yieldQuantity) * batchMinutes;
}

/**
 * Malzeme ihtiyacı: her satır için `satır miktarı × üretilecek / verim`.
 * Aynı ürün iki satırda geçerse toplanır.
 */
export function requirementOf(snapshot: RecipeSnapshot, quantity: Dec): Map<string, Dec> {
  const factor = quantity.div(dec(snapshot.yieldQuantity));
  const out = new Map<string, Dec>();
  for (const l of snapshot.lines) {
    const q = dec(l.baseQuantity).mul(factor);
    out.set(l.productId, (out.get(l.productId) ?? ZERO).add(q));
  }
  for (const [k, v] of out) out.set(k, roundQty(v));
  return out;
}

/** Birden çok ihtiyacı toplar (plan malzeme listesi). */
export function addRequirement(into: Map<string, Dec>, add: Map<string, Dec>) {
  for (const [k, v] of add) into.set(k, (into.get(k) ?? ZERO).add(v));
}

/**
 * Üretim maliyeti: düşülen malzemelerin birim maliyetleri toplamı (kuruş).
 * Birim maliyeti bilinmeyen malzeme varsa `incomplete` ve `missing` döner;
 * toplam yalnız bilinenlerden oluşur.
 */
export function costOf(requirement: Map<string, Dec>, unitCost: (productId: string) => Dec | null | undefined): { total: Dec; incomplete: boolean; missing: string[] } {
  let total = ZERO;
  const missing: string[] = [];
  for (const [productId, q] of requirement) {
    const c = unitCost(productId);
    if (c === null || c === undefined) missing.push(productId);
    else total = total.add(q.mul(c));
  }
  return { total: roundCost(total), incomplete: missing.length > 0, missing };
}

/** Birim maliyet: toplam / üretilen. */
export function unitCostOf(total: Dec, produced: Dec): Dec | null {
  if (produced.lte(0)) return null;
  return roundCost(total.div(produced));
}

/** Üretim partisi numarası (iş emrinde parti girilmemişse): U + gün + iş emri no. */
export function productionLotNo(day: Date, no: number): string {
  return `U${day.toISOString().slice(0, 10).replace(/-/g, '')}-${no}`;
}

export interface CapacityItem {
  lineId: string | null;
  day: string;
  minutes: number | null;
}

export interface CapacityRow {
  lineId: string;
  day: string;
  required: number;
  available: number;
  /** Yüzde (yuvarlanmış). */
  load: number;
  over: boolean;
  /** Süresi girilmemiş reçete sayısı (yük eksik hesaplanmış olabilir). */
  unknown: number;
}

/** Hat × gün yükü: hazırlık süreleri toplamının günlük çalışma dakikasına oranı. */
export function capacityOf(items: readonly CapacityItem[], lines: readonly { id: string; dailyMinutes: number }[]): CapacityRow[] {
  const lineOf = new Map(lines.map((l) => [l.id, l]));
  const rows = new Map<string, CapacityRow>();
  for (const it of items) {
    if (!it.lineId) continue;
    const line = lineOf.get(it.lineId);
    if (!line) continue;
    const key = `${it.lineId}|${it.day}`;
    const row = rows.get(key) ?? { lineId: it.lineId, day: it.day, required: 0, available: line.dailyMinutes, load: 0, over: false, unknown: 0 };
    if (it.minutes === null) row.unknown++;
    else row.required += it.minutes;
    rows.set(key, row);
  }
  return [...rows.values()]
    .map((r) => ({ ...r, load: Math.round((r.required / r.available) * 100), over: r.required > r.available }))
    .sort((a, b) => (a.day === b.day ? a.lineId.localeCompare(b.lineId) : a.day.localeCompare(b.day)));
}

/** Planın günleri (başlangıç ve bitiş dahil), YYYY-AA-GG. */
export function daysBetween(start: string, end: string): string[] {
  const out: string[] = [];
  let t = Date.parse(`${start}T00:00:00Z`);
  const stop = Date.parse(`${end}T00:00:00Z`);
  while (t <= stop && out.length <= MAX_PLAN_DAYS) {
    out.push(new Date(t).toISOString().slice(0, 10));
    t += 86_400_000;
  }
  return out;
}
