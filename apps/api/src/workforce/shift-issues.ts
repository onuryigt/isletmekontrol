/**
 * Vardiya çakışma ve uyarı denetimi (36. aşama).
 *
 * Bir kişiye bir saat aralığında vardiya yazılırken karşılaşılabilecek
 * sorunları tek tek, ayrıntısıyla çıkarır. İki tür sorun vardır:
 *
 * - **Engel (BLOCK):** aynı saatlerde başka vardiya ya da onaylı izin. Bu
 *   vardiya yazılamaz; yönetici saati ya da kişiyi değiştirir.
 * - **Uyarı (WARN):** iki vardiya arasında dinlenme süresi kısa
 *   (kapanış → açılış), haftalık planlanan süre işletmenin haftalık sınırını
 *   aşıyor, kişi o saatlerde uygun olmadığını bildirmiş. Yönetici onaylarsa
 *   yazılır.
 *
 * Bu dosyanın üst yarısı saf mantıktır (veritabanına dokunmaz); alt yarısı
 * gereken kayıtları yükler.
 */
import { zonedInstant } from '../common/clock';
import type { Tx } from '../db/prisma.service';
import { formatDayRange, formatShiftRange } from '../notifications/format';
import { DEFAULT_TIMESHEET_SETTINGS } from '../timesheet/timesheet';
import { AvailabilityCheck, addDays, checkAvailability, isoWeekday, localParts, SlotLike, WEEKDAY_SHORT } from './availability';
import { loadSlots } from './availability.service';
import { dayStartIn } from '../reports/period';
import { DAY, dayIn } from './dates';
import { LIMIT_SOURCE_LABEL, LimitSource, loadEffectiveLimits } from './planning-limits';
import { consecutiveRun, DEFAULT_PLANNING_RULES, headcountIn, PlanningMode, PlanningRuleValues, ruleWindow, clockOf, StaffingRuleLike } from './planning-rules';

export type ShiftIssueKind = 'OVERLAP' | 'LEAVE' | 'REST' | 'WEEKLY_HOURS' | 'AVAILABILITY' | 'CONSECUTIVE_DAYS' | 'STAFFING' | 'DAILY_HOURS' | 'WORK_DAY';
export type ShiftIssueSeverity = 'BLOCK' | 'WARN';

export interface ShiftIssueShift {
  id: string;
  branchId: string;
  branchName: string;
  startsAt: Date;
  endsAt: Date;
}

export interface ShiftIssue {
  kind: ShiftIssueKind;
  severity: ShiftIssueSeverity;
  message: string;
  /** OVERLAP ve REST: ilgili öteki vardiya. */
  shift?: ShiftIssueShift;
  /** LEAVE: onaylı izin ("YYYY-MM-DD" günleri). */
  leave?: { id: string; startDate: string; endDate: string };
  /** REST: iki vardiya arasındaki süre ve önerilen en az süre (dakika). */
  restMinutes?: number;
  requiredRestMinutes?: number;
  /** WEEKLY_HOURS: bu vardiyayla o haftanın planı ve işletmenin sınırı (dakika). */
  plannedMinutes?: number;
  limitMinutes?: number;
  /** CONSECUTIVE_DAYS (41. aşama): bu vardiyayla üst üste çalışılan gün ve işletmenin sınırı. */
  consecutiveDays?: number;
  maxConsecutiveDays?: number;
  /** STAFFING (41. aşama): kadro kuralı; bu vardiyayla aynı anda çalışan kişi ve üst sınır. */
  staffingRuleId?: string;
  people?: number;
  maxPeople?: number;
  /** 56. aşama: sınırın kaynağı (kişi, rol ya da işletme). */
  limitSource?: LimitSource;
}

/** Kadro kuralının üst sınırını aşan durum (yükleyici hesaplar). */
export interface StaffingExcess {
  ruleId: string;
  mode: PlanningMode;
  people: number;
  maxPeople: number;
  message: string;
}

