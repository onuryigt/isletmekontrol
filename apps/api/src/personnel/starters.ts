/**
 * Yeni başlayanlar (saf mantık, docs/sozlesme/yeni-baslayanlar.md).
 *
 * 4857 sayılı Kanun m. 15: deneme süresi sözleşmeye yazılmışsa en çok iki aydır; bu sürede iki taraf da
 * ihbar süresi beklemeden ayrılabilir. m. 53: yıllık izin hakkı bir yıl dolunca doğar.
 */
import { addDays, anniversary, dayDate } from '../workforce/leave-terms';
import { isoDay } from './validators';

/** Deneme süresi bitmeden kaç gün önce listelenir. */
export const PROBATION_DAYS = 14;
/** Bildirim kaç gün kala gider. */
export const PROBATION_NOTICE_DAYS = 7;
export const YEAR_DAYS = 30;
/** İşe giriş tarihi boş kişi, eklendikten sonra bu kadar gün "tarihini girin" diye söylenir. */
export const NO_DATE_DAYS = 60;

/** Deneme süresinin son günü: iki ay sonra aynı günün bir öncesi; o gün ayda yoksa ayın son günü. */
export function probationEnd(hiredOn: string): string {
  const d = dayDate(hiredOn);
  const same = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 2, d.getUTCDate()));
  return same.getUTCDate() === d.getUTCDate() ? addDays(isoDay(same), -1) : isoDay(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 3, 0)));
}

export interface StarterDate {
  kind: 'PROBATION' | 'YEAR';
  /** Deneme süresinin son günü ya da birinci yılın dolduğu gün. */
  day: string;
  daysLeft: number;
}

export function starterDate(hiredOn: string, today: string): StarterDate | null {
  const until = (day: string) => Math.round((dayDate(day).getTime() - dayDate(today).getTime()) / 86_400_000);
  if (hiredOn > today) return null;
  const end = probationEnd(hiredOn);
  const a = until(end);
  if (a >= 0) return a <= PROBATION_DAYS ? { kind: 'PROBATION', day: end, daysLeft: a } : null;
  const year = anniversary(hiredOn, 1);
  const b = until(year);
  return b >= 0 && b <= YEAR_DAYS ? { kind: 'YEAR', day: year, daysLeft: b } : null;
}
