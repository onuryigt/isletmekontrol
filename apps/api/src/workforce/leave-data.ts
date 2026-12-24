/**
 * İzin ve çalışma koşulu verisini yükleyen yardımcılar (40. aşama).
 *
 * Bu dosyadaki iki işlev başka aşamaların kullanması içindir:
 *  - `workConditionsFor(tx, membershipIds, day)`: kişinin o gün geçerli
 *    çalışma koşulu (haftalık gün, günlük süre, ücretli hafta tatili, yıllık
 *    izin günü, kişiye özel fazla mesai katsayısı);
 *  - `leaveDaysInRange(tx, { membershipIds, from, to })`: aralıktaki onaylı
 *    izin günleri, gün gün: türü, ücretli mi, iş günü mü ve günün kaçta kaçı.
 * İkisi de `db.run` içindeki işlemle (tx) çağrılır; hesap ayrımı oradan gelir.
 */
import type { Tx } from '../db/prisma.service';
import {
  conditionOn,
  countWorkDays,
  DayCalendar,
  LeaveBalance,
  leaveBalance,
  DEFAULT_LEAVE_POLICY,
  DEFAULT_LEAVE_TYPES,
  eachDay,
  hourlyFraction,
  isoDay,
  LEAVE_PRECEDENCE,
  LEAVE_TYPE_KEYS,
  LeavePolicyValue,
  LeaveTypeConfig,
  LeaveTypeKey,
  offReason,
  offWeekdays,
  WorkConditionValue,
  WorkConditionVersion,
} from './leave-terms';
import { activeBranches, expandUnits } from './workplace';

export interface LeaveConfig {
  types: Record<LeaveTypeKey, LeaveTypeConfig>;
  policy: LeavePolicyValue;
  /** Hesap kendi ayarını kaydetmiş mi (yoksa varsayılanlar)? */
  customized: { types: LeaveTypeKey[]; policy: boolean };
  /** İzin talebi reddedilirken neden zorunlu mu? */
  rejectReasonRequired: boolean;
}

export async function loadLeaveConfig(tx: Tx): Promise<LeaveConfig> {
  const [rows, policyRow] = await Promise.all([tx.leaveTypeSetting.findMany(), tx.leavePolicy.findFirst()]);
  const types = { ...DEFAULT_LEAVE_TYPES };
  for (const r of rows) {
    if ((LEAVE_TYPE_KEYS as readonly string[]).includes(r.type)) {
      types[r.type as LeaveTypeKey] = { paid: r.paid, deductsBalance: r.deductsBalance, requestable: r.requestable };
    }
  }
  const policy: LeavePolicyValue = policyRow
    ? {
        daysTier1: policyRow.daysTier1,
        daysTier2: policyRow.daysTier2,
        daysTier3: policyRow.daysTier3,
        minDaysYoungOld: policyRow.minDaysYoungOld,
        waitFirstYear: policyRow.waitFirstYear,
        maxCarryDays: policyRow.maxCarryDays,
        excludeHolidays: policyRow.excludeHolidays,
        defaultWeeklyDays: policyRow.defaultWeeklyDays,
        defaultDailyMinutes: policyRow.defaultDailyMinutes,
        defaultPaidWeeklyOff: policyRow.defaultPaidWeeklyOff,
      }
    : { ...DEFAULT_LEAVE_POLICY };
  // Satır yalnız ret nedeni ayarı için de açılmış olabilir.
  const ownPolicy = (Object.keys(DEFAULT_LEAVE_POLICY) as (keyof LeavePolicyValue)[]).some((k) => policy[k] !== DEFAULT_LEAVE_POLICY[k]);
  return { types, policy, customized: { types: rows.map((r) => r.type as LeaveTypeKey), policy: ownPolicy }, rejectReasonRequired: policyRow?.rejectReasonRequired ?? false };
}

