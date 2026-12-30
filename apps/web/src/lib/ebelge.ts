/**
 * e-Belge, fatura satırı eşleşmeleri ve belgeden okuma (55. aşama): yanıt
 * tipleri, sorgular ve ekranların ortak hesapları. Tutarlar kuruştur; birim
 * fiyat kuruşun iki ondalığına kadar gelir.
 */
import { keepPreviousData, useQuery } from '@tanstack/react-query';

import type { Status } from '../components/ui';
import { financeQs } from './finance';
import { LEDGER_INVALIDATE } from './ledger';
import { useSession } from './session';
import { numberFormat, t, tx } from '../i18n';

export type IncomingStatus = 'NEW' | 'CONVERTED' | 'IGNORED';
export type PaymentType = 'CASH' | 'CARD' | 'MEAL_CARD' | 'BANK_TRANSFER' | 'OPEN_ACCOUNT';

export interface PaymentMapping {
  method: string;
  type: PaymentType;
  typeLabel?: string;
}

export interface EInvoiceSettings {
  businessId: string;
  provider: string;
  providerAvailable: boolean;
  providers: { key: string; label: string }[];
  username: string | null;
  hasSecret: boolean;
  secretHint: string | null;
  paymentMappings: PaymentMapping[];
  paymentTypes: { key: PaymentType; label: string }[];
  lastTestAt: string | null;
  lastTestOk: boolean | null;
  lastTestMessage: string | null;
  lastSyncAt: string | null;
  lastSyncMessage: string | null;
  updatedByName: string | null;
  updatedAt: string | null;
  canManage: boolean;
  readerEnabled: boolean;
}

export interface Incoming {
  id: string;
  businessId: string;
  source: 'PROVIDER' | 'UPLOAD';
  uuid: string;
  documentNo: string;
  issueDate: string;
  dueDate: string | null;
  profile: string | null;
  typeCode: string | null;
  senderTaxId: string;
  senderName: string;
  currency: string;
  lineTotal: number;
  taxTotal: number;
  payableAmount: number;
  paymentMeans: string | null;
  paymentType: PaymentType | null;
  paymentTypeLabel: string | null;
  status: IncomingStatus;
  partyId: string | null;
  partyName: string | null;
  invoiceId: string | null;
  invoiceStatus: string | null;
  paymentId: string | null;
  convertedAt: string | null;
  convertedByName: string | null;
  ignoredAt: string | null;
  ignoredByName: string | null;
  lineCount: number;
  receivedAt: string;
}

export interface IncomingList {
  total: number;
  counts: Record<IncomingStatus, number>;
  items: Incoming[];
}

export interface ResolvedMatch {
  id: string;
  basis: 'BARCODE' | 'CODE' | 'TEXT';
  productId: string;
  productName: string;
  productCode: string;
  unitId: string;
  unitName: string;
  multiplier: number;
}

export interface Suggestion {
  productId: string;
  productName: string;
  productCode: string;
  unitId: string;
  unitName: string;
}

export interface IncomingLine {
  index: number;
  name: string;
  sellerCode: string | null;
  barcode: string | null;
  quantity: number;
  unit: string;
  unitCode: string | null;
  unitPrice: number;
  vatRate: number;
  discount: number;
  lineTotal: number;
  match: ResolvedMatch | null;
  suggestion: Suggestion | null;
}

export interface IncomingDetail extends Incoming {
  hasXml: boolean;
  note: string | null;
  stockEnabled: boolean;
  supplier: { id: string; name: string; isSupplier: boolean; archived: boolean } | null;
  lines: IncomingLine[];
}

/** Okunan belgenin fatura formuna dönüşü (sunucu kaydetmez). */
export interface ReadDraftLine {
  productName: string;
  quantity: number;
  unit: string;
  unitPrice: number;
  vatRate: number;
  vatIncluded: boolean;
  discount: number;
  barcode?: string | null;
  sellerCode?: string | null;
  withholdingCode?: string | null;
  withholdingRate?: number | null;
  exemptionCode?: string | null;
}

