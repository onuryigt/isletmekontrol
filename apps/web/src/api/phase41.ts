/** 41. aşama tipleri: mola kuralları, fazla mesai, düzeltmeler, onay kutusu, planlama ayarları. */

export type AllowanceSource = 'MEMBER' | 'ROLE' | 'RULE' | 'BUSINESS' | 'NONE';

export interface BreakAllowanceUsage {
  source: AllowanceSource;
  /** Günlük toplam mola hakkı; sınır yoksa null. */
  dailyMinutes: number | null;
  maxBreaks: number | null;
  extraMinutes: number;
  extraBreaks: number;
  usedMinutes: number;
  usedCount: number;
  remainingMinutes: number | null;
  exceededMinutes: number;
  exhausted: boolean;
  sourceLabel?: string;
  roleName?: string;
}

export interface BreakRule {
  id: string;
  businessId: string;
  minShiftMinutes: number;
  maxShiftMinutes: number | null;
  breakMinutes: number;
  maxBreaks: number | null;
  archived: boolean;
  rangeLabel: string;
}

export interface BreakAllowanceRow {
  id: string;
  target: 'BUSINESS' | 'ROLE' | 'MEMBER';
  dailyMinutes: number;
  maxBreaks: number | null;
  updatedAt: string;
}
export interface BreakAllowanceList {
  business: BreakAllowanceRow | null;
  roles: (BreakAllowanceRow & { roleId: string; roleName: string })[];
  members: (BreakAllowanceRow & { membershipId: string; personName: string; roleName: string | null })[];
  counts: { total: number; business: number; role: number; member: number };
}
export interface EffectiveAllowance {
  businessId: string | null;
  businesses: { id: string; name: string }[];
  allowance: BreakAllowanceUsage | null;
  own: { id: string; dailyMinutes: number; maxBreaks: number | null } | null;
  canManage: boolean;
}

export interface AttendancePolicy {
  breaksEnabled?: boolean;
  businessId: string;
  saved: boolean;
  canManage: boolean;
  breakNotifyEnabled: boolean;
  forgottenBreakMinutes: number;
  breakBlockOnExhausted: boolean;
  secondConfirmEnabled: boolean;
  earlyCheckInMinutes: number;
  lateCheckOutMinutes: number;
  earlyCheckOutMinutes: number;
  codeEntryEnabled: boolean;
  codeMaxAttempts: number;
  codeLockSeconds: number;
}

export type OvertimeStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';
export interface OvertimeRow {
  id: string;
  branchId: string;
  branchName: string;
  membershipId: string;
  personName: string;
  attendanceRecordId: string | null;
  workDate: string;
  plannedEndAt: string | null;
  declaredMinutes: number;
  approvedMinutes: number | null;
  adjusted: boolean;
  status: OvertimeStatus;
  statusLabel: string;
  source: 'CLOCK_OUT' | 'SELF' | 'MANAGER';
  sourceLabel: string;
  note: string | null;
  decisionNote: string | null;
  decidedByName: string | null;
  decidedAt: string | null;
  createdAt: string;
  own: boolean;
  canDecide: boolean;
  canCancel: boolean;
}
export interface OvertimeList {
  from: string;
  to: string;
  rows: OvertimeRow[];
  summary: {
    total: number;
    pending: { count: number; minutes: number };
    approved: { count: number; minutes: number; adjusted: number };
    rejected: { count: number; minutes: number };
    cancelled: { count: number };
  };
  people: { membershipId: string; personName: string; count: number; approvedMinutes: number; pendingMinutes: number }[];
}
export interface BulkResult {
  done: number;
  failed: number;
  results: { id: string; ok: boolean; message?: string }[];
}

