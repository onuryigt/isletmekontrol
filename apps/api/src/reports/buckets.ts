/**
 * Raporları haftalara ya da aylara bölme (saf mantık). Hafta pazartesi
 * başlar. Rapor aralığının kenarındaki dönemler aralığa göre kırpılır:
 * dönemin `from`/`to` günleri raporun içinde kalan kısmıdır.
 */
import { formatDayRange } from '../notifications/format';

export type BucketSize = 'day' | 'week' | 'month';

export interface Bucket {
  /** Hafta: pazartesinin tarihi; ay: "YYYY-MM". */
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
  return iso(weekStart(new Date(`${day}T00:00:00.000Z`)));
}

/** firstDay..lastDay (UTC gece yarıları) aralığını dönemlere böler. */
export function buckets(firstDay: Date, lastDay: Date, size: BucketSize): Bucket[] {
  const out: Bucket[] = [];
  let cur = firstDay;
  while (cur.getTime() <= lastDay.getTime()) {
    let end: Date;
    if (size === 'day') end = cur;
    else if (size === 'week') end = new Date(weekStart(cur).getTime() + 6 * DAY);
    else end = new Date(Date.UTC(cur.getUTCFullYear(), cur.getUTCMonth() + 1, 0));
    if (end.getTime() > lastDay.getTime()) end = lastDay;
    const key = bucketKey(iso(cur), size);
    const label =
      size === 'month'
        ? new Intl.DateTimeFormat('tr-TR', { timeZone: 'UTC', month: 'long', year: 'numeric' }).format(cur)
        : formatDayRange(cur, end);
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
