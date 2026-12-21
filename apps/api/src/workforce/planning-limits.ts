/**
 * Kişi ve rol düzeyinde planlama sınırları (56. aşama).
 *
 * İşletmenin planlama kuralları (dinlenme, üst üste gün, 41. aşama) ve
 * haftalık normal çalışma süresi (puantaj ayarı) herkes için geçerlidir. Bir
 * kişiye ya da bir role bunlardan daha dar sınır verilebilir: haftalık en
 * fazla süre, günlük en fazla süre, en az dinlenme, üst üste en fazla gün,
 * çalışabildiği günler ve istasyonlar. Haftalık hedef süre plan için bir
 * hedeftir (yarı zamanlı 20 saat gibi), sınır değildir.
 *
 * Öncelik: kişi > rol > işletme. Kişi ve rol sınırları işletmeninkini yalnızca
 * daraltabilir; daha geniş bir değer kaydedilmez, işletme kuralı sonradan
 * daralırsa hesapta işletmeninki geçerlidir.
 *
 * Üst yarı saf mantıktır; alt yarı kayıtları yükler.
 */
import { tmsg } from '../i18n/msg';
import type { Tx } from '../db/prisma.service';
import { DEFAULT_TIMESHEET_SETTINGS } from '../timesheet/timesheet';
import { DEFAULT_PLANNING_RULES, PlanningRuleValues } from './planning-rules';

export type WorkModeKey = 'FULL_TIME' | 'PART_TIME' | 'ON_CALL';
export const WORK_MODE_LABEL: Record<WorkModeKey, string> = { FULL_TIME: 'Tam zamanlı', PART_TIME: 'Yarı zamanlı', ON_CALL: 'Çağrı üzerine' };

export type LimitSource = 'PERSON' | 'ROLE' | 'BUSINESS';
export const LIMIT_SOURCE_LABEL: Record<LimitSource, string> = { PERSON: 'kişi', ROLE: 'rol', BUSINESS: 'işletme' };

export interface LimitValues {
  workMode: WorkModeKey | null;
  weeklyTargetMinutes: number | null;
  weeklyMaxMinutes: number | null;
  dailyMaxMinutes: number | null;
  minRestHours: number | null;
  maxConsecutiveDays: number | null;
  /** ISO hafta günleri (1 Pazartesi … 7 Pazar); boş: her gün. */
  workDays: number[];
  /** İlki ana istasyon. */
  stationIds: string[];
}

export const EMPTY_LIMITS: LimitValues = {
  workMode: null,
  weeklyTargetMinutes: null,
  weeklyMaxMinutes: null,
  dailyMaxMinutes: null,
  minRestHours: null,
  maxConsecutiveDays: null,
  workDays: [],
  stationIds: [],
};

export interface BusinessLimits {
  /** Haftalık normal çalışma (dakika); null: denetlenmez. */
  weeklyLimitMinutes: number | null;
  rules: PlanningRuleValues;
}

export const DEFAULT_BUSINESS_LIMITS: BusinessLimits = {
  weeklyLimitMinutes: DEFAULT_TIMESHEET_SETTINGS.weeklyLimitMinutes,
  rules: DEFAULT_PLANNING_RULES,
};

export interface Sourced<T> {
  value: T;
  source: LimitSource;
}

export interface EffectiveLimits {
  workMode: Sourced<WorkModeKey | null>;
  weeklyTargetMinutes: Sourced<number | null>;
  /** Haftalık sınır: kişi/rol en fazla süresi ile işletmenin normal çalışmasının küçüğü. */
  weeklyMaxMinutes: Sourced<number | null>;
  dailyMaxMinutes: Sourced<number | null>;
  workDays: Sourced<number[]>;
  stationIds: Sourced<string[]>;
  /** İşletme kurallarının kişiye göre daraltılmış hali (dinlenme ve ardışık gün). */
  rules: PlanningRuleValues;
  minRestSource: LimitSource;
  consecutiveSource: LimitSource;
}

function pick<T>(person: T | null | undefined, role: T | null | undefined, empty: (v: T) => boolean): { value: T | null; source: LimitSource } {
  if (person !== null && person !== undefined && !empty(person)) return { value: person, source: 'PERSON' };
  if (role !== null && role !== undefined && !empty(role)) return { value: role, source: 'ROLE' };
  return { value: null, source: 'BUSINESS' };
}

