/** Misafire önerilen rezervasyon saatleri (saf mantık). Dakikalar şubenin takvim günündendir: 00:30, ertesi günün 30. dakikasıdır. */
import { MINUTES_PER_DAY } from '../../common/clock';

export interface OpenHours {
  closed: boolean;
  openMinute: number;
  closeMinute: number;
}

/** Kapanış açılıştan küçük ya da eşitse şube gece yarısını geçer. */
function span(d: OpenHours, last: number): { from: number; to: number } | null {
  if (d.closed) return null;
  // Hiç kapanmayan şubede "kapanıştan önce" yoktur.
  if (d.openMinute === d.closeMinute) return { from: d.openMinute, to: d.openMinute + MINUTES_PER_DAY - 1 };
  const close = d.closeMinute + (d.closeMinute < d.openMinute ? MINUTES_PER_DAY : 0);
  return { from: d.openMinute, to: Math.min(close - last, close - 1) };
}

/** `today` ile önceki günün gece yarısından sonraya sarkan saatlerinden, `step` katı olan oturma saatleri. */
export function slotMinutes(today: OpenHours, yesterday: OpenHours, step: number, last: number): number[] {
  const a = span(today, last), b = span(yesterday, last);
  const out: number[] = [];
  for (let m = 0; m < MINUTES_PER_DAY; m += step) {
    if ((a && m >= a.from && m <= a.to) || (b && m + MINUTES_PER_DAY >= b.from && m + MINUTES_PER_DAY <= b.to)) out.push(m);
  }
  return out;
}
