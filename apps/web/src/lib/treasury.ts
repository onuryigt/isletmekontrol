/**
 * Banka, çek-senet, hazine ve vergi takvimi: yanıt tipleri, sorgular,
 * durum etiketleri ve izin grupları. Tutarlar kuruştur, tarihler YYYY-MM-DD.
 * Sunucu sözleşmesi: banka hesabı, ekstre satırı ve eşleme önerileri,
 * bilinen IBAN, çek/senet geçişleri, nakit akışı projeksiyonu, vergi takvimi.
 */
import { useQuery } from '@tanstack/react-query';

import type { Status } from '../components/ui';
import { FINANCE_INVALIDATE, financeQs } from './finance';
import { LEDGER_INVALIDATE } from './ledger';
import { useSession } from './session';
import { currentLocale, t as translate, tx } from '../i18n';

// ---------------------------------------------------------------------------
// İzinler ve yollar
// ---------------------------------------------------------------------------

/** Okuma: menü ve sayfa girişleri aynı listeyi kullanır. */
export const TREASURY_READERS = ['FINANCE_VIEW', 'FINANCE_MANAGE', 'INVOICE_APPROVE'] as const;

export const TREASURY_PATHS = {
  bank: '/panel/finans/banka',
  cheques: '/panel/finans/cekler',
  treasury: '/panel/finans/hazine',
  tax: '/panel/finans/vergi-takvimi',
} as const;

// ---------------------------------------------------------------------------
// Banka hesapları ve ekstre
// ---------------------------------------------------------------------------

export const BANK_CURRENCIES = ['TRY', 'USD', 'EUR', 'GBP', 'CHF'] as const;
export type BankCurrency = (typeof BANK_CURRENCIES)[number];
export const CURRENCY_LABEL: Record<BankCurrency, string> = { TRY: tx('Türk lirası (TL)'), USD: tx('ABD doları (USD)'), EUR: tx('Avro (EUR)'), GBP: tx('İngiliz sterlini (GBP)'), CHF: tx('İsviçre frangı (CHF)') };

/** Döviz tutarı metni: 123456, USD → "1.234,56 USD"; TL'de fmtMoney kullanılır. */
export function fmtFx(minor: number, currency: string): string {
  return `${(minor / 100).toLocaleString(currentLocale(), { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${currency}`;
}

/** Kur yazımı: "32,5" ya da "32.5" → 32.5; geçersizse null. */
export function parseRate(raw: string): number | null {
  const t = raw.trim().replace(/\s/g, '');
  if (!t) return null;
  const n = Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t);
  return Number.isFinite(n) && n > 0 && n <= 10_000 ? Math.round(n * 1_000_000) / 1_000_000 : null;
}

export interface BankAccount {
  id: string;
  businessId: string;
  businessName: string;
  branchId: string;
  branchName: string;
  name: string;
  bankName: string | null;
  iban: string | null;
  /** s-finans: TRY ya da döviz (USD, EUR, GBP, CHF). */
  currency: BankCurrency;
  /** Döviz hesabında elle kur (1 birim = kaç TL) ve günü. */
  fxRate?: number | null;
  fxRateDate?: string | null;
  openingBalance: number;
  openingDate: string;
  /** Hesabın kendi para biriminde. */
  balance: number;
  /** TL karşılığı; döviz hesabında kur yoksa null. */
  balanceTry?: number | null;
  lastLineDate: string | null;
  lineCount: number;
  openCount: number;
  archived: boolean;
  canManage: boolean;
  canApprove: boolean;
}

export interface StatementRowInput {
  date: string;
  description: string;
  amount: number;
  balance?: number | null;
  counterpartyIban?: string | null;
  counterpartyName?: string | null;
  reference?: string | null;
}

export interface ImportResult {
  importId: string;
  created: number;
  duplicates: number;
  skipped: { row: number; reason: string }[];
}

