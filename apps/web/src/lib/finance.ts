/**
 * Gider ve kasa modülü (47. aşama): yanıt tipleri, sorgular ve ekranların
 * ortak hesapları. Sunucu bütün tutarları kuruş olarak alır ve verir;
 * ekranda TL yazılır, gönderirken kuruşa çevrilir.
 */
import { useQuery } from '@tanstack/react-query';

import type { Status } from '../components/ui';
import { parseTl } from './posHub';
import { useSession } from './session';
import { t } from '../i18n';

// ---------------------------------------------------------------------------
// Tipler
// ---------------------------------------------------------------------------

export type PaymentMethodKey = 'CASH_REGISTER' | 'CASH' | 'CARD' | 'BANK_TRANSFER' | 'OTHER';
export type LineKind = 'CASH' | 'CARD' | 'MEAL_CARD' | 'ONLINE' | 'TRANSFER' | 'OTHER';

export interface FinanceMeta {
  paymentMethods: { key: PaymentMethodKey; label: string }[];
  lineKinds: { key: LineKind; label: string }[];
  denominations: number[];
}

export interface FinanceDocument {
  id: string;
  mimeType: string;
  sizeBytes: number;
  uploadedByName: string | null;
  createdAt: string;
}

/** Kayda takılı etiket (48. aşama; tanımı lib/ledger içindedir). */
export interface FinanceTag {
  id: string;
  name: string;
  color: string;
  direction: 'BOTH' | 'INCOME' | 'EXPENSE';
  archived: boolean;
}

export interface FinanceCategory {
  id: string;
  businessId: string;
  name: string;
  builtIn: boolean;
  sortOrder: number;
  archivedAt: string | null;
}

export interface FinancePaymentLine extends FinanceCategory {
  kind: LineKind;
  kindLabel: string;
  labelMatch: string[];
}

export interface FinanceBranchSetting {
  branchId: string;
  branchName: string;
  businessId: string;
  businessName: string;
  canManage: boolean;
  closingRequired: boolean;
  reminderHour: number;
  staleAfterHours: number;
  closingTolerance: number;
  dailyEmailEnabled: boolean;
}

export interface Expense {
  id: string;
  businessId: string;
  branchId: string;
  branchName: string;
  categoryId: string;
  categoryName: string;
  businessDate: string;
  description: string | null;
  amount: number;
  paymentMethod: PaymentMethodKey;
  paymentMethodLabel: string;
  supplierName: string | null;
  /** Bağlı tedarikçi kartı (48. aşama); yoksa null. */
  supplierId?: string | null;
  /** Onaylı faturadan doğan giderde faturanın kimliği. */
  invoiceId?: string | null;
  tags?: FinanceTag[];
  source: string;
  sourceLabel: string;
  recurring: { occurrenceId: string; costId: string; name: string } | null;
  createdByName: string | null;
  createdAt: string;
  updatedByName: string | null;
  updatedAt: string;
  documents: FinanceDocument[];
  canManage: boolean;
}

export interface ExpenseList {
  from: string;
  to: string;
  items: Expense[];
  truncated: boolean;
  total: { amount: number; count: number };
  byCategory: { categoryId: string; name: string; amount: number; count: number; sharePct: number }[];
  byMethod: { method: PaymentMethodKey; label: string; amount: number; count: number }[];
  revenue: { net: number; ratioPct: number | null } | null;
  canCreate: boolean;
}

export type ScheduleKind = 'NONE' | 'DAILY' | 'MONTHLY' | 'YEARLY';

export interface RecurringCost {
  id: string;
  businessId: string;
  branchId: string;
  branchName: string;
  categoryId: string;
  categoryName: string;
  name: string;
  supplierName: string | null;
  supplierId?: string | null;
  tags?: FinanceTag[];
  amount: number;
  amountType: 'FIXED' | 'VARIABLE';
  amountTypeLabel: string;
  schedule: ScheduleKind;
  monthDays: number[];
  yearDates: { month: number; day: number }[];
  scheduleText: string;
  paymentMethod: PaymentMethodKey;
  paymentMethodLabel: string;
  startDate: string;
  endDate: string | null;
  note: string | null;
  createdByName: string | null;
  archivedAt: string | null;
  nextDue: string | null;
  documents: FinanceDocument[];
  canManage: boolean;
  /** Günü gelince taslak fatura (docs/sozlesme/sabit-gider-faturasi.md); eski sunucuda yok. */
  autoInvoice?: boolean;
  autoInvoiceFrom?: string | null;
  invoiceVatRate?: number | null;
  autoInvoiceProblem?: 'NO_SUPPLIER' | null;
}

