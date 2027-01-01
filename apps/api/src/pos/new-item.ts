/**
 * Menüye eklenen ürün tuttu mu (saf mantık; docs/sozlesme/yeni-urun.md): ilk iki hafta ile son iki hafta, kategorisindeki
 * yeri ve satışının aynı kategorideki ürünlerden gelip gelmediği. Sayılar adisyon başına kıyaslanır.
 */
import { addDays } from '../common/clock';
import { categoryRatio, clearDrop, type DaySale, evenWeekdays, excusedBy, side } from './price-effect';

/** Yorum için gereken gün; ilk ve son dönem de bu kadardır. */
export const PART = 14;
/** Ürün çıkmadan önce şubenin en az bu kadar geçmişi olmalı: yeni açılan şubede her ürün yenidir. */
export const HISTORY = 28;
/** İlk ilgi bu oranda söndüyse söylenir. */
const FADE = 0.3;
/** Kategorideki öteki ürünler bu oranda düştüyse ve düşüş yeni ürünün satışının yarısını buluyorsa satış onlardan gelmiştir. */
const TAKEN_DROP = 0.1;
const TAKEN_SHARE = 0.5;
/** Kategoride kıyas için gereken öteki ürün sayısı. */
const MIN_OTHERS = 3;

export type Sold = Map<string, DaySale>;
export interface ItemBranch {
  sold: Sold;
  tickets: Map<string, number>;
  skip: Set<string>;
  /** Aynı kategorideki öteki ürünler ve satışa kapalı oldukları günler. */
  others: Map<string, { sold: Sold; skip: Set<string> }>;
  /** Biten son gün. */
  until: string;
}

export type NewItemVerdict = 'FADING' | 'SLOW' | 'GOOD' | 'OK';
export interface NewItemResult {
  /** İlk satış günü; birden çok şubede en eskisi. */
  start: string;
  verdict: NewItemVerdict;
  /** Son iki haftada günde satılan. */
  perDay: number;
  /** İlk iki haftada günde satılan, ürünün en az dört haftadır satıldığı şubelerde; böyle şube yoksa null. */
  firstPerDay: number | null;
  /** Aynı şubelerde son iki haftada günde satılan. */
  sameShopsPerDay: number | null;
  /** İlk dönemden son döneme adisyon başına değişim, yüzde. */
  change: number | null;
  /** Aynı şubelerde günlük adisyon sayısının değişimi, yüzde. */
  tickets: number | null;
  /** Son iki haftanın cirosu, 30 güne çevrilmiş (kuruş). */
  monthly: number;
  /** Kategorisinde adede göre kaçıncı; kıyaslanacak ürün azsa null. */
  rank: number | null;
  of: number;
  /** Aynı kategorideki ürünler o sırada belirgin düşmüş; satışının bir bölümü onlardan gelmiş olabilir. */
  taken: boolean;
}

const NONE = new Set<string>();
const firstDay = (m: Map<string, unknown>) => [...m.keys()].reduce<string | null>((a, d) => (a === null || d < a ? d : a), null);

