/**
 * Şubenin tatil takvimini veritabanından yükler (QR menü, kiosk, paket,
 * mobil uygulama ve çalışma saatleri ekranı ortak kullanır).
 */
import { addDays, localClock } from '../common/clock';
import type { Tx } from '../db/prisma.service';
import { effectiveWeek, HolidayCalendar, resolveDay, ResolvedDay, SpecialDay } from './holiday-hours';
import type { WorkingDay } from './working-hours';
import { TURKEY_FIXED_HOLIDAYS } from '../timesheet/timesheet';

const dayDate = (day: string) => new Date(`${day}T00:00:00.000Z`);
const isoDay = (d: Date) => d.toISOString().slice(0, 10);

export async function loadHolidayCalendar(
  tx: Tx,
  branch: { id: string; businessId: string },
  from: string,
  to: string,
  week?: WorkingDay[],
): Promise<HolidayCalendar> {
  const range = { gte: dayDate(from), lte: dayDate(to) };
  const [rows, holidays, specials, policy] = await Promise.all([
    week ? Promise.resolve(null) : tx.branchWorkingHours.findMany({ where: { branchId: branch.id } }),
    tx.businessHoliday.findMany({ where: { businessId: branch.businessId, date: range }, select: { date: true, name: true } }),
    tx.branchSpecialDay.findMany({ where: { branchId: branch.id, date: range } }),
    tx.branchHolidayPolicy.findUnique({ where: { branchId: branch.id } }),
  ]);
  const w = week ?? (rows ?? []).map((r) => ({ weekday: r.weekday, closed: r.closed, openMinute: r.openMinute, closeMinute: r.closeMinute }));
  // Sabit tarihli resmi tatiller işletmenin listesine eklenmemiş olsa da kendiliğinden sayılır;
  // dinî bayramlar (tarihi her yıl değişir) işletmenin tatil listesinden gelir.
  const official = new Map<string, string>();
  for (let y = Number(from.slice(0, 4)); y <= Number(to.slice(0, 4)); y++) {
    for (const h of TURKEY_FIXED_HOLIDAYS) {
      const day = `${y}-${h.monthDay}`;
      if (day >= from && day <= to) official.set(day, h.name);
    }
  }
  return {
    week: w,
    holidays: new Map([...official, ...holidays.map((h) => [isoDay(h.date), h.name] as [string, string])]),
    specials: new Map<string, SpecialDay>(
      specials.map((s) => [isoDay(s.date), { date: isoDay(s.date), open: s.open, openMinute: s.openMinute, closeMinute: s.closeMinute, note: s.note }]),
    ),
    closedOnHolidays: policy?.closedOnHolidays ?? false,
  };
}

/** "Şu an açık mı" hesabı için tatil uygulanmış hafta ve bugünün geçerli saati. */
export async function branchWeekNow(
  tx: Tx,
  branch: { id: string; businessId: string },
  timezone: string,
  now: Date,
  week?: WorkingDay[],
): Promise<{ week: WorkingDay[]; today: ResolvedDay }> {
  const today = localClock(now, timezone).day;
  const cal = await loadHolidayCalendar(tx, branch, addDays(today, -1), today, week);
  return { week: effectiveWeek(today, cal), today: resolveDay(today, cal) };
}