export interface BankImport {
  id: string;
  fileName: string;
  created: number;
  duplicates: number;
  createdByName: string;
  createdAt: string;
  matchedCount: number;
  undoable: boolean;
}

export type LineStatus = 'OPEN' | 'MATCHED' | 'IGNORED';
export type MatchKind = 'PARTY' | 'EXPENSE' | 'CHEQUE';
export type Confidence = 'HIGH' | 'MEDIUM' | 'LOW';

export interface Suggestion {
  key: string;
  kind: MatchKind;
  score: number;
  confidence: Confidence;
  reasons: string[];
  partyId?: string;
  partyName?: string;
  partyRole?: 'SUPPLIER' | 'CUSTOMER';
  invoiceId?: string;
  invoiceNo?: string;
  invoiceOpen?: number;
  invoiceDueDate?: string | null;
  expenseId?: string;
  expenseLabel?: string;
  chequeId?: string;
  chequeLabel?: string;
}

export interface LineMatch {
  kind: MatchKind | 'STAFF' | 'IGNORED';
  partyId: string | null;
  partyName: string | null;
  documentId: string | null;
  documentNo: string | null;
  expenseId: string | null;
  expenseLabel: string | null;
  chequeId: string | null;
  chequeLabel: string | null;
  /** k5-finans: personel ödemesine (havale) eşlendi. */
  staffEntryId?: string | null;
  staffLabel?: string | null;
  /** s-finans: gider bu satırdan açıldı (eşleme geri alınınca silinir). */
  expenseCreated?: boolean;
  note: string | null;
  byName: string;
  at: string;
}

export interface BankLine {
  id: string;
  bankAccountId: string;
  bankAccountName: string;
  branchId: string;
  date: string;
  description: string;
  amount: number;
  /** s-finans: satırın para birimi ve TL karşılığı (döviz hesabında). */
  currency?: BankCurrency;
  amountTry?: number | null;
  fxRate?: number | null;
  balance: number | null;
  counterpartyIban: string | null;
  counterpartyName: string | null;
  reference: string | null;
  status: LineStatus;
  match: LineMatch | null;
  suggestions: Suggestion[];
}

export interface BankLineList {
  items: BankLine[];
  totals: { count: number; inflow: number; outflow: number; open: number; matched: number; ignored: number };
  truncated: boolean;
}

export interface LineFilter {
  bankAccountId?: string;
  businessId?: string;
  status?: LineStatus | 'ALL';
  direction?: 'IN' | 'OUT' | '';
  from?: string;
  to?: string;
  q?: string;
}

export type MatchBody =
  | { kind: 'PARTY'; partyId: string; invoiceIds?: string[]; rememberIban?: boolean; note?: string }
  | { kind: 'EXPENSE'; expenseId: string; note?: string }
  | { kind: 'CHEQUE'; chequeId: string; note?: string }
  | { kind: 'STAFF'; staffEntryId: string; note?: string };

export interface KnownIban {
  id: string;
  businessId: string;
  iban: string;
  partyId: string;
  partyName: string;
  label: string | null;
  createdByName: string;
  createdAt: string;
  canManage: boolean;
}

export const LINE_STATUS_LABEL: Record<LineStatus, string> = { OPEN: tx('Eşlenmedi'), MATCHED: tx('Eşlendi'), IGNORED: tx('Yok sayıldı') };
export const LINE_STATUS_BADGE: Record<LineStatus, Status> = { OPEN: 'behind', MATCHED: 'ahead', IGNORED: 'locked' };
export const CONFIDENCE_LABEL: Record<Confidence, string> = { HIGH: tx('Güçlü'), MEDIUM: tx('Orta'), LOW: tx('Zayıf') };
export const CONFIDENCE_COLOR: Record<Confidence, 'success' | 'warning' | 'default'> = { HIGH: 'success', MEDIUM: 'warning', LOW: 'default' };
export const MATCH_KIND_LABEL: Record<MatchKind | 'STAFF' | 'IGNORED', string> = { PARTY: tx('Cari'), EXPENSE: tx('Gider'), CHEQUE: tx('Çek / senet'), STAFF: tx('Personel ödemesi'), IGNORED: tx('Yok sayıldı') };