/** İki iş günü arasında önerilen kesintisiz dinlenme (saat). */
export const MIN_REST_HOURS = 11;
/** Bir yanıtta aynı türden en fazla bu kadar sorun gösterilir. */
const MAX_PER_KIND = 3;

export interface OtherShift {
  id: string;
  branchId: string;
  branchName: string;
  startsAt: Date;
  endsAt: Date;
}

export interface ApprovedLeave {
  id: string;
  /** UTC gece yarısı olarak saklanan gün. */
  startDate: Date;
  endDate: Date;
  /** Saatlik izin (40. aşama): yerel dakika; yalnız bu saatlerle çakışan vardiya engellenir. */
  startMinute?: number | null;
  endMinute?: number | null;
}

export interface ShiftIssueInput {
  start: Date;
  end: Date;
  timeZone: string;
  /** Mesajlarda kişinin adı (verilmezse "Bu kişi"). */
  person?: string;
  /** Kişinin öteki vardiyaları (düzenlenen vardiya hariç), en az ±8 günlük pencere. */
  others: OtherShift[];
  /** Kişinin onaylı izinleri. */
  leaves: ApprovedLeave[];
  /** İşletmenin haftalık normal çalışma sınırı (dakika); null: denetlenmez. */
  weeklyLimitMinutes: number | null;
  availability?: AvailabilityCheck;
  /** İşletmenin planlama kuralları (41. aşama); verilmezse 11 saat dinlenme uyarısı, ardışık gün denetimi kapalı. */
  rules?: PlanningRuleValues;
  /** Kadro kuralı aşımları (41. aşama). */
  staffing?: StaffingExcess[];
  /**
   * Kişi ya da rol sınırları (56. aşama): günlük en fazla süre, çalışabildiği
   * günler ve haftalık sınırın kaynağı. `rules` ve `weeklyLimitMinutes` bu
   * sınırlarla daraltılmış olarak gelir.
   */
  limits?: { dailyMaxMinutes: number | null; workDays: number[]; weeklySource: LimitSource };
}

const minutesBetween = (a: Date, b: Date) => Math.round((b.getTime() - a.getTime()) / 60_000);

/** Saat yazısı: 480 → "8 saat", 510 → "8 saat 30 dk". */
export function hoursText(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (!h) return `${m} dk`;
  return m ? `${h} saat ${m} dk` : `${h} saat`;
}

/** Vardiyanın başladığı günün (şubenin saatine göre) haftası: pazartesi ve pazar. */
export function weekOf(start: Date, timeZone: string): { monday: string; sunday: string } {
  const day = localParts(start, timeZone).day;
  const monday = addDays(day, 1 - isoWeekday(day));
  return { monday, sunday: addDays(monday, 6) };
}

/** Kişinin o haftaki planlı süresi (dakika): haftaya, vardiyanın başladığı gün girer. */
export function plannedWeekMinutes(shifts: { startsAt: Date; endsAt: Date }[], week: { monday: string; sunday: string }, timeZone: string): number {
  let total = 0;
  for (const s of shifts) {
    const day = localParts(s.startsAt, timeZone).day;
    if (day >= week.monday && day <= week.sunday) total += minutesBetween(s.startsAt, s.endsAt);
  }
  return total;
}

