/**
 * Merkez ofis muhasebesi, şube ücret çizelgesi ve franchise günlük raporu
 * (k-merkez) için türler ve sorgular. Tutarlar kuruştur.
 */
import type { CaseFile } from './partyRelations';
import { useAccountQuery } from './queries';
import { t as translate, tx } from '../i18n';

export const MERKEZ_PATHS = { office: '/panel/finans/merkez-ofis', daily: '/panel/raporlar/franchise-gunluk' } as const;
export const MERKEZ_INVALIDATE = ['merkez-balances', 'merkez-statement', 'merkez-fees', 'merkez-bills', 'merkez-bill-preview', 'merkez-settings'];

export const KIND_LABEL: Record<string, string> = {
  CHARGE: tx('Borç'),
  PAYMENT: tx('Ödeme'),
  TRANSFER: tx('Şubeler arası mahsup'),
  SHARED_COST: tx('Ortak gider payı'),
  ADJUSTMENT: tx('Düzeltme'),
  FEE_BILL: tx('Ücret faturası'),
};

export const FEE_KIND_LABEL: Record<FeeKind, string> = { ROYALTY: tx('Royalty'), SERVICE: tx('Hizmet bedeli'), MARKETING: tx('Pazarlama payı'), OTHER: tx('Diğer') };
export const BILL_STATUS_LABEL: Record<string, string> = { DRAFT: tx('Taslak'), ISSUED: tx('Kesildi'), VOID: tx('İptal|durum') };

export type FeeKind = 'ROYALTY' | 'SERVICE' | 'MARKETING' | 'OTHER';
export type FeeBasis = 'PERCENT_NET' | 'FIXED';

export interface BalanceRow {
  branchId: string;
  branchName: string;
  businessName: string;
  balance: number;
  debit: number;
  credit: number;
  entryCount: number;
  lastEntryDate: string | null;
  draftBills: number;
  lastAck: { status: 'CONFIRMED' | 'DISPUTED'; fromDay: string; toDay: string; userName: string; at: string } | null;
  canManage: boolean;
}

export interface Balances {
  rows: BalanceRow[];
  totals: { receivable: number; payable: number; net: number; disputed: number };
}

export interface StatementLine {
  id: string;
  date: string;
  kind: string;
  kindLabel: string;
  description: string;
  reference: string | null;
  debit: number;
  credit: number;
  balance: number | null;
  groupId: string | null;
  billId: string | null;
  partners: string[];
  createdByName: string;
  voided: boolean;
  voidReason: string | null;
  /** Şube bu satırı hatalı buldu. */
  disputed?: boolean;
}

export interface Statement {
  branch: { id: string; name: string; businessName: string };
  from: string;
  to: string;
  opening: number;
  debit: number;
  credit: number;
  closing: number;
  lines: StatementLine[];
  ack: { status: 'CONFIRMED' | 'DISPUTED'; note: string | null; userName: string; at: string; closingBalance: number; changed: boolean; reportedBalance?: number | null; difference?: number | null; entryIds?: string[]; files?: CaseFile[] } | null;
  /** İtirazda şubenin bakiyesi, hatalı satırlar ve dosya; eski sunucu göndermez. */
  acceptsReportedBalance?: boolean;
  canManage: boolean;
  /** Ekstreye yalnız şubenin kendi yetkilisi yanıt verir; merkez kullanıcısında false. */
  canAnswer: boolean;
}

export interface FeeItem {
  id: string;
  branchId: string;
  branchName: string;
  kind: FeeKind;
  name: string;
  basis: FeeBasis;
  percent: number | null;
  amount: number | null;
  minAmount: number | null;
  validFrom: string;
  validTo: string | null;
  archived: boolean;
}

export interface FeesResponse {
  branches: { id: string; name: string; businessName: string; royaltyPercent: number | null; canManage: boolean }[];
  items: FeeItem[];
}

export interface BillLine {
  itemId: string;
  kind: FeeKind;
  name: string;
  basis: FeeBasis;
  from: string;
  to: string;
  days: number;
  periodDays: number;
  base: number | null;
  rateBp: number | null;
  amount: number;
  note: string | null;
}

export interface Bill {
  id: string;
  branchId: string;
  branchName: string;
  businessName: string;
  periodStart: string;
  periodEnd: string;
  status: 'DRAFT' | 'ISSUED' | 'VOID';
  number: string | null;
  netRevenue: number;
  total: number;
  lines: BillLine[];
  source: 'MANUAL' | 'AUTO';
  issuedAt: string | null;
  issuedByName: string | null;
  voidedAt: string | null;
  voidReason: string | null;
  canManage: boolean;
  /** Taslakta güncel ayarla tahmin, kesilmişte kesimdeki değer. */
  vatRate: number;
  vatTotal: number;
  grandTotal: number;
  salesInvoiceId: string | null;
  purchaseInvoiceId: string | null;
}

