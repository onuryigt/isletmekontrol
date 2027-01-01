/**
 * Bekleme listesi planı (saf mantık): boş masaya sıradakilerden kim sığar, sığmayan yaklaşık ne kadar bekler,
 * kapıya yeni gelene ne söylenir. Yalnız personele gösterilir; masa ayırmaz, kesin denetim masa verilirken yapılır.
 *
 * Sıra korunur: önce şimdi oturabilenler sırayla boş masaya yerleşir, sonra ötekilerin bekleyeceği masa bulunur.
 * Böylece bekleyecek büyük grup, küçük grubun oturabileceği boş masayı tutmaz. Oturan masanın ne zaman kalkacağı
 * şubenin son haftalardaki oturma sürelerinden okunur: bu kadar oturmuş masalar genellikle daha ne kadar oturmuş.
 */
import { type PlanTable, suggestTables } from './holds';
import { MINUTE } from './time';

/** Oturma süresi bu kadar kapanmış adisyonla bilinir. */
export const MIN_STAYS = 20;
/** Masa bu kadar zamandır oturanların çoğundan uzun oturduysa kalan süre kestirilmez. */
const MIN_LONGER = 5;
/** Temizlenecek masa bu kadar dakikada hazır sayılır. */
export const CLEANING = 5;
/** Kapıda en çok sorulan gruplar. */
export const WALK_INS = [2, 4, 6];

const middle = (sorted: number[]) => sorted[Math.floor((sorted.length - 1) / 2)];

/** Masaların oturma süresinin ortancası (dakika). */
export const usualStay = (stays: number[]): number | null => (stays.length >= MIN_STAYS ? middle([...stays].sort((a, b) => a - b)) : null);

/** `elapsed` dakikadır oturan masanın kalan süresi; bu kadar uzun oturan az görüldüyse `null`. */
export function remainingStay(stays: number[], elapsed: number): number | null {
  if (stays.length < MIN_STAYS) return null;
  const longer = stays.filter((x) => x > elapsed).sort((a, b) => a - b);
  return longer.length >= MIN_LONGER ? middle(longer) - elapsed : null;
}

export interface SeatedTable extends PlanTable {
  /** Masaya oturulduğu an; boş masada `null`. */
  since: Date | null;
  /** Ödenmiş, "temizlenecek" masa. */
  dirty: boolean;
  /** Masaya verilmiş rezervasyonların aralıkları. */
  booked: { from: Date; to: Date }[];
}
export interface WaitingFit {
  /** Şimdi oturabileceği masalar; yoksa boş. */
  tableIds: string[];
  /** Yaklaşık bekleme, 5 dakikaya yuvarlanmış; kestirilemiyorsa `null`. */
  minutes: number | null;
}

/** `stay`: masa verilirken ayrılacak süre; o aralıkta rezervasyonu olan masa önerilmez. */
export function waitingPlan(tables: SeatedTable[], stays: number[], stay: number, waiting: { id: string; partySize: number }[], now: Date) {
  const opensIn = (t: SeatedTable) => (t.since ? remainingStay(stays, Math.max(0, (now.getTime() - t.since.getTime()) / MINUTE)) : t.dirty ? CLEANING : 0);
  const clear = (t: SeatedTable, after: number) => {
    const from = now.getTime() + after * MINUTE, to = from + stay * MINUTE;
    return !t.booked.some((b) => b.from.getTime() < to && b.to.getTime() > from);
  };
  const at = (t: SeatedTable, after: number | null) => (after !== null && clear(t, after) ? [{ t, after }] : []);
  let left = tables.flatMap((t) => at(t, opensIn(t))).sort((a, b) => a.after - b.after);
  const place = (partySize: number): { fit: WaitingFit; used: string[] } => {
    for (const after of new Set(left.map((x) => x.after))) {
      const ids = suggestTables(left.filter((x) => x.after <= after).map((x) => x.t), partySize);
      if (ids.length) return { fit: after ? { tableIds: [], minutes: Math.ceil(after / 5) * 5 } : { tableIds: ids, minutes: 0 }, used: ids };
    }
    return { fit: { tableIds: [], minutes: null }, used: [] };
  };
  const fits = new Map<string, WaitingFit>();
  const usual = usualStay(stays);
  for (const w of waiting) {
    const ids = suggestTables(left.filter((x) => !x.after).map((x) => x.t), w.partySize);
    if (!ids.length) continue;
    fits.set(w.id, { tableIds: ids, minutes: 0 });
    // Şimdi oturanın masası olağan oturma süresi sonunda yeniden boşalır.
    left = left.flatMap((x) => (ids.includes(x.t.id) ? at(x.t, usual) : [x])).sort((a, b) => a.after - b.after);
  }
  // Kapıdan gelen, bekleyenlerin hesabına giren boş masaya şimdi oturabilir; bekleyecekse o masa bir daha sayılmaz.
  const free = left.filter((x) => !x.after).map((x) => x.t);
  for (const w of waiting) {
    if (fits.has(w.id)) continue;
    const { fit, used } = place(w.partySize);
    fits.set(w.id, fit);
    left = left.filter((x) => !used.includes(x.t.id));
  }
  return { fits, walkIns: WALK_INS.map((partySize) => ({ partySize, minutes: suggestTables(free, partySize).length ? 0 : place(partySize).fit.minutes })) };
}