/** Bir vardiya için bütün engel ve uyarılar (saf mantık). Engeller önce gelir. */
export function evaluateShift(input: ShiftIssueInput): ShiftIssue[] {
  const { start, end, timeZone } = input;
  const who = input.person ?? 'Bu kişi';
  const whose = input.person ? `${input.person}:` : 'Bu kişinin';
  const blocks: ShiftIssue[] = [];
  const warns: ShiftIssue[] = [];
  const shiftRef = (s: OtherShift): ShiftIssueShift => ({ id: s.id, branchId: s.branchId, branchName: s.branchName, startsAt: s.startsAt, endsAt: s.endsAt });

  const others = [...input.others].sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
  const overlapping = others.filter((s) => s.startsAt < end && s.endsAt > start);
  for (const s of overlapping.slice(0, MAX_PER_KIND)) {
    blocks.push({
      kind: 'OVERLAP',
      severity: 'BLOCK',
      message: `${whose} aynı saatlerde başka bir vardiyası var: ${formatShiftRange(s.startsAt, s.endsAt, timeZone)} · ${s.branchName}.`,
      shift: shiftRef(s),
    });
  }

  const firstDay = new Date(`${dayIn(start, timeZone)}T00:00:00.000Z`);
  const lastDay = new Date(`${dayIn(new Date(end.getTime() - 1), timeZone)}T00:00:00.000Z`);
  const hitsLeave = (x: ApprovedLeave) => {
    if (x.startDate > lastDay || x.endDate < firstDay) return false;
    if (x.startMinute === null || x.startMinute === undefined || x.endMinute === null || x.endMinute === undefined) return true;
    const d = x.startDate.toISOString().slice(0, 10);
    return start < zonedInstant(d, x.endMinute, timeZone) && end > zonedInstant(d, x.startMinute, timeZone);
  };
  for (const l of input.leaves.filter(hitsLeave).slice(0, MAX_PER_KIND)) {
    const hourly = l.startMinute !== null && l.startMinute !== undefined;
    blocks.push({
      kind: 'LEAVE',
      severity: 'BLOCK',
      message: hourly
        ? `${input.person ?? 'Bu kişi'}: bu saatlerde saatlik izinde (${formatDayRange(l.startDate, l.endDate)}).`
        : input.person
          ? `${input.person}: o tarihte onaylı izinde (${formatDayRange(l.startDate, l.endDate)}).`
          : `Bu kişi o tarihte onaylı izinde (${formatDayRange(l.startDate, l.endDate)}).`,
      leave: { id: l.id, startDate: l.startDate.toISOString().slice(0, 10), endDate: l.endDate.toISOString().slice(0, 10) },
    });
  }

  // Dinlenme: yalnız farklı günlerde başlayan vardiyalar arasında bakılır;
  // aynı günün bölünmüş vardiyası (öğle + akşam) uyarı vermez.
  const rules = input.rules ?? DEFAULT_PLANNING_RULES;
  const required = rules.minRestHours * 60;
  const restBlocks = rules.restMode === 'BLOCK';
  const restAdvice = `İki vardiya arasında en az ${rules.minRestHours} saat dinlenme ${restBlocks ? 'gerekir' : 'önerilir'}.`;
  const startDay = localParts(start, timeZone).day;
  const rest = (other: OtherShift, gap: number, before: boolean) => {
    if (gap < 0 || gap >= required) return;
    if (localParts(other.startsAt, timeZone).day === startDay) return;
    (restBlocks ? blocks : warns).push({
      kind: 'REST',
      severity: restBlocks ? 'BLOCK' : 'WARN',
      message: before
        ? `${who} bir önceki vardiyasından (${formatShiftRange(other.startsAt, other.endsAt, timeZone)} · ${other.branchName}) ${hoursText(gap)} sonra başlıyor. ${restAdvice}`
        : `${who} bu vardiyadan ${hoursText(gap)} sonra yeni vardiyaya başlıyor (${formatShiftRange(other.startsAt, other.endsAt, timeZone)} · ${other.branchName}). ${restAdvice}`,
      shift: shiftRef(other),
      restMinutes: gap,
      requiredRestMinutes: required,
    });
  };
  const previous = [...others].reverse().find((s) => s.endsAt <= start);
  if (previous) rest(previous, minutesBetween(previous.endsAt, start), true);
  const next = others.find((s) => s.startsAt >= end);
  if (next) rest(next, minutesBetween(end, next.startsAt), false);

  if (rules.maxConsecutiveDays !== null) {
    const run = consecutiveRun(
      others.map((s) => localParts(s.startsAt, timeZone).day),
      startDay,
    );
    if (run > rules.maxConsecutiveDays) {
      const blocksIt = rules.consecutiveMode === 'BLOCK';
      (blocksIt ? blocks : warns).push({
        kind: 'CONSECUTIVE_DAYS',
        severity: blocksIt ? 'BLOCK' : 'WARN',
        message: `${who} bu vardiyayla üst üste ${run} gün çalışmış oluyor; en fazla ${rules.maxConsecutiveDays} gün ${blocksIt ? 'çalışılabilir' : 'önerilir'}.`,
        consecutiveDays: run,
        maxConsecutiveDays: rules.maxConsecutiveDays,
      });
    }
  }

  for (const x of (input.staffing ?? []).slice(0, MAX_PER_KIND)) {
    (x.mode === 'BLOCK' ? blocks : warns).push({ kind: 'STAFFING', severity: x.mode, message: x.message, staffingRuleId: x.ruleId, people: x.people, maxPeople: x.maxPeople });
  }

  if (input.weeklyLimitMinutes !== null) {
    const week = weekOf(start, timeZone);
    const planned = plannedWeekMinutes(others, week, timeZone) + minutesBetween(start, end);
    if (planned > input.weeklyLimitMinutes) {
      const source = input.limits?.weeklySource ?? 'BUSINESS';
      warns.push({
        kind: 'WEEKLY_HOURS',
        severity: 'WARN',
        message:
          source === 'BUSINESS'
            ? `${who} bu vardiyayla o hafta ${hoursText(planned)} planlanmış oluyor; haftalık normal çalışma ${hoursText(input.weeklyLimitMinutes)}. Aşan süre fazla mesai sayılır.`
            : `${who} bu vardiyayla o hafta ${hoursText(planned)} planlanmış oluyor; ${LIMIT_SOURCE_LABEL[source]} sınırına göre haftada en fazla ${hoursText(input.weeklyLimitMinutes)} çalışabilir.`,
        plannedMinutes: planned,
        limitMinutes: input.weeklyLimitMinutes,
        limitSource: source,
      });
    }
  }

  // Kişi / rol sınırları (56. aşama): günlük en fazla süre ve çalışabildiği günler.
  const lim = input.limits;
  if (lim?.dailyMaxMinutes) {
    const sameDay = others.filter((s) => localParts(s.startsAt, timeZone).day === startDay);
    const dayTotal = sameDay.reduce((a, s) => a + minutesBetween(s.startsAt, s.endsAt), 0) + minutesBetween(start, end);
    if (dayTotal > lim.dailyMaxMinutes) {
      warns.push({
        kind: 'DAILY_HOURS',
        severity: 'WARN',
        message: `${who} bu vardiyayla o gün ${hoursText(dayTotal)} çalışmış oluyor; planlama sınırına göre günde en fazla ${hoursText(lim.dailyMaxMinutes)}.`,
        plannedMinutes: dayTotal,
        limitMinutes: lim.dailyMaxMinutes,
      });
    }
  }
  if (lim && lim.workDays.length && !lim.workDays.includes(isoWeekday(startDay))) {
    const names = lim.workDays
      .slice()
      .sort((a, b) => a - b)
      .map((d) => WEEKDAY_SHORT[d])
      .join(', ');
    warns.push({ kind: 'WORK_DAY', severity: 'WARN', message: `${who} planlama sınırına göre yalnızca şu günlerde çalışabiliyor: ${names}.` });
  }

  const a = input.availability;
  if (a && (a.status === 'UNAVAILABLE' || a.status === 'OUTSIDE')) {
    warns.push({ kind: 'AVAILABILITY', severity: 'WARN', message: a.message ?? `${who} bu saatlerde uygun olmadığını bildirdi.` });
  }

  return [...blocks, ...warns];
}