/** Merkez ofis ayarı: merkez şubesi (ücret faturasının satış tarafı) ve KDV. */
export interface OfficeSettings {
  hqBranchId: string | null;
  hqBranchName: string | null;
  vatRate: number;
  canManage: boolean;
  branches: { id: string; name: string; businessName: string }[];
}

interface DailyTotals {
  net: number | null;
  receipts: number;
  avgBasket: number | null;
  discount: number | null;
  treat: number | null;
  cancelledCount: number;
  returnCount: number;
  prevNet: number | null;
  change: number | null;
}

export interface DailyCurrencyTotal extends DailyTotals {
  currency: string;
  cancelledTotal: number;
  returnTotal: number;
}

interface DailyCurrencies {
  currency: string | null;
  currencies: string[];
  currencyTotals: DailyCurrencyTotal[];
}

export interface DailyRow extends DailyTotals, DailyCurrencies {
  branchId: string;
  branch: string;
  business: string;
  cancelledTotal: number | null;
  returnTotal: number | null;
  prevReceipts: number;
  share: number;
  rank: number;
  alerts: string[];
  city?: string | null;
}

/** Şehir toplamı; `city: null` şehri girilmemiş şubelerdir. */
export interface DailyCity extends DailyTotals, DailyCurrencies {
  city: string | null;
  branchCount: number;
  share: number;
}

export interface DailyReport extends DailyCurrencies {
  day: string;
  compareDay: string;
  rows: DailyRow[];
  totals: DailyTotals;
  alertCount: number;
  silentCount: number;
  /** Aralık, şehir ve Excel desteği; eski sunucuda `cities` yoktur. */
  from?: string;
  to?: string;
  compareFrom?: string;
  compareTo?: string;
  days?: number;
  cities?: DailyCity[];
}

export type DailyPeriod = { day: string } | { from: string; to: string };
export const MAX_DAILY_DAYS = 31;

const qs = (o: Record<string, string | undefined>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(o)) if (v) p.set(k, v);
  const s = p.toString();
  return s ? `?${s}` : '';
};

export const useBalances = () => useAccountQuery<Balances>('merkez-balances', '/franchise-office/balances');
export const useStatement = (branchId: string | undefined, from: string, to: string) =>
  useAccountQuery<Statement>('merkez-statement', `/franchise-office/branches/${branchId}/statement${qs({ from, to })}`, !!branchId && !!from && !!to, [branchId, from, to]);
export const useFees = (archived: boolean) => useAccountQuery<FeesResponse>('merkez-fees', `/franchise-office/fees${qs({ archived: archived ? '1' : undefined })}`, true, [archived]);
export const useBills = (month: string, status: string) => useAccountQuery<Bill[]>('merkez-bills', `/franchise-office/bills${qs({ month, status: status || undefined })}`, true, [month, status]);
export const useOfficeSettings = () => useAccountQuery<OfficeSettings>('merkez-settings', '/franchise-office/settings', true);
export const franchiseDailyPath = (period: DailyPeriod, file = false) => `/franchise-daily${file ? '/export' : ''}${qs({ ...period })}`;
export const useFranchiseDaily = (period: DailyPeriod) => useAccountQuery<DailyReport>('merkez-daily', franchiseDailyPath(period), true, [franchiseDailyPath(period)]);

/** YYYY-AA-GG; yerel saatle. */
export function todayLocal(now = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
}

export function shiftDay(day: string, n: number): string {
  const t = new Date(`${day}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() + n);
  return t.toISOString().slice(0, 10);
}

/** "2027-03" → ilk ve son gün. */
export function monthRange(month: string): { from: string; to: string } {
  const [y, m] = month.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${month}-01`, to: `${month}-${String(last).padStart(2, '0')}` };
}

export function previousMonth(today: string): string {
  const [y, m] = today.split('-').map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
}

/** Ekstreyi CSV metnine çevirir (Excel'de açılır; ayraç noktalı virgül). */
export function statementCsv(s: Statement): string {
  const money = (k: number) => (k / 100).toFixed(2).replace('.', ',');
  const esc = (v: string) => (/[;"\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  const rows = [
    [translate('Tarih'), translate('Tür'), translate('Açıklama'), translate('Belge'), translate('Borç'), translate('Alacak'), translate('Bakiye'), translate('Durum')],
    [s.from, '', translate('Devir'), '', '', '', money(s.opening), ''],
    ...s.lines.map((l) => [l.date, l.kindLabel, l.description, l.reference ?? '', l.debit ? money(l.debit) : '', l.credit ? money(l.credit) : '', l.balance === null ? '' : money(l.balance), l.voided ? translate('İptal: {deger}', { deger: l.voidReason ?? '' }) : '']),
    [s.to, '', translate('Kapanış'), '', money(s.debit), money(s.credit), money(s.closing), ''],
  ];
  return '\uFEFF' + rows.map((r) => r.map(esc).join(';')).join('\r\n');
}