/** Önerinin kısa metni: "Tahsilat · Deniz Ltd · F-12". */
export function suggestionTitle(s: Suggestion, amount: number): string {
  if (s.kind === 'PARTY') {
    const side = amount >= 0 ? translate('Tahsilat') : translate('Ödeme');
    return [side, s.partyName, s.invoiceNo].filter(Boolean).join(' · ');
  }
  if (s.kind === 'EXPENSE') return translate('Gider · {deger}', { deger: s.expenseLabel ?? '' }).trim();
  return translate('Çek · {deger}', { deger: s.chequeLabel ?? '' }).trim();
}

/** Eşlenmiş satırın kısa açıklaması. */
export function matchTitle(m: LineMatch): string {
  if (m.kind === 'IGNORED') return translate('Yok sayıldı');
  if (m.kind === 'PARTY') return [m.partyName, m.documentNo].filter(Boolean).join(' · ') || translate('Cari');
  if (m.kind === 'EXPENSE') return m.expenseLabel ?? translate('Gider');
  if (m.kind === 'STAFF') return m.staffLabel ?? translate('Personel ödemesi');
  return m.chequeLabel ?? translate('Çek / senet');
}

/** "TR12 0006 2000 ..." biçimi: dörtlü gruplar. */
export function formatIban(iban: string | null | undefined): string {
  if (!iban) return '';
  return iban.replace(/\s+/g, '').toUpperCase().replace(/(.{4})/g, '$1 ').trim();
}

/** Tarayıcıda hızlı denetim (sunucu yine denetler): TR + 24 hane ve mod 97. */
export function ibanHint(text: string): string | null {
  const v = text.replace(/\s+/g, '').toUpperCase();
  if (!v) return null;
  if (!/^TR\d{24}$/.test(v)) return translate('IBAN TR ile başlamalı ve 26 karakter olmalı.');
  const moved = v.slice(4) + v.slice(0, 4);
  const digits = moved.replace(/[A-Z]/g, (c) => String(c.charCodeAt(0) - 55));
  let rem = 0;
  for (const ch of digits) rem = (rem * 10 + Number(ch)) % 97;
  return rem === 1 ? null : translate('IBAN sağlama hanesi tutmuyor; harfleri ve rakamları kontrol edin.');
}

// ---------------------------------------------------------------------------
// Çek ve senet
// ---------------------------------------------------------------------------

export type ChequeDirection = 'RECEIVED' | 'ISSUED';
export type Instrument = 'CHEQUE' | 'NOTE';
export type ChequeStatus = 'PORTFOLIO' | 'ENDORSED' | 'COLLECTED' | 'BOUNCED' | 'RETURNED' | 'ISSUED' | 'PAID';
export type ChequeNeed = 'party' | 'bankAccount' | 'reason';

export interface Cheque {
  id: string;
  businessId: string;
  branchId: string;
  branchName: string;
  direction: ChequeDirection;
  instrument: Instrument;
  status: ChequeStatus;
  statusLabel: string;
  partyId: string;
  partyName: string;
  serialNo: string;
  bankName: string | null;
  drawerName: string | null;
  amount: number;
  issueDate: string;
  dueDate: string;
  daysToDue: number;
  endorsedToId: string | null;
  endorsedToName: string | null;
  bankAccountId: string | null;
  bankAccountName: string | null;
  note: string | null;
  createdByName: string;
  createdAt: string;
  next: { to: ChequeStatus; label: string; needs: ChequeNeed[] }[];
  canApprove: boolean;
  /** s-finans: ekli görüntü sayısı (listede). */
  imageCount?: number;
}

