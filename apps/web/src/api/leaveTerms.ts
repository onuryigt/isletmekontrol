/** 40. aşama tipleri: izin bakiyesi, izin atama, izin ayarları, çalışma koşulları, hafta tatili. */
import type { LeaveType } from './types';

export interface LeaveTypeSetting {
  type: LeaveType;
  label: string;
  /** Ücretli izin: puantajda ve ücret tahmininde ücretli gün sayılır. */
  paid: boolean;
  /** Yıllık izin bakiyesinden düşer. */
  deductsBalance: boolean;
  /** Personel talep formunda seçilebilir; değilse yalnız yönetici atar. */
  requestable: boolean;
  default: { paid: boolean; deductsBalance: boolean; requestable: boolean };
  customized: boolean;
}

export interface LeavePolicy {
  daysTier1: number;
  daysTier2: number;
  daysTier3: number;
  minDaysYoungOld: number;
  waitFirstYear: boolean;
  maxCarryDays: number | null;
  excludeHolidays: boolean;
  defaultWeeklyDays: number;
  defaultDailyMinutes: number;
  defaultPaidWeeklyOff: boolean;
}

export interface LeaveSettings {
  types: LeaveTypeSetting[];
  policy: LeavePolicy;
  defaults: LeavePolicy;
  policyCustomized: boolean;
  legalNote: string;
  canEdit: boolean;
  /** Reddederken neden zorunlu. Eski sunucuda yok. */
  rejectReasonRequired?: boolean;
}

export type OffReason = 'REST' | 'WEEKLY_OFF' | 'HOLIDAY';

export interface LeavePreview {
  membershipId: string;
  personName: string;
  calendarDays: number;
  workDays: number;
  hourly: boolean;
  dailyMinutes: number;
  offDays: { day: string; reason: OffReason; name?: string }[];
  paid: boolean | null;
  deductsBalance: boolean | null;
  balance: { status: 'OK' | 'NO_HIRE_DATE'; remaining: number | null; afterThis: number | null } | null;
  overlap: { id: string; type: LeaveType; status: string; startDate: string; endDate: string } | null;
  shifts: { id: string; startsAt: string; endsAt: string; branchName: string }[];
}

export interface LeaveYear {
  index: number;
  from: string;
  to: string;
  serviceYears: number;
  entitled: number;
  legalEntitled: number;
  personal: boolean;
  ageMinimum: boolean;
  carriedIn: number;
  adjustments: number;
  used: number;
  pending: number;
  remaining: number;
}

export interface LeaveBalanceRow {
  membershipId: string;
  personName: string;
  roleName: string;
  branchNames: string[];
  branchIds: string[];
  hiredOn: string | null;
  serviceYears: number | null;
  status: 'OK' | 'NO_HIRE_DATE';
  yearFrom: string | null;
  yearTo: string | null;
  entitled: number | null;
  personalEntitlement: boolean;
  carriedIn: number | null;
  adjustments: number | null;
  used: number | null;
  pending: number;
  remaining: number | null;
  remainingAfterPending: number | null;
  nextAccrual: { date: string; days: number } | null;
  usedThisCalendarYear: number;
  condition: { weeklyDays: number; dailyMinutes: number; paidWeeklyOff: boolean; source: 'person' | 'default' };
  onLeaveToday: { type: LeaveType; until: string } | null;
}

export interface LeaveBalanceList {
  asOf: string;
  rows: LeaveBalanceRow[];
  totals: { people: number; noHireDate: number; entitled: number; used: number; pending: number; remaining: number; negative: number; highRemaining: number };
  canManage: boolean;
}

export type LeaveAdjustmentKind = 'OPENING' | 'CORRECTION' | 'PAID_OUT';

export interface LeaveAdjustment {
  id: string;
  effectiveOn: string;
  days: number;
  kind: LeaveAdjustmentKind;
  note: string;
  createdBy: string | null;
  createdAt: string;
}

export interface PersonLeaveBalance {
  membershipId: string;
  personName: string;
  today: string;
  status: 'OK' | 'NO_HIRE_DATE';
  hiredOn: string | null;
  serviceYears: number | null;
  current: LeaveYear | null;
  years: LeaveYear[];
  nextAccrual: { date: string; days: number } | null;
  remainingAfterPending: number | null;
  usedThisCalendarYear: number;
  pendingTotal: number;
  adjustments: LeaveAdjustment[];
  leaves: import('./types').Leave[];
  legalNote: string;
  canManage: boolean;
}

export interface WorkConditionValue {
  weeklyDays: number;
  dailyMinutes: number;
  paidWeeklyOff: boolean;
  annualLeaveDays: number | null;
  overtimeRatePct: number | null;
  source: 'person' | 'default';
  versionId: string | null;
  effectiveFrom: string | null;
}

export interface WorkConditionVersion {
  id: string;
  effectiveFrom: string;
  weeklyDays: number;
  dailyMinutes: number;
  paidWeeklyOff: boolean;
  annualLeaveDays: number | null;
  overtimeRatePct: number | null;
  note: string | null;
  state: 'CURRENT' | 'UPCOMING' | 'PAST';
  belowLegal: boolean;
}

export interface WorkConditions {
  membershipId: string;
  personName: string;
  today: string;
  current: WorkConditionValue;
  offWeekdays: number[];
  restDay: number | null;
  weeklyMinutes: number;
  legalAnnualLeaveDays: number | null;
  versions: WorkConditionVersion[];
  defaults: { weeklyDays: number; dailyMinutes: number; paidWeeklyOff: boolean };
  canEdit: boolean;
}

export interface WeeklyOff {
  id: string;
  membershipId: string;
  personName: string;
  day: string;
  note: string | null;
  replaced?: string[];
  warnings?: string[];
}

/** İzin ataması vardiyayla çakışınca dönen 409 gövdesi. */
export interface LeaveShiftConflict {
  code: 'LEAVE_SHIFT_CONFLICT';
  message: string;
  shifts: { id: string; startsAt: string; endsAt: string; branchName: string }[];
}
