/** Rapor tarih aralığı: günler verilen saat diliminde, başlangıç ve bitiş dahil. */
import { BadRequestException } from '@nestjs/common';

import { parseDay } from '../workforce/dates';
import { tmsg } from '../i18n/msg';

const DAY = 86_400_000;
export const MAX_REPORT_DAYS = 366;

/** Saat diliminin verilen andaki UTC farkı (dakika). */
export function tzOffsetMinutes(instant: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(instant);
  const get = (t: string) => Number(parts.find((p) => p.type === t)!.value);
  const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
  return Math.round((asUtc - Math.floor(instant.getTime() / 1000) * 1000) / 60_000);
}

/** "YYYY-MM-DD" gününün verilen saat dilimindeki başlangıç anı. */
export function dayStartIn(day: Date, timeZone: string): Date {
  // İlk tahmin: o günün UTC gece yarısı; farkı düzelt, yaz saati geçişi için bir kez daha.
  let t = day.getTime() - tzOffsetMinutes(day, timeZone) * 60_000;
  t = day.getTime() - tzOffsetMinutes(new Date(t), timeZone) * 60_000;
  return new Date(t);
}

export function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export interface ReportPeriod {
  fromDay: string;
  toDay: string;
  timeZone: string;
  /** Aralığın başlangıç anı (dahil). */
  start: Date;
  /** Aralığın bitiş anı (hariç): bitiş gününün ertesi günün başlangıcı. */
  end: Date;
  /** Gün olarak (UTC gece yarısı) başlangıç ve bitiş: izin tarihleriyle karşılaştırmak için. */
  firstDay: Date;
  lastDay: Date;
}

export function reportPeriod(from: string | undefined, to: string | undefined, timeZone = 'Europe/Istanbul', now = new Date(), maxDays = MAX_REPORT_DAYS): ReportPeriod {
  if (!isValidTimeZone(timeZone)) throw new BadRequestException('Saat dilimi geçersiz.');
  const todayStr = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  const today = parseDay(todayStr)!;
  const lastDay = to ? parseDay(to) : today;
  const firstDay = from ? parseDay(from) : lastDay ? new Date(lastDay.getTime() - 29 * DAY) : null;
  if (!firstDay || !lastDay) throw new BadRequestException('Tarih geçersiz (YYYY-AA-GG).');
  if (lastDay < firstDay) throw new BadRequestException('Bitiş günü başlangıçtan önce olamaz.');
  if ((lastDay.getTime() - firstDay.getTime()) / DAY + 1 > maxDays) {
    throw new BadRequestException(tmsg('Rapor aralığı en fazla {max} gün olabilir.', { max: maxDays }));
  }
  return {
    fromDay: firstDay.toISOString().slice(0, 10),
    toDay: lastDay.toISOString().slice(0, 10),
    timeZone,
    start: dayStartIn(firstDay, timeZone),
    end: dayStartIn(new Date(lastDay.getTime() + DAY), timeZone),
    firstDay,
    lastDay,
  };
}

/** İki gün aralığının kesişimindeki gün sayısı (başlangıç ve bitiş dahil). */
export function overlapDays(aStart: Date, aEnd: Date, bStart: Date, bEnd: Date): number {
  const s = Math.max(aStart.getTime(), bStart.getTime());
  const e = Math.min(aEnd.getTime(), bEnd.getTime());
  return e < s ? 0 : Math.round((e - s) / DAY) + 1;
}
