/**
 * Cari ve fatura (48. aşama): yanıt tipleri, sorgular ve formun anlık
 * hesapları. Tutarlar kuruştur. Formdaki önizleme sunucudaki hesapla aynı
 * kuralları izler; kaydedilen tutar her zaman sunucunun hesabıdır.
 */
import { amber as muiAmber, blue as muiBlue, green as muiGreen, grey as muiGrey, pink as muiPink, purple as muiPurple, red as muiRed, teal as muiTeal } from '@mui/material/colors';
import { useQuery } from '@tanstack/react-query';

import type { Status } from '../components/ui';
import { FINANCE_INVALIDATE, type FinanceDocument, financeQs, type PaymentMethodKey } from './finance';
import { useAccountMutation } from './queries';
import { useSession } from './session';
import { numberFormat, t as translate, tx } from '../i18n';
import { readQuantity } from './numberInput';

// ---------------------------------------------------------------------------
// Tipler
// ---------------------------------------------------------------------------

export type InvoiceKind = 'SALES' | 'PURCHASE' | 'PAYMENT' | 'DISPATCH' | 'COLLECTION';
export type InvoiceStatus = 'DRAFT' | 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';
export type PartyType = 'SUPPLIER' | 'CUSTOMER' | 'BRANCH';
export type TagDirection = 'BOTH' | 'INCOME' | 'EXPENSE';
export type DueState = 'NONE' | 'PAID' | 'OPEN' | 'DUE_SOON' | 'OVERDUE';
export type PartyRole = 'SUPPLIER' | 'CUSTOMER';

export interface LedgerTag {
  id: string;
  name: string;
  color: string;
  direction: TagDirection;
  archived: boolean;
}

export interface LedgerTagRow extends LedgerTag {
  businessId: string;
  directionLabel: string;
  usage: number;
  canManage: boolean;
}

export interface VatGroup {
  id: string;
  businessId: string;
  name: string;
  rate: number;
  sortOrder: number;
  system: boolean;
  archived: boolean;
  usage: number;
  canManage: boolean;
}

export interface LedgerMeta {
  kinds: { key: InvoiceKind; label: string; partyTypes: PartyType[] }[];
  statuses: { key: InvoiceStatus; label: string }[];
  partyTypes: { key: PartyType; label: string }[];
  tagDirections: { key: TagDirection; label: string }[];
  tagColors: string[];
  units: string[];
  paymentMethods: { key: PaymentMethodKey; label: string }[];
  dueSoonDays: number;
}

export interface LedgerScopeBranch {
  branchId: string;
  branchName: string;
  businessId: string;
  businessName: string;
  canView: boolean;
  canCreate: boolean;
  canApprove: boolean;
  canDelete: boolean;
  canManage: boolean;
}

export interface LedgerScope {
  items: LedgerScopeBranch[];
  businesses: { id: string; name: string; currency?: string; canManageDefinitions: boolean }[];
}

export interface Party {
  id: string;
  businessId: string;
  businessName: string;
  name: string;
  isSupplier: boolean;
  isCustomer: boolean;
  contactName: string | null;
  phone: string | null;
  fax: string | null;
  email: string | null;
  address: string | null;
  city: string | null;
  taxOffice: string | null;
  taxId: string | null;
  iban: string | null;
  paymentTermDays: number | null;
  /** k4-muhasebe B13: bu cariye vade hatırlatması (e-posta/SMS) gönderilmez. */
  noDueReminder?: boolean;
  note: string | null;
  archived: boolean;
  createdByName: string | null;
  createdAt: string;
  tags: LedgerTag[];
  payable: number;
  receivable: number;
  overduePayable: number;
  overdueReceivable: number;
  overdueCount: number;
  lastDocumentDate: string | null;
  canManage: boolean;
  // ---- POS-5: satış ekranında cari (eski sunucuda yok) ----
  posAccount?: boolean;
  allowNegative?: boolean;
  /** Kuruş; null: limitsiz. */
  creditLimit?: number | null;
}

export interface PartyList {
  items: Party[];
  truncated: boolean;
  partialScope: boolean;
  cities: string[];
  totals: { count: number; payable: number; receivable: number; overduePayable: number; overdueReceivable: number };
  canCreate: boolean;
}

