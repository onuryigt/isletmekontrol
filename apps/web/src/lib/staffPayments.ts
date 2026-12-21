/**
 * Personel ödemeleri ve tahmini maaş (46. aşama): yanıt tipleri, adlar,
 * sorgular. Sunucu tutarları kuruş olarak alır ve verir; ekranda TL yazılır.
 */
import { useQuery } from '@tanstack/react-query';

import { financeQs } from './finance';
import { useSession } from './session';
import { dateFormat, tx } from '../i18n';

export type StaffLedgerKind = 'ACCRUAL' | 'PAYMENT';
export type StaffPaymentCategory = 'SALARY' | 'BONUS' | 'PENSION' | 'OVERTIME' | 'ADVANCE' | 'TRAVEL' | 'OTHER';
export type StaffPaymentMethod = 'CASH' | 'BANK_TRANSFER' | 'CARD' | 'OTHER';
export type OvertimeMode = 'APPROVED' | 'TIMESHEET' | 'NONE';

export const KIND_LABEL: Record<StaffLedgerKind, string> = { ACCRUAL: tx('Hak ediş'), PAYMENT: tx('Ödeme') };
export const CATEGORY_LABEL: Record<StaffPaymentCategory, string> = {
  SALARY: tx('Maaş'),
  BONUS: tx('Prim'),
  PENSION: 'BES',
  OVERTIME: tx('Fazla mesai'),
  ADVANCE: tx('Avans'),
  TRAVEL: tx('Yol'),
  OTHER: tx('Diğer'),
};
export const CATEGORIES = Object.keys(CATEGORY_LABEL) as StaffPaymentCategory[];
export const METHOD_LABEL: Record<StaffPaymentMethod, string> = { CASH: tx('Nakit'), BANK_TRANSFER: tx('Havale / EFT'), CARD: tx('Kart'), OTHER: tx('Diğer') };
export const METHODS = Object.keys(METHOD_LABEL) as StaffPaymentMethod[];
export const SOURCE_LABEL: Record<string, string> = { MANUAL: tx('Elle'), BONUS: tx('Prim'), ESTIMATE: tx('Tahmini maaş'), BONUS_SHARE: tx('Prim paylaşımı') };
export const OVERTIME_MODE_LABEL: Record<OvertimeMode, string> = {
  APPROVED: tx('Onaylı fazla mesai'),
  TIMESHEET: tx('Puantajda sınırı aşan süre'),
  NONE: tx('Fazla mesai hariç'),
};

/** Banka adı önerileri (serbest yazılabilir). */
export const BANK_SUGGESTIONS = [
  tx('Ziraat Bankası'),
  'Halkbank',
  tx('VakıfBank'),
  tx('İş Bankası'),
  'Garanti BBVA',
  'Akbank',
  tx('Yapı Kredi'),
  'QNB',
  'DenizBank',
  'TEB',
  'ING',
  tx('Kuveyt Türk'),
  'Enpara',
];

export const PAYMENTS_PATH = '/panel/personel-odemeleri';
export const ESTIMATE_PATH = '/panel/tahmini-maas';
export const STAFF_PAYMENT_INVALIDATE = ['staff-payments', 'staff-balances', 'staff-person', 'pay-estimates'];

export interface StaffDocument {
  id: string;
  mimeType: string;
  sizeBytes: number;
  uploadedByName: string;
  createdAt: string;
}

export interface StaffEntry {
  id: string;
  membershipId: string;
  personName: string;
  kind: StaffLedgerKind;
  category: StaffPaymentCategory;
  amount: number;
  entryDate: string;
  periodStart: string | null;
  periodEnd: string | null;
  method: StaffPaymentMethod | null;
  bankName: string | null;
  /** k5-finans: havale ödemesinde paranın çıktığı hazine banka hesabı. */
  bankAccountId?: string | null;
  bankAccountName?: string | null;
  /** k5-finans: ödeme banka ekstresindeki bu satıra eşlendi. */
  bankLineId?: string | null;
  description: string | null;
  source: string;
  /** Prim paylaşımından aktarıldı; defterde değiştirilemez. */
  locked?: boolean;
  createdByName: string;
  createdAt: string;
  updatedByName: string | null;
  updatedAt: string;
  deletedAt: string | null;
  deletedByName: string | null;
  documents: StaffDocument[];
  canManage: boolean;
}

