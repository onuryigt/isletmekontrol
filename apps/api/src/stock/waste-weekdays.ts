/**
 * Her hafta aynı gün atılan ürün: son dört haftada haftanın bir gününde en az
 * üç kez zayi olan ürün, o gün için fazla hazırlanıyor ya da sipariş ediliyordur.
 */
export const WEEKS = 4;
export const WINDOW_DAYS = WEEKS * 7;
const MIN_HITS = 3;
const LIMIT = 20;
/** Fazlalıktan doğan hazır nedenler; kırılma, hatalı üretim ve iade daha az hazırlamakla geçmez. */
const SURPLUS = new Set(['EXPIRED', 'SPOILED']);

export interface WasteDayRow {
  productId: string;
  branchId: string;
  reasonId: string;
  /** İş günü, YYYY-MM-DD. */
  day: string;
  quantity: number;
  /** Fiyatı bilinmeyen kaydı olan toplamda null. */
  cost: number | null;
}
export interface WeekdayWaste {
  /** 1 Pazartesi … 7 Pazar. */
  weekday: number;
  /** Dört haftanın kaçında atıldı. */
  hits: number;
  /** Atıldığı günlerin ortanca ve en az miktarı. */
  usual: number;
  least: number;
  /** O gün en çok miktarın yazıldığı neden; azaltma önerisi yalnız `surplus` günler içindir. */
  reasonId: string;
  surplus: boolean;
}
export interface WeekdayWasteItem {
  productId: string;
  branchId: string;
  days: WeekdayWaste[];
  /** Yazılan günlerin haftalık ortalama maliyeti; fiyatı eksik kayıt varsa null. */
  weeklyCost: number | null;
  /** Bu günlerde en çok miktarın yazıldığı neden. */
  reasonId: string;
  surplus: boolean;
}

const r3 = (n: number) => Math.round(n * 1000) / 1000;
const weekdayOf = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay() || 7;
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

const mainReason = (rows: readonly WasteDayRow[]) => {
  const by = new Map<string, number>();
  for (const r of rows) by.set(r.reasonId, (by.get(r.reasonId) ?? 0) + r.quantity);
  return [...by].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0];
};

/** `rows` yalnız son `WINDOW_DAYS` günün geçerli kayıtlarıdır; her hafta günü pencerede tam dört kez vardır. */
export function wasteWeekdays(rows: readonly WasteDayRow[], reasonKey: (reasonId: string) => string | null): { items: WeekdayWasteItem[]; more: number } {
  const isSurplus = (reasonId: string) => SURPLUS.has(reasonKey(reasonId) ?? '');
  const groups = new Map<string, WasteDayRow[]>();
  for (const r of rows) push(groups, `${r.branchId}|${r.productId}`, r);
  const items: WeekdayWasteItem[] = [];
  for (const list of groups.values()) {
    const byWeekday = new Map<number, WasteDayRow[]>();
    for (const r of list) push(byWeekday, weekdayOf(r.day), r);
    const days: WeekdayWaste[] = [];
    const used: WasteDayRow[] = [];
    for (const [weekday, all] of [...byWeekday].sort((a, b) => a[0] - b[0])) {
      const perDay = new Map<string, number>();
      for (const r of all) perDay.set(r.day, (perDay.get(r.day) ?? 0) + r.quantity);
      if (perDay.size < MIN_HITS) continue;
      const q = [...perDay.values()];
      const reason = mainReason(all);
      days.push({ weekday, hits: perDay.size, usual: r3(median(q)), least: r3(Math.min(...q)), reasonId: reason, surplus: isSurplus(reason) });
      used.push(...all);
    }
    if (!days.length) continue;
    const reasonId = mainReason(used);
    items.push({
      productId: list[0].productId,
      branchId: list[0].branchId,
      days,
      weeklyCost: used.some((r) => r.cost === null) ? null : Math.round(used.reduce((n, r) => n + r.cost!, 0) / WEEKS),
      reasonId,
      surplus: isSurplus(reasonId),
    });
  }
  const hits = (i: WeekdayWasteItem) => i.days.reduce((n, d) => n + d.hits, 0);
  items.sort((a, b) => (b.weeklyCost ?? -1) - (a.weeklyCost ?? -1) || hits(b) - hits(a) || a.productId.localeCompare(b.productId) || a.branchId.localeCompare(b.branchId));
  return { items: items.slice(0, LIMIT), more: Math.max(0, items.length - LIMIT) };
}