export interface PartyDetail extends Party {
  partialScope: boolean;
  today: string;
  counts: { kind: InvoiceKind; kindLabel: string; status: InvoiceStatus; statusLabel: string; count: number; amount: number }[];
  unapproved: { count: number; amount: number };
  lastPayment: { id: string; kind: InvoiceKind; kindLabel: string; date: string; amount: number } | null;
  recurringCosts: { id: string; name: string; amount: number; schedule: string; branchName: string }[];
  directExpenses: { count: number; amount: number };
  /** POS-5: satış ekranı cari hesabı özeti (bakiye eksi: müşterinin borcu). */
  pos?: { enabled: boolean; balance: number; remainingLimit: number | null; overdue: boolean; overdueAmount: number; lastEntryAt: string | null; entryCount: number };
}

export interface StatementRow {
  id: string;
  date: string;
  kind: InvoiceKind;
  kindLabel: string;
  isReturn: boolean;
  status: InvoiceStatus;
  statusLabel: string;
  documentNo: string;
  dueDate: string | null;
  description: string | null;
  branchName: string;
  debit: number;
  credit: number;
  balance: number;
  counted: boolean;
  /** cari2: alacak/ödeme sütununa giren iskonto (kasaya giren = credit − iskonto). */
  settlementDiscount?: number;
}

export interface Statement {
  party: { id: string; name: string; taxId: string | null; taxOffice: string | null; isSupplier: boolean; isCustomer: boolean; businessName: string };
  side: 'PAYABLE' | 'RECEIVABLE';
  sideLabel: string;
  from: string | null;
  to: string | null;
  opening: number;
  debit: number;
  credit: number;
  closing: number;
  /** Onaylı satırlardaki iskonto toplamı (alacak/ödeme toplamının içinde). */
  discount?: number;
  rows: StatementRow[];
  truncated: boolean;
  unapproved: { count: number; amount: number };
  /** POS-5: satış ekranı cari hareketleri (fişe bağlı). */
  pos?: { opening: number; closing: number; truncated: boolean; rows: PosStatementRow[] };
}

/** POS-5: satış ekranı cari hareketi (borç: harcama, alacak: tahsilat). */
export interface PosStatementRow {
  id: string;
  date: string;
  createdAt: string;
  kind: string;
  kindLabel: string;
  methodLabel: string | null;
  ticketNumber: number | null;
  saleId: string | null;
  branchName: string | null;
  note: string | null;
  byName: string | null;
  debit: number;
  credit: number;
  reversed: boolean;
  balance: number;
}

export interface InvoiceCan {
  edit: boolean;
  submit: boolean;
  approve: boolean;
  reject: boolean;
  unapprove: boolean;
  cancel: boolean;
  delete: boolean;
  allocate: boolean;
  /** Asıl faturadan iade açılabilir; eski sunucuda yok. */
  return?: boolean;
}

export type ReturnState = 'NONE' | 'PARTIAL' | 'FULL';

/** Belgenin muhasebe dosyasına girme durumu. docs/sozlesme/muhasebeye-gecen-belge.md */
export interface AccountingMark {
  state: 'NONE' | 'EXPORTED' | 'CHANGED' | 'REMOVED';
  exportedAt: string | null;
  exportedByName: string | null;
  layout: string | null;
  batchId: string | null;
}

/** Faturaya bağlı iade belgesi. */
export interface ReturnRef {
  id: string;
  documentNo: string;
  documentDate: string;
  status: InvoiceStatus;
  statusLabel: string;
  grandTotal: number;
  link: 'ORIGINAL' | 'LINKED' | null;
}

/** Teslim bekleyen sipariş uyarısı: aynı mal iki kez stoğa girmesin. */
export interface OpenOrderWarning {
  count: number;
  orders: { id: string; no: string; status?: string; statusLabel: string; supplier: { id: string; name: string }; orderDate: string; expectedDate: string | null; matchedBy: ('SUPPLIER' | 'PRODUCT')[]; canReceive?: boolean; lines: { orderLineId: string; product: { id: string; name: string }; remaining: number; unit: string; entering: boolean }[] | null }[];
}