export interface StaffList {
  items: StaffEntry[];
  truncated: boolean;
  totals: { accrued: number; paid: number; balance: number; count: number };
  byCategory: { category: StaffPaymentCategory; accrued: number; paid: number }[];
  people: { membershipId: string; personName: string; left: boolean }[];
  canManage: boolean;
}

export interface StaffFilter {
  from?: string;
  to?: string;
  membershipId?: string;
  businessId?: string;
  kind?: string;
  category?: string;
  method?: string;
  /** k5-finans: hazine banka hesabı süzgeci. */
  bankAccountId?: string;
  /** k5-finans: ekstreye eşlenmemiş havale ödemeleri. */
  bankUnmatched?: boolean;
  q?: string;
  deleted?: boolean;
  sort?: string;
  dir?: string;
}

export interface StaffBalances {
  to: string | null;
  rows: { membershipId: string; personName: string; left: boolean; accrued: number; paid: number; balance: number; lastPaymentDate: string | null }[];
  totals: { accrued: number; paid: number; balance: number };
}

export interface StaffPersonSummary {
  membershipId: string;
  personName: string;
  accrued: number;
  paid: number;
  balance: number;
  lastPayment: { date: string; amount: number; category: StaffPaymentCategory } | null;
  bankName: string | null;
  salaryDay: number | null;
  payType: 'HOURLY' | 'MONTHLY' | null;
  canManage: boolean;
}

export interface EstimateTotals {
  workedDays: number;
  plannedMinutes: number;
  netMinutes: number;
  regularMinutes: number;
  overtimeMinutes: number;
  pendingOvertimeMinutes: number;
  restDayWorkMinutes: number;
  holidayWorkMinutes: number;
  absentDays: number;
  unpaidLeaveDays: number;
  paidLeaveDays: number;
  paidHolidayDays: number;
  unpricedDays: number;
  outsideDays: number;
  openDays: number;
  base: number;
  absenceDeduction: number;
  unpaidLeaveDeduction: number;
  overtimePay: number;
  restDayWorkPay: number;
  holidayWorkPay: number;
  paidLeavePay: number;
  paidHolidayPay: number;
  total: number;
}

export interface EstimateDay {
  day: string;
  weekday: number;
  status: 'WORK' | 'LEAVE' | 'ABSENT' | 'HOLIDAY' | 'REST' | 'NONE';
  leaveType: string | null;
  leavePaid: boolean | null;
  holiday: string | null;
  restDay: boolean;
  open: boolean;
  plannedMinutes: number;
  netMinutes: number;
  regularMinutes: number;
  overtimeMinutes: number;
  pendingOvertimeMinutes: number;
  restDayWorkMinutes: number;
  holidayWorkMinutes: number;
  unpriced: boolean;
  outside: boolean;
  payType: 'HOURLY' | 'MONTHLY' | null;
  base: number;
  deduction: number;
  overtimePay: number;
  extraPay: number;
  total: number;
  note: string | null;
}

export interface EstimateRow {
  membershipId: string;
  personName: string;
  hiredOn: string | null;
  leftOn: string | null;
  rate: { payType: 'HOURLY' | 'MONTHLY'; amount: number; monthlyHours: number; hourly: number; effectiveFrom: string } | null;
  rateChanged: boolean;
  totals: EstimateTotals;
  ledger: { accruedInPeriod: number; paidInPeriod: number; advancesInPeriod: number; balance: number; estimateAccrued: boolean };
  warnings: string[];
}

