/** Personelin kendi izinleri: bu yılki kullanım, bekleyenler, seçilen aralığın gün sayısı ve çakışma. */
import type { Leave, LeaveType } from '../../api/types';

type LeaveLike = Pick<Leave, 'id' | 'type' | 'startDate' | 'endDate' | 'days' | 'status'> & Partial<Pick<Leave, 'startTime' | 'endTime'>>;

/** Başlangıç ve bitiş dahil takvim günü (sunucuyla aynı hesap). */
export function rangeDays(start: string, end: string): number {
  if (!start || !end || end < start) return 0;
  const a = Date.UTC(+start.slice(0, 4), +start.slice(5, 7) - 1, +start.slice(8, 10));
  const b = Date.UTC(+end.slice(0, 4), +end.slice(5, 7) - 1, +end.slice(8, 10));
  return Math.round((b - a) / 86_400_000) + 1;
}

export interface MyLeaveSummary {
  usedByType: { type: LeaveType; days: number }[];
  usedDays: number;
  pendingCount: number;
  pendingDays: number;
  next: { leave: LeaveLike; daysUntil: number } | null;
}

/** Bu yıl onaylanan günler (türlere göre), bekleyen talepler ve sıradaki onaylı izin. */
export function myLeaveSummary(leaves: LeaveLike[], today: string): MyLeaveSummary {
  const year = today.slice(0, 4);
  const approved = leaves.filter((l) => l.status === 'APPROVED' && l.startDate.slice(0, 4) === year);
  const byType = new Map<LeaveType, number>();
  for (const l of approved) byType.set(l.type, (byType.get(l.type) ?? 0) + l.days);
  const pending = leaves.filter((l) => l.status === 'PENDING');
  const upcoming = leaves.filter((l) => l.status === 'APPROVED' && l.endDate >= today).sort((a, b) => a.startDate.localeCompare(b.startDate))[0];
  return {
    usedByType: [...byType.entries()].map(([type, days]) => ({ type, days })).sort((a, b) => b.days - a.days),
    usedDays: approved.reduce((a, l) => a + l.days, 0),
    pendingCount: pending.length,
    pendingDays: pending.reduce((a, l) => a + l.days, 0),
    next: upcoming ? { leave: upcoming, daysUntil: Math.max(0, rangeDays(today, upcoming.startDate) - 1) } : null,
  };
}

/** Seçilen aralıkla çakışan, onaylı ya da bekleyen kendi izinleri. */
export function overlapping(leaves: LeaveLike[], start: string, end: string): LeaveLike[] {
  if (!start || !end || end < start) return [];
  return leaves.filter((l) => (l.status === 'APPROVED' || l.status === 'PENDING') && l.startDate <= end && l.endDate >= start);
}