/** Sabit gider ayrıntısı (57. aşama): tanım, ödeme planı, toplamlar, bağlı cari ve geçmiş. */
export interface RecurringCostDetail {
  cost: RecurringCost;
  today: string;
  monthlyEstimate: number;
  supplier: { id: string; name: string; archived: boolean } | null;
  totals: {
    paid: number;
    paidCount: number;
    pending: number;
    pendingCount: number;
    overdue: number;
    overdueCount: number;
    skippedCount: number;
    upcoming30: number;
    lastPaidDate: string | null;
    lastPaidAmount: number | null;
  };
  occurrences: (Occurrence & {
    expense: { id: string; amount: number; businessDate: string; paymentMethodLabel: string; deleted: boolean; documents: number } | null;
  })[];
  history: { id: string; action: string; label?: string; at: string; actorName: string | null; meta: Record<string, unknown> | null }[];
}

export interface RecurringCostList {
  items: RecurringCost[];
  monthlyEstimate: number;
  canCreate: boolean;
}

export type OccurrenceStatus = 'PENDING' | 'PAID' | 'SKIPPED';

export interface Occurrence {
  id: string;
  costId: string;
  name: string;
  supplierName: string | null;
  categoryName: string;
  amountType: 'FIXED' | 'VARIABLE';
  branchId: string;
  branchName: string;
  dueDate: string;
  amount: number;
  status: OccurrenceStatus;
  statusLabel: string;
  overdue: boolean;
  paymentMethod: PaymentMethodKey;
  expenseId: string | null;
  decidedAt: string | null;
  decidedByName: string | null;
  note: string | null;
  canManage: boolean;
  /** Kalemin yürürlükteki faturası; eski sunucuda alan hiç yok. */
  invoice?: { id: string; documentNo: string; status: 'DRAFT' | 'PENDING' | 'APPROVED' | 'REJECTED'; grandTotal: number } | null;
}

export interface OccurrenceList {
  from: string;
  to: string;
  today: string;
  items: Occurrence[];
  totals: { pending: number; overdue: number; overdueCount: number; next7Days: number; paid: number };
  overdueBefore: number;
}

export type OtherPaymentStatus = 'PENDING' | 'APPROVED' | 'REJECTED';

export interface OtherPayment {
  id: string;
  businessId: string;
  branchId: string;
  branchName: string;
  direction: 'PAYMENT' | 'COLLECTION';
  directionLabel: string;
  businessDate: string;
  counterparty: string | null;
  description: string;
  paymentMethod: PaymentMethodKey;
  paymentMethodLabel: string;
  amount: number;
  status: OtherPaymentStatus;
  statusLabel: string;
  decidedAt: string | null;
  decidedByName: string | null;
  rejectReason: string | null;
  createdByName: string | null;
  createdAt: string;
  documents: FinanceDocument[];
  canManage: boolean;
  canApprove: boolean;
}

export interface OtherPaymentList {
  from: string;
  to: string;
  items: OtherPayment[];
  totals: { payments: number; collections: number; pending: number; pendingCount: number };
  canCreate: boolean;
}

export interface ManualRevenueRow {
  id: string;
  branchId: string;
  branchName: string;
  businessDate: string;
  total: number;
  lines: { lineId: string; name: string; amount: number }[];
  origin: 'MANUAL' | 'CLOSING';
  originLabel: string;
  note: string | null;
  enteredByName: string | null;
  updatedAt: string;
  /** Kasa verisi de olduğu için raporlarda sayılmıyor. */
  ignored: boolean;
  tillNet: number | null;
  canManage: boolean;
}

export interface ManualRevenueList {
  from: string;
  to: string;
  items: ManualRevenueRow[];
  total: number;
  ignoredCount: number;
  salesModuleOn: boolean;
  canCreate: boolean;
}

export interface ManualRevenueDay {
  branchId: string;
  branchName: string;
  businessDate: string;
  exists: boolean;
  /** Formun açıldığı sürüm; kayıt yoksa `null`. Eski sunucu göndermez. */
  version?: string | null;
  origin: 'MANUAL' | 'CLOSING' | null;
  total: number;
  note: string | null;
  lines: { lineId: string; name: string; kind: LineKind; amount: number }[];
  tillNet: number | null;
  canManage: boolean;
}

export type ClosingStatus = 'NOT_ENTERED' | 'DRAFT' | 'SUBMITTED' | 'APPROVED' | 'REOPENED';
export type ClosingVerdict = 'OK' | 'SHIFTED' | 'DIFF' | 'NO_SYSTEM';

/** Kasada bırakılandan farklı tutarla açılan kasa; farka girmez. */
export interface OpeningDifferenceRow { sessionId: string; name: string; openedBy: string; openedAt: string; previousCarryOver: number; opening: number; openingDifference: number }