interface EstimateMeta {
  business: { id: string; name: string };
  businesses: { id: string; name: string }[];
  branches: { id: string; name: string }[];
  from: string;
  to: string;
  timeZone: string;
  settings: { dailyLimitMinutes: number | null; weeklyLimitMinutes: number | null; weeklyRestDay: number | null; overtimeRatePct: number; restDayRatePct: number; holidayRatePct: number };
  overtimeMode: OvertimeMode;
  overtimeModeLabel: string;
  conditions: { dailyMinutes: number; paidLeaveTypes: string[]; paidRestDay: boolean; paidHoliday: boolean };
  canManage: boolean;
}

export interface EstimateSummary extends EstimateMeta {
  rows: EstimateRow[];
  totals: { people: number; priced: number; base: number; deductions: number; overtimePay: number; extraPay: number; total: number; accruedInPeriod: number; paidInPeriod: number; balance: number };
}

export interface EstimatePerson extends EstimateMeta {
  person: EstimateRow & { days: EstimateDay[] };
  entries: { id: string; kind: StaffLedgerKind; category: StaffPaymentCategory; amount: number; entryDate: string; method: StaffPaymentMethod | null; description: string | null; source: string }[];
}

export interface EstimateQuery {
  month: string;
  businessId?: string;
  branchId?: string;
  overtimeMode?: OvertimeMode;
}

export interface AccrueResult {
  from: string;
  to: string;
  days: number;
  created: number;
  restored: number;
  skipped: { membershipId: string; personName: string; reason: string }[];
}

function useStaffQuery<T>(name: string, path: string, enabled = true) {
  const { api, accountId } = useSession();
  return useQuery<T>({
    queryKey: [name, accountId, path],
    queryFn: () => api.get<T>(path),
    enabled: !!accountId && enabled,
    placeholderData: (prev, prevQuery) => (prevQuery?.queryKey[1] === accountId ? prev : undefined),
  });
}

export const staffListPath = (f: StaffFilter) => `/staff-payments${financeQs(f)}`;
export const useStaffPayments = (f: StaffFilter, enabled = true) => useStaffQuery<StaffList>('staff-payments', staffListPath(f), enabled);
export const useStaffBalances = (q: { to?: string; businessId?: string; includeLeft?: boolean }) =>
  useStaffQuery<StaffBalances>('staff-balances', `/staff-payments/balances${financeQs(q)}`);
/** k5-finans A13: personel ödemesinde seçilebilecek hazine banka hesapları. */
export interface StaffBankAccount {
  id: string;
  name: string;
  bankName: string | null;
  businessId: string;
  currency: string;
  archived: boolean;
}
export const useStaffBankAccounts = (enabled = true) => useStaffQuery<{ items: StaffBankAccount[] }>('staff-bank-accounts', '/staff-payments/bank-accounts', enabled);
export const useStaffPerson = (membershipId: string, enabled = true) =>
  useStaffQuery<StaffPersonSummary>('staff-person', `/staff-payments/people/${membershipId}`, !!membershipId && enabled);
export const estimatePath = (q: EstimateQuery) => `/pay-estimates${financeQs(q)}`;
export const usePayEstimates = (q: EstimateQuery, enabled = true) => useStaffQuery<EstimateSummary>('pay-estimates', estimatePath(q), enabled);
export const usePayEstimatePerson = (membershipId: string | null, q: EstimateQuery) =>
  useStaffQuery<EstimatePerson>('pay-estimates', `/pay-estimates/${membershipId}${financeQs(q)}`, !!membershipId);

/** Yerel bugünden ay: "2026-12". */
export function monthOf(d = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

/** Ayı n ay kaydırır: ("2026-01", -1) → "2025-12". */
export function shiftMonth(month: string, n: number): string {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

const MONTH_FMT = { format: (d: Date | number) => dateFormat({ month: 'long', year: 'numeric', timeZone: 'UTC' }).format(d) };
export const monthLabel = (month: string) => MONTH_FMT.format(new Date(`${month}-01T00:00:00Z`));