/** Şubelerden ürünün yeni sayıldığı ve en az iki haftadır satıldığı olanlar; yoksa null. `oldest`: ilk satış bundan eski olamaz. */
export function newItem(branches: ItemBranch[], oldest: string): NewItemResult | null {
  let start: string | null = null;
  const sum = { late: 0, perDay: 0, amount: 0, earlyPerDay: 0, trendPerDay: 0, earlyLines: 0, expected: 0, trendLate: 0, trendLines: 0, earlyTickets: 0, lateTickets: 0, was: 0, wasLines: 0, is: 0, isLines: 0, gained: 0 };
  const othersLate = new Map<string, number>();
  for (const b of branches) {
    const from = firstDay(b.sold);
    const opened = firstDay(b.tickets);
    if (!from || !opened || from < oldest || opened > addDays(from, -HISTORY) || b.until < addDays(from, PART - 1)) continue;
    const lateFrom = addDays(b.until, 1 - PART);
    const late = side(lateFrom, b.until, b.sold, b.tickets, b.skip);
    // İki haftadır kapalı ya da tükenmiş ürün için söylenecek bir şey yoktur.
    if (!late.days) continue;
    if (!start || from < start) start = from;
    sum.late += late.quantity;
    sum.perDay += late.quantity / late.days;
    sum.amount += late.amount / late.days;
    if (lateFrom >= addDays(from, PART)) {
      const early = side(from, addDays(from, PART - 1), b.sold, b.tickets, b.skip);
      if (early.days && early.tickets) {
        sum.earlyPerDay += early.quantity / early.days;
        sum.trendPerDay += late.quantity / late.days;
        sum.earlyTickets += early.tickets / early.days;
        sum.lateTickets += late.tickets / late.days;
        const spans = { before: { from, to: addDays(from, PART - 1) }, after: { from: lateFrom, to: b.until } };
        const skip = evenWeekdays(spans, b.tickets, b.skip);
        const [was, is] = [spans.before, spans.after].map((s) => side(s.from, s.to, b.sold, b.tickets, skip));
        if (was.quantity && is.tickets) {
          const expected = (was.quantity * is.tickets) / was.tickets;
          sum.earlyLines += was.lines;
          // Ramazan'da kategorinin tamamı düşer; yeni ürüne olan ilgi azalmış sayılmaz.
          sum.expected += expected * excusedBy(is.quantity / expected, categoryRatio(spans, [...b.others.values()], b.tickets, skip));
          sum.trendLate += is.quantity;
          sum.trendLines += is.lines;
        }
      }
    }
    // Çıktıktan sonraki ilk dört hafta, önceki dört haftayla: aradan zaman geçtikçe farkı mevsim açar.
    const afterTo = [addDays(from, HISTORY - 1), b.until].sort()[0];
    sum.gained += side(from, afterTo, b.sold, b.tickets, NONE).quantity;
    for (const [key, { sold, skip }] of b.others) {
      // Yeni ürünle aynı günler kıyaslanır.
      const q = side(lateFrom, b.until, sold, b.tickets, b.skip).quantity;
      if (q > 0) othersLate.set(key, (othersLate.get(key) ?? 0) + q);
      const before = side(addDays(from, -HISTORY), addDays(from, -1), sold, b.tickets, skip);
      const after = side(from, afterTo, sold, b.tickets, skip);
      // Bir yanda hep kapalıysa değişimi bilinmez.
      if (!before.tickets || !after.tickets) continue;
      sum.was += (before.quantity * after.tickets) / before.tickets;
      sum.wasLines += before.lines;
      sum.is += after.quantity;
      sum.isLines += after.lines;
    }
  }
  if (!start) return null;
  const list = [...othersLate.values()].sort((a, b) => a - b);
  const enough = list.length >= MIN_OTHERS;
  const middle = enough ? (list[(list.length - 1) >> 1] + list[list.length >> 1]) / 2 : 0;
  const ratio = sum.expected > 0 ? sum.trendLate / sum.expected : null;
  const fading = ratio !== null && clearDrop(ratio, FADE, sum.earlyLines, sum.trendLines);
  const taken = sum.was > 0 && sum.wasLines > 0 && clearDrop(sum.is / sum.was, TAKEN_DROP, sum.wasLines, sum.isLines) && sum.was - sum.is >= sum.gained * TAKEN_SHARE;
  const verdict = fading ? 'FADING' : !enough ? 'OK' : sum.late < middle / 2 ? 'SLOW' : sum.late >= middle ? 'GOOD' : 'OK';
  return {
    start,
    verdict,
    perDay: sum.perDay,
    firstPerDay: ratio === null ? null : sum.earlyPerDay,
    sameShopsPerDay: ratio === null ? null : sum.trendPerDay,
    change: ratio === null ? null : Math.round((ratio - 1) * 100),
    tickets: ratio === null ? null : Math.round((sum.lateTickets / sum.earlyTickets - 1) * 100),
    monthly: Math.round(sum.amount * 30),
    rank: enough ? 1 + list.filter((q) => q > sum.late).length : null,
    of: list.length + 1,
    taken,
  };
}