/** Kapanış günü dışında alınan ya da kapanan adisyonların tahsilatı, kuruş. `total` işaretlidir. */
export interface CarriedCollections {
  total: number;
  open: number;
  earlier: number;
  tickets: { ticketId: string; number: number; open: number; earlier: number }[];
}

export interface ClosingListRow {
  branchId: string;
  branchName: string;
  businessDate: string;
  closingId: string | null;
  status: ClosingStatus;
  statusLabel: string;
  countedCash: number | null;
  cashDeclared: number | null;
  otherDeclared: number | null;
  declaredTotal: number | null;
  cashExpenses: number | null;
  handedOver: number | null;
  carryOver: number | null;
  systemTotal: number | null;
  systemSource: string | null;
  carriedCollections?: CarriedCollections | null;
  openingDifferences?: OpeningDifferenceRow[] | null;
  totalDiff: number | null;
  undeclaredTotal?: number;
  verdict: ClosingVerdict | null;
  verdictLabel: string | null;
  systemChanged: boolean;
  enteredByName: string | null;
  approvedByName: string | null;
  tracked: boolean;
  missing: boolean;
}

export interface ClosingPermissions {
  canSubmit: boolean;
  canEdit: boolean;
  canApprove: boolean;
  canDelete: boolean;
  canManageExpenses: boolean;
  seesSystem: boolean;
  canWrite?: boolean;
}

export interface ClosingBranch extends ClosingPermissions {
  id: string;
  name: string;
  businessId: string;
  today: string;
}

export interface ClosingList {
  from: string;
  to: string;
  items: ClosingListRow[];
  summary: { entered: number; missing: number; pendingApproval: number; diffDays: number; totalDiff: number | null };
  branches: ClosingBranch[];
}

export interface ClosingSystem {
  source: string;
  sourceLabel: string;
  total: number;
  receipts: number;
  unallocated: number;
}

export interface ClosingWarning {
  /**
   * POS-10b: `POS_OFFLINE_QUEUE` bir cihazın kuyruğunda gönderilmemiş ödeme
   * (gönderim uyarı onayı, onay gerekçe ister); diğer `POS_*` kodları bilgi.
   */
  code: 'POS_OPEN' | 'DAY_OPEN' | 'STALE_DATA' | 'NO_TILL_DATA' | 'MANUAL_IGNORED' | 'POS_OFFLINE_QUEUE' | 'POS_OFFLINE_PAYMENTS' | 'POS_CARD_UNMATCHED' | 'POS_CASH_DIFFS';
  message: string;
  blocksApproval?: boolean;
}

export interface ClosingLine {
  lineId: string;
  name: string;
  kind: LineKind;
  kindLabel: string;
  archived: boolean;
  declared: number;
  system?: number | null;
  diff?: number | null;
  /** Beyanın, kasada kimse saymadığı için sistem tutarıyla doldurulan payı. */
  undeclared?: number;
}

export interface Closing {
  cashAdjustment?: number;
  id: string;
  businessId: string;
  branchId: string;
  branchName: string;
  businessDate: string;
  status: Exclude<ClosingStatus, 'NOT_ENTERED'>;
  statusLabel: string;
  openingFloat: number;
  denominations: { value: number; count: number }[];
  countedCash: number;
  carryOver: number;
  handedOver: number;
  cashExpenses: number;
  cashDeclared: number;
  declaredTotal: number;
  note: string | null;
  countSessionId: string | null;
  createdByName: string | null;
  submittedAt: string | null;
  submittedByName: string | null;
  approvedAt: string | null;
  approvedByName: string | null;
  reopenedAt: string | null;
  reopenedByName: string | null;
  reopenReason: string | null;
  staleOverrideReason: string | null;
  lines: ClosingLine[];
  system: ClosingSystem | null;
  totalDiff: number | null;
  verdict: ClosingVerdict | null;
  verdictLabel: string | null;
  systemChanged: boolean;
}

export interface ClosingCashExpense {
  id: string;
  categoryId: string;
  categoryName: string;
  description: string | null;
  supplierName: string | null;
  amount: number;
  createdByName: string | null;
  canManage: boolean;
}

export interface ClosingForm {
  branch: { id: string; name: string; businessId: string; businessName: string };
  businessDate: string;
  today: string;
  closing: Closing | null;
  lines: ClosingLine[];
  opening: { amount: number; source: 'PREVIOUS_CLOSING' | 'COUNT_TEMPLATE' | 'NONE'; previousDate: string | null };
  cashExpenses: ClosingCashExpense[];
  cashExpensesTotal: number;
  expenseCategories: { id: string; name: string }[];
  blindCount: { sessionId: string; countedCash: number; countedByName: string | null; submittedAt: string | null; cashOuts: { amount: number; note: string | null }[] } | null;
  /** Paket servis (sistem, yalnız bilgi): iş günündeki kapanmış paket siparişleri kanal kanal; kasa toplamına katılmaz. */
  deliveries?: { channel: string; label: string; count: number; total: number; online: number; cash?: number; card?: number; net?: number }[];
  /** Kapanış günü dışında alınan ödemeler için işaretli düzeltme, kuruş. */
  carriedCollections?: CarriedCollections | null;
  openingDifferences?: OpeningDifferenceRow[] | null;
  system: ClosingSystem | null;
  canSaveAsRevenue: boolean;
  revenueFromClosing: boolean;
  warnings: ClosingWarning[];
  tolerance: number;
  denominations: number[];
  permissions: ClosingPermissions & { canWrite: boolean };
}

