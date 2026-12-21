/** Tarih yardımcıları (saf mantık). */
import { tmsg } from '../i18n/msg';
import { BadRequestException } from '@nestjs/common';

const DAY_MS = 86_400_000;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** "YYYY-MM-DD" → o günün UTC gece yarısı. Geçersizse null. */
export function parseDay(value: string): Date | null {
  if (!DATE_RE.test(value)) return null;
  const d = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== value) return null;
  return d;
}

/** Bir anın verilen saat dilimindeki günü ("YYYY-MM-DD"). */
export function dayIn(instant: Date, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(instant);
  } catch {
    return instant.toISOString().slice(0, 10);
  }
}

/** Başlangıç ve bitiş dahil gün sayısı. */
export function daysInclusive(start: Date, end: Date): number {
  return Math.round((end.getTime() - start.getTime()) / DAY_MS) + 1;
}

/**
 * Liste sorguları için tarih aralığı. Verilmezse varsayılan kullanılır;
 * çok geniş aralıklar reddedilir.
 */
export function parseRange(
  from: string | undefined,
  to: string | undefined,
  defaults: { from: Date; to: Date },
  maxDays: number,
): { from: Date; to: Date } {
  const f = from ? new Date(from) : defaults.from;
  const t = to ? new Date(to) : defaults.to;
  if (Number.isNaN(f.getTime()) || Number.isNaN(t.getTime())) {
    throw new BadRequestException('Tarih aralığı geçersiz.');
  }
  if (t <= f) throw new BadRequestException('Bitiş, başlangıçtan sonra olmalı.');
  if (t.getTime() - f.getTime() > maxDays * DAY_MS) {
    throw new BadRequestException(tmsg('Tarih aralığı en fazla {gun} gün olabilir.', { gun: maxDays }));
  }
  return { from: f, to: t };
}

export const DAY = DAY_MS;