export function versionView(v: {
  id: string;
  effectiveFrom: Date;
  weeklyDays: number;
  dailyMinutes: number;
  paidWeeklyOff: boolean;
  annualLeaveDays: number | null;
  overtimeRatePct: number | null;
  note: string | null;
}): WorkConditionVersion {
  return {
    id: v.id,
    effectiveFrom: isoDay(v.effectiveFrom),
    weeklyDays: v.weeklyDays,
    dailyMinutes: v.dailyMinutes,
    paidWeeklyOff: v.paidWeeklyOff,
    annualLeaveDays: v.annualLeaveDays,
    overtimeRatePct: v.overtimeRatePct,
    note: v.note,
  };
}

/** Kişilerin bütün çalışma koşulu sürümleri (eskiden yeniye). */
export async function loadConditionVersions(tx: Tx, membershipIds: string[]): Promise<Map<string, WorkConditionVersion[]>> {
  const out = new Map<string, WorkConditionVersion[]>(membershipIds.map((id) => [id, []]));
  if (!membershipIds.length) return out;
  const rows = await tx.workCondition.findMany({ where: { membershipId: { in: membershipIds } }, orderBy: { effectiveFrom: 'asc' } });
  for (const r of rows) out.get(r.membershipId)?.push(versionView(r));
  return out;
}

/**
 * Kişilerin o gün geçerli çalışma koşulları. Kişiye özel sürüm yoksa hesabın
 * varsayılanı (`source: 'default'`). 41 ve 46. aşamalar bunu kullanır.
 */
export async function workConditionsFor(tx: Tx, membershipIds: string[], day: string, config?: LeaveConfig): Promise<Map<string, WorkConditionValue>> {
  const cfg = config ?? (await loadLeaveConfig(tx));
  const versions = await loadConditionVersions(tx, membershipIds);
  return new Map(membershipIds.map((id) => [id, conditionOn(versions.get(id) ?? [], day, cfg.policy)]));
}

export interface PersonCalendarBase {
  membershipId: string;
  /** Kişinin çalıştığı işletmeler (resmi tatiller bunlardan). */
  businessIds: string[];
  /** Hafta tatili günü (kişi ayarı, yoksa işletme ayarı, yoksa pazar). */
  restDay: number | null;
  timeZone: string;
}

/** Kişilerin işletmeleri, hafta tatili günü ve saat dilimi. */
export async function loadPeopleBase(tx: Tx, membershipIds: string[]): Promise<Map<string, PersonCalendarBase>> {
  const out = new Map<string, PersonCalendarBase>();
  if (!membershipIds.length) return out;
  const [units, branches, restRows, settings, businesses] = await Promise.all([
    tx.membershipUnit.findMany({ where: { membershipId: { in: membershipIds } }, select: { membershipId: true, businessId: true, branchId: true } }),
    activeBranches(tx),
    tx.memberRestDay.findMany({ where: { membershipId: { in: membershipIds } }, select: { membershipId: true, businessId: true, restDay: true } }),
    tx.timesheetSettings.findMany({ select: { businessId: true, weeklyRestDay: true } }),
    tx.business.findMany({ where: { archivedAt: null }, select: { id: true, timezone: true }, orderBy: { createdAt: 'asc' } }),
  ]);
  const settingsOf = new Map(settings.map((s) => [s.businessId, s.weeklyRestDay]));
  const tzOf = new Map(businesses.map((b) => [b.id, b.timezone]));
  for (const id of membershipIds) {
    const wp = expandUnits(units.filter((u) => u.membershipId === id), branches);
    const businessIds = [...new Set(wp.branches.map((b) => b.businessId))];
    if (!businessIds.length && wp.all) businessIds.push(...businesses.map((b) => b.id));
    const mine = restRows.filter((r) => r.membershipId === id);
    const own = mine.find((r) => businessIds.includes(r.businessId)) ?? mine[0];
    let restDay: number | null;
    if (own) restDay = own.restDay === 0 ? null : own.restDay;
    else {
      const biz = businessIds.find((b) => settingsOf.has(b));
      // Ayar hiç kaydedilmemişse puantajın varsayılanı: pazar.
      restDay = biz ? settingsOf.get(biz)! : 7;
    }
    out.set(id, { membershipId: id, businessIds, restDay, timeZone: tzOf.get(businessIds[0] ?? '') ?? businesses[0]?.timezone ?? 'Europe/Istanbul' });
  }
  return out;
}