export interface DailyReport {
  from: string;
  to: string;
  branches: { id: string; name: string; businessName: string }[];
  days: {
    date: string;
    revenue: number;
    hasRevenue: boolean;
    revenueSources: string[];
    expenses: number;
    net: number;
    diff: number | null;
    closingsEntered: number;
    /** Onaylı zayi kayıtlarının maliyeti; stok modülü kapalıysa null (57. aşama). */
    wasteCost: number | null;
    wasteCount: number;
    branches: {
      branchId: string;
      /** Ciro verisi olmayan günde null. */
      revenue: number | null;
      revenueSource: string;
      receipts: number;
      manualIgnored: boolean;
      expenses: number;
      cashExpenses: number;
      net: number;
      closingStatus: ClosingStatus;
      closingId: string | null;
      diff: number | null;
      verdict: ClosingVerdict | null;
      wasteCost: number | null;
      wasteCount: number;
      wasteUnpriced: number;
    }[];
  }[];
  byBranch: {
    branchId: string;
    branchName: string;
    businessName: string;
    revenue: number;
    expenses: number;
    net: number;
    expenseRatioPct: number | null;
    diff: number | null;
    daysWithRevenue: number;
    manualDays: number;
    closingsEntered: number;
    wasteCost: number | null;
    wasteRatioPct: number | null;
    wasteCount: number;
  }[];
  total: {
    revenue: number;
    expenses: number;
    net: number;
    expenseRatioPct: number | null;
    diff: number | null;
    wasteCost: number | null;
    wasteRatioPct: number | null;
    wasteCount: number;
    /** Maliyeti bilinmeyen (alış fiyatı girilmemiş) zayi kaydı. */
    wasteUnpriced: number;
  };
  sourceLabels: Record<string, string>;
  /** Stok modülü açıksa fire maliyeti özete girer. */
  wasteIncluded: boolean;
}

export interface DailyDayReport {
  branchId: string;
  branchName: string;
  businessDate: string;
  revenue: {
    source: string;
    sourceLabel: string;
    net: number | null;
    receipts: number;
    manualIgnored: boolean;
    lines: { lineId: string; name: string; kindLabel: string; amount: number }[];
    unallocated: number;
  };
  expenseTotal: number;
  otherPayments: { id: string; direction: 'PAYMENT' | 'COLLECTION'; directionLabel: string; counterparty: string | null; description: string; amount: number; status: OtherPaymentStatus }[];
  closing: {
    id: string;
    status: ClosingStatus;
    statusLabel: string;
    declaredTotal: number;
    countedCash: number;
    handedOver: number;
    carryOver: number;
    systemTotal?: number | null;
    undeclaredTotal?: number;
    carriedCollections?: CarriedCollections | null;
    totalDiff: number | null;
    verdict: ClosingVerdict;
    verdictLabel: string;
    submittedByName: string | null;
    approvedByName: string | null;
  } | null;
  net: number;
  expenses: {
    id: string;
    categoryName: string;
    description: string | null;
    supplierName: string | null;
    amount: number;
    paymentMethodLabel: string;
    sourceLabel: string;
    createdByName: string | null;
  }[];
  /** Günün zayi kayıtları; stok modülü kapalıysa null (57. aşama). */
  waste?: {
    total: number;
    unpriced: number;
    items: {
      id: string;
      productName: string;
      productCode: string | null;
      quantity: number;
      unit: string;
      reasonName: string;
      warehouseName: string;
      costAmount: number | null;
      note: string | null;
      createdByName: string | null;
    }[];
  } | null;
}

export type FinanceBucket = 'day' | 'week' | 'month' | 'year';