export const blockingIssues = (issues: ShiftIssue[]) => issues.filter((i) => i.severity === 'BLOCK');
export const warningIssues = (issues: ShiftIssue[]) => issues.filter((i) => i.severity === 'WARN');

/**
 * Yönetici hangi uyarıları onayladı? `allowWarnings` hepsini,
 * `allowUnavailable` (25. aşamadaki eski onay) yalnız müsaitlik uyarısını
 * kapatır. Onaylanmamış uyarılar döner.
 */
export function unconfirmedWarnings(issues: ShiftIssue[], confirm: { allowWarnings?: boolean; allowUnavailable?: boolean }): ShiftIssue[] {
  if (confirm.allowWarnings) return [];
  return warningIssues(issues).filter((i) => !(i.kind === 'AVAILABILITY' && confirm.allowUnavailable));
}

// ---------------------------------------------------------------------------
// Veritabanı
// ---------------------------------------------------------------------------

/** Dinlenme ve haftalık toplam için öteki vardiyaların arandığı pencere. */
const WINDOW = 14 * DAY;

export interface IssueBranch {
  id: string;
  businessId: string;
  timezone: string | null;
  business: { timezone: string };
}

/** İşletmenin planlama kuralları; kayıt yoksa varsayılanlar (11 saat dinlenme uyarısı). */
export async function planningRulesOf(tx: Tx, businessId: string): Promise<PlanningRuleValues> {
  const row = await tx.planningRule.findUnique({ where: { businessId } });
  return row
    ? { minRestHours: row.minRestHours, restMode: row.restMode, maxConsecutiveDays: row.maxConsecutiveDays, consecutiveMode: row.consecutiveMode }
    : DEFAULT_PLANNING_RULES;
}

