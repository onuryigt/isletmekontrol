/**
 * Muhasebe kapanışı: ay sonu maliyet kapanışı, hesap planı eşlemesi,
 * muhasebeciye aktarım (yevmiye) ve demirbaşlar. Tutarlar kuruş.
 */
import { keepPreviousData, useQuery } from '@tanstack/react-query';

import { useSession } from './session';
import { readKurus } from './numberInput';
import { t as translate, tx } from '../i18n';

export const ACCOUNTING_INVALIDATE = ['accounting-periods', 'accounting-period', 'accounting-preview', 'accounting-maps', 'accounting-journal', 'accounting-batches', 'fixed-assets', 'fixed-asset', 'fixed-asset-lines'];
export const ACCOUNTING_READERS = ['FINANCE_VIEW', 'FINANCE_MANAGE'] as const;
export const ACCOUNTING_PATH = '/panel/finans/muhasebe-kapanisi';

export function qs(params: Record<string, string | number | boolean | null | undefined>) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : '';
}

function useAcc<T>(name: string, path: string, enabled = true) {
  const { api, accountId } = useSession();
  return useQuery({ queryKey: [name, accountId, path], queryFn: () => api.get<T>(path), enabled: !!accountId && enabled, placeholderData: keepPreviousData });
}

// --- Dönemler ---

export type MonthStatus = 'CLOSED' | 'OPEN' | 'RUNNING';

export interface PeriodMonth {
  period: string;
  label: string;
  status: MonthStatus;
  closeId: string | null;
  closingValue: number | null;
  cogsValue: number | null;
  closedAt: string | null;
  closedByName: string | null;
}

export interface CostFigures {
  opening: number;
  purchases: number;
  cogs: number;
  waste: number;
  countDiff: number;
  adjustment: number;
  other: number;
  closing: number;
}

export interface TrialRow {
  code: string;
  name: string;
  debit: number;
  credit: number;
  balance: number;
}

export interface CostSnapshot {
  byBranch: { branchId: string; branchName: string; opening: number; closing: number; cogs: number; waste: number }[];
  topProducts: { productId: string; name: string; code: string; unit: string; quantity: number; unitCost: number | null; value: number }[];
  topCogs: { productId: string; name: string; code: string; value: number }[];
  missingCost: number;
  pendingInvoices: number;
  journal: { entries: number; counts: Record<string, number>; trial: TrialRow[]; warnings: string[] };
  previousClosed: boolean;
}

export interface PeriodRecord extends CostFigures {
  id: string;
  period: string;
  label: string;
  start: string;
  end: string;
  status: 'CLOSED' | 'REOPENED';
  note: string | null;
  closedByName: string;
  closedAt: string;
  reopenedByName: string | null;
  reopenedAt: string | null;
  reopenReason: string | null;
}

export interface PeriodList {
  today: string;
  canClose: boolean;
  months: PeriodMonth[];
  history: PeriodRecord[];
}

export interface PeriodPreview extends CostFigures {
  period: string;
  label: string;
  start: string;
  end: string;
  snapshot: CostSnapshot;
  closable: boolean;
  closedId: string | null;
  canClose: boolean;
}

export interface PeriodDetail extends PeriodRecord {
  businessId: string;
  snapshot: CostSnapshot;
  lateMovements: number;
  canClose: boolean;
}

export const usePeriods = (businessId: string | undefined) => useAcc<PeriodList>('accounting-periods', `/accounting/periods${qs({ businessId })}`, !!businessId);
export const usePeriodPreview = (businessId: string | undefined, period: string | null) =>
  useAcc<PeriodPreview>('accounting-preview', `/accounting/periods/preview${qs({ businessId, period })}`, !!businessId && !!period);
export const usePeriod = (id: string | null) => useAcc<PeriodDetail>('accounting-period', `/accounting/periods/${id}`, !!id);

/** Kapanış tablosunun satırları (ekranda ve testte aynı sıra). */
export function costRows(f: CostFigures): { label: string; value: number; strong?: boolean; sign: '' | '+' | '−' | '±' | '=' }[] {
  return [
    { label: translate('Dönem başı stok değeri'), value: f.opening, sign: '' },
    { label: translate('Alışlar (stok girişi)'), value: f.purchases, sign: '+' },
    { label: translate('Satılan malın maliyeti'), value: f.cogs, sign: '−' },
    { label: translate('Zayi ve fire'), value: f.waste, sign: '−' },
    { label: translate('Sayım farkı'), value: f.countDiff, sign: '±' },
    { label: translate('Elle düzeltme ve açılış'), value: f.adjustment, sign: '±' },
    { label: translate('Diğer (transfer ve değerleme farkı)'), value: f.other, sign: '±' },
    { label: translate('Dönem sonu stok değeri'), value: f.closing, sign: '=', strong: true },
  ];
}

export const MONTH_STATUS: Record<MonthStatus, { label: string; color: 'success' | 'warning' | 'default' }> = {
  CLOSED: { label: tx('Kapalı'), color: 'success' },
  OPEN: { label: tx('Açık'), color: 'warning' },
  RUNNING: { label: tx('Sürüyor'), color: 'default' },
};

// --- Eşleme ---

export type MapSourceType = 'SYSTEM' | 'TAG' | 'EXPENSE_CATEGORY' | 'PAYMENT_METHOD' | 'VAT_IN' | 'VAT_OUT';

export interface MapItem {
  sourceType: MapSourceType;
  sourceKey: string;
  label: string;
  group: string;
  accountCode: string;
  accountName: string;
  suggestedCode: string;
  suggestedName: string;
}

export const useAccountMaps = (businessId: string | undefined) => useAcc<{ canManage: boolean; items: MapItem[] }>('accounting-maps', `/accounting/maps${qs({ businessId })}`, !!businessId);

