/**
 * Haftalık kişisel özet (53. aşama), saf mantık: haftanın sınırları ve
 * özetin sayıları. Hafta pazartesi başlar; günler kişinin çalıştığı şubenin
 * saat diliminde sayılır.
 */
import { t, type Lang } from '../i18n/dictionary';
import { breakMinutes, isLongBreak, recordDurations } from './breaks';
import { type Away, evaluateShift, type ShiftIn } from '../reports/punctuality';

const DAY_MS = 86_400_000;
/** Geç kalma toleransı (dakika): geç kalma raporu ve genel bakışla aynı. */
export const WEEKLY_GRACE_MINUTES = 5;
/** Ekranda seçilebilen geçmiş hafta sayısı (bu hafta dahil). */
export const WEEKLY_HISTORY_WEEKS = 12;

const iso = (d: Date) => d.toISOString().slice(0, 10);

/** "YYYY-MM-DD" gününün haftasının pazartesisi. */
export function mondayOf(day: string): string {
  const d = new Date(`${day}T00:00:00.000Z`);
  const dow = (d.getUTCDay() + 6) % 7;
  return iso(new Date(d.getTime() - dow * DAY_MS));
}

export function addDaysStr(day: string, n: number): string {
  return iso(new Date(new Date(`${day}T00:00:00.000Z`).getTime() + n * DAY_MS));
}

/** Seçilebilen haftalar: en yeniden eskiye pazartesiler. */
export function weekChoices(today: string, count = WEEKLY_HISTORY_WEEKS): string[] {
  const current = mondayOf(today);
  return Array.from({ length: count }, (_, i) => addDaysStr(current, -7 * i));
}

export interface SummaryShift {
  id: string;
  membershipId: string;
  startsAt: Date;
  endsAt: Date;
}

export interface SummaryBreak {
  startedAt: Date;
  endedAt: Date | null;
  paid: boolean;
  limitMinutes: number;
}

export interface SummaryRecord {
  membershipId: string;
  clockInAt: Date;
  clockOutAt: Date | null;
  breaks: SummaryBreak[];
}

export interface SummaryTask {
  dueAt: Date | null;
  status: 'OPEN' | 'DONE';
  completedAt: Date | null;
}

export interface AttendanceFigures {
  workedMinutes: number;
  daysWorked: number;
  records: number;
  missingClockOut: number;
  lateCount: number;
  lateMinutes: number;
  earlyLeaveCount: number;
  absentCount: number;
  onLeaveCount: number;
  onTimeCount: number;
  breakMinutes: number;
  breakCount: number;
  longBreaks: number;
}

/**
 * Giriş-çıkış ve vardiya sayıları. `awayOf` kişinin o vardiyadaki onaylı
 * iznidir; izinli olduğu vardiyaya girmemek devamsızlık sayılmaz.
 */
export function attendanceFigures(
  shifts: SummaryShift[],
  records: SummaryRecord[],
  opts: { now: Date; timeZone: string; dayOf: (d: Date) => string; /** Kişinin bu vardiyadaki onaylı izni. */ awayOf(s: ShiftIn): Away },
): AttendanceFigures {
  const out: AttendanceFigures = {
    workedMinutes: 0,
    daysWorked: 0,
    records: records.length,
    missingClockOut: 0,
    lateCount: 0,
    lateMinutes: 0,
    earlyLeaveCount: 0,
    absentCount: 0,
    onLeaveCount: 0,
    onTimeCount: 0,
    breakMinutes: 0,
    breakCount: 0,
    longBreaks: 0,
  };
  const days = new Set<string>();
  for (const r of records) {
    const d = recordDurations(r, opts.now);
    out.workedMinutes += d.netMinutes;
    if (d.missingClockOut) out.missingClockOut += 1;
    days.add(opts.dayOf(r.clockInAt));
    for (const b of r.breaks) {
      out.breakCount += 1;
      out.breakMinutes += breakMinutes(b, opts.now);
      if (isLongBreak(b, opts.now)) out.longBreaks += 1;
    }
  }
  out.daysWorked = days.size;
  for (const s of shifts) {
    const res = evaluateShift(s, records, { graceMinutes: WEEKLY_GRACE_MINUTES, now: opts.now, onLeave: opts.awayOf(s) });
    if (res.outcome === 'LATE') {
      out.lateCount += 1;
      out.lateMinutes += res.lateMinutes;
    } else if (res.outcome === 'ON_TIME') out.onTimeCount += 1;
    else if (res.outcome === 'ABSENT') out.absentCount += 1;
    else if (res.outcome === 'ON_LEAVE') out.onLeaveCount += 1;
    if (res.earlyLeave) out.earlyLeaveCount += 1;
  }
  return out;
}

export interface TaskFigures {
  assigned: number;
  completed: number;
  onTime: number;
  overdueOpen: number;
  /** Atananlardan tamamlananların payı (yüzde); atanan yoksa null. */
  completionRate: number | null;
}

/** Kişiye atanan ve son zamanı bu haftaya düşen görevler. */
export function taskFigures(tasks: SummaryTask[], now: Date): TaskFigures {
  const assigned = tasks.length;
  const done = tasks.filter((t) => t.status === 'DONE');
  const onTime = done.filter((t) => !t.dueAt || (t.completedAt && t.completedAt <= t.dueAt)).length;
  const overdueOpen = tasks.filter((t) => t.status === 'OPEN' && t.dueAt && t.dueAt < now).length;
  return {
    assigned,
    completed: done.length,
    onTime,
    overdueOpen,
    completionRate: assigned ? Math.round((done.length / assigned) * 1000) / 10 : null,
  };
}

/** "38 sa 20 dk" */
export function hoursText(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h && m) return `${h} sa ${m} dk`;
  if (h) return `${h} sa`;
  return `${m} dk`;
}

/** Bildirim gövdesi: geçen haftanın tek cümlelik özeti. */
export function summaryLine(f: { workedMinutes: number; lateCount: number; tasksCompleted: number | null }, lang: Lang = 'tr'): string {
  const parts = [t(lang, 'Geçen hafta {sure} çalıştınız', { sure: hoursText(f.workedMinutes) })];
  if (f.lateCount > 0) parts.push(t(lang, '{adet} geç giriş', { adet: f.lateCount }));
  if (f.tasksCompleted) parts.push(t(lang, '{adet} görev tamamladınız', { adet: f.tasksCompleted }));
  return `${parts.join(', ')}.`;
}
