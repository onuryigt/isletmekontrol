import { dayIn } from './dates';

type Workplace = { id: string; timezone: string };
type Plan = { branchId: string; startsAt: Date; endsAt: Date };

/** No default by list order. A night shift stays current past midnight.
 * Two different remaining workplaces on the same day require a choice. */
export function attendanceBranch(branches: Workplace[], shifts: Plan[], now: Date): string | null {
  if (branches.length <= 1) return branches[0]?.id ?? null;
  const zones = new Map(branches.map(b => [b.id, b.timezone]));
  const active = new Set<string>();
  const today = new Set<string>();
  for (const s of shifts) {
    const zone = zones.get(s.branchId);
    if (!zone || s.endsAt <= now) continue;
    if (s.startsAt <= now) active.add(s.branchId);
    else if (dayIn(s.startsAt, zone) === dayIn(now, zone)) today.add(s.branchId);
  }
  const choices = active.size ? active : today;
  return choices.size === 1 ? [...choices][0] : null;
}
