/** Değişiklik iste: yeni saatlerin ya da takasın vardiya süresine etkisi. */
import { hoursText, shiftMinutes } from './myShiftInsights';
import { t, signMark } from '../../i18n';

type Range = { startsAt: string; endsAt: string };

/** "+1 sa", "−2 sa", "aynı süre". */
export function diffText(minutes: number): string {
  if (minutes === 0) return t('aynı süre');
  return `${signMark(minutes > 0 ? '+' : '−')}${hoursText(Math.abs(minutes))}`;
}

/** Saat değişikliğinin sonucu: "Vardiyanız 6 sa olur (şimdi 8 sa, 2 sa kısalır)." */
export function changeEffect(current: Range, next: Range): string {
  const now = shiftMinutes(current);
  const then = shiftMinutes(next);
  const d = then - now;
  const tail = d === 0 ? t('süre aynı kalır') : `${hoursText(Math.abs(d))} ${d > 0 ? 'uzar' : t('kısalır')}`;
  return t('Vardiyanız {hoursText} olur (şimdi {hoursText2}, {tail}).', { hoursText: hoursText(then), hoursText2: hoursText(now), tail });
}

/** Takas seçeneğinin yanında: "8 sa, +1 sa". */
export function swapNote(mine: Range, theirs: Range): string {
  return `${hoursText(shiftMinutes(theirs))}, ${diffText(shiftMinutes(theirs) - shiftMinutes(mine))}`;
}
