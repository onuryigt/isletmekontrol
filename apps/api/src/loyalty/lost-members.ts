/** Gelmeyi bırakan üye: düzenli gelirken kendi sıklığına göre uzun süredir gelmeyen (saf hesap). */

/** Bu kadar ayrı günde gelmeyenin sıklığı bilinmez. */
export const REGULAR_DAYS = 4;
/** Her gün gelen de iki hafta dolmadan listeye girmez: izne çıkmış olabilir. */
const MIN_AWAY = 14;
const TIMES = 3;
/** İlk ve son gelişinin arası bundan kısaysa düzenli değildir: tatilde birkaç gün üst üste gelmiştir. */
const MIN_REGULAR = 21;
/** Aylık harcama en az bir aya bölünür; kısa süre toplamdan büyük tutar çıkarmaz. */
const MONTH = 30;
/** Aralık verilmezse bakılan süre: ayda bir gelen üç ay gelmediğinde önceki dört gelişi de görülür. */
export const LOST_RANGE_DAYS = 365;

const between = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);

export interface LostVisit {
  /** Genelde kaç günde bir geldiği (aralıkların ortancası). */
  usual: number;
  /** Bakılan şubelerdeki son gelişinden beri geçen gün. */
  away: number;
  /** Düzenli geldiği sürenin günü; aylık harcama buna bölünür. */
  span: number;
}

/** `days`: bakılan şubelere geldiği ayrı günler, sıralı. `lastAnywhere`: bütün şubelerdeki son gelişi; yalnız üyenin listeye girip girmediğine bakar. */
export function lostVisit(days: string[], lastAnywhere: string | null, today: string): LostVisit | null {
  if (days.length < REGULAR_DAYS) return null;
  const gaps = days.slice(1).map((d, i) => between(days[i], d)).sort((a, b) => a - b);
  const usual = gaps[Math.floor(gaps.length / 2)];
  const own = days[days.length - 1];
  const regular = between(days[0], own);
  if (regular < MIN_REGULAR) return null;
  const latest = lastAnywhere && lastAnywhere > own ? lastAnywhere : own;
  return between(latest, today) > Math.max(MIN_AWAY, TIMES * usual) ? { usual, away: between(own, today), span: Math.max(MONTH, regular + usual) } : null;
}
