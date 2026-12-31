/** İzin onaylanırsa kadroda ne değişir (saf hesap). */
import { createHash } from 'node:crypto';

import { addDays, isoWeekday } from './availability';
import { headcountIn, ruleWindow, StaffingRuleLike } from './planning-rules';
import { dayStartIn } from '../reports/period';
import { localClock } from '../common/clock';
import type { ShiftIssue } from './shift-issues';
import { clockText } from './leave-terms';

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

/** Saatlik izinde vardiyanın izne düşmeyen parçaları; kişi o saatlerde çalışır. */
export function outsideLeave<S extends PlannedShift>(s: S, leave: { from: Date; to: Date }): S[] {
  return [
    ...(s.startsAt < leave.from ? [{ ...s, endsAt: leave.from < s.endsAt ? leave.from : s.endsAt }] : []),
    ...(s.endsAt > leave.to ? [{ ...s, startsAt: leave.to > s.startsAt ? leave.to : s.startsAt }] : []),
  ];
}

/**
 * Plan `before` yerine `after` olursa en az kişi kuralının altına inen saatler.
 * Kural saat saat ölçülür: önceden de aynı sayıda eksik olan saat yazılmaz,
 * yeni eksilen saat kuralın başka saati zaten eksik olsa da yazılır. Değişmeyen
 * vardiya iki listede aynı nesnedir. Bitmiş saatler gösterilmez.
 */
export function coverageDrops(input: { rules: StaffingRuleLike[]; before: PlannedShift[]; after: PlannedShift[]; timeZone: string; now: Date }): CoverageDrop[] {
  const same = new Set(input.after);
  const changed = input.before.filter((s) => !same.has(s));
  if (!changed.length) return [];
  const dayOf = (at: number) => localClock(new Date(at), input.timeZone).day;
  // Gece vardiyası ertesi güne, gece kuralı bir önceki günden taşar.
  const last = dayOf(Math.max(...changed.map((s) => s.endsAt.getTime())));
  const cuts = [...input.before, ...input.after].flatMap((s) => [s.startsAt.getTime(), s.endsAt.getTime()]);
  const out: CoverageDrop[] = [];
  for (let day = addDays(dayOf(Math.min(...changed.map((s) => s.startsAt.getTime()))), -1); day <= last; day = addDays(day, 1)) {
    const dayStart = dayStartIn(new Date(`${day}T00:00:00.000Z`), input.timeZone);
    for (const rule of input.rules) {
      if (rule.minPeople <= 0) continue;
      const w = ruleWindow(rule, day, isoWeekday(day), dayStart);
      if (!w || w.to <= input.now) continue;
      const [from, to] = [Math.max(w.from.getTime(), input.now.getTime()), w.to.getTime()];
      const points = [...new Set([from, to, ...cuts.filter((c) => c > from && c < to)])].sort((a, b) => a - b);
      // Yan yana eksik saatler tek satır olur; en az kalan sayı yazılır.
      const short: { from: number; to: number; before: number; after: number }[] = [];
      for (let i = 0; i < points.length - 1; i += 1) {
        const [a, b] = [new Date(points[i]), new Date(points[i + 1])];
        const before = headcountIn(input.before, a, b).min;
        const after = headcountIn(input.after, a, b).min;
        if (after >= rule.minPeople || after >= before) continue;
        const last = short[short.length - 1];
        if (last?.to !== points[i]) short.push({ from: points[i], to: points[i + 1], before, after });
        else Object.assign(last, { to: points[i + 1] }, after < last.after ? { before, after } : {});
      }
      for (const x of short) {
        const start = localClock(new Date(x.from), input.timeZone);
        out.push({ day: start.day, start: clockText(start.minute), end: clockText(localClock(new Date(x.to), input.timeZone).minute), required: rule.minPeople, before: x.before, after: x.after });
      }
    }
  }
  return out;
}

/**
 * Yöneticinin gördüğü uyarıların özeti. Onayla geri gelir; kaydederken bulunan
 * uyarılar bununla aynı değilse yeniden sorulur. Uyarı yoksa null.
 */
export function warningKey(cover: { shiftId: string; membershipId: string; issues: ShiftIssue[] }[]): string | null {
  const seen = cover.flatMap((c) =>
    c.issues.filter((i) => i.severity === 'WARN').map((i) => [c.shiftId, c.membershipId, i.kind, i.plannedMinutes, i.restMinutes, i.consecutiveDays, i.people, i.staffingRuleId, i.shift?.id].join('|')),
  );
  return seen.length ? createHash('sha256').update(seen.sort().join('\n')).digest('hex').slice(0, 24) : null;
}
