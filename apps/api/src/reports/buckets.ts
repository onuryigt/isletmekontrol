/**
 * Raporları haftalara, aylara ya da yıllara bölme (saf mantık). Hafta pazartesi
 * başlar. Rapor aralığının kenarındaki dönemler aralığa göre kırpılır:
 * dönemin `from`/`to` günleri raporun içinde kalan kısmıdır.
 */
import { formatDayRange, locale } from '../notifications/format';
import { currentLanguage } from '../i18n/language';

export type BucketSize = 'day' | 'week' | 'month' | 'year';

export interface Bucket {
  /** Hafta: pazartesinin tarihi; ay: "YYYY-MM"; yıl: "YYYY". */
  key: string;
  label: string;
  from: string;
  to: string;
}

const DAY = 86_400_000;
const iso = (d: Date) => d.toISOString().slice(0, 10);

/** Pazartesi başlangıçlı haftanın ilk günü. */
export function weekStart(day: Date): Date {
  const dow = (day.getUTCDay() + 6) % 7;
  return new Date(day.getTime() - dow * DAY);
}

export function bucketKey(day: string, size: BucketSize): string {
  if (size === 'day') return day;
  if (size === 'month') return day.slice(0, 7);
  if (size === 'year') return day.slice(0, 4);
  return iso(weekStart(new Date(`${day}T00:00:00.000Z`)));
}

/** firstDay..lastDay (UTC gece yarıları) aralığını dönemlere böler. */
export function buckets(firstDay: Date, lastDay: Date, size: BucketSize): Bucket[] {
  const lang = currentLanguage();
  const out: Bucket[] = [];
  let cur = firstDay;
  while (cur.getTime() <= lastDay.getTime()) {
    let end: Date;
    if (size === 'day') end = cur;
    else if (size === 'week') end = new Date(weekStart(cur).getTime() + 6 * DAY);
    else if (size === 'year') end = new Date(Date.UTC(cur.getUTCFullYear(), 11, 31));
    else end = new Date(Date.UTC(cur.getUTCFullYear(), cur.getUTCMonth() + 1, 0));
    if (end.getTime() > lastDay.getTime()) end = lastDay;
    const key = bucketKey(iso(cur), size);
    const label =
      size === 'month'
        ? new Intl.DateTimeFormat(locale(lang), { timeZone: 'UTC', month: 'long', year: 'numeric' }).format(cur)
        : size === 'year'
          ? key
          : formatDayRange(cur, end, lang);
    out.push({ key, label, from: iso(cur), to: iso(end) });
    cur = new Date(end.getTime() + DAY);
  }
  return out;
}

/** Seçim yapılmadığında varsayılan aralık: son 8 hafta ya da içinde bulunulan ay dahil son 3 ay. */
export function defaultRange(today: Date, size: BucketSize): { from: string; to: string } {
  if (size === 'day') return { from: iso(new Date(today.getTime() - 29 * DAY)), to: iso(today) };
  if (size === 'week') return { from: iso(new Date(weekStart(today).getTime() - 7 * 7 * DAY)), to: iso(today) };
  return { from: iso(new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - 2, 1))), to: iso(today) };
}