export interface ChequeHistory {
  from: ChequeStatus | null;
  to: ChequeStatus;
  label: string;
  note: string | null;
  actorName: string;
  at: string;
  documentNo: string | null;
  documentId: string | null;
  effect: string | null;
}

export interface ChequeDetail extends Cheque {
  history: ChequeHistory[];
  /** s-finans: taranmış çek/senet görüntüleri. */
  documents?: { id: string; mimeType: string; sizeBytes: number; uploadedByName: string; createdAt: string }[];
  canAttach?: boolean;
}

export interface ChequeList {
  items: Cheque[];
  totals: {
    receivedPortfolio: number;
    receivedPortfolioCount: number;
    endorsed: number;
    issuedOutstanding: number;
    issuedOutstandingCount: number;
    overdueCount: number;
    dueThisWeek: number;
  };
}

export interface ChequeFilter {
  businessId?: string;
  direction?: ChequeDirection;
  status?: ChequeStatus | '';
  dueFrom?: string;
  dueTo?: string;
  q?: string;
}

export const CHEQUE_STATUS_LABEL: Record<ChequeStatus, string> = {
  PORTFOLIO: tx('Portföyde'),
  ENDORSED: tx('Ciro edildi'),
  COLLECTED: tx('Tahsil edildi'),
  BOUNCED: tx('Karşılıksız'),
  RETURNED: tx('İade edildi'),
  ISSUED: tx('Ödenecek'),
  PAID: tx('Ödendi'),
};

export const CHEQUE_STATUS_BADGE: Record<ChequeStatus, Status> = {
  PORTFOLIO: 'info',
  ENDORSED: 'ontrack',
  COLLECTED: 'ahead',
  BOUNCED: 'critical',
  RETURNED: 'locked',
  ISSUED: 'behind',
  PAID: 'ahead',
};

/** Yöne göre süzgeçte gösterilecek durumlar. */
export const CHEQUE_STATUSES_OF: Record<ChequeDirection, ChequeStatus[]> = {
  RECEIVED: ['PORTFOLIO', 'ENDORSED', 'COLLECTED', 'BOUNCED', 'RETURNED'],
  ISSUED: ['ISSUED', 'PAID', 'BOUNCED', 'RETURNED'],
};

export const INSTRUMENT_LABEL: Record<Instrument, string> = { CHEQUE: tx('Çek'), NOTE: tx('Senet') };
export const DIRECTION_LABEL: Record<ChequeDirection, string> = { RECEIVED: tx('Alınan'), ISSUED: tx('Verilen') };

/** Hâlâ açık (vadesi takip edilen) mi: alınan portföyde ya da verilen ödenecek. */
export const chequeIsOpen = (c: Pick<Cheque, 'status'>) => c.status === 'PORTFOLIO' || c.status === 'ISSUED';

export type DueBucket = 'OVERDUE' | 'WEEK' | 'MONTH' | 'LATER' | 'CLOSED';
export const DUE_BUCKET_LABEL: Record<DueBucket, string> = {
  OVERDUE: tx('Vadesi geçmiş'),
  WEEK: tx('Bu hafta'),
  MONTH: tx('Bu ay'),
  LATER: tx('Sonra'),
  CLOSED: tx('Kapanmış'),
};
export const DUE_BUCKETS: DueBucket[] = ['OVERDUE', 'WEEK', 'MONTH', 'LATER', 'CLOSED'];

/** Vade takvimi kümesi: kapanmış çekler ayrı; açıklar vadeye kalan güne göre. */
export function dueBucket(c: Pick<Cheque, 'status' | 'daysToDue'>): DueBucket {
  if (!chequeIsOpen(c)) return 'CLOSED';
  if (c.daysToDue < 0) return 'OVERDUE';
  if (c.daysToDue <= 7) return 'WEEK';
  if (c.daysToDue <= 31) return 'MONTH';
  return 'LATER';
}

