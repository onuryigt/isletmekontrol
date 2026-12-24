/**
 * Sabit haftalık mesai: saf mantık. Bir satır haftanın bir gününü ve saatini
 * söyler; her hafta için en çok bir kez vardiya ve/veya görev üretir.
 */
import type { FixedShift } from '@prisma/client';

import { addDays, localParts } from './availability';
import { expandTemplate, mondayOf, slotMinutes, TemplateSlot } from './shift-template';

/** Bu hafta ve sonraki hafta oluşturulur; plan en az bir hafta önceden görünür. */
export const FIXED_SHIFT_WEEKS = 2;

/** Nedeni kalkınca (izin iptali, haftalık izin gününün taşınması) yeniden denenen atlamalar. */
const RETRYABLE = ['LEAVE', 'OFF_DAY'];

const WEEK_MINUTES = 7 * 1440;
const dayText = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

export type FixedShiftTimes = Pick<FixedShift, 'weekday' | 'startMinute' | 'endMinute' | 'startsOn' | 'endsOn'>;

const asSlot = (r: FixedShiftTimes): TemplateSlot => ({ weekday: r.weekday, startMinute: r.startMinute, endMinute: r.endMinute, headcount: 1, label: null, membershipId: null });

/** Satırın bir haftadaki günü ve saatleri; satır o gün geçerli değilse null. */
export function occurrenceIn(rule: FixedShiftTimes, weekStart: string, timeZone: string): { day: string; startsAt: Date; endsAt: Date } | null {
  const { day, startsAt, endsAt } = expandTemplate([asSlot(rule)], weekStart, timeZone)[0];
  const endsOn = dayText(rule.endsOn);
  if (day < dayText(rule.startsOn)! || (endsOn && day > endsOn)) return null;
  return { day, startsAt, endsAt };
}

/** Oluşturulan haftaların pazartesileri. */
export function generatedWeeks(now: Date, timeZone: string): string[] {
  const monday = mondayOf(localParts(now, timeZone).day);
  return Array.from({ length: FIXED_SHIFT_WEEKS }, (_, i) => addDays(monday, 7 * i));
}

export interface WeekResult {
  id: string;
  fixedShiftId: string;
  weekStart: Date;
  outcome: string;
  reasons: string[];
}

export interface DueOccurrence<R> {
  rule: R;
  weekStart: string;
  day: string;
  startsAt: Date;
  endsAt: Date;
  /** Daha önce izin nedeniyle atlanmış sonuç; yeniden denenir. */
  previous: WeekResult | null;
}

/**
 * Oluşturulması gereken haftalar, saate göre sıralı. Sonucu yazılmış hafta
 * (vardiyası sonradan silinmiş ya da değiştirilmiş olsa da) yeniden gelmez;
 * saati geçmiş gün oluşturulmaz.
 */
export function dueOccurrences<R extends FixedShiftTimes & { id: string }>(
  rules: R[],
  results: WeekResult[],
  now: Date,
  timeZoneOf: (rule: R) => string,
): DueOccurrence<R>[] {
  const known = new Map(results.map((r) => [`${r.fixedShiftId}|${dayText(r.weekStart)}`, r]));
  const out: DueOccurrence<R>[] = [];
  for (const rule of rules) {
    const tz = timeZoneOf(rule);
    for (const weekStart of generatedWeeks(now, tz)) {
      const previous = known.get(`${rule.id}|${weekStart}`) ?? null;
      if (previous && !(previous.outcome === 'SKIPPED' && previous.reasons.some((x) => RETRYABLE.includes(x)))) continue;
      const o = occurrenceIn(rule, weekStart, tz);
      if (o && o.startsAt > now) out.push({ rule, weekStart, ...o, previous });
    }
  }
  return out.sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
}

/** İki satırın geçerli olduğu günler kesişiyor mu? */
function periodsMeet(a: FixedShiftTimes, b: FixedShiftTimes): boolean {
  return (!b.endsOn || a.startsOn <= b.endsOn) && (!a.endsOn || b.startsOn <= a.endsOn);
}

/** Aynı kişinin iki satırı haftanın aynı saatlerine düşüyor mu (pazar gecesinden pazartesiye taşan dahil)? */
export function fixedShiftsOverlap(a: FixedShiftTimes, b: FixedShiftTimes): boolean {
  if (!periodsMeet(a, b)) return false;
  const start = (r: FixedShiftTimes) => (r.weekday - 1) * 1440 + r.startMinute;
  const gap = (from: number, to: number) => (((to - from) % WEEK_MINUTES) + WEEK_MINUTES) % WEEK_MINUTES;
  return gap(start(a), start(b)) < slotMinutes(a) || gap(start(b), start(a)) < slotMinutes(b);
}

/** Aynı gün ve saatte, geçerlilikleri kesişen satır mı (yalnız görev açan satırların tekrarı için)? */
export const sameHours = (a: FixedShiftTimes, b: FixedShiftTimes) =>
  a.weekday === b.weekday && a.startMinute === b.startMinute && a.endMinute === b.endMinute && periodsMeet(a, b);