const never = () => false;
const emptyList = (v: unknown[]) => v.length === 0;

/** Kişi > rol > işletme; yalnızca daraltır (saf mantık). */
export function effectiveLimits(person: Partial<LimitValues> | null, role: Partial<LimitValues> | null, business: BusinessLimits): EffectiveLimits {
  const workMode = pick(person?.workMode, role?.workMode, never);
  const target = pick(person?.weeklyTargetMinutes, role?.weeklyTargetMinutes, never);
  const weekly = pick(person?.weeklyMaxMinutes, role?.weeklyMaxMinutes, never);
  const daily = pick(person?.dailyMaxMinutes, role?.dailyMaxMinutes, never);
  const rest = pick(person?.minRestHours, role?.minRestHours, never);
  const consecutive = pick(person?.maxConsecutiveDays, role?.maxConsecutiveDays, never);
  const workDays = pick(person?.workDays, role?.workDays, emptyList);
  const stations = pick(person?.stationIds, role?.stationIds, emptyList);

  let weeklyMax: Sourced<number | null> = { value: business.weeklyLimitMinutes, source: 'BUSINESS' };
  if (weekly.value !== null && (business.weeklyLimitMinutes === null || weekly.value < business.weeklyLimitMinutes)) weeklyMax = { value: weekly.value, source: weekly.source };

  const rules: PlanningRuleValues = { ...business.rules };
  let minRestSource: LimitSource = 'BUSINESS';
  if (rest.value !== null && rest.value > rules.minRestHours) {
    rules.minRestHours = rest.value;
    minRestSource = rest.source;
  }
  let consecutiveSource: LimitSource = 'BUSINESS';
  if (consecutive.value !== null && (rules.maxConsecutiveDays === null || consecutive.value < rules.maxConsecutiveDays)) {
    rules.maxConsecutiveDays = consecutive.value;
    consecutiveSource = consecutive.source;
  }
  const targetValue = target.value !== null && weeklyMax.value !== null ? Math.min(target.value, weeklyMax.value) : target.value;
  return {
    workMode: { value: workMode.value, source: workMode.source },
    weeklyTargetMinutes: { value: targetValue, source: target.source },
    weeklyMaxMinutes: weeklyMax,
    dailyMaxMinutes: { value: daily.value, source: daily.source },
    workDays: { value: workDays.value ?? [], source: workDays.source },
    stationIds: { value: stations.value ?? [], source: stations.source },
    rules,
    minRestSource,
    consecutiveSource,
  };
}

/**
 * Kaydedilecek kişi/rol sınırını işletme kurallarına göre denetler. Hata
 * metinlerini döner (boşsa geçerli). `businesses`: kişinin çalıştığı (rolde
 * hesabın) işletmelerin kuralları; en dar olanına göre bakılır.
 */
export function validateLimits(v: LimitValues, businesses: { name: string; limits: BusinessLimits }[]): string[] {
  const errors: string[] = [];
  for (const b of businesses) {
    const w = b.limits.weeklyLimitMinutes;
    if (v.weeklyMaxMinutes !== null && w !== null && v.weeklyMaxMinutes > w) {
      errors.push(tmsg('Haftalık en fazla süre {isletme} işletmesinin haftalık normal çalışmasını ({saat} saat) aşamaz.', { isletme: b.name, saat: w / 60 }));
    }
    if (v.minRestHours !== null && v.minRestHours < b.limits.rules.minRestHours) {
      errors.push(tmsg('En az dinlenme {isletme} işletmesinin kuralından ({saat} saat) kısa olamaz.', { isletme: b.name, saat: b.limits.rules.minRestHours }));
    }
    const c = b.limits.rules.maxConsecutiveDays;
    if (v.maxConsecutiveDays !== null && c !== null && v.maxConsecutiveDays > c) {
      errors.push(tmsg('Üst üste en fazla gün {isletme} işletmesinin kuralını ({gun} gün) aşamaz.', { isletme: b.name, gun: c }));
    }
  }
  if (v.weeklyTargetMinutes !== null && v.weeklyMaxMinutes !== null && v.weeklyTargetMinutes > v.weeklyMaxMinutes) {
    errors.push(tmsg('Haftalık hedef süre haftalık en fazla süreden büyük olamaz.'));
  }
  if (v.dailyMaxMinutes !== null && v.weeklyMaxMinutes !== null && v.dailyMaxMinutes > v.weeklyMaxMinutes) {
    errors.push(tmsg('Günlük en fazla süre haftalık en fazla süreden büyük olamaz.'));
  }
  if (new Set(v.workDays).size !== v.workDays.length) errors.push(tmsg('Çalışabildiği günler tekrar edemez.'));
  if (new Set(v.stationIds).size !== v.stationIds.length) errors.push(tmsg('İstasyonlar tekrar edemez.'));
  return [...new Set(errors)];
}