export interface Invoice {
  id: string;
  businessId: string;
  branchId: string;
  branchName: string;
  kind: InvoiceKind;
  kindLabel: string;
  status: InvoiceStatus;
  statusLabel: string;
  isReturn: boolean;
  partyType: PartyType;
  partyTypeLabel: string;
  partyId: string | null;
  counterBranchId: string | null;
  partyName: string;
  documentNo: string;
  documentDate: string;
  dueDate: string | null;
  description: string | null;
  paymentMethod: PaymentMethodKey | null;
  paymentMethodLabel: string | null;
  subtotal: number;
  vatTotal: number;
  /** Alıcının vergi dairesine yatırdığı KDV (docs/sozlesme/fatura-tevkifat.md); `grandTotal` bu düşülmüş tutardır. */
  withheldVat?: number;
  grandTotal: number;
  paid: number | null;
  open: number | null;
  pendingPayments: number;
  allocated: number | null;
  unallocated: number | null;
  dueState: DueState;
  dueStateLabel: string;
  daysLeft: number | null;
  lineCount: number;
  documentCount: number;
  tags: LedgerTag[];
  createdByName: string | null;
  createdAt: string;
  submittedByName: string | null;
  submittedAt: string | null;
  decidedByName: string | null;
  decidedAt: string | null;
  decisionReason: string | null;
  can: InvoiceCan;
  /** İade alanları (docs/sozlesme/fatura-iadesi.md); eski sunucuda yok. */
  returned?: number | null;
  returnState?: ReturnState;
  returnLink?: 'ORIGINAL' | 'LINKED' | 'UNLINKED' | null;
  returnOf?: { id: string; documentNo: string; documentDate: string } | null;
  accounting?: AccountingMark | null;
}

export interface InvoiceLine {
  id: string;
  productName: string;
  /** Stok kartı bağlantısı (50. aşama): onaylı alış faturası bu karta giriş yazar. */
  stockProductId?: string | null;
  stockUnitId?: string | null;
  quantity: number;
  unit: string;
  unitPrice: number;
  vatIncluded: boolean;
  vatRate: number;
  vatGroupId: string | null;
  vatGroupName: string | null;
  gross: number;
  discount: number;
  net: number;
  discountShare: number;
  otv: number;
  base: number;
  vat: number;
  total: number;
  /** Tevkifat ve istisna; eski sunucuda yok. */
  withholdingCode?: string | null;
  withholdingRate?: number | null;
  withheld?: number;
  exemptionCode?: string | null;
  tags: LedgerTag[];
}

export interface VatBucket {
  rate: number;
  base: number;
  vat: number;
}

export interface InvoiceDetail extends Invoice {
  lineDiscountTotal: number;
  discount: number;
  otvTotal: number;
  shipping: number;
  shippingVatRate: number;
  shippingVat: number;
  rounding: number;
  vatBreakdown: VatBucket[];
  expenseCategoryId: string | null;
  expenseCategoryName: string | null;
  partyArchived: boolean;
  partyPaymentTermDays: number | null;
  updatedByName: string | null;
  updatedAt: string;
  lines: InvoiceLine[];
  documents: FinanceDocument[];
  allocations: { invoiceId: string; documentNo: string; documentDate: string; dueDate: string | null; grandTotal: number; amount: number }[];
  payments: { paymentId: string; kindLabel: string; documentNo: string; documentDate: string; status: InvoiceStatus; statusLabel: string; counted: boolean; amount: number }[];
  expense: { id: string; amount: number; categoryName: string } | null;
  effects: string[];
  effectsApplied: boolean;
  /** Stok bağlantısı (50. aşama). */
  stockWarehouseId?: string | null;
  stockTransferId?: string | null;
  stockEntryId?: string | null;
  allocationsRemoved?: number;
  returnSummary?: { state: ReturnState; returnedTotal: number; pendingTotal: number; remainingTotal: number; returns: ReturnRef[] } | null;
  /** Alan varsa sunucu onayda açık siparişi sorar; eski sunucuda yok. */
  openOrderWarning?: OpenOrderWarning | null;
  /** Tedarikçi anlaşmasından pahalı kalemler. Alan varsa sunucu onayda sorabilir; eski sunucuda yok. */
  agreementWarnings?: AgreementWarning[];
}

/** Belge günündeki tedarikçi anlaşmasından pahalı fatura kalemi (tutarlar kuruş). */
export interface AgreementWarning {
  lineId: string;
  productName: string;
  supplierPriceId: string;
  unitNet: number;
  agreedUnitPrice: number;
  unit: string;
  overPct: number;
  overAmount: number;
  validFrom: string;
  validTo: string | null;
}

export interface InvoiceList {
  today: string;
  items: Invoice[];
  truncated: boolean;
  totals: { count: number; open: number; byKind: { kind: InvoiceKind; label: string; count: number; amount: number; vat: number }[] };
  canCreate: boolean;
  canApprove: boolean;
  /** Muhasebeye geçme süzgeci ve durumu var; eski sunucuda yok. */
  accountingExport?: boolean;
}

export interface DueBucket {
  count: number;
  amount: number;
}

export interface InvoiceSummary {
  today: string;
  dueSoonDays: number;
  awaitingApproval: number;
  counts: { draft: number; pending: number; approved: number; rejected: number; cancelled: number };
  payable: number;
  receivable: number;
  overduePayable: DueBucket;
  overdueReceivable: DueBucket;
  soonPayable: DueBucket;
  soonReceivable: DueBucket;
}