/** İşletmelerin aralıktaki resmi tatilleri: işletme → (gün → ad). */
export async function loadHolidays(tx: Tx, businessIds: string[], from: string, to: string): Promise<Map<string, Map<string, string>>> {
  const out = new Map<string, Map<string, string>>();
  if (!businessIds.length) return out;
  const rows = await tx.businessHoliday.findMany({
    where: { businessId: { in: businessIds }, date: { gte: new Date(`${from}T00:00:00Z`), lte: new Date(`${to}T00:00:00Z`) } },
    select: { businessId: true, date: true, name: true },
  });
  for (const r of rows) {
    let m = out.get(r.businessId);
    if (!m) out.set(r.businessId, (m = new Map()));
    m.set(isoDay(r.date), r.name);
  }
  return out;
}

/** Kişilerin aralıktaki değişken hafta tatili işaretleri (haftalar tam alınsın diye bir hafta geniş). */
export async function loadWeeklyOffMarks(tx: Tx, membershipIds: string[], from: string, to: string): Promise<Map<string, Set<string>>> {
  const out = new Map<string, Set<string>>(membershipIds.map((id) => [id, new Set()]));
  if (!membershipIds.length) return out;
  const rows = await tx.weeklyOffDay.findMany({
    where: {
      membershipId: { in: membershipIds },
      day: { gte: new Date(new Date(`${from}T00:00:00Z`).getTime() - 7 * 86_400_000), lte: new Date(new Date(`${to}T00:00:00Z`).getTime() + 7 * 86_400_000) },
    },
    select: { membershipId: true, day: true },
  });
  for (const r of rows) out.get(r.membershipId)?.add(isoDay(r.day));
  return out;
}

/** Bir kişinin belirli bir tarihteki gün takvimi (iş günü sayımı için). */
export function calendarFor(
  base: PersonCalendarBase,
  condition: WorkConditionValue,
  holidaysByBusiness: Map<string, Map<string, string>>,
  marks: Set<string>,
  policy: LeavePolicyValue,
): DayCalendar {
  const holidays = new Map<string, string>();
  for (const b of base.businessIds) for (const [d, n] of holidaysByBusiness.get(b) ?? []) holidays.set(d, n);
  return {
    offWeekdays: offWeekdays(condition.weeklyDays, base.restDay),
    weeklyOffMarks: marks,
    holidays,
    excludeHolidays: policy.excludeHolidays,
  };
}

export interface LeaveDay {
  leaveId: string;
  type: LeaveTypeKey;
  /** Türün ücretli olup olmadığı (hesap ayarı). */
  paid: boolean;
  /** İş günü mü? Hafta tatili ve resmi tatil iznin içinde olsa da iş günü değildir. */
  workDay: boolean;
  /** Günün kaçta kaçı izinli: tam gün 1, saatlik izinde kesir, iş günü değilse 0. */
  fraction: number;
  /** Saatlik izinde başlangıç ve bitiş (gece yarısından dakika). */
  startMinute: number | null;
  endMinute: number | null;
  /** Yöneticinin doğrudan atadığı izin mi? */
  assigned: boolean;
}

/**
 * Aralıktaki onaylı izinler, kişi kişi ve gün gün. Aynı güne iki izin
 * düşerse öncelik: raporlu > ücretsiz > mazeret > yıllık > diğer.
 * 41. aşama (çalışma saatleri) ve 46. aşama (tahmini ödeme) bunu kullanır.
 */