/** Hiçbir alan dolu değilse kayıt tutulmaz. */
export function isEmptyLimits(v: LimitValues & { note?: string | null }): boolean {
  return (
    v.workMode === null &&
    v.weeklyTargetMinutes === null &&
    v.weeklyMaxMinutes === null &&
    v.dailyMaxMinutes === null &&
    v.minRestHours === null &&
    v.maxConsecutiveDays === null &&
    v.workDays.length === 0 &&
    v.stationIds.length === 0 &&
    !v.note
  );
}

/** Bu gün (ISO hafta günü) kişinin çalışabildiği günlerden mi? */
export function worksOnWeekday(limits: Pick<EffectiveLimits, 'workDays'>, weekday: number): boolean {
  const days = limits.workDays.value;
  return days.length === 0 || days.includes(weekday);
}

// ---------------------------------------------------------------------------
// Veritabanı
// ---------------------------------------------------------------------------

type LimitRow = {
  membershipId: string | null;
  roleId: string | null;
  workMode: WorkModeKey | null;
  weeklyTargetMinutes: number | null;
  weeklyMaxMinutes: number | null;
  dailyMaxMinutes: number | null;
  minRestHours: number | null;
  maxConsecutiveDays: number | null;
  workDays: number[];
  stationIds: string[];
};

export const rowValues = (r: LimitRow | null): LimitValues | null =>
  r
    ? {
        workMode: r.workMode,
        weeklyTargetMinutes: r.weeklyTargetMinutes,
        weeklyMaxMinutes: r.weeklyMaxMinutes,
        dailyMaxMinutes: r.dailyMaxMinutes,
        minRestHours: r.minRestHours,
        maxConsecutiveDays: r.maxConsecutiveDays,
        workDays: r.workDays,
        stationIds: r.stationIds,
      }
    : null;

/** İşletmenin planlama kuralları ve haftalık normal çalışması. */
export async function businessLimitsOf(tx: Tx, businessId: string): Promise<BusinessLimits> {
  const [rule, ts] = await Promise.all([
    tx.planningRule.findUnique({ where: { businessId } }),
    tx.timesheetSettings.findFirst({ where: { businessId }, select: { weeklyLimitMinutes: true } }),
  ]);
  return {
    weeklyLimitMinutes: ts ? ts.weeklyLimitMinutes : DEFAULT_TIMESHEET_SETTINGS.weeklyLimitMinutes,
    rules: rule ? { minRestHours: rule.minRestHours, restMode: rule.restMode, maxConsecutiveDays: rule.maxConsecutiveDays, consecutiveMode: rule.consecutiveMode } : DEFAULT_PLANNING_RULES,
  };
}

/** Kişilerin etkin sınırları (bir işletmenin kurallarına göre), tek sorguyla. */
export async function loadEffectiveLimits(tx: Tx, membershipIds: string[], business: BusinessLimits): Promise<Map<string, EffectiveLimits>> {
  const out = new Map<string, EffectiveLimits>();
  if (!membershipIds.length) return out;
  const members = await tx.membership.findMany({ where: { id: { in: membershipIds } }, select: { id: true, roleId: true } });
  const roleIds = [...new Set(members.map((m) => m.roleId))];
  const rows = (await tx.planningLimit.findMany({
    where: { OR: [{ membershipId: { in: membershipIds } }, { roleId: { in: roleIds } }] },
  })) as LimitRow[];
  const byPerson = new Map(rows.filter((r) => r.membershipId).map((r) => [r.membershipId!, r]));
  const byRole = new Map(rows.filter((r) => r.roleId).map((r) => [r.roleId!, r]));
  for (const m of members) {
    out.set(m.id, effectiveLimits(rowValues(byPerson.get(m.id) ?? null), rowValues(byRole.get(m.roleId) ?? null), business));
  }
  return out;
}