export interface OpenInvoice {
  id: string;
  documentNo: string;
  documentDate: string;
  dueDate: string | null;
  branchName: string;
  grandTotal: number;
  paid: number;
  open: number;
  overdue: boolean;
}

export interface LineRow {
  id: string;
  invoiceId: string;
  documentNo: string;
  documentDate: string;
  kind: InvoiceKind;
  kindLabel: string;
  isReturn: boolean;
  partyId: string | null;
  partyName: string | null;
  branchName: string;
  productName: string;
  stockProductId?: string | null;
  quantity: number;
  unit: string;
  unitNet: number;
  vatRate: number;
  base: number;
  vat: number;
  total: number;
  previousUnitNet: number | null;
  previousDate: string | null;
  changePct: number | null;
  tags: LedgerTag[];
}

export interface LineList {
  items: LineRow[];
  truncated: boolean;
  totals: { count: number; base: number; vat: number; total: number };
}

export interface PriceHistory {
  productName: string;
  cheapest: string | null;
  /** u-muhasebe A14: stok kartına göre karşılaştırma (farklı satır adları tek kartta). */
  stockProductId?: string | null;
  stockProducts?: { id: string; name: string; count: number }[];
  suppliers: {
    partyId: string | null;
    partyName: string;
    names?: string[];
    aboveCheapestPct?: number | null;
    count: number;
    lastPrice: number;
    lastDate: string;
    unit: string;
    previousPrice: number | null;
    changePct: number | null;
    minPrice: number;
    maxPrice: number;
    points: { date: string; unitNet: number; quantity: number; unit: string; invoiceId: string; documentNo: string }[];
  }[];
}

export interface PriceHint {
  productName: string;
  unit: string;
  unitPrice: number;
  vatIncluded: boolean;
  vatRate: number;
  vatGroupId: string | null;
  unitNet: number;
  date: string;
  previousUnitNet: number | null;
}

export interface VatTotals {
  byRate: VatBucket[];
  base: number;
  vat: number;
  total: number;
  /** Tevkif edilen KDV; `vat` KDV'nin tamamıdır. */
  withheld?: number;
}

export interface VatReport {
  side: 'SUPPLIER' | 'CUSTOMER';
  sideLabel: string;
  from: string | null;
  to: string | null;
  rates: number[];
  rows: (VatTotals & { partyId: string; partyName: string; taxId: string | null; taxOffice: string | null; invoiceCount: number; returnCount: number })[];
  byMonth: (VatTotals & { month: string })[];
  totals: VatTotals & { invoiceCount: number; returnCount: number };
  truncated: boolean;
}

// ---------------------------------------------------------------------------
// Sabitler ve küçük yardımcılar
// ---------------------------------------------------------------------------

/** İzin grupları: menü ve sayfa girişleri aynı listeyi kullanır. */
export const LEDGER_READERS = ['FINANCE_VIEW', 'INVOICE_CREATE', 'INVOICE_APPROVE', 'INVOICE_DELETE'] as const;
export const DEFINITION_READERS = ['FINANCE_VIEW', 'FINANCE_MANAGE', 'INVOICE_CREATE', 'INVOICE_APPROVE', 'INVOICE_DELETE'] as const;

export const LEDGER_INVALIDATE = [
  'ledger-missing',
  'ledger-late-payers',
  'ledger-parties',
  'ledger-party',
  'ledger-statement',
  'ledger-invoices',
  'ledger-invoice',
  'ledger-summary',
  'ledger-open',
  'ledger-lines',
  'ledger-price-history',
  'ledger-price-hints',
  'ledger-vat',
  'ledger-tags',
  'ledger-vat-groups',
  ...FINANCE_INVALIDATE,
];

export const INVOICE_STATUS_BADGE: Record<InvoiceStatus, Status> = {
  DRAFT: 'ontrack',
  PENDING: 'behind',
  APPROVED: 'ahead',
  REJECTED: 'critical',
  CANCELLED: 'locked',
};

export const ACCOUNTING_BADGE: Record<AccountingMark['state'], { status: Status; label: string }> = {
  NONE: { status: 'locked', label: tx('Muhasebeye geçmedi') },
  EXPORTED: { status: 'ahead', label: tx('Muhasebeye geçti') },
  CHANGED: { status: 'behind', label: tx('Yeniden aktarılmalı') },
  REMOVED: { status: 'critical', label: tx('Muhasebeden çıkarılmalı') },
};