export async function leaveDaysInRange(
  tx: Tx,
  q: { membershipIds: string[]; from: string; to: string },
  config?: LeaveConfig,
): Promise<Map<string, Map<string, LeaveDay>>> {
  const out = new Map<string, Map<string, LeaveDay>>(q.membershipIds.map((id) => [id, new Map()]));
  if (!q.membershipIds.length) return out;
  const leaves = await tx.leaveRequest.findMany({
    where: {
      membershipId: { in: q.membershipIds },
      status: 'APPROVED',
      startDate: { lte: new Date(`${q.to}T00:00:00Z`) },
      endDate: { gte: new Date(`${q.from}T00:00:00Z`) },
    },
    select: { id: true, membershipId: true, type: true, startDate: true, endDate: true, startMinute: true, endMinute: true, assignedById: true },
  });
  if (!leaves.length) return out;
  const cfg = config ?? (await loadLeaveConfig(tx));
  const ids = [...new Set(leaves.map((l) => l.membershipId))];
  const [bases, versions, marks] = await Promise.all([loadPeopleBase(tx, ids), loadConditionVersions(tx, ids), loadWeeklyOffMarks(tx, ids, q.from, q.to)]);
  const holidays = await loadHolidays(tx, [...new Set([...bases.values()].flatMap((b) => b.businessIds))], q.from, q.to);
  for (const l of leaves) {
    const base = bases.get(l.membershipId)!;
    const type = l.type as LeaveTypeKey;
    const s = isoDay(l.startDate) < q.from ? q.from : isoDay(l.startDate);
    const e = isoDay(l.endDate) > q.to ? q.to : isoDay(l.endDate);
    const map = out.get(l.membershipId)!;
    for (const d of eachDay(s, e)) {
      const cond = conditionOn(versions.get(l.membershipId) ?? [], d, cfg.policy);
      const cal = calendarFor(base, cond, holidays, marks.get(l.membershipId) ?? new Set(), cfg.policy);
      const workDay = offReason(d, cal) === null;
      const hourly = l.startMinute !== null && l.endMinute !== null;
      const entry: LeaveDay = {
        leaveId: l.id,
        type,
        paid: cfg.types[type]?.paid ?? false,
        workDay,
        fraction: !workDay ? 0 : hourly ? hourlyFraction(l.startMinute!, l.endMinute!, cond.dailyMinutes) : 1,
        startMinute: l.startMinute,
        endMinute: l.endMinute,
        assigned: !!l.assignedById,
      };
      const prev = map.get(d);
      if (!prev || (LEAVE_PRECEDENCE[type] ?? 0) > (LEAVE_PRECEDENCE[prev.type] ?? 0)) map.set(d, entry);
    }
  }
  return out;
}

/** Kişilerin aralıktaki hafta tatili işaretleri, dışa açık (ödeme hesabı için). */
export async function weeklyOffDaysInRange(tx: Tx, q: { membershipIds: string[]; from: string; to: string }): Promise<Map<string, string[]>> {
  const rows = q.membershipIds.length
    ? await tx.weeklyOffDay.findMany({
        where: { membershipId: { in: q.membershipIds }, day: { gte: new Date(`${q.from}T00:00:00Z`), lte: new Date(`${q.to}T00:00:00Z`) } },
        select: { membershipId: true, day: true },
        orderBy: { day: 'asc' },
      })
    : [];
  const out = new Map<string, string[]>(q.membershipIds.map((id) => [id, []]));
  for (const r of rows) out.get(r.membershipId)?.push(isoDay(r.day));
  return out;
}

export interface WorkDayPreview {
  calendarDays: number;
  workDays: number;
  offDays: { day: string; reason: 'REST' | 'WEEKLY_OFF' | 'HOLIDAY'; name?: string }[];
  /** Saatlik izinde günlük çalışma süresine göre kesir. */
  hourly: boolean;
  dailyMinutes: number;
  timeZone: string;
}

/**
 * Bir kişinin bir aralıktaki izin süresi (iş günü). Saatlik izinde süre
 * günlük çalışma süresine bölünür; hafta tatiline ya da resmi tatile düşen
 * saatlik izin 0 gündür.
 */