/**
 * Kadro kurallarının üst sınırı: bu vardiya yazılırsa kuralın saat aralığında
 * aynı anda çalışan kişi sayısı sınırı aşıyor mu? `others`: şubenin o
 * saatlerdeki öteki vardiyaları (bu kişi hariç).
 */
export function staffingExcess(
  rulesList: StaffingRuleLike[],
  others: { membershipId: string; startsAt: Date; endsAt: Date }[],
  start: Date,
  end: Date,
  timeZone: string,
): StaffingExcess[] {
  const out: StaffingExcess[] = [];
  const days = new Set([dayIn(start, timeZone), dayIn(new Date(end.getTime() - 1), timeZone)]);
  for (const rule of rulesList) {
    if (rule.maxPeople === null) continue;
    for (const day of days) {
      const w = ruleWindow(rule, day, isoWeekday(day), dayStartIn(new Date(`${day}T00:00:00.000Z`), timeZone));
      if (!w) continue;
      const from = new Date(Math.max(w.from.getTime(), start.getTime()));
      const to = new Date(Math.min(w.to.getTime(), end.getTime()));
      if (to <= from) continue;
      const people = headcountIn(others, from, to).max + 1;
      if (people <= rule.maxPeople) continue;
      out.push({
        ruleId: rule.id,
        mode: rule.mode,
        people,
        maxPeople: rule.maxPeople,
        message: `Kadro kuralı: ${clockOf(rule.startMinute)}–${clockOf(rule.endMinute)} arasında bu şubede aynı anda en çok ${rule.maxPeople} kişi çalışabilir; bu vardiyayla ${people} kişi oluyor.`,
      });
      break;
    }
  }
  return out;
}

/** İşletmenin haftalık normal çalışma sınırı; ayar kaydı yoksa varsayılan (45 saat). */
export async function weeklyLimitOf(tx: Tx, businessId: string): Promise<number | null> {
  const row = await tx.timesheetSettings.findFirst({ where: { businessId }, select: { weeklyLimitMinutes: true } });
  return row ? row.weeklyLimitMinutes : DEFAULT_TIMESHEET_SETTINGS.weeklyLimitMinutes;
}

export interface PersonIssues {
  membershipId: string;
  issues: ShiftIssue[];
  availability: AvailabilityCheck;
  /** Bu vardiya hariç, o haftaki planlı süre (dakika). */
  weekMinutes: number;
}

/**
 * Bir ya da birkaç kişi için aynı saat aralığının denetimi (kişi başına ayrı
 * sorgu atmadan). `exceptIds`: sayılmayacak vardiyalar (düzenlenen vardiya).
 */