/** Listede ve ayrıntıda iade rozeti; iadesi olmayan faturada yoktur. */
export const RETURN_BADGE: Partial<Record<ReturnState, string>> = { PARTIAL: tx('Kısmen iade'), FULL: tx('Tamamı iade') };

export const DUE_BADGE: Record<DueState, Status> = {
  NONE: 'locked',
  PAID: 'ahead',
  OPEN: 'ontrack',
  DUE_SOON: 'behind',
  OVERDUE: 'critical',
};

export const KIND_OPTIONS: { key: InvoiceKind; label: string }[] = [
  { key: 'PURCHASE', label: tx('Gider faturası') },
  { key: 'SALES', label: tx('Gelir faturası') },
  { key: 'PAYMENT', label: tx('Ödeme') },
  { key: 'COLLECTION', label: tx('Tahsilat') },
  { key: 'DISPATCH', label: tx('İrsaliye') },
];

/** Türün kabul ettiği karşı taraflar (sunucudaki kuralla aynı). */
export const PARTY_TYPES_OF: Record<InvoiceKind, PartyType[]> = {
  PURCHASE: ['SUPPLIER', 'BRANCH'],
  SALES: ['CUSTOMER', 'BRANCH'],
  PAYMENT: ['SUPPLIER'],
  COLLECTION: ['CUSTOMER'],
  DISPATCH: ['SUPPLIER', 'CUSTOMER', 'BRANCH'],
};

export const PARTY_TYPE_LABEL: Record<PartyType, string> = { SUPPLIER: tx('Tedarikçi'), CUSTOMER: tx('Müşteri işletme'), BRANCH: tx('Kendi şubemiz') };

export const isMoneyKind = (k: InvoiceKind) => k === 'PAYMENT' || k === 'COLLECTION';
/** Etiket bu belge türüne takılabilir mi? */
export function tagFitsKind(tag: { direction: TagDirection }, kind: InvoiceKind): boolean {
  if (tag.direction === 'BOTH' || kind === 'DISPATCH') return true;
  const income = kind === 'SALES' || kind === 'COLLECTION';
  return tag.direction === (income ? 'INCOME' : 'EXPENSE');
}

/**
 * Etiket renkleri. Tasarım tokenlarında sekiz ayrı ton olmadığı için MUI'nin
 * renk paletinden alınır (kaynakta sabit renk yazılmaz). Açık temada açık
 * zemin ve koyu yazı, koyu temada tersi kullanılır; renge ek olarak etiketin
 * adı her zaman yazılır.
 */
const tone = (c: { 100: string; 900: string }, label: string) => ({ bg: c[100], fg: c[900], label });
export const TAG_COLOR: Record<string, { bg: string; fg: string; label: string }> = {
  green: tone(muiGreen, tx('Yeşil')),
  blue: tone(muiBlue, tx('Mavi')),
  purple: tone(muiPurple, tx('Mor')),
  pink: tone(muiPink, tx('Pembe')),
  red: tone(muiRed, tx('Kırmızı')),
  amber: tone(muiAmber, tx('Sarı')),
  teal: tone(muiTeal, tx('Camgöbeği')),
  gray: tone(muiGrey, tx('Gri')),
};

/** Cari sayfası ve fatura ekranı adresleri: bildirimler ve bağlantılar aynı adresi kullanır. */
export const partyPath = (id: string, tab?: string) => `/panel/finans/cariler/${id}${tab ? `?sekme=${tab}` : ''}`;
export const invoicePath = (id?: string) => `/panel/finans/faturalar${id ? `?belge=${id}` : ''}`;

/** Vergi numarası biçimi: 10 hane VKN ya da 11 hane TCKN (asıl denetim sunucudadır). */
export function taxIdHint(text: string): string | null {
  const digits = text.replace(/[\s.\-/]/g, '');
  if (!digits) return null;
  if (!/^\d+$/.test(digits)) return translate('Vergi numarası yalnızca rakamlardan oluşur.');
  if (digits.length !== 10 && digits.length !== 11) return 'VKN 10, TCKN 11 hanedir.';
  return null;
}

/** "1,5" ya da "1.5" → 1.5; sıfır, geçersiz ya da belirsiz ("1.500") ise null. */
export function parseQty(text: string): number | null {
  return readQuantity(text, 3) || null;
}

export const qtyInput = (n: number) => String(n).replace('.', ',');

/** Fiyat değişimi metni: "%20 arttı", "%5 düştü". */
export function changeLabel(pct: number | null | undefined): string | null {
  if (pct === null || pct === undefined) return null;
  if (pct === 0) return translate('Aynı fiyat');
  const abs = numberFormat({ maximumFractionDigits: 1 }).format(Math.abs(pct));
  return pct > 0 ? translate('%{oran} arttı', { oran: abs }) : translate('%{oran} düştü', { oran: abs });
}

