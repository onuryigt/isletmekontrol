/** Gelmeyi bırakan üye: düzenli gelirken kendi sıklığına göre uzun süredir gelmeyen (saf hesap). */

/** Bu kadar ayrı günde gelmeyenin sıklığı bilinmez. */
export const REGULAR_DAYS = 4;
/** Her gün gelen de iki hafta dolmadan listeye girmez: izne çıkmış olabilir. */
const MIN_AWAY = 14;
const TIMES = 3;
/** Aralık verilmezse bakılan süre: ayda bir gelenin sıklığı da görülür. */
export const LOST_RANGE_DAYS = 180;

const between = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);

export interface LostVisit {
  /** Genelde kaç günde bir geldiği (aralıkların ortancası). */
  usual: number;
  /** Son gelişinden beri geçen gün. */
  away: number;
  /** Düzenli geldiği sürenin günü; aylık harcama buna bölünür. */
  span: number;
}

/** `days`: geldiği ayrı günler, sıralı. `lastAnywhere`: bütün şubelerdeki son gelişi. */
export function lostVisit(days: string[], lastAnywhere: string | null, today: string): LostVisit | null {
  if (days.length < REGULAR_DAYS) return null;
  const gaps = days.slice(1).map((d, i) => between(days[i], d)).sort((a, b) => a - b);
  const usual = gaps[Math.floor(gaps.length / 2)];
  const own = days[days.length - 1];
  const away = between(lastAnywhere && lastAnywhere > own ? lastAnywhere : own, today);
  return away > Math.max(MIN_AWAY, TIMES * usual) ? { usual, away, span: between(days[0], own) + usual } : null;
}