export function groupByDue<T extends Pick<Cheque, 'status' | 'daysToDue' | 'dueDate'>>(items: T[]): { bucket: DueBucket; items: T[] }[] {
  const out = DUE_BUCKETS.map((bucket) => ({ bucket, items: [] as T[] }));
  for (const c of items) out[DUE_BUCKETS.indexOf(dueBucket(c))].items.push(c);
  for (const g of out) g.items.sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  return out.filter((g) => g.items.length > 0);
}

/** Vadeye kalan günün metni. */
export function daysText(days: number): string {
  if (days === 0) return translate('Bugün');
  if (days < 0) return translate('{deger} gün geçti', { deger: -days });
  return translate('{days} gün kaldı', { days });
}

// ---------------------------------------------------------------------------
// Hazine
// ---------------------------------------------------------------------------

export interface TreasuryWeek {
  start: string;
  end: string;
  label: string;
  inflow: { invoices: number; cheques: number; total: number };
  outflow: { invoices: number; cheques: number; recurring: number; taxes: number; total: number };
  net: number;
  closing: number;
}

export interface TreasuryItem {
  date: string;
  direction: 'IN' | 'OUT';
  source: 'INVOICE' | 'CHEQUE' | 'RECURRING' | 'TAX';
  label: string;
  partyName: string | null;
  amount: number;
  link: string | null;
}

export interface Treasury {
  asOf: string;
  businessId: string | null;
  cash: { total: number; branches: { branchId: string; branchName: string; amount: number; date: string | null }[] };
  banks: { total: number; withoutRate?: string[]; accounts: { id: string; name: string; balance: number; currency?: BankCurrency; balanceFx?: number | null; fxRate?: number | null; lastLineDate: string | null }[] };
  cheques: { receivedPortfolio: number; receivedCount: number; issuedOutstanding: number; issuedCount: number };
  receivables: { open: number; overdue: number };
  payables: { open: number; overdue: number };
  position: number;
  overdue: { inflow: number; outflow: number };
  weeks: TreasuryWeek[];
  items: TreasuryItem[];
  lowestClosing: { week: string; amount: number } | null;
}

export const TREASURY_SOURCE_LABEL: Record<TreasuryItem['source'], string> = {
  INVOICE: tx('Fatura'),
  CHEQUE: tx('Çek / senet'),
  RECURRING: tx('Sabit maliyet'),
  TAX: tx('Vergi'),
};

export const WEEK_OPTIONS = [4, 8, 12, 26] as const;

// ---------------------------------------------------------------------------
// Vergi takvimi
// ---------------------------------------------------------------------------

export type TaxKind = 'KDV' | 'MUHSGK' | 'SGK' | 'BABS' | 'GECICI' | 'KURUMLAR' | 'GELIR' | 'CUSTOM';
export type TaxState = 'OVERDUE' | 'SOON' | 'LATER' | 'DONE';

export interface TaxEntry {
  id: string;
  businessId: string;
  kind: TaxKind;
  kindLabel: string;
  period: string;
  periodLabel: string;
  title: string;
  dueDate: string;
  originalDueDate: string;
  /** s-finans: son günün neden kaydığı (hafta sonu, resmî tatil, bayram). */
  shiftReason?: string | null;
  status: 'OPEN' | 'DONE';
  state: TaxState;
  daysLeft: number;
  amount: number | null;
  paidAmount: number | null;
  note: string | null;
  doneByName: string | null;
  doneAt: string | null;
  canManage: boolean;
}

export interface TaxCalendar {
  year: number;
  kinds: { kind: TaxKind; label: string; description: string }[];
  entries: TaxEntry[];
  summary: { overdue: number; soon: number; open: number; done: number };
}

export const TAX_STATE_LABEL: Record<TaxState, string> = { OVERDUE: tx('Gecikti'), SOON: tx('Yaklaşıyor'), LATER: tx('Bekliyor'), DONE: tx('Tamamlandı') };
export const TAX_STATE_BADGE: Record<TaxState, Status> = { OVERDUE: 'critical', SOON: 'behind', LATER: 'ontrack', DONE: 'ahead' };

