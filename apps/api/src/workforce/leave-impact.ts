/** İzin onaylanırsa kadroda ne değişir (saf hesap). */
import { addDays, isoWeekday } from './availability';
import { clockOf, headcountIn, ruleWindow, StaffingRuleLike } from './planning-rules';
import { dayStartIn } from '../reports/period';

export interface PlannedShift {
  id: string;
  membershipId: string;
  startsAt: Date;
  endsAt: Date;
}

export interface CoverageDrop {
  day: string;
  start: string;
  end: string;
  required: number;
  before: number;
  after: number;
}

/**
 * İzinle boşalan vardiyalar planda sayılmazsa en az kişi kuralının altında
 * kalan saatler. İzinden önce de aynı sayıda eksik olan yer izne yazılmaz;
 * bitmiş saatler gösterilmez.
 */
export function coverageDrops(input: { rules: StaffingRuleLike[]; shifts: PlannedShift[]; removedIds: string[]; firstDay: string; lastDay: string; timeZone: string; now: Date }): CoverageDrop[] {
  const removed = new Set(input.removedIds);
  if (!removed.size) return [];
  const left = input.shifts.filter((s) => !removed.has(s.id));
  const out: CoverageDrop[] = [];
  // Bir önceki akşam başlayıp izin gününe taşan kural da sayılır.
  for (let day = addDays(input.firstDay, -1); day <= input.lastDay; day = addDays(day, 1)) {
    const dayStart = dayStartIn(new Date(`${day}T00:00:00.000Z`), input.timeZone);
    for (const rule of input.rules) {
      if (rule.minPeople <= 0) continue;
      const w = ruleWindow(rule, day, isoWeekday(day), dayStart);
      if (!w || w.to <= input.now) continue;
      const before = headcountIn(input.shifts, w.from, w.to).min;
      const after = headcountIn(left, w.from, w.to).min;
      if (after < rule.minPeople && after < before) out.push({ day, start: clockOf(rule.startMinute), end: clockOf(rule.endMinute), required: rule.minPeople, before, after });
    }
  }
  return out;
}