export const mapKey = (i: Pick<MapItem, 'sourceType' | 'sourceKey'>) => `${i.sourceType}:${i.sourceKey}`;

/** Hesap kodu kuralı (sunucuyla aynı): rakam, harf, nokta, tire; en çok 40. */
export const validAccountCode = (v: string) => v.trim() === '' || /^[0-9A-Za-z.\-]{1,40}$/.test(v.trim());

// --- Yevmiye ---

export interface JournalLine {
  account: { code: string; name: string };
  debit: number;
  credit: number;
  text: string;
}

export interface JournalEntry {
  no: number;
  date: string;
  source: string;
  sourceLabel: string;
  documentNo: string;
  description: string;
  branchName: string;
  partyName: string | null;
  lines: JournalLine[];
}

export interface JournalPreview {
  from: string;
  to: string;
  layouts: { key: string; label: string }[];
  counts: Record<string, number>;
  warnings: string[];
  truncated: boolean;
  totals: { debit: number; credit: number };
  entryCount: number;
  entries: JournalEntry[];
  trial: TrialRow[];
  /** Belgelerin muhasebeye geçme sayıları; eski sunucuda yok. */
  exportCounts?: { none: number; exported: number; changed: number; removed: number };
  removedDocuments?: { id: string; documentNo: string; documentDate: string; grandTotal: number; status: string; deleted: boolean; exportedAt: string }[];
}

export interface JournalBatch {
  batchId: string;
  layout: string;
  exportedAt: string;
  exportedByName: string | null;
  documentCount: number;
  from: string;
  to: string;
}

export const useJournalBatches = (businessId: string, enabled: boolean) =>
  useAcc<{ items: JournalBatch[]; canUnmark: boolean }>('accounting-batches', `/accounting/journal/batches${qs({ businessId })}`, enabled);

export const useJournal = (businessId: string | undefined, from: string, to: string, enabled: boolean, salesBasis: 'INVOICE' | 'TICKET' = 'INVOICE', documents: 'ALL' | 'NEW' = 'ALL') =>
  useAcc<JournalPreview>('accounting-journal', `/accounting/journal${qs({ businessId, from, to, ...(salesBasis === 'TICKET' ? { salesBasis } : {}), ...(documents === 'NEW' ? { documents } : {}) })}`, !!businessId && enabled);

// --- Demirbaşlar ---

export type AssetStatus = 'ACTIVE' | 'DISPOSED';

export interface FixedAsset {
  id: string;
  businessId: string;
  branch: { id: string; name: string };
  code: string;
  name: string;
  category: string;
  categoryLabel: string;
  serialNo: string | null;
  acquisitionDate: string;
  cost: number;
  salvageValue: number;
  usefulLifeYears: number;
  method: 'STRAIGHT_LINE' | 'DECLINING_BALANCE';
  methodLabel: string;
  accountCode: string | null;
  sourceInvoiceId: string | null;
  status: AssetStatus;
  disposedAt: string | null;
  disposalAmount: number | null;
  disposalNote: string | null;
  note: string | null;
  accumulated: number;
  netBookValue: number;
  disposalGain: number | null;
  holder: { id: string; name: string; since: string; membershipId: string | null; left?: boolean } | null;
  createdByName: string;
  createdAt: string;
}

export interface AssetList {
  today: string;
  canManage: boolean;
  manageBranches: { id: string; name: string; businessId: string }[];
  categories: { key: string; label: string; years: number }[];
  methods: { key: string; label: string }[];
  summary: { count: number; cost: number; netBookValue: number; yearDepreciation: number; unassigned: number; heldByLeavers?: number };
  truncated: boolean;
  items: FixedAsset[];
}

export interface AssetDetail extends FixedAsset {
  canManage: boolean;
  schedule: { year: number; opening: number; depreciation: number; accumulated: number; closing: number; monthly: number }[];
  invoice: { id: string; documentNo: string; documentDate: string; partyName: string | null } | null;
  assignments: { id: string; name: string; membershipId: string | null; assignedAt: string; returnedAt: string | null; note: string | null; assignedByName: string; returnedByName: string | null }[];
}

export interface InvoiceLineCandidate {
  id: string;
  productName: string;
  quantity: number;
  unit: string;
  cost: number;
  invoice: { id: string; documentNo: string; documentDate: string; partyName: string | null; branchName: string };
}

export const useAssets = (f: { businessId?: string; status?: string; q?: string }) => useAcc<AssetList>('fixed-assets', `/accounting/fixed-assets${qs(f)}`, !!f.businessId);
export const useAsset = (id: string | null) => useAcc<AssetDetail>('fixed-asset', `/accounting/fixed-assets/${id}`, !!id);
export const useAssetLines = (businessId: string | undefined, q: string, enabled: boolean) =>
  useAcc<{ items: InvoiceLineCandidate[] }>('fixed-asset-lines', `/accounting/fixed-assets/invoice-lines${qs({ businessId, q })}`, !!businessId && enabled);

/** "12,50" ya da "1.250,75" → kuruş; boş ya da hatalıysa null. */
export function parseMoney(text: string): number | null {
  const kurus = readKurus(text);
  return kurus === null || kurus < 0 ? null : kurus;
}

/** Ay başı ve bugün (yevmiye varsayılan aralığı: önceki ay). */
export function previousMonthRange(today: string): { from: string; to: string } {
  const [y, m] = today.split('-').map(Number);
  const start = new Date(Date.UTC(y, m - 2, 1));
  const end = new Date(Date.UTC(y, m - 1, 0));
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  return { from: iso(start), to: iso(end) };
}