export interface CorrectionRow {
  id: string;
  branchId: string;
  branchName: string;
  membershipId: string;
  personName: string;
  attendanceRecordId: string | null;
  kind: 'CREATE' | 'UPDATE' | 'DELETE';
  kindLabel: string;
  status: 'APPLIED' | 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';
  statusLabel: string;
  /** `department`: bölümün adı; `null` bölümsüz, yoksa bölüm değişmedi. */
  oldValues: { clockInAt?: string | null; clockOutAt?: string | null; note?: string | null; department?: string | null } | null;
  newValues: { clockInAt?: string | null; clockOutAt?: string | null; note?: string | null; department?: string | null } | null;
  reason: string;
  requestedByName: string | null;
  decidedByName: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
  createdAt: string;
  own: boolean;
  canDecide: boolean;
  canCancel: boolean;
}

/** İkinci onay sorusu: 409 `CONFIRM_REQUIRED` yanıtının gövdesi. */
export interface ConfirmRequired {
  code: 'CONFIRM_REQUIRED';
  kind: 'EARLY_IN' | 'LATE_OUT' | 'EARLY_OUT';
  minutes: number;
  message: string;
  shift: { startsAt: string; endsAt: string };
  ticket: string | null;
}

// ---- Gün içi talepler ve birleşik onay kutusu ----

export type OperationalKind = 'BREAK_EXTENSION' | 'EXTRA_BREAK' | 'EARLY_LEAVE' | 'LATE_EXCUSE';
export type OperationalStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'EXPIRED' | 'CANCELLED';
export interface OperationalRequest {
  id: string;
  branchId: string;
  branchName: string;
  membershipId: string;
  personName: string;
  kind: OperationalKind;
  kindLabel: string;
  status: OperationalStatus;
  statusLabel: string;
  workDate: string;
  minutes: number | null;
  grantedMinutes: number | null;
  note: string | null;
  decisionNote: string | null;
  decidedByName: string | null;
  decidedAt: string | null;
  expiresAt: string;
  createdAt: string;
  own: boolean;
  canDecide: boolean;
  canCancel: boolean;
}

export type ApprovalTab = 'leaves' | 'shift-requests' | 'open-shifts' | 'overtime' | 'corrections' | 'operational';
export interface ApprovalTabInfo {
  key: ApprovalTab;
  label: string;
  available: boolean;
  count: number;
  bulkable: boolean;
}
export interface ApprovalSummary {
  total: number;
  tabs: ApprovalTabInfo[];
}
export interface ApprovalItem {
  id: string;
  tab: ApprovalTab;
  kind: string;
  kindLabel: string;
  membershipId: string | null;
  personName: string;
  branchName: string;
  detail: string;
  startsAt: string | null;
  endsAt: string | null;
  date: string | null;
  endDate: string | null;
  minutes: number | null;
  note: string | null;
  warning: string | null;
  createdAt: string;
  expiresAt: string | null;
  canDecide: boolean;
  bulkable: boolean;
  link: string;
  openShiftId: string | null;
  unavailable?: boolean;
  rejectReasonRequired?: boolean;
}
export interface ApprovalList {
  items: ApprovalItem[];
  count: number;
}
export interface ApprovalBulkResult {
  tab: ApprovalTab;
  decision: 'APPROVED' | 'REJECTED';
  done: number;
  failed: number;
  results: { id: string; ok: boolean; message: string | null }[];
}

// --- Çalışma saatleri raporu ve vardiya listesi ---

export interface WorkingHoursFigures {
  plannedMinutes: number;
  presenceMinutes: number;
  breakMinutes: number;
  activeMinutes: number;
  limitedMinutes: number;
  differenceMinutes: number;
}
export interface WorkingHoursDay extends WorkingHoursFigures {
  day: string;
  shiftCount: number;
  recordCount: number;
}
/** Bir bölümde çalışılan süre; bölümsüz süre `departmentId: null`. */
export interface DepartmentHours {
  departmentId: string | null;
  departmentName: string | null;
  recordCount: number;
  presenceMinutes: number;
  breakMinutes: number;
  activeMinutes: number;
}
export interface WorkingHoursRow extends WorkingHoursFigures {
  membershipId: string;
  personName: string;
  roleId: string;
  roleName: string;
  branchNames: string[];
  shiftCount: number;
  workedDays: number;
  missedShifts: number;
  days: WorkingHoursDay[];
  /** Dönemde hiç bölüm seçilmemişse boş; eski sunucuda yok. */
  departments?: DepartmentHours[];
}
export interface WorkingHoursReport {
  from: string;
  to: string;
  timeZone: string;
  scope: 'own' | 'branches';
  roles: { id: string; name: string }[];
  rows: WorkingHoursRow[];
  totals: WorkingHoursFigures & { people: number; shiftCount: number; missedShifts: number };
  departments?: (DepartmentHours & { people: number })[];
}

