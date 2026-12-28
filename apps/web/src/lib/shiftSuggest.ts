/**
 * Kişi ve rol planlama sınırları ile kural tabanlı vardiya önerisi
 * (56. aşama): yanıt tipleri, sorgular ve ortak biçimler.
 */
import { qs } from './notices';
import { useAccountQuery } from './queries';
import { currentLocale, t, tx } from '../i18n';

export type WorkMode = 'FULL_TIME' | 'PART_TIME' | 'ON_CALL';
export type LimitSource = 'PERSON' | 'ROLE' | 'BUSINESS';

export const WORK_MODE_LABEL: Record<WorkMode, string> = { FULL_TIME: tx('Tam zamanlı'), PART_TIME: tx('Yarı zamanlı'), ON_CALL: tx('Çağrı üzerine') };
export const LIMIT_SOURCE_LABEL: Record<LimitSource, string> = { PERSON: tx('kişiye özel'), ROLE: tx('rolden'), BUSINESS: tx('işletmeden') };
export const WEEKDAYS: { n: number; short: string }[] = [
  { n: 1, short: tx('Pzt') },
  { n: 2, short: tx('Sal') },
  { n: 3, short: tx('Çar') },
  { n: 4, short: tx('Per') },
  { n: 5, short: tx('Cum') },
  { n: 6, short: tx('Cmt') },
  { n: 7, short: tx('Paz') },
];

export interface LimitRow {
  workMode: WorkMode | null;
  weeklyTargetMinutes: number | null;
  weeklyMaxMinutes: number | null;
  dailyMaxMinutes: number | null;
  minRestHours: number | null;
  maxConsecutiveDays: number | null;
  workDays: number[];
  stationIds: string[];
  note: string | null;
  updatedAt?: string;
}

export interface Sourced<T> {
  value: T;
  source: LimitSource;
}

export interface Station {
  id: string;
  name: string;
  businessId: string;
}

export interface PersonLimits {
  membershipId: string;
  personName: string;
  roleId: string;
  roleName: string;
  canEdit: boolean;
  person: LimitRow | null;
  role: LimitRow | null;
  business: { weeklyLimitMinutes: number | null; minRestHours: number; maxConsecutiveDays: number | null; businesses: string[] };
  effective: {
    workMode: Sourced<WorkMode | null>;
    weeklyTargetMinutes: Sourced<number | null>;
    weeklyMaxMinutes: Sourced<number | null>;
    dailyMaxMinutes: Sourced<number | null>;
    workDays: Sourced<number[]>;
    stationIds: Sourced<string[]>;
    minRestHours: Sourced<number>;
    maxConsecutiveDays: Sourced<number | null>;
  };
  stations: Station[];
}

export interface RoleLimits {
  canEdit: boolean;
  roles: { id: string; name: string; isOwner: boolean; members: number; limits: LimitRow | null }[];
  stations: Station[];
}

export interface SuggestionItem {
  key: string;
  membershipId: string;
  personName: string;
  day: string;
  weekday: number;
  startsAt: string;
  endsAt: string;
  minutes: number;
  quickShiftId: string | null;
  label: string | null;
  stationId: string | null;
  stationName: string | null;
  reasons: string[];
  kind: 'STAFFING' | 'TARGET';
  ruleId: string | null;
  start: string;
  end: string;
}

export interface SuggestionPreview {
  branchId: string;
  branchName: string;
  weekStart: string;
  timeZone: string;
  summary: string;
  counts: { items: number; minutes: number; people: number; uncovered: number; staffingRules: number; quickShifts: number; staff: number };
  items: SuggestionItem[];
  uncovered: { ruleId: string; day: string; start: string; end: string; required: number; planned: number; message: string }[];
  people: { membershipId: string; personName: string; plannedMinutes: number; suggestedMinutes: number; targetMinutes: number | null; limitMinutes: number | null }[];
  /** Adayın elenme nedenine göre sayılar. */
  skipped: Record<string, number>;
}

export interface SuggestionRun {
  id: string;
  weekStart: string;
  status: 'APPLIED' | 'UNDONE';
  shiftCount: number;
  minutes: number;
  notified: number;
  removed: number;
  kept: number;
  createdAt: string;
  createdByName: string | null;
  undoneAt: string | null;
  undoneByName: string | null;
  canUndo: boolean;
  /** Eski öneri yeniden taslağa açılabilir. Eski sunucuda yok. */
  canReopen?: boolean;
  /** draft: öneriler taslağa yazıldı (yayınlanmadı). Eski kayıtlarda yok. */
  target?: 'draft' | 'publish';
}

/** Öneriyi taslağa yazma sonucu. */
export interface SuggestionDraftResult {
  id: string | null;
  target: 'draft';
  created: number;
  minutes: number;
  warningCount: number;
  skipped: { membershipId: string; personName: string; startsAt: string; endsAt: string; reason: string }[];
  skippedCount: number;
}

export const SUGGEST_INVALIDATE = ['shift-suggestion-runs', 'shifts', 'shift-week-summary', 'shift-issues', 'planning-limits', 'shift-drafts'];

export const usePersonLimits = (membershipId: string | undefined, enabled = true) =>
  useAccountQuery<PersonLimits>('planning-limits', `/planning/limits/people/${membershipId}`, !!membershipId && enabled, ['person', membershipId]);
export const useRoleLimits = (enabled = true) => useAccountQuery<RoleLimits>('planning-limits', '/planning/limits/roles', enabled, ['roles']);
export const useSuggestionRuns = (branchId: string | undefined, weekStart: string, enabled = true) =>
  useAccountQuery<SuggestionRun[]>('shift-suggestion-runs', `/shift-suggestions${qs({ branchId, weekStart })}`, !!branchId && enabled, [branchId, weekStart]);

/** "37,5 sa" biçiminde saat; boşsa tire. */
export function fmtHours(minutes: number | null | undefined): string {
  if (minutes === null || minutes === undefined) return '-';
  const h = minutes / 60;
  return t('{n} sa', { n: h.toLocaleString(currentLocale(), { maximumFractionDigits: 1 }) });
}

/** Saat metnini (ör. "37,5") dakikaya çevirir; boşsa null, geçersizse NaN. */
export function hoursToMinutes(text: string): number | null {
  const t = text.trim().replace(',', '.');
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 60) : Number.NaN;
}

export function minutesToHoursText(minutes: number | null | undefined): string {
  if (minutes === null || minutes === undefined) return '';
  return (minutes / 60).toLocaleString(currentLocale(), { maximumFractionDigits: 2, useGrouping: false });
}

/** Kişinin haftalık hedefi/sınırı için ızgaradaki kısa metin. */
export function targetText(p: { plannedMinutes?: number; targetMinutes?: number | null } | undefined): string {
  if (!p || p.targetMinutes === null || p.targetMinutes === undefined) return t('Hedef yok');
  return t('Hedef {sure}', { sure: fmtHours(p.targetMinutes) });
}
