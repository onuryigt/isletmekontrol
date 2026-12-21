/** Personelin kendi vardiyaları: sıradaki vardiya, hafta hafta saat. */
import type { Shift } from '../../api/types';
import { addDays, startOfWeek } from '../../lib/format';
import { numberFormat, t as translate } from '../../i18n';

type ShiftLike = Pick<Shift, 'membershipId' | 'startsAt' | 'endsAt' | 'branchName'>;

export const shiftMinutes = (s: Pick<Shift, 'startsAt' | 'endsAt'>) => Math.max(0, Math.round((new Date(s.endsAt).getTime() - new Date(s.startsAt).getTime()) / 60_000));

/** "8 sa", "7,5 sa". */
export function hoursText(minutes: number): string {
  const h = Math.round((minutes / 60) * 10) / 10;
  return translate('{n} sa', { n: numberFormat({ maximumFractionDigits: 1, useGrouping: false }).format(h) });
}

/** "45 dk", "3 sa 20 dk", "2 gün 4 sa". */
export function untilText(minutes: number): string {
  if (minutes < 60) return translate('{n} dk', { n: Math.max(1, minutes) });
  if (minutes < 24 * 60) {
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    return m ? translate('{h} sa {m} dk', { h, m }) : translate('{h} sa', { h });
  }
  const d = Math.floor(minutes / 1440);
  const h = Math.floor((minutes % 1440) / 60);
  return h ? translate('{d} gün {h} sa', { d, h }) : translate('{d} gün', { d });
}

export type NextShift = { shift: ShiftLike; state: 'now'; minutesLeft: number } | { shift: ShiftLike; state: 'next'; minutesUntil: number };

/** Kişinin şu an süren ya da sıradaki vardiyası. */
export function nextShift(shifts: ShiftLike[], me: string | undefined, now = new Date()): NextShift | null {
  const t = now.getTime();
  const mine = shifts.filter((s) => !me || s.membershipId === me).sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  const current = mine.find((s) => new Date(s.startsAt).getTime() <= t && new Date(s.endsAt).getTime() > t);
  if (current) return { shift: current, state: 'now', minutesLeft: Math.round((new Date(current.endsAt).getTime() - t) / 60_000) };
  const upcoming = mine.find((s) => new Date(s.startsAt).getTime() > t);
  return upcoming ? { shift: upcoming, state: 'next', minutesUntil: Math.round((new Date(upcoming.startsAt).getTime() - t) / 60_000) } : null;
}

export interface WeekTotal {
  label: string;
  minutes: number;
  days: number;
}

/** Bu hafta ve gelecek hafta: toplam süre ve çalışılan gün sayısı (vardiyanın başladığı güne göre). */
export function weekTotals(shifts: ShiftLike[], me: string | undefined, now = new Date()): WeekTotal[] {
  const thisWeek = startOfWeek(now);
  const weeks = [
    { label: translate('Bu hafta'), from: thisWeek, to: addDays(thisWeek, 7) },
    { label: translate('Gelecek hafta'), from: addDays(thisWeek, 7), to: addDays(thisWeek, 14) },
  ];
  return weeks.map((w) => {
    const list = shifts.filter((s) => (!me || s.membershipId === me) && new Date(s.startsAt) >= w.from && new Date(s.startsAt) < w.to);
    return {
      label: w.label,
      minutes: list.reduce((a, s) => a + shiftMinutes(s), 0),
      days: new Set(list.map((s) => new Date(s.startsAt).toDateString())).size,
    };
  });
}