export interface ExpenseChartReport {
  from: string;
  to: string;
  groupBy: FinanceBucket;
  buckets: { key: string; label: string; total: number; manual: number; recurring: number; closing: number; invoice?: number; revenue: number | null; ratioPct: number | null; revenueBySource?: { till: number; manual: number; collection: number } }[];
  categories: { categoryId: string; name: string; total: number; sharePct: number; byBucket: number[] }[];
  total: { amount: number; manual: number; recurring: number; closing: number; invoice?: number; revenue: number | null; ratioPct: number | null };
  sourceLabels: Record<string, string>;
  /** s-finans: gelirin kaynağa göre toplamı (cari tahsilatı ciroya dahil değil). */
  revenueSources?: { till: number; manual: number; collection: number };
  revenueSourceLabels?: { till: string; manual: string; collection: string };
  /** k4-muhasebe 41: önceki eş uzunluktaki dönem ve kaynak bazında değişim (sunucu hesaplar). */
  previousRange?: { from: string; to: string };
  revenueSourceChanges?: Record<'till' | 'manual' | 'collection' | 'total', SourceChange>;
}

/** Önceki döneme göre değişim; `pct` önceki dönem sıfırsa null. */
export interface SourceChange {
  current: number;
  previous: number;
  diff: number;
  pct: number | null;
}

export interface ClosingExpensesReport {
  from: string;
  to: string;
  items: {
    id: string;
    branchId: string;
    branchName: string;
    businessDate: string;
    categoryName: string;
    description: string | null;
    supplierName: string | null;
    amount: number;
    createdByName: string | null;
    closingStatus: ClosingStatus;
    closingStatusLabel: string;
    /** u-rapor-satis: o günün kasa farkı (eksi açık, artı fazla); kapanış gönderilmediyse boş. */
    dayDiff?: number | null;
  }[];
  total: { amount: number; count: number; shortage?: number; surplus?: number };
  /** u-rapor-satis (44): gün × şube kasa gideri ile kasa açığı/fazlası aynı tabloda. */
  byClosing?: {
    branchId: string;
    branchName: string;
    businessDate: string;
    expenses: number;
    expenseCount: number;
    closingStatus: ClosingStatus;
    closingStatusLabel: string;
    diff: number | null;
    shortage: number;
    surplus: number;
    verdictLabel: string | null;
  }[];
  byCategory: { categoryId?: string; name: string; amount: number; count: number }[];
  /** Açıklamaya göre dağılım (aynı açıklama büyük/küçük harften bağımsız birleşir). */
  byDescription?: { name: string; amount: number; count: number; categories: string[]; sharePct: number }[];
}

export interface ProfitRow {
  key?: string;
  label?: string;
  revenue: number;
  expenses: number;
  fixedCosts: number;
  staffCost: number | null;
  otherPayments: number;
  otherCollections: number;
  profit: number;
  marginPct: number | null;
  hasManualRevenue?: boolean;
}

/** Şube şube kâr (docs/sozlesme/sube-kari.md). */
export interface ProfitBranchRow extends ProfitRow {
  key: string;
  label: string;
  hasRevenue: boolean;
  staffStatus: 'OK' | 'INCOMPLETE' | 'EXCLUDED';
  previousProfit: number | null;
  /** Aylık sabit maliyet iki dönemden yalnız birine düşmüş olabilir: fark yanıltır. */
  unevenFixedCosts?: boolean;
}

export interface ProfitReport {
  from: string;
  to: string;
  today: string;
  currency?: string | null;
  groupBy: FinanceBucket | 'branch';
  spread: boolean;
  /** `groupBy=branch` iken satır `ProfitBranchRow` olur. */
  rows: (ProfitRow & { key: string; label: string })[];
  /** Yalnız şube satırlarında: kıyaslanan günler. */
  previous?: { from: string; to: string };
  total: ProfitRow;
  staffCostStatus: 'OK' | 'PARTIAL' | 'NO_PERMISSION' | 'UNAVAILABLE';
  /** Dönemde çalışmış ve ücreti eksik kişi sayısı. Eski sunucu göndermez. */
  staffMissingRates?: number;
  pendingFixedCosts: number;
  disclaimer: string;
}

/** Başabaş ciro (docs/sozlesme/basabas-ciro.md). Tutarlar kuruş; hep içinde bulunulan ay. */
export type CostBehavior = 'VARIABLE' | 'FIXED' | 'IGNORE';
export interface BreakEvenReport {
  currency: string | null;
  month: { from: string; to: string };
  today: string;
  status: 'OK' | 'NO_REVENUE' | 'NO_EXPENSES' | 'NO_FULL_MONTH' | 'NO_FIXED' | 'NO_MARGIN';
  revenue: number;
  result: null | { variablePct: number; breakEven: number; daysLeft: number; perDay: number; pace: number; day: string | null; reached: boolean; projected: { revenue: number; profit: number } };
  /** `partial`: tam ay yok, bu ayın geçen günleri örnek alındı. */
  basis: { partial: boolean; months: { key: string; label: string }[]; revenue: number; variable: number };
  fixed: { recurring: number; expenses: number; staff: number | null; total: number; pending: number; /** Artık sabit maliyet olan eski elle giderlerin düşülen aylık tutarı. */ moved?: number };
  staffStatus: 'OK' | 'INCOMPLETE' | 'EXCLUDED' | 'NONE';
  categories: { id: string; name: string; businessName: string | null; behavior: CostBehavior; canManage: boolean; monthly: number; current: number }[];
}

