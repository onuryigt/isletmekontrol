/** Müsaitliğim: haftanın tek cümlelik özeti, gün başına uygun saat, tek seferlik kayda kalan gün. */
import type { AvailabilityKind } from '../../api/types';
import { clockMinutes, endForApi, isWholeDay, WEEKDAY_LONG, WEEKDAYS } from '../../lib/availability';
import { hoursText } from './myShiftInsights';
import { t } from '../../i18n';

/** Düzenleyicideki bir aralık: bitiş "00:00" gece yarısı. */
export interface RangeLike {
  start: string;
  end: string;
  kind: AvailabilityKind;
}

const minutes = (r: RangeLike) => {
  const a = clockMinutes(r.start);
  const b = clockMinutes(endForApi(r.end), true);
  return a === null || b === null || b <= a ? 0 : b - a;
};

export type DayState = { kind: 'empty' } | { kind: 'off' } | { kind: 'hours'; available: number; unavailable: number };

export function dayState(rows: RangeLike[]): DayState {
  if (rows.length === 0) return { kind: 'empty' };
  if (rows.length === 1 && rows[0].kind === 'UNAVAILABLE' && isWholeDay({ start: rows[0].start, end: endForApi(rows[0].end) })) return { kind: 'off' };
  const sum = (k: AvailabilityKind) => rows.filter((r) => r.kind === k).reduce((a, r) => a + minutes(r), 0);
  return { kind: 'hours', available: sum('AVAILABLE'), unavailable: sum('UNAVAILABLE') };
}

/** Gün kartının başlığı yanında: "8 sa uygun", "Tüm gün uygun değil", "6 sa uygun değil". */
export function dayLabel(s: DayState): string | null {
  if (s.kind === 'empty') return null;
  if (s.kind === 'off') return t('Tüm gün uygun değil');
  if (s.available) return t('{sure} uygun', { sure: hoursText(s.available) });
  return s.unavailable ? t('{hoursText} uygun değil', { hoursText: hoursText(s.unavailable) }) : null;
}

/** "5 gün için bilgi verdiniz: toplam 40 sa uygun, 1 gün tamamen uygun değil. Boş günler: Cumartesi, Pazar." */
export function weekText(week: Record<number, RangeLike[]>): string {
  const states = WEEKDAYS.map((d) => ({ d, s: dayState(week[d] ?? []) }));
  const given = states.filter((x) => x.s.kind !== 'empty');
  if (given.length === 0) return t('Henüz hiçbir gün için bilgi vermediniz. Yöneticiniz tüm günlerde uygun olduğunuzu varsayar.');
  const available = states.reduce((a, x) => a + (x.s.kind === 'hours' ? x.s.available : 0), 0);
  const off = states.filter((x) => x.s.kind === 'off').length;
  const parts = [available ? t('toplam {sure} uygun', { sure: hoursText(available) }) : null, off ? t('{off} gün tamamen uygun değil', { off }) : null].filter(Boolean);
  const empty = states.filter((x) => x.s.kind === 'empty').map((x) => WEEKDAY_LONG[x.d]);
  const head = parts.length ? t('{n} gün için bilgi verdiniz: {ozet}.', { n: given.length, ozet: parts.join(', ') }) : t('{n} gün için bilgi verdiniz.', { n: given.length });
  return empty.length ? `${head} ${t('Boş günler: {gunler}.', { gunler: empty.map((d) => t(d)).join(', ') })}` : head;
}

/** Tek seferlik kayda: "bugün", "yarın", "5 gün sonra". */
export function daysAway(date: string, today: string): string {
  const n = Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
  if (n <= 0) return t('bugün');
  if (n === 1) return t('yarın');
  return t('{n} gün sonra', { n });
}
