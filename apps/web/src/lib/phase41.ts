/** 41. aşama sorguları (ayrı dosya: ortak `queries.ts` ile çakışmasın). */
import { ApiError } from '../api/client';
import type {
  ApprovalList,
  ApprovalSummary,
  ApprovalTab,
  AttendancePolicy,
  BreakAllowanceList,
  BreakRule,
  ConfirmRequired,
  CorrectionRow,
  EffectiveAllowance,
  OperationalRequest,
  OvertimeList,
  OvertimeRow,
  PlanningRules,
  QuickShift,
  QuickShiftSuggestions,
  ShiftList,
  StaffingGaps,
  StaffingRule,
  StaffingSuggestions,
  Station,
  WorkingHoursReport,
} from '../api/phase41';
import { useAccountQuery } from './queries';
import { numberFormat, t, tx, signMark } from '../i18n';

function qs(params: Record<string, string | undefined>) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v) p.set(k, v);
  const s = p.toString();
  return s ? `?${s}` : '';
}

export const useBreakRules = (businessId?: string, archived = false, enabled = true) =>
  useAccountQuery<BreakRule[]>('break-rules', `/break-rules${qs({ businessId, archived: archived ? 'true' : undefined })}`, !!businessId && enabled, [businessId, archived]);
export const useBreakAllowances = (businessId?: string, enabled = true) =>
  useAccountQuery<BreakAllowanceList>('break-allowances', `/break-allowances${qs({ businessId })}`, !!businessId && enabled, [businessId]);
export const useEffectiveAllowance = (membershipId?: string, businessId?: string, enabled = true) =>
  useAccountQuery<EffectiveAllowance>('break-allowances', `/break-allowances/effective${qs({ membershipId, businessId })}`, !!membershipId && enabled, ['effective', membershipId, businessId]);
export const useAttendancePolicy = (businessId?: string, enabled = true) =>
  useAccountQuery<AttendancePolicy>('attendance-policy', `/attendance-policy${qs({ businessId })}`, !!businessId && enabled, [businessId]);

export type OvertimeParams = { from?: string; to?: string; branchId?: string; membershipId?: string; status?: string };
export const useOvertime = (params: OvertimeParams, enabled = true) => useAccountQuery<OvertimeList>('overtime', `/overtime${qs(params)}`, enabled, [params]);
export const useMyOvertime = (enabled = true) => useAccountQuery<OvertimeRow[]>('overtime', '/overtime/mine', enabled, ['mine']);
export const useCorrections = (params: { status?: string; branchId?: string; membershipId?: string; attendanceRecordId?: string }, enabled = true) =>
  useAccountQuery<CorrectionRow[]>('attendance-corrections', `/attendance-corrections${qs(params)}`, enabled, [params]);

/** Hata ikinci onay sorusuysa gövdesini döndürür. */
export function confirmRequired(err: unknown): ConfirmRequired | null {
  if (err instanceof ApiError && err.code === 'CONFIRM_REQUIRED' && err.details && typeof err.details === 'object') return err.details as ConfirmRequired;
  return null;
}

export const minutesLabel = (m: number) => (m >= 60 ? (m % 60 ? t('{h} sa {m} dk', { h: Math.floor(m / 60), m: m % 60 }) : t('{h} sa', { h: Math.floor(m / 60) })) : t('{n} dk', { n: m }));
export const OVERTIME_KEYS = ['overtime', 'approvals', 'timesheet', 'attendance'];

// ---- Gün içi talepler ve birleşik onay kutusu ----

export const useApprovalSummary = (enabled = true) => useAccountQuery<ApprovalSummary>('approvals', '/approvals/summary', enabled, ['summary']);
export const useApprovals = (tab: ApprovalTab | undefined, enabled = true) => useAccountQuery<ApprovalList>('approvals', `/approvals${qs({ tab })}`, enabled, ['list', tab]);
export const useMyOperationalRequests = (enabled = true) => useAccountQuery<OperationalRequest[]>('operational-requests', '/operational-requests/mine', enabled, ['mine']);

/** Onay kutusunda karar sonrası yenilenecek listeler. */
export const APPROVAL_KEYS = ['approvals', 'overtime', 'attendance-corrections', 'operational-requests', 'leaves', 'shift-requests', 'open-shifts', 'shifts', 'attendance', 'timesheet', 'notifications', 'notifications-count'];

