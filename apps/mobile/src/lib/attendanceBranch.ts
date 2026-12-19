import type { AttendanceMe, WorkBranch } from '../api/types';
import { dayKey } from './format';

function sameDay(now: Date, start: Date, timezone: string | undefined) {
  if (!timezone) return dayKey(now) === dayKey(start);
  try {
    const day = new Intl.DateTimeFormat('en-CA', { year:'numeric', month:'2-digit', day:'2-digit', timeZone:timezone });
    return day.format(now) === day.format(start);
  } catch {
    // Do not guess the day from the device when the configured zone is invalid.
    return false;
  }
}

/** Always resolve against current work permissions. A null server hint is
 * deliberate ambiguity; only older responses lack the property altogether. */
export function attendanceBranch(data: AttendanceMe, manualId: string, now: Date): WorkBranch | undefined {
  const { open, branches, upcomingShifts, suggestedBranchId } = data;
  const byId = (id: string | null) => branches.find(b => b.id === id);
  if (open) return byId(open.branchId);
  if (branches.length <= 1) return branches[0];
  if (manualId) return byId(manualId);
  if (suggestedBranchId !== undefined) return byId(suggestedBranchId);

  const active = new Set<string>();
  const later = new Set<string>();
  for (const shift of upcomingShifts) {
    const branch = byId(shift.branchId);
    if (!branch) continue;
    const start = new Date(shift.startsAt);
    const end = new Date(shift.endsAt);
    if (!(end > now && start < end)) continue;
    if (start <= now) active.add(branch.id);
    else if (sameDay(now, start, branch.timezone)) later.add(branch.id);
  }
  const candidates = active.size ? active : later;
  return candidates.size === 1 ? byId([...candidates][0]) : undefined;
}