export interface ReadDraft {
  currency?: string | null;
  exchangeRate?: number | null;
  uncertainFields?: string[];
  documentNo: string | null;
  documentDate: string | null;
  dueDate: string | null;
  supplierName: string | null;
  supplierTaxId: string | null;
  isReturn: boolean;
  lines: ReadDraftLine[];
  expectedTotal: number | null;
  rounding: number;
  discount: number;
  warnings: string[];
}

export interface UploadResult {
  duplicate: boolean;
  incoming: Incoming;
  draft: ReadDraft;
  party: { id: string; name: string } | null;
}

export interface ReadResult {
  businessCurrency?: string;
  suggestedRate?: number | null;
  currencyMismatch?: boolean;
  via: 'XML' | 'READER';
  draft: ReadDraft;
  party: { id: string; name: string } | null;
}

export interface LineMatch {
  id: string;
  businessId: string;
  supplierTaxId: string | null;
  supplierName: string | null;
  /** Vergi numarası olmayan cari: kural yalnız onundur. Alan yoksa sunucu eskidir. */
  supplierPartyId?: string | null;
  lineText: string | null;
  barcode: string | null;
  supplierCode: string | null;
  productId: string;
  productName: string;
  productCode: string;
  productArchived: boolean;
  unitId: string;
  unitName: string;
  multiplier: number;
  source: 'MANUAL' | 'LEARNED';
  useCount: number;
  lastUsedAt: string | null;
  archivedAt: string | null;
  createdByName: string | null;
  updatedAt: string;
  /** u-muhasebe B4: uzun süredir hiç kullanılmadı (arşive önerilir). */
  unused?: boolean;
}

export interface UnmatchedLine {
  name: string;
  supplierTaxId: string | null;
  supplierName: string | null;
  /** Yalnız vergi numarası olmayan caride dolu; öneri kabulünde geri gönderilir. */
  supplierPartyId?: string | null;
  barcode: string | null;
  code: string | null;
  count: number;
  lastDate: string;
  suggestion: Suggestion | null;
}

/** İzin grupları: menü ve sayfa girişleri aynı listeyi kullanır. */
export const EBELGE_READERS = ['FINANCE_MANAGE', 'INVOICE_CREATE', 'INVOICE_APPROVE'] as const;
export const LINE_MATCH_READERS = ['INVOICE_CREATE'] as const;

export const EBELGE_PATHS = {
  incoming: '/panel/finans/e-belge',
  matches: '/panel/finans/fatura-eslesmeleri',
  batch: '/panel/finans/toplu-fatura-okuma',
  newInvoice: (kind: 'alis' | 'satis' = 'alis') => `/panel/finans/faturalar/yeni?tur=${kind}`,
  editInvoice: (id: string) => `/panel/finans/faturalar/${id}/duzenle`,
};

export const EBELGE_INVALIDATE = ['einvoice-settings', 'einvoice-incoming', 'einvoice-detail', 'line-matches', 'line-matches-unmatched', ...LEDGER_INVALIDATE];

export const INCOMING_STATUS_LABEL: Record<IncomingStatus, string> = { NEW: tx('Aktarılmadı'), CONVERTED: tx('Aktarıldı'), IGNORED: tx('Yok sayıldı') };
export const INCOMING_STATUS_BADGE: Record<IncomingStatus, Status> = { NEW: 'behind', CONVERTED: 'ahead', IGNORED: 'info' };
export const INCOMING_TABS: { value: IncomingStatus | 'ALL'; label: string }[] = [
  { value: 'NEW', label: tx('Aktarılmamışlar') },
  { value: 'CONVERTED', label: tx('Aktarılmışlar') },
  { value: 'IGNORED', label: tx('Yok sayılanlar') },
  { value: 'ALL', label: tx('Tümü') },
];
export const MATCH_BASIS_LABEL: Record<ResolvedMatch['basis'], string> = { BARCODE: tx('barkodla'), CODE: tx('stok koduyla'), TEXT: tx('satır adıyla') };

/** Satırda gösterilecek stok bağlantısı: "Süt · 12 x Lt". */
export function matchSummary(m: Pick<ResolvedMatch, 'productName' | 'unitName' | 'multiplier'>): string {
  return m.multiplier !== 1 ? t('{urun} · 1 birim = {carpan} {birim}', { urun: m.productName, carpan: numberFormat({ maximumFractionDigits: 20, useGrouping: false }).format(m.multiplier), birim: m.unitName }) : `${m.productName} (${m.unitName})`;
}