/** Kâr neden değişti (docs/sozlesme/kar-neden-degisti.md). Tutarlar kuruş. */
export type ProfitWhyCompare = 'previous' | 'lastYear';
export interface ProfitWhyChanges { items: { key: string; name: string | null; before: number; after: number; diff: number }[]; rest: { count: number; diff: number } }
export interface ProfitWhy {
  from: string;
  to: string;
  previous: { from: string; to: string };
  compare: ProfitWhyCompare;
  spread: boolean;
  currency: string | null;
  running: boolean;
  comparable: boolean;
  result: null | {
    before: { profit: number };
    after: { profit: number };
    diff: number;
    /** `effect` kâra etkisidir; toplamı `diff`. */
    effects: { key: string; before: number; after: number; effect: number }[];
    categories: ProfitWhyChanges;
    fixedCosts: ProfitWhyChanges;
    hints: { staff: 'OK' | 'INCOMPLETE' | 'EXCLUDED'; pendingFixedCosts: number; noExpenses: { before: boolean; after: boolean }; noRevenue: { before: boolean; after: boolean } };
  };
}

// ---------------------------------------------------------------------------
// Hesaplar
// ---------------------------------------------------------------------------

/** "1.250,50" ya da "1250.5" → 125050 kuruş; boş ya da geçersizse null. Eksi tutar kabul edilmez. */
export function kurusOf(text: string): number | null {
  const kurus = signedKurusOf(text);
  return kurus === null || kurus < 0 ? null : kurus;
}

/** Eksi tutarı da okur. Yalnız gün sonunun yazdığı eksi kalem beyanı içindir (önceki günün iadesi). */
export function signedKurusOf(text: string): number | null {
  const tl = parseTl(text);
  return tl === null ? null : Math.round(tl * 100) || 0;
}

/** Kuruş → giriş kutusu metni: 125050 → "1250,50", 120000 → "1200". */
export function tlInput(kurus: number | null | undefined): string {
  if (kurus === null || kurus === undefined) return '';
  const abs = Math.abs(kurus);
  const rest = abs % 100;
  return `${kurus < 0 ? '-' : ''}${Math.trunc(abs / 100)}${rest ? `,${String(rest).padStart(2, '0')}` : ''}`;
}

/** Banknot ve madeni para: 20000 → "200 TL", 50 → "50 kr". */
export function denominationLabel(value: number): string {
  return value >= 100 ? `${value / 100} TL` : `${value} kr`;
}

/** Sayım tablosundaki adetlerden toplam (kuruş). Boş ya da geçersiz adet 0 sayılır. */
export function denominationTotal(counts: Record<number, string>): number {
  let total = 0;
  for (const [value, text] of Object.entries(counts)) {
    const n = Number(text);
    if (Number.isInteger(n) && n > 0) total += Number(value) * n;
  }
  return total;
}

export interface ClosingDraft {
  openingFloat: number;
  countedCash: number;
  carryOver: number;
  cashExpenses: number;
  /** Nakit dışındaki kalemlerin beyanı (kuruş). */
  otherLines: number[];
}

/**
 * Kapanış formunun anlık özeti; sunucudaki hesapla aynı:
 * nakit satış = sayılan − açılış + kasadan ödenen giderler,
 * teslim edilen = sayılan − devreden.
 */
export function closingSummary(d: ClosingDraft) {
  const cashDeclared = d.countedCash - d.openingFloat + d.cashExpenses;
  const otherDeclared = d.otherLines.reduce((a, b) => a + b, 0);
  return {
    cashDeclared,
    otherDeclared,
    declaredTotal: cashDeclared + otherDeclared,
    handedOver: d.countedCash - d.carryOver,
  };
}

/** Kasa farkı metni: "₺25,00 fazla", "₺10,00 eksik", "Fark yok". */
export function diffLabel(diff: number | null | undefined, fmt: (kurus: number) => string): string {
  if (diff === null || diff === undefined) return '–';
  if (diff === 0) return t('Fark yok');
  return diff > 0 ? t('{tutar} fazla', { tutar: fmt(Math.abs(diff)) }) : t('{tutar} eksik|kasa', { tutar: fmt(Math.abs(diff)) });
}

export const CLOSING_STATUS_BADGE: Record<ClosingStatus, Status> = {
  NOT_ENTERED: 'locked',
  DRAFT: 'ontrack',
  SUBMITTED: 'info',
  APPROVED: 'ahead',
  REOPENED: 'behind',
};