/** Onay kutusu sekmelerinin adres karşılıkları (`?sekme=`). */
export const APPROVAL_TAB_SLUG: Record<ApprovalTab, string> = {
  leaves: 'izin',
  'shift-requests': 'vardiya',
  'open-shifts': 'acik-vardiya',
  overtime: 'fazla-mesai',
  corrections: 'duzeltmeler',
  operational: 'gun-ici',
};
export const approvalTabOf = (slug: string | null): ApprovalTab | null => (Object.entries(APPROVAL_TAB_SLUG).find(([, s]) => s === slug)?.[0] as ApprovalTab | undefined) ?? null;

export type WorkingHoursParams = { from: string; to: string; branchId?: string; roleId?: string };
export const workingHoursPath = (p: WorkingHoursParams, format?: 'csv' | 'xlsx') => `/reports/working-hours${qs({ ...p, format })}`;
export const useWorkingHours = (p: WorkingHoursParams, enabled = true) => useAccountQuery<WorkingHoursReport>('working-hours', workingHoursPath(p), enabled, [p]);
export type ShiftListParams = { from: string; to: string; branchId?: string; roleId?: string };
export const shiftListPath = (p: ShiftListParams, format?: 'csv' | 'xlsx' | 'pdf', opts: { weekly?: boolean; signatures?: boolean } = {}) =>
  `/shift-list${qs({ ...p, format, weekly: opts.weekly === undefined ? undefined : String(opts.weekly), signatures: opts.signatures ? 'true' : undefined })}`;
export const useShiftList = (p: ShiftListParams, enabled = true) => useAccountQuery<ShiftList>('shift-list', shiftListPath(p), enabled, [p]);
/** Dakikayı saat olarak yazar: "7,5 sa", eksi değerlerde "−1,5 sa". */
export function hoursLabel(minutes: number): string {
  const h = Math.round((Math.abs(minutes) / 60) * 100) / 100;
  return t('{n} sa', { n: `${minutes < 0 ? signMark('−') : ''}${numberFormat({ maximumFractionDigits: 2 }).format(h)}` });
}

// --- Planlama ayarları ---
export const PLANNING_KEYS = ['planning', 'shifts'];
const archivedFlag = (archived: boolean) => (archived ? 'true' : undefined);
export const useStations = (businessId?: string, archived = false, enabled = true) =>
  useAccountQuery<Station[]>('planning', `/planning/stations${qs({ businessId, archived: archivedFlag(archived) })}`, !!businessId && enabled, ['stations', businessId, archived]);
export const useQuickShifts = (businessId?: string, archived = false, enabled = true) =>
  useAccountQuery<QuickShift[]>('planning', `/planning/quick-shifts${qs({ businessId, archived: archivedFlag(archived) })}`, !!businessId && enabled, ['quick-shifts', businessId, archived]);
export const useQuickShiftSuggestions = (businessId: string, enabled = true) =>
  useAccountQuery<QuickShiftSuggestions>('planning', `/planning/quick-shifts/suggestions${qs({ businessId })}`, !!businessId && enabled, ['quick-shift-suggestions', businessId]);
export const useStaffingRules = (branchId?: string, archived = false, enabled = true) =>
  useAccountQuery<StaffingRule[]>('planning', `/planning/staffing-rules${qs({ branchId, archived: archivedFlag(archived) })}`, !!branchId && enabled, ['staffing-rules', branchId, archived]);
export const useStaffingSuggestions = (branchId: string) =>
  useAccountQuery<StaffingSuggestions>('planning', `/planning/staffing-rules/suggestions${qs({ branchId })}`, !!branchId, ['staffing-suggestions', branchId]);
export const usePlanningRules = (businessId?: string, enabled = true) =>
  useAccountQuery<PlanningRules>('planning', `/planning/rules${qs({ businessId })}`, !!businessId && enabled, ['rules', businessId]);
export const useStaffingGaps = (branchId?: string, weekStart?: string, enabled = true) =>
  useAccountQuery<StaffingGaps>('shifts', `/planning/staffing-gaps${qs({ branchId, weekStart })}`, !!branchId && !!weekStart && enabled, ['staffing-gaps', branchId, weekStart]);
export const MODE_LABEL = { WARN: tx('Uyar'), BLOCK: tx('Engelle') } as const;
export const WEEKDAYS = [tx('Pazartesi'), tx('Salı'), tx('Çarşamba'), tx('Perşembe'), tx('Cuma'), tx('Cumartesi'), tx('Pazar')];
/** "08:30" → 510; okunamazsa null. */
export function minuteOf(clock: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(clock);
  if (!m) return null;
  const v = Number(m[1]) * 60 + Number(m[2]);
  return Number(m[1]) <= 24 && Number(m[2]) < 60 && v <= 1440 ? v : null;
}