/** Yüzde değişim, bir ondalık haneye yuvarlanmış. */
export function changePct(now: number, before: number | null | undefined): number | null {
  if (!before || before <= 0) return null;
  return Math.round(((now - before) / before) * 1000) / 10;
}

// ---------------------------------------------------------------------------
// Fatura hesabı (sunucudaki `computeInvoice` ile aynı kurallar)
// ---------------------------------------------------------------------------

function roundDiv(num: bigint, den: bigint): number {
  const neg = num < 0n;
  const n = neg ? -num : num;
  const q = (n * 2n + den) / (den * 2n);
  return Number(neg ? -q : q);
}

export function lineGross(quantity: number, unitPrice: number): number {
  return roundDiv(BigInt(Math.round(quantity * 1000)) * BigInt(Math.round(unitPrice * 100)), 100_000n);
}

function allocateProRata(amount: number, weights: number[]): number[] {
  const total = weights.reduce((a, b) => a + b, 0);
  if (amount === 0 || total <= 0) return weights.map(() => 0);
  const A = BigInt(amount);
  const T = BigInt(total);
  const shares = weights.map((w) => Number((A * BigInt(w)) / T));
  const rems = weights.map((w, i) => ({ i, r: (A * BigInt(w)) % T }));
  let left = amount - shares.reduce((a, b) => a + b, 0);
  rems.sort((a, b) => (a.r === b.r ? a.i - b.i : a.r > b.r ? -1 : 1));
  for (const x of rems) {
    if (left <= 0) break;
    shares[x.i] += 1;
    left -= 1;
  }
  return shares;
}

export interface CalcLine {
  quantity: number;
  unitPrice: number;
  vatRate: number;
  vatIncluded?: boolean;
  discount?: number;
  otv?: number;
  /** KDV'nin onda kaçı alıcıda kalır (tevkifat). */
  withholdingRate?: number | null;
}

export interface InvoiceCalc {
  lines: { gross: number; discount: number; net: number; discountShare: number; otv: number; base: number; vat: number; total: number; withheld: number }[];
  subtotal: number;
  lineDiscountTotal: number;
  discount: number;
  otvTotal: number;
  shipping: number;
  shippingVat: number;
  vatTotal: number;
  rounding: number;
  /** Tevkif edilen KDV; `grandTotal` bu kadar düşük olan ödenecek tutardır. */
  withheldVat: number;
  grandTotal: number;
  vatBreakdown: VatBucket[];
}

export function computeInvoice(lines: CalcLine[], header: { discount?: number; shipping?: number; shippingVatRate?: number; rounding?: number } = {}): InvoiceCalc {
  const pre = lines.map((l) => {
    const gross = lineGross(l.quantity, l.unitPrice);
    const discount = Math.min(Math.max(l.discount ?? 0, 0), Math.max(gross, 0));
    const amount = gross - discount;
    const net = l.vatIncluded ? roundDiv(BigInt(amount) * 100n, BigInt(100 + l.vatRate)) : amount;
    return { gross, discount, amount, net, otv: Math.max(l.otv ?? 0, 0), rate: l.vatRate, included: !!l.vatIncluded, tenths: l.withholdingRate ?? 0 };
  });
  const subtotal = pre.reduce((a, l) => a + l.net, 0);
  const discount = Math.min(Math.max(header.discount ?? 0, 0), Math.max(subtotal, 0));
  const shares = allocateProRata(
    discount,
    pre.map((l) => Math.max(l.net, 0)),
  );
  const buckets = new Map<number, VatBucket>();
  const bucket = (rate: number) => {
    let b = buckets.get(rate);
    if (!b) buckets.set(rate, (b = { rate, base: 0, vat: 0 }));
    return b;
  };
  const out = pre.map((l, i) => {
    const discountShare = shares[i];
    const base = l.net - discountShare + l.otv;
    const vat = l.included && discountShare === 0 && l.otv === 0 ? l.amount - l.net : roundDiv(BigInt(base) * BigInt(l.rate), 100n);
    const b = bucket(l.rate);
    b.base += base;
    b.vat += vat;
    return { gross: l.gross, discount: l.discount, net: l.net, discountShare, otv: l.otv, base, vat, total: base + vat, withheld: roundDiv(BigInt(vat) * BigInt(l.tenths), 10n) };
  });
  const shipping = Math.max(header.shipping ?? 0, 0);
  const shippingVatRate = header.shippingVatRate ?? 20;
  const shippingVat = roundDiv(BigInt(shipping) * BigInt(shippingVatRate), 100n);
  if (shipping > 0) {
    const b = bucket(shippingVatRate);
    b.base += shipping;
    b.vat += shippingVat;
  }
  const rounding = header.rounding ?? 0;
  const vatTotal = out.reduce((a, l) => a + l.vat, 0) + shippingVat;
  const baseTotal = out.reduce((a, l) => a + l.base, 0);
  const withheldVat = out.reduce((a, l) => a + l.withheld, 0);
  return {
    lines: out,
    subtotal,
    lineDiscountTotal: out.reduce((a, l) => a + l.discount, 0),
    discount,
    otvTotal: out.reduce((a, l) => a + l.otv, 0),
    shipping,
    shippingVat,
    vatTotal,
    rounding,
    withheldVat,
    grandTotal: baseTotal + shipping + vatTotal - withheldVat + rounding,
    vatBreakdown: [...buckets.values()].sort((a, b) => b.rate - a.rate),
  };
}