const MONTHS = [tx('Ocak'), tx('Şubat'), tx('Mart'), tx('Nisan'), tx('Mayıs'), tx('Haziran'), tx('Temmuz'), tx('Ağustos'), tx('Eylül'), tx('Ekim'), tx('Kasım'), tx('Aralık')];
export const monthLabel = (ym: string) => `${MONTHS[Number(ym.slice(5, 7)) - 1] ? translate(MONTHS[Number(ym.slice(5, 7)) - 1]) : ym} ${ym.slice(0, 4)}`;

/** Vade ayına göre gruplar (ay sırasıyla). */
export function groupByMonth<T extends { dueDate: string }>(items: T[]): { month: string; label: string; items: T[] }[] {
  const map = new Map<string, T[]>();
  for (const e of [...items].sort((a, b) => a.dueDate.localeCompare(b.dueDate))) {
    const m = e.dueDate.slice(0, 7);
    map.set(m, [...(map.get(m) ?? []), e]);
  }
  return [...map.entries()].map(([month, list]) => ({ month, label: monthLabel(month), items: list }));
}

// ---------------------------------------------------------------------------
// Sorgular
// ---------------------------------------------------------------------------

export const TREASURY_INVALIDATE = [
  'treasury-accounts',
  'treasury-imports',
  'treasury-lines',
  'treasury-ibans',
  'treasury-cheques',
  'treasury-cheque',
  'treasury-summary',
  'treasury-tax',
  ...LEDGER_INVALIDATE,
  ...FINANCE_INVALIDATE,
];

function useTreasuryQuery<T>(name: string, path: string, enabled = true) {
  const { api, accountId } = useSession();
  return useQuery<T>({
    queryKey: [name, accountId, path],
    queryFn: () => api.get<T>(path),
    enabled: !!accountId && enabled,
    // Süzgeç değişirken eski satırlar yerinde kalır (liste boşalıp dolmaz).
    placeholderData: (prev, prevQuery) => (prevQuery?.queryKey[1] === accountId && prevQuery?.queryKey[0] === name ? prev : undefined),
  });
}

export const useBankAccounts = (businessId: string | undefined, includeArchived = false, enabled = true) =>
  useTreasuryQuery<BankAccount[]>('treasury-accounts', `/finance/bank-accounts${financeQs({ businessId, includeArchived })}`, enabled && !!businessId);
export const useBankImports = (accountId: string | undefined, enabled = true) =>
  useTreasuryQuery<BankImport[]>('treasury-imports', `/finance/bank-accounts/${accountId}/imports`, enabled && !!accountId);
export const useBankLines = (f: LineFilter, enabled = true) => useTreasuryQuery<BankLineList>('treasury-lines', `/finance/bank-lines${financeQs(f)}`, enabled);
export const useKnownIbans = (businessId: string | undefined, enabled = true) =>
  useTreasuryQuery<KnownIban[]>('treasury-ibans', `/finance/known-ibans${financeQs({ businessId })}`, enabled && !!businessId);
export const useCheques = (f: ChequeFilter, enabled = true) => useTreasuryQuery<ChequeList>('treasury-cheques', `/finance/cheques${financeQs(f)}`, enabled && !!f.businessId);
export const useCheque = (id: string | null | undefined) => useTreasuryQuery<ChequeDetail>('treasury-cheque', `/finance/cheques/${id}`, !!id);
export const useTreasury = (businessId: string | undefined, weeks: number, enabled = true) =>
  useTreasuryQuery<Treasury>('treasury-summary', `/finance/treasury${financeQs({ businessId, weeks })}`, enabled && !!businessId);
export const useTaxCalendar = (businessId: string | undefined, year: number, enabled = true) =>
  useTreasuryQuery<TaxCalendar>('treasury-tax', `/finance/tax-calendar${financeQs({ businessId, year })}`, enabled && !!businessId);