/** Çarpan metni: "12", "0,5" → sayı; geçersizse null. */
export function multiplierOf(text: string): number | null {
  const t = text.trim().replace(',', '.');
  if (!t) return 1;
  if (!/^\d+(\.\d{1,6})?$/.test(t)) return null;
  const n = Number(t);
  return n > 0 && n <= 100_000 ? n : null;
}

/** Çarpanı satıra uygular: miktar çarpılır, birim fiyat bölünür (sunucuyla aynı kural). */
export function applyMultiplier(quantity: number, unitPrice: number, multiplier: number): { quantity: number; unitPrice: number } {
  if (!Number.isFinite(multiplier) || multiplier <= 0 || multiplier === 1) return { quantity, unitPrice };
  return { quantity: Math.round(quantity * multiplier * 1000) / 1000, unitPrice: Math.round((unitPrice / multiplier) * 100) / 100 };
}

/** Okunan belgenin toplamıyla formdaki toplamın farkı (kuruş). */
export function totalGap(expected: number | null, computed: number): number | null {
  return expected === null ? null : expected - computed;
}

function useEbelgeQuery<T>(name: string, path: string, enabled = true) {
  const { api, accountId } = useSession();
  return useQuery({
    queryKey: [name, accountId, path],
    queryFn: () => api.get<T>(path),
    enabled: !!accountId && enabled,
    placeholderData: keepPreviousData,
  });
}

export interface IncomingFilter {
  businessId?: string;
  status?: string;
  q?: string;
  senderTaxId?: string;
  partyId?: string;
  from?: string;
  to?: string;
}

export const useEInvoiceSettings = (businessId: string | undefined) =>
  useEbelgeQuery<EInvoiceSettings>('einvoice-settings', `/finance/e-belge/settings${financeQs({ businessId })}`, !!businessId);
export const useIncoming = (f: IncomingFilter, enabled = true) => useEbelgeQuery<IncomingList>('einvoice-incoming', `/finance/e-belge/incoming${financeQs(f)}`, enabled && !!f.businessId);
export const useIncomingDetail = (id: string | null) => useEbelgeQuery<IncomingDetail>('einvoice-detail', `/finance/e-belge/incoming/${id}`, !!id);
export interface InvoiceReaderStatus {
  enabled: boolean;
  driver: string;
  reason?: string;
  /** Kapalılığın nedeni kredinin bitmesi. */
  code?: 'CREDITS';
  /** Hesabın kendi sağlayıcı anahtarı kullanılıyor; kredi düşmez. */
  ownKey?: boolean;
  /** Formdan başlatılan okuma sayfadan çıkınca da sürer. Alan yoksa sunucu eskidir. */
  background?: boolean;
  balance?: number;
  /** Seçilebilecek modeller ve okuma için ayrılacak kredi; ilki kendiliğinden kullanılandır. */
  models?: { key: string; label: string; providerLabel: string; recommended: boolean; credits: number }[];
}
export const useInvoiceReader = (enabled = true) => useEbelgeQuery<InvoiceReaderStatus>('invoice-reader', '/finance/invoice-reader', enabled);
export const useIncomingOfInvoice = (invoiceId: string | undefined) =>
  useEbelgeQuery<{ incoming: { id: string; uuid: string; documentNo: string } | null }>('einvoice-detail', `/finance/e-belge/by-invoice/${invoiceId}`, !!invoiceId);
export const useLineMatches = (f: { businessId?: string; q?: string; supplierTaxId?: string; archived?: boolean; unused?: boolean }, enabled = true) =>
  useEbelgeQuery<{ total: number; unused?: number; unusedDays?: number; items: LineMatch[] }>('line-matches', `/finance/line-matches${financeQs(f)}`, enabled && !!f.businessId);
export const useUnmatchedLines = (f: { businessId?: string; q?: string }, enabled = true) =>
  useEbelgeQuery<{ total: number; items: UnmatchedLine[] }>('line-matches-unmatched', `/finance/line-matches/unmatched${financeQs(f)}`, enabled && !!f.businessId);