// ---------------------------------------------------------------------------
// Sorgular
// ---------------------------------------------------------------------------

export function useLedgerQuery<T>(name: string, path: string, enabled = true) {
  const { api, accountId } = useSession();
  return useQuery({
    queryKey: [name, accountId, path],
    queryFn: () => api.get<T>(path),
    enabled: !!accountId && enabled,
  });
}

export const useLedgerMeta = () => useLedgerQuery<LedgerMeta>('ledger-meta', '/finance/ledger/meta');
export const useLedgerScope = (enabled = true) => useLedgerQuery<LedgerScope>('ledger-scope', '/finance/ledger/scope', enabled);
export const useLedgerTags = (businessId: string | undefined, includeArchived = false, enabled = true) =>
  useLedgerQuery<{ items: LedgerTagRow[]; canManage: boolean }>('ledger-tags', `/finance/tags${financeQs({ businessId, includeArchived })}`, enabled && !!businessId);
export const useVatGroups = (businessId: string | undefined, includeArchived = false, enabled = true) =>
  useLedgerQuery<{ items: VatGroup[]; canManage: boolean }>('ledger-vat-groups', `/finance/vat-groups${financeQs({ businessId, includeArchived })}`, enabled && !!businessId);

export interface PartyFilter {
  businessId?: string;
  role?: PartyRole;
  q?: string;
  city?: string;
  tagId?: string;
  balance?: string;
  archived?: boolean;
}
export const useParties = (f: PartyFilter, enabled = true) => useLedgerQuery<PartyList>('ledger-parties', `/finance/parties${financeQs(f)}`, enabled);
export const useParty = (id: string | undefined) => useLedgerQuery<PartyDetail>('ledger-party', `/finance/parties/${id}`, !!id);
export const useStatement = (id: string | undefined, f: { from?: string; to?: string; side?: string }, enabled = true) =>
  useLedgerQuery<Statement>('ledger-statement', `/finance/parties/${id}/statement${financeQs(f)}`, enabled && !!id);

/** Açık faturası kendi ödeme alışkanlığını aşan müşteri: docs/sozlesme/gec-kalan-musteri.md */
export interface LatePayer {
  id: string;
  name: string;
  contactName: string | null;
  phone: string | null;
  usualDays: number;
  settled: number;
  oldest: { id: string; documentNo: string; day: string; dueDate: string | null; daysOpen: number };
  count: number;
  amount: number;
  promise: { day: string; amount: number } | null;
  canManage: boolean;
}
export const useLatePayers = (businessId: string) => useLedgerQuery<{ items: LatePayer[]; total: number }>('ledger-late-payers', `/finance/parties/late-payers${financeQs({ businessId })}`, !!businessId);

/** Düzenli tedarikçinin girilmemiş faturası: docs/sozlesme/girilmeyen-fatura.md */
export interface MissingInvoice {
  partyId: string;
  name: string;
  phone: string | null;
  branchId: string;
  branchName: string;
  everyDays: number;
  monthly: boolean;
  lastDay: string;
  expectedDay: string;
  missed: number;
  usualAmount: number;
  amount: number;
  /** Son faturadan sonra mal gelen gün sayısı. */
  deliveries: number;
  /** `shared`: tedarikçi başka şubeye de kesiyor, e-fatura o şubenin olabilir. */
  inbox: { id: string; documentNo: string; day: string; amount: number; currency?: string; shared?: boolean } | null;
  /** Son faturadan sonra doğrudan gider yazılan dönem. */
  expenseDay?: string | null;
  /** Dönemi kapatmayan, olağan faturanın yarısından küçük en yeni gider. */
  smallExpense?: { day: string; amount: number } | null;
  /** Hepsi, en yenisi önce; eski sunucuda yok. */
  smallExpenses?: { day: string; amount: number }[];
  canCreate: boolean;
  canDecide: boolean;
}
export interface StoppedInvoice {
  partyId: string;
  name: string;
  branchId: string;
  branchName: string;
  lastDay: string;
  decidedByName: string;
  decidedAt: string;
  canDecide: boolean;
}
export const useMissingInvoices = (branchId: string) =>
  useLedgerQuery<{ items: MissingInvoice[]; total: number; stopped: StoppedInvoice[] }>('ledger-missing', `/finance/invoices/missing${financeQs({ branchId })}`);