export async function loadShiftIssues(
  tx: Tx,
  people: { membershipId: string; name?: string }[],
  start: Date,
  end: Date,
  branch: IssueBranch,
  exceptIds: string[] = [],
): Promise<Map<string, PersonIssues>> {
  const out = new Map<string, PersonIssues>();
  if (!people.length) return out;
  const timeZone = branch.timezone ?? branch.business.timezone;
  const ids = people.map((p) => p.membershipId);
  const [rules, staffingRules] = await Promise.all([
    planningRulesOf(tx, branch.businessId),
    tx.staffingRule.findMany({ where: { branchId: branch.id, archivedAt: null, maxPeople: { not: null } } }),
  ]);
  const branchShifts = staffingRules.length
    ? await tx.shift.findMany({
        where: { branchId: branch.id, startsAt: { lt: end }, endsAt: { gt: start }, ...(exceptIds.length ? { id: { notIn: exceptIds } } : {}) },
        select: { membershipId: true, startsAt: true, endsAt: true },
      })
    : [];
  const [shifts, leaves, slots, weeklyLimitMinutes, personLimits] = await Promise.all([
    tx.shift.findMany({
      where: {
        membershipId: { in: ids },
        startsAt: { lt: new Date(end.getTime() + WINDOW) },
        endsAt: { gt: new Date(start.getTime() - WINDOW) },
        ...(exceptIds.length ? { id: { notIn: exceptIds } } : {}),
      },
      select: { id: true, membershipId: true, branchId: true, startsAt: true, endsAt: true, branch: { select: { name: true } } },
      orderBy: { startsAt: 'asc' },
    }),
    tx.leaveRequest.findMany({
      where: {
        membershipId: { in: ids },
        status: 'APPROVED',
        startDate: { lte: new Date(`${dayIn(new Date(end.getTime() - 1), timeZone)}T00:00:00.000Z`) },
        endDate: { gte: new Date(`${dayIn(start, timeZone)}T00:00:00.000Z`) },
      },
      select: { id: true, membershipId: true, startDate: true, endDate: true, startMinute: true, endMinute: true },
    }),
    loadSlots(tx, ids, new Date(start.getTime() - DAY).toISOString().slice(0, 10), new Date(end.getTime() + DAY).toISOString().slice(0, 10)),
    weeklyLimitOf(tx, branch.businessId),
    // Kişi ve rol planlama sınırları (56. aşama).
    loadEffectiveLimits(tx, ids, { weeklyLimitMinutes: null, rules }),
  ]);
  const week = weekOf(start, timeZone);
  for (const p of people) {
    const others: OtherShift[] = shifts
      .filter((s) => s.membershipId === p.membershipId)
      .map((s) => ({ id: s.id, branchId: s.branchId, branchName: s.branch.name, startsAt: s.startsAt, endsAt: s.endsAt }));
    const availability = checkAvailability((slots.get(p.membershipId) ?? []) as SlotLike[], start, end, timeZone, p.name);
    const lim = personLimits.get(p.membershipId);
    // Kişi/rol haftalık sınırı işletmeninkinden darsa o geçerli.
    const personWeekly = lim?.weeklyMaxMinutes.source !== 'BUSINESS' ? (lim?.weeklyMaxMinutes.value ?? null) : null;
    const weekly = personWeekly !== null && (weeklyLimitMinutes === null || personWeekly < weeklyLimitMinutes) ? personWeekly : weeklyLimitMinutes;
    out.set(p.membershipId, {
      membershipId: p.membershipId,
      availability,
      weekMinutes: plannedWeekMinutes(others, week, timeZone),
      issues: evaluateShift({
        start,
        end,
        timeZone,
        person: p.name,
        others,
        leaves: leaves.filter((l) => l.membershipId === p.membershipId),
        weeklyLimitMinutes: weekly,
        availability,
        rules: lim?.rules ?? rules,
        limits: lim
          ? {
              dailyMaxMinutes: lim.dailyMaxMinutes.value,
              workDays: lim.workDays.value,
              weeklySource: weekly === personWeekly && personWeekly !== null ? lim.weeklyMaxMinutes.source : 'BUSINESS',
            }
          : undefined,
        staffing: staffingRules.length
          ? staffingExcess(
              staffingRules,
              branchShifts.filter((s) => s.membershipId !== p.membershipId),
              start,
              end,
              timeZone,
            )
          : undefined,
      }),
    });
  }
  return out;
}