export const VERDICT_BADGE: Record<ClosingVerdict, Status> = {
  OK: 'ahead',
  SHIFTED: 'behind',
  DIFF: 'critical',
  NO_SYSTEM: 'locked',
};

export const OTHER_PAYMENT_BADGE: Record<OtherPaymentStatus, Status> = {
  PENDING: 'behind',
  APPROVED: 'ahead',
  REJECTED: 'critical',
};

export const OCCURRENCE_BADGE: Record<OccurrenceStatus, Status> = {
  PENDING: 'info',
  PAID: 'ahead',
  SKIPPED: 'locked',
};

/** "YYYY-MM-DD" gününe gün ekler (saat dilimsiz takvim günü). */
export function shiftDay(day: string, n: number): string {
  const [y, m, d] = day.split('-').map(Number);
  const x = new Date(Date.UTC(y, m - 1, d + n));
  return x.toISOString().slice(0, 10);
}

/** Ayın ilk günü: "2026-12-13" → "2026-12-01". */
export const monthStart = (day: string) => `${day.slice(0, 7)}-01`;

/** Sorgu metni; boş değerler atlanır. */
export function financeQs(params: object): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params) as [string, unknown][]) {
    if (v === undefined || v === null || v === '' || v === false) continue;
    p.set(k, String(v));
  }
  const s = p.toString();
  return s ? `?${s}` : '';
}

/** Kasa kapanışı ekranının adresi: bildirimler ve raporlar aynı adresi kullanır. */
export function closingPath(branchId?: string, day?: string): string {
  return `/panel/finans/kasa-kapanisi${financeQs({ sube: branchId, gun: day })}`;
}

/** İzin grupları: menü ve sayfa girişleri aynı listeyi kullanır. */
export const FINANCE_READERS = ['FINANCE_VIEW', 'FINANCE_MANAGE'] as const;
export const OTHER_PAYMENT_READERS = ['FINANCE_VIEW', 'FINANCE_MANAGE', 'FINANCE_APPROVE'] as const;
export const CLOSING_READERS = ['CASH_CLOSE_SUBMIT', 'CASH_CLOSE_EDIT', 'FINANCE_VIEW', 'FINANCE_APPROVE', 'CASH_CLOSE_DELETE'] as const;

// ---------------------------------------------------------------------------
// Sorgular
// ---------------------------------------------------------------------------

/** Bir sorgunun yenileyeceği listeler: finans kayıtları birbirini etkiler. */
export const FINANCE_INVALIDATE = [
  'finance-expenses',
  'finance-expense-budgets',
  'finance-double-expenses',
  'finance-bill-jumps',
  'finance-closings',
  'finance-closing-form',
  'finance-recurring',
  'finance-occurrences',
  'finance-other-payments',
  'finance-manual-revenue',
  'finance-manual-revenue-day',
  'finance-reports',
  'notifications',
  'notifications-count',
];

function useFinanceQuery<T>(name: string, path: string, enabled = true) {
  const { api, accountId } = useSession();
  return useQuery({
    queryKey: [name, accountId, path],
    queryFn: () => api.get<T>(path),
    enabled: !!accountId && enabled,
  });
}

/** Gider kaleminin aylık bütçesi: docs/sozlesme/gider-butcesi.md */
export interface ExpenseBudget {
  categoryId: string;
  name: string;
  amount: number | null;
  spent: number;
  planned: number;
  usual: number | null;
  expected: number;
  left: number | null;
  state: 'OVER' | 'WILL' | 'OK' | null;
  sure: boolean;
}
export interface BranchBudgets {
  branchId: string;
  branchName: string;
  currency: string;
  month: string;
  daysLeft: number;
  canManage: boolean;
  items: ExpenseBudget[];
}
export const useExpenseBudgets = (branchId: string) => useFinanceQuery<{ branches: BranchBudgets[] }>('finance-expense-budgets', `/finance/expense-budgets${financeQs({ branchId })}`);

/** İki kez yazılmış olabilecek gider: docs/sozlesme/cift-gider.md */
export interface DoubleExpense {
  branchId: string;
  branchName: string;
  currency: string;
  amount: number;
  canManage: boolean;
  expenses: { id: string; day: string; categoryName: string; supplierName: string | null; description: string | null; source: string; sourceLabel: string; invoiceId: string | null; createdByName: string; createdAt: string; canRemove: boolean }[];
}
export const useDoubleExpenses = (branchId: string) => useFinanceQuery<{ items: DoubleExpense[] }>('finance-double-expenses', `/finance/expenses/doubles${financeQs({ branchId })}`);