export const useDecideMissing = () =>
  useAccountMutation((api, v: { branchId: string; partyId: string; decision: 'SKIP' | 'STOP' | 'EXPECT'; expectedDay?: string }) => api.post('/finance/invoices/missing/decision', v), ['ledger-missing']);

/** Carinin satış ekranında hesabına yazılan ürünler; ürünü bilinmeyen satır `UNLISTED` gelir. */
export interface PartyProduct {
  kind: 'PRODUCT' | 'SERVICE' | 'UNLISTED';
  menuItemId: string | null;
  name: string | null;
  quantity: number | null;
  amount: number;
  lastPurchase: string | null;
}
export const usePartyProducts = (id: string, f: { from?: string; to?: string }, enabled = true) =>
  useLedgerQuery<{ total: number; /** Bırakılan ürünler sorulabilir. */ dropped?: boolean; items: PartyProduct[] }>('ledger-party-products', `/finance/parties/${id}/pos-products${financeQs(f)}`, enabled);

/** Düzenli alınırken bırakılan ürün: alışveriş günlerinin `days / of` payında alınmış, sonraki `since` günde hiç alınmamış. */
export interface DroppedProduct { menuItemId: string; name: string; days: number; of: number; lastPurchase: string; since: number; monthly: number }
export const useDroppedProducts = (id: string, enabled: boolean) => useLedgerQuery<{ days: number; items: DroppedProduct[] }>('ledger-party-products', `/finance/parties/${id}/pos-products/dropped`, enabled);

export interface InvoiceFilter {
  from?: string;
  to?: string;
  businessId?: string;
  branchId?: string;
  kind?: string;
  status?: string;
  partyId?: string;
  tagId?: string;
  q?: string;
  due?: string;
  accounting?: string;
}
export const useInvoices = (f: InvoiceFilter, enabled = true) => useLedgerQuery<InvoiceList>('ledger-invoices', `/finance/invoices${financeQs(f)}`, enabled);
export const useInvoice = (id: string | null | undefined) => useLedgerQuery<InvoiceDetail>('ledger-invoice', `/finance/invoices/${id}`, !!id);
export const useInvoiceSummary = (f: { branchId?: string; businessId?: string } = {}, enabled = true) =>
  useLedgerQuery<InvoiceSummary>('ledger-summary', `/finance/invoices/summary${financeQs(f)}`, enabled);
export const useOpenInvoices = (partyId: string | null | undefined, kind: 'PAYMENT' | 'COLLECTION', paymentId?: string, enabled = true) =>
  useLedgerQuery<{ items: OpenInvoice[]; total: number }>('ledger-open', `/finance/invoices/open${financeQs({ partyId, kind, paymentId })}`, enabled && !!partyId);

export interface LineFilter {
  from?: string;
  to?: string;
  branchId?: string;
  kind?: string;
  partyId?: string;
  tagId?: string;
  vatRate?: string;
  q?: string;
}
export const useInvoiceLines = (f: LineFilter) => useLedgerQuery<LineList>('ledger-lines', `/finance/invoice-lines${financeQs(f)}`);
export const usePriceHistory = (productName: string | null, f: { branchId?: string; stockProductId?: string } = {}) =>
  useLedgerQuery<PriceHistory>('ledger-price-history', `/finance/invoice-lines/price-history${financeQs({ productName, ...f })}`, !!productName || !!f.stockProductId);
export const usePriceHints = (partyId: string | null | undefined, enabled = true) =>
  useLedgerQuery<{ items: PriceHint[] }>('ledger-price-hints', `/finance/invoice-lines/price-hints${financeQs({ partyId })}`, enabled && !!partyId);
export const useVatReport = (f: { side: 'SUPPLIER' | 'CUSTOMER'; from?: string; to?: string; branchId?: string }, enabled = true) =>
  useLedgerQuery<VatReport>('ledger-vat', `/finance/vat-report${financeQs(f)}`, enabled);
