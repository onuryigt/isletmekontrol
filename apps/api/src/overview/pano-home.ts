/**
 * Anasayfa kartlarının saf hesapları (veritabanısız sınanır): stok nabzı
 * satırlarının toplanması ve doğum günü yaklaşımı.
 */
import { addDays, fromDay } from './period-range';

export type PulseKind = 'sale' | 'waste' | 'treat' | 'staff';

export const PULSE_LABEL: Record<PulseKind, string> = {
  sale: 'Satış',
  waste: 'Zayi (fire)',
  treat: 'İkram',
  staff: 'Personel tüketimi',
};

/** Kasadan gelen satırda personel puanıyla ödenmiş kalemin indirim adı (bkz. pos/mirror.ts). */
export const STAFF_DISCOUNT_NAME = 'Personel tüketimi';

/** Satırın birim maliyeti: sayı (kuruş), `null` bilinmiyor, `'ignored'` stok dışı (maliyeti sıfır sayılır, kapsamaya girmez). */
export type UnitCost = number | null | 'ignored';

export interface PulseEntry {
  /** Kapsama anahtarı (ör. `işletme:ürün anahtarı` ya da `stok:kart`). */
  key: string;
  name: string;
  quantity: number;
  /** Liste değeri (kuruş): satış ve ikramda satış fiyatından, zayide ürünün liste fiyatından (`listPrice`); fiyatı bilinmiyorsa null. */
  value: number | null;
  /** Satışta ciroya giren tutar (kuruş). */
  revenue?: number;
  /** Birim maliyet (kuruş) ya da doğrudan toplam maliyet (`totalCost`). */
  unitCost?: UnitCost;
  totalCost?: number | null;
}

export interface PulseLine {
  kind: PulseKind;
  label: string;
  quantity: number;
  value: number | null;
  revenue: number | null;
  /** Maliyeti bilinen kalemlerin toplam maliyeti (kuruş); maliyet hesaplanamıyorsa null. */
  cost: number | null;
  items: number;
  knownItems: number;
  /** Maliyeti bilinmeyen kalemlerden en çok tüketilen ilk beşi. */
  unknown: string[];
}

const round3 = (n: number) => Math.round(n * 1000) / 1000;

/** Bir satır türünün kalemlerini toplar; kapsama ürün başınadır (ürünün her kaydında maliyet biliniyorsa bilinir). */
export function pulseLine(kind: PulseKind, entries: PulseEntry[], costAvailable: boolean, withRevenue = false): PulseLine {
  const byKey = new Map<string, { name: string; quantity: number; known: boolean; counted: boolean }>();
  let quantity = 0;
  let value: number | null = null;
  let revenue = 0;
  let cost = 0;
  for (const e of entries) {
    quantity += e.quantity;
    if (e.value !== null) value = (value ?? 0) + e.value;
    revenue += e.revenue ?? 0;
    const k = byKey.get(e.key) ?? { name: e.name, quantity: 0, known: true, counted: true };
    k.quantity += Math.abs(e.quantity);
    if (e.totalCost !== undefined) {
      if (e.totalCost === null) k.known = false;
      else cost += e.totalCost;
    } else if (e.unitCost === 'ignored') {
      k.counted = false;
    } else if (e.unitCost === null || e.unitCost === undefined) {
      k.known = false;
    } else {
      cost += Math.round(e.unitCost * e.quantity);
    }
    byKey.set(e.key, k);
  }
  const counted = [...byKey.values()].filter((k) => k.counted);
  const unknown = counted.filter((k) => !k.known).sort((a, b) => b.quantity - a.quantity || a.name.localeCompare(b.name, 'tr'));
  return {
    kind,
    label: PULSE_LABEL[kind],
    quantity: round3(quantity),
    value: value === null ? null : Math.round(value),
    revenue: withRevenue ? Math.round(revenue) : null,
    cost: costAvailable ? Math.round(cost) : null,
    items: costAvailable ? counted.length : 0,
    knownItems: costAvailable ? counted.length - unknown.length : 0,
    unknown: costAvailable ? unknown.slice(0, 5).map((k) => k.name) : [],
  };
}

/** Bütün satırların birleşik kapsaması (aynı ürün iki satırda geçse bir sayılır; bir satırda bilinmiyorsa bilinmiyor). */
export function pulseCoverage(groups: { kind: PulseKind; entries: PulseEntry[] }[]): { items: number; known: number } {
  const known = new Map<string, boolean>();
  for (const g of groups)
    for (const e of g.entries) {
      if (e.totalCost === undefined && e.unitCost === 'ignored') continue;
      const ok = e.totalCost !== undefined ? e.totalCost !== null : e.unitCost !== null && e.unitCost !== undefined;
      known.set(e.key, (known.get(e.key) ?? true) && ok);
    }
  return { items: known.size, known: [...known.values()].filter(Boolean).length };
}

/**
 * Doğum gününün `today` dahil önümüzdeki `days` gün içindeki ilk tekrarı.
 * 29 Şubat artık olmayan yılda 28 Şubat'ta kutlanır. Yıl ve yaş dışarı
 * verilmez: yalnız tekrarın tarihi ve kalan gün.
 */
export function nextBirthday(birthDate: string, today: string, days = 7): { date: string; monthDay: string; inDays: number } | null {
  const md = birthDate.slice(5, 10);
  const year = Number(today.slice(0, 4));
  for (const y of [year, year + 1]) {
    let candidate = `${y}-${md}`;
    if (md === '02-29' && !isLeap(y)) candidate = `${y}-02-28`;
    const diff = Math.round((fromDay(candidate).getTime() - fromDay(today).getTime()) / 86_400_000);
    if (diff >= 0 && diff < days) return { date: candidate, monthDay: candidate.slice(5), inDays: diff };
    if (diff >= days) return null;
  }
  return null;
}

const isLeap = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;

/** Haftanın günleri: [pazartesi, pazar]. */
export const weekOf = (monday: string) => ({ from: monday, to: addDays(monday, 6) });

/** Stok kartının maliyet geçmişi kaydı (stock_cost_records). */
export interface CostHistoryRow {
  productId: string;
  /** YYYY-AA-GG */
  day: string;
  unitCost: number;
  previousCost: number | null;
}

/**
 * Kartın verilen gündeki birim maliyeti: o güne kadarki son maliyet kaydı.
 * O günden önce kayıt yoksa ilk kaydın "önceki maliyet"i; o da yoksa
 * `undefined` (çağıran kartın bugünkü maliyetine düşer).
 * `history` kart başına güne göre artan sırada olmalıdır.
 */
export function costOnDay(history: CostHistoryRow[] | undefined, day: string): number | null | undefined {
  if (!history?.length) return undefined;
  let found: CostHistoryRow | null = null;
  for (const h of history) {
    if (h.day <= day) found = h;
    else break;
  }
  if (found) return found.unitCost > 0 ? found.unitCost : null;
  const first = history[0];
  return first.previousCost !== null && first.previousCost > 0 ? first.previousCost : undefined;
}

/** Geçmişi kart başına gruplar ve güne göre sıralar. */
export function groupCostHistory(rows: CostHistoryRow[]): Map<string, CostHistoryRow[]> {
  const out = new Map<string, CostHistoryRow[]>();
  for (const r of rows) {
    const list = out.get(r.productId) ?? [];
    list.push(r);
    out.set(r.productId, list);
  }
  for (const list of out.values()) list.sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
  return out;
}