export async function workDaysFor(
  tx: Tx,
  membershipId: string,
  from: string,
  to: string,
  hours: { startMinute: number | null; endMinute: number | null },
  config?: LeaveConfig,
): Promise<WorkDayPreview> {
  const cfg = config ?? (await loadLeaveConfig(tx));
  const [bases, versions, marks] = await Promise.all([
    loadPeopleBase(tx, [membershipId]),
    loadConditionVersions(tx, [membershipId]),
    loadWeeklyOffMarks(tx, [membershipId], from, to),
  ]);
  const base = bases.get(membershipId)!;
  const holidays = await loadHolidays(tx, base.businessIds, from, to);
  const mine = versions.get(membershipId) ?? [];
  const offDays: WorkDayPreview['offDays'] = [];
  let work = 0;
  const days = eachDay(from, to);
  const hourly = hours.startMinute !== null && hours.endMinute !== null;
  let dailyMinutes = cfg.policy.defaultDailyMinutes;
  for (const d of days) {
    const cond = conditionOn(mine, d, cfg.policy);
    dailyMinutes = cond.dailyMinutes;
    const cal = calendarFor(base, cond, holidays, marks.get(membershipId) ?? new Set(), cfg.policy);
    const reason = offReason(d, cal);
    if (reason) offDays.push(reason === 'HOLIDAY' ? { day: d, reason, name: cal.holidays.get(d) } : { day: d, reason });
    else work += hourly ? hourlyFraction(hours.startMinute!, hours.endMinute!, cond.dailyMinutes) : 1;
  }
  return { calendarDays: days.length, workDays: Math.round(work * 100) / 100, offDays, hourly, dailyMinutes, timeZone: base.timeZone };
}

/**
 * Kişilerin yıllık izin bakiyesi. Yalnızca bakiyeden düşen türlerin onaylı ve
 * bekleyen izinleri sayılır. İş günü kaydı olmayan eski izinlerde süre, o
 * günkü çalışma koşulunun haftalık izin günleri düşülerek hesaplanır.
 */
export async function balancesFor(
  tx: Tx,
  people: { id: string; hiredOn: Date | null }[],
  today: string,
  config?: LeaveConfig,
): Promise<Map<string, LeaveBalance>> {
  const out = new Map<string, LeaveBalance>();
  if (!people.length) return out;
  const cfg = config ?? (await loadLeaveConfig(tx));
  const ids = people.map((p) => p.id);
  const deducting = LEAVE_TYPE_KEYS.filter((t) => cfg.types[t].deductsBalance);
  const [profiles, versions, leaves, adjustments, bases] = await Promise.all([
    tx.memberProfile.findMany({ where: { membershipId: { in: ids } }, select: { membershipId: true, birthDate: true } }),
    loadConditionVersions(tx, ids),
    deducting.length
      ? tx.leaveRequest.findMany({
          where: { membershipId: { in: ids }, status: { in: ['APPROVED', 'PENDING'] }, type: { in: deducting } },
          select: { membershipId: true, startDate: true, endDate: true, workDays: true, status: true },
        })
      : Promise.resolve([]),
    tx.leaveBalanceAdjustment.findMany({ where: { membershipId: { in: ids } }, select: { membershipId: true, effectiveOn: true, days: true } }),
    loadPeopleBase(tx, ids),
  ]);
  const birth = new Map(profiles.map((p) => [p.membershipId, p.birthDate ? isoDay(p.birthDate) : null]));
  for (const p of people) {
    const mine = versions.get(p.id) ?? [];
    const base = bases.get(p.id);
    const items = leaves
      .filter((l) => l.membershipId === p.id)
      .map((l) => {
        const s = isoDay(l.startDate);
        let workDays = l.workDays;
        if (workDays === null) {
          const cond = conditionOn(mine, s, cfg.policy);
          workDays = countWorkDays(s, isoDay(l.endDate), {
            offWeekdays: offWeekdays(cond.weeklyDays, base?.restDay ?? 7),
            weeklyOffMarks: new Set(),
            holidays: new Map(),
            excludeHolidays: false,
          }).workDays;
        }
        return { startDate: s, workDays, status: l.status as 'APPROVED' | 'PENDING' };
      });
    out.set(
      p.id,
      leaveBalance({
        hiredOn: p.hiredOn ? isoDay(p.hiredOn) : null,
        birthDate: birth.get(p.id) ?? null,
        today,
        policy: cfg.policy,
        conditions: mine,
        leaves: items,
        adjustments: adjustments.filter((a) => a.membershipId === p.id).map((a) => ({ effectiveOn: isoDay(a.effectiveOn), days: a.days })),
      }),
    );
  }
  return out;
}