export interface ShiftListCell {
  text: string;
  minutes: number;
  items: { startsAt: string; endsAt: string; branchName: string; note: string | null }[];
}
export interface ShiftListRow {
  membershipId: string;
  personName: string;
  roleId: string;
  roleName: string;
  shiftCount: number;
  totalMinutes: number;
  cells: Record<string, ShiftListCell>;
}
export interface ShiftList {
  from: string;
  to: string;
  timeZone: string;
  days: string[];
  title: string;
  roles: { id: string; name: string }[];
  rows: ShiftListRow[];
  dayTotals: Record<string, { people: number; minutes: number }>;
  totals: { people: number; shiftCount: number; totalMinutes: number };
}

// --- Planlama ayarları (41. aşama, 6) ---

export type PlanningMode = 'WARN' | 'BLOCK';
export interface Station {
  id: string;
  businessId: string;
  name: string;
  color: string | null;
  sortOrder: number;
  archived: boolean;
}
export interface QuickShift {
  id: string;
  businessId: string;
  name: string;
  startMinute: number;
  endMinute: number;
  start: string;
  end: string;
  overnight: boolean;
  durationMinutes: number;
  stationId: string | null;
  stationName: string | null;
  sortOrder: number;
  archived: boolean;
}
export interface StaffingRule {
  id: string;
  branchId: string;
  weekday: number | null;
  startMinute: number;
  endMinute: number;
  start: string;
  end: string;
  minPeople: number;
  maxPeople: number | null;
  mode: PlanningMode;
  modeLabel: string;
  note: string | null;
  label: string;
  archived: boolean;
}
export interface PlanningRuleValues {
  minRestHours: number;
  restMode: PlanningMode;
  maxConsecutiveDays: number | null;
  consecutiveMode: PlanningMode;
  /** Haftalık saat sınırı aşılınca. Eski sunucuda yok. */
  weeklyMode?: PlanningMode;
  /** Kişi ya da rolün günlük saat sınırı aşılınca. Eski sunucuda yok. */
  dailyMode?: PlanningMode;
}
export interface PlanningRules extends PlanningRuleValues {
  businessId: string;
  saved: boolean;
  canManage: boolean;
  defaults: PlanningRuleValues;
}
/** Son haftalarda sık yazılmış, hazır vardiyası olmayan saatler. */
export interface QuickShiftSuggestions {
  businessId: string;
  weeks: number;
  since: string;
  items: { startMinute: number; endMinute: number; start: string; end: string; overnight: boolean; durationMinutes: number; count: number }[];
}
/** Satışa göre kadro ihtiyacı önerisi; hiçbiri kendiliğinden kaydedilmez. */
export interface StaffingSuggestion {
  weekdays: number[];
  startMinute: number;
  endMinute: number;
  minPeople: number;
  hourlyNet: number;
  plannedPeople: number;
}
export interface StaffingSuggestions {
  branchId: string;
  weeks: number;
  currency: string;
  status: 'OK' | 'NO_SALES_ACCESS' | 'NO_SALES' | 'FEW_DAYS' | 'NO_SHIFTS';
  perPersonHour: number | null;
  items: StaffingSuggestion[];
}
export interface StaffingGaps {
  branchId: string;
  weekStart: string;
  ruleCount: number;
  under: number;
  over: number;
  items: { ruleId: string; day: string; kind: 'UNDER' | 'OVER'; start: string; end: string; required: number; planned: number; mode: PlanningMode; message: string }[];
}