/** Olağanından yüksek gelen aylık gider: docs/sozlesme/yuksek-fatura.md */
export interface BillJump {
  id: string;
  branchId: string;
  branchName: string;
  currency: string;
  categoryId: string;
  categoryName: string;
  supplierName: string | null;
  description: string | null;
  day: string;
  amount: number;
  usual: number;
  reason: 'ZERO' | 'LONG' | 'HIGH';
  gapDays: number;
  /** En yenisi önce. */
  previous: { day: string; amount: number }[];
  lastYear: { day: string; amount: number } | null;
  sourceLabel: string;
  invoiceId: string | null;
  createdByName: string;
  canManage: boolean;
  canEdit: boolean;
}
export const useBillJumps = (branchId: string) => useFinanceQuery<{ items: BillJump[] }>('finance-bill-jumps', `/finance/expenses/jumps${financeQs({ branchId })}`);

export const useFinanceMeta = () => useFinanceQuery<FinanceMeta>('finance-meta', '/finance/meta');
export const useFinanceBranches = (enabled = true) =>
  useFinanceQuery<{ items: FinanceBranchSetting[] }>('finance-branch-settings', '/finance/branch-settings', enabled);
export const useFinanceCategories = (businessId: string | undefined, includeArchived = false, enabled = true) =>
  useFinanceQuery<{ canManage: boolean; items: FinanceCategory[] }>(
    'finance-categories',
    `/finance/categories${financeQs({ businessId, includeArchived })}`,
    enabled && !!businessId,
  );
export const useFinancePaymentLines = (businessId: string | undefined, includeArchived = false, enabled = true) =>
  useFinanceQuery<{ canManage: boolean; items: FinancePaymentLine[] }>(
    'finance-payment-lines',
    `/finance/payment-lines${financeQs({ businessId, includeArchived })}`,
    enabled && !!businessId,
  );

export interface RangeFilter {
  from: string;
  to: string;
  branchId: string;
}

export const useExpenses = (f: RangeFilter & { categoryId?: string; paymentMethod?: string; source?: string; q?: string; tagId?: string; supplierId?: string }) =>
  useFinanceQuery<ExpenseList>('finance-expenses', `/finance/expenses${financeQs(f)}`);
export const useRecurringCosts = (f: { branchId?: string; includeArchived?: boolean; tagId?: string; supplierId?: string }) =>
  useFinanceQuery<RecurringCostList>('finance-recurring', `/finance/recurring-costs${financeQs(f)}`);
/** Gözden geçirilecek sabit maliyet: en az biri doludur. */
export interface RecurringAttentionItem {
  id: string;
  name: string;
  branch: { id: string; name: string };
  amountType: 'FIXED' | 'VARIABLE';
  drift: { planned: number; actual: number; payments: number } | null;
  rise: { day: string; amount: number; average: number; pct: number; yearAgo: number | null } | null;
  ending: { day: string; daysLeft: number } | null;
  /** Tutar düzeltilince aylık gider tahmininin değişimi. */
  monthlyEffect: number;
  canManage: boolean;
}
export const useRecurringAttention = (f: { branchId?: string }) =>
  useFinanceQuery<{ monthlyEffect: number; items: RecurringAttentionItem[] }>('finance-recurring', `/finance/recurring-costs/attention${financeQs(f)}`);
export const useRecurringCostDetail = (id: string | undefined) =>
  useFinanceQuery<RecurringCostDetail>('finance-recurring', `/finance/recurring-costs/${id}`, !!id);
export const useOccurrences = (f: RangeFilter & { status?: string }) =>
  useFinanceQuery<OccurrenceList>('finance-occurrences', `/finance/recurring-costs/occurrences${financeQs(f)}`);
export const useOtherPayments = (f: RangeFilter & { direction?: string; status?: string }) =>
  useFinanceQuery<OtherPaymentList>('finance-other-payments', `/finance/other-payments${financeQs(f)}`);
export const useManualRevenue = (f: RangeFilter) =>
  useFinanceQuery<ManualRevenueList>('finance-manual-revenue', `/finance/manual-revenue${financeQs(f)}`);
export const useManualRevenueDay = (branchId: string, businessDate: string, enabled = true) =>
  useFinanceQuery<ManualRevenueDay>('finance-manual-revenue-day', `/finance/manual-revenue/day${financeQs({ branchId, businessDate })}`, enabled && !!branchId && !!businessDate);
export const useClosings = (f: RangeFilter & { status?: string }) =>
  useFinanceQuery<ClosingList>('finance-closings', `/finance/closings${financeQs(f)}`);
export const useClosingForm = (branchId: string, businessDate: string, enabled = true) =>
  useFinanceQuery<ClosingForm>('finance-closing-form', `/finance/closings/form${financeQs({ branchId, businessDate })}`, enabled && !!branchId && !!businessDate);
export const useFinanceReport = <T,>(path: string, params: Record<string, string | boolean | undefined>, enabled = true) =>
  useFinanceQuery<T>('finance-reports', `/finance/reports/${path}${financeQs(params)}`, enabled);
