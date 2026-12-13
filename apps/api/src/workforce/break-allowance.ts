/**
 * Günlük mola hakkı (41. aşama, saf mantık: veritabanına dokunmaz).
 *
 * Bir kişinin o günkü toplam mola hakkı şu sırayla çözülür:
 *   1. kişiye özel tanım,
 *   2. rolünün tanımı,
 *   3. o günkü vardiyasının uzunluğuna uyan kural (alt sınır dahil, üst hariç),
 *   4. işletmenin genel tanımı,
 *   5. hiçbiri yoksa sınır yok (yalnızca tek molanın "uzun mola" sınırı işler).
 * 0 dakika geçerli bir değerdir: "mola hakkı yok".
 */
import { breakMinutes } from './breaks';

export interface EntitlementRule {
  id: string;
  minShiftMinutes: number;
  maxShiftMinutes: number | null;
  breakMinutes: number;
  maxBreaks: number | null;
}

export interface AllowanceRow {
  target: 'BUSINESS' | 'ROLE' | 'MEMBER';
  roleId: string | null;
  membershipId: string | null;
  dailyMinutes: number;
  maxBreaks: number | null;
}

export type AllowanceSource = 'MEMBER' | 'ROLE' | 'RULE' | 'BUSINESS' | 'NONE';

export interface ResolvedAllowance {
  /** Günlük toplam mola hakkı (dakika); null: sınır yok. */
  dailyMinutes: number | null;
  /** Günlük en fazla mola sayısı; null: sınırsız. */
  maxBreaks: number | null;
  source: AllowanceSource;
  ruleId: string | null;
}

export const ALLOWANCE_SOURCE_LABEL: Record<AllowanceSource, string> = {
  MEMBER: 'Kişiye özel',
  ROLE: 'Rol',
  RULE: 'Vardiya uzunluğu kuralı',
  BUSINESS: 'İşletme geneli',
  NONE: 'Tanımsız',
};

/** İki aralık kesişiyor mu? (üst sınır hariç; null: sonsuz) */
export function rulesOverlap(
  a: Pick<EntitlementRule, 'minShiftMinutes' | 'maxShiftMinutes'>,
  b: Pick<EntitlementRule, 'minShiftMinutes' | 'maxShiftMinutes'>,
): boolean {
  const aMax = a.maxShiftMinutes ?? Infinity;
  const bMax = b.maxShiftMinutes ?? Infinity;
  return a.minShiftMinutes < bMax && b.minShiftMinutes < aMax;
}

export function matchRule<R extends EntitlementRule>(rules: readonly R[], shiftMinutes: number | null): R | null {
  if (shiftMinutes === null) return null;
  return rules.find((r) => shiftMinutes >= r.minShiftMinutes && (r.maxShiftMinutes === null || shiftMinutes < r.maxShiftMinutes)) ?? null;
}

export function resolveAllowance(input: {
  membershipId: string;
  roleId: string;
  allowances: readonly AllowanceRow[];
  rules: readonly EntitlementRule[];
  /** O günkü planlı vardiyanın uzunluğu; vardiya yoksa null. */
  shiftMinutes: number | null;
}): ResolvedAllowance {
  const member = input.allowances.find((a) => a.target === 'MEMBER' && a.membershipId === input.membershipId);
  if (member) return { dailyMinutes: member.dailyMinutes, maxBreaks: member.maxBreaks, source: 'MEMBER', ruleId: null };
  const role = input.allowances.find((a) => a.target === 'ROLE' && a.roleId === input.roleId);
  if (role) return { dailyMinutes: role.dailyMinutes, maxBreaks: role.maxBreaks, source: 'ROLE', ruleId: null };
  const rule = matchRule(input.rules, input.shiftMinutes);
  if (rule) return { dailyMinutes: rule.breakMinutes, maxBreaks: rule.maxBreaks, source: 'RULE', ruleId: rule.id };
  const business = input.allowances.find((a) => a.target === 'BUSINESS');
  if (business) return { dailyMinutes: business.dailyMinutes, maxBreaks: business.maxBreaks, source: 'BUSINESS', ruleId: null };
  return { dailyMinutes: null, maxBreaks: null, source: 'NONE', ruleId: null };
}

export interface AllowanceUsage extends ResolvedAllowance {
  /** Yönetici onayıyla o güne eklenen süre ve mola sayısı (mola uzatma / ek mola). */
  extraMinutes: number;
  extraBreaks: number;
  usedMinutes: number;
  usedCount: number;
  /** Kalan süre; sınır yoksa null. */
  remainingMinutes: number | null;
  /** Aşılan süre (0: aşılmadı). */
  exceededMinutes: number;
  /** Yeni mola başlatılamaz: süre ya da adet doldu. */
  exhausted: boolean;
}

export function allowanceUsage(
  resolved: ResolvedAllowance,
  breaks: readonly { startedAt: Date; endedAt: Date | null }[],
  now: Date,
  extra: { minutes?: number; breaks?: number } = {},
): AllowanceUsage {
  const usedMinutes = breaks.reduce((s, b) => s + breakMinutes(b, now), 0);
  const usedCount = breaks.length;
  const extraMinutes = extra.minutes ?? 0;
  const extraBreaks = extra.breaks ?? 0;
  const limit = resolved.dailyMinutes === null ? null : resolved.dailyMinutes + extraMinutes;
  const countLimit = resolved.maxBreaks === null ? null : resolved.maxBreaks + extraBreaks;
  const remainingMinutes = limit === null ? null : Math.max(0, limit - usedMinutes);
  const exceededMinutes = limit === null ? 0 : Math.max(0, usedMinutes - limit);
  const exhausted = (limit !== null && usedMinutes >= limit) || (countLimit !== null && usedCount >= countLimit);
  return { ...resolved, extraMinutes, extraBreaks, usedMinutes, usedCount, remainingMinutes, exceededMinutes, exhausted };
}

/** Aşım kademeleri: aşıldı, 15 dk aşıldı, 30 dk aşıldı. */
export const ALERT_STEPS = [0, 15, 30] as const;

/** Aşım dakikasına göre bildirim kademesi (0: aşım yok). `over` 0 ise ve sınır dolduysa da 0 döner. */
export function alertLevelFor(overMinutes: number): number {
  if (overMinutes <= 0) return 0;
  let level = 0;
  for (const step of ALERT_STEPS) if (overMinutes > step) level += 1;
  return level;
}
