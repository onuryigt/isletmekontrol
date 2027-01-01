/**
 * Satın alma: talep, sipariş, teslim alma, fatura eşleme, sipariş önerisi ve
 * tedarikçi karnesi için yanıt tipleri, sorgular ve ekran hesapları.
 * Tutarlar kuruştur; fiyat görme izni olmayan kişide sunucu fiyatları `null` döner.
 */
import { keepPreviousData, useQuery } from '@tanstack/react-query';

import { ApiError } from '../api/client';
import { useSession } from './session';
import { type LevelCoverage, STOCK_INVALIDATE, stockQs } from './stock';
import { numberFormat, t, tx, signMark } from '../i18n';
import { readQuantity } from './numberInput';

export type RequestStatus = 'SUBMITTED' | 'APPROVED' | 'REJECTED' | 'ORDERED' | 'CANCELLED';
export type RequestFilter = RequestStatus | 'OPEN' | 'ALL';
export type OrderStatus = 'DRAFT' | 'APPROVED' | 'SENT' | 'PARTIAL' | 'RECEIVED' | 'CLOSED' | 'CANCELLED';
export type OrderFilter = OrderStatus | 'OPEN' | 'OVERDUE' | 'UNMATCHED' | 'TO_RECEIVE' | 'ALL';
export type CompareFlag = 'QTY' | 'PRICE' | 'NOT_ORDERED' | 'NOT_INVOICED';

export interface PurchaseSettings {
  /** Kuruş; null = sınır yok. */
  approvalLimit: number | null;
  coverDays: number;
  historyDays: number;
  /** Binde fiyat toleransı. */
  priceTolerance: number;
  /** Tedarikçi karnesi puanı bu eşiğin altına inince bildirim (boş: kapalı). */
  scoreAlert?: number | null;
  /** Stok girişinde son alış fiyatından bu yüzde ya da fazla sapma onay ister (boş: kapalı). */
  entryPriceAlert?: number | null;
}

export interface SupplierSchedule {
  /** 1 = Pazartesi … 7 = Pazar. */
  weekdays: number[];
  leadDays: number;
  minOrderAmount: number | null;
  email: string | null;
  note: string | null;
}

export interface PurchaseSupplier {
  id: string;
  name: string;
  businessId: string;
  email: string | null;
  phone?: string | null;
  schedule: SupplierSchedule | null;
}

export interface PurchasingMeta {
  businesses: { id: string; name: string; settings: PurchaseSettings; canManage: boolean }[];
  branches: { id: string; name: string; businessId: string }[];
  warehouses: { id: string; name: string; branchId: string; businessId: string; isSales: boolean; branchName: string }[];
  suppliers: PurchaseSupplier[];
  statuses: { request: Record<RequestStatus, string>; order: Record<OrderStatus, string>; source: Record<string, string> };
  can: { request: boolean; manage: boolean; receive: boolean; prices: boolean };
  /** Tedarikçi fiyat listesi ve kıyaslama (eski sunucuda yok). */
  acceptsSupplierPrices?: boolean;
  /** Fiyat listesini dosyadan alma ve doldurulacak şablon (eski sunucuda yok). */
  acceptsPriceImport?: boolean;
  /** Seçilen ürünlerle, fiyatsız teklif dosyası (eski sunucuda yok). */
  acceptsQuoteRequest?: boolean;
  /** Teslimde geri çevirme ve tedarikçi kartı (eski sunucuda yok). */
  acceptsRejected?: boolean;
  /** Fatura satırını siparişe bağlama (eski sunucuda yok). */
  acceptsInvoiceLinks?: boolean;
  /** Siparişi e-postayla gönderme; kapalıysa nedeni kişinin dilinde gelir (eski sunucuda yok). */
  orderMail?: { enabled: boolean; code: string | null; reason: string | null };
}

export interface PurchaseRequest {
  id: string;
  no: string;
  businessId: string;
  status: RequestStatus;
  statusLabel: string;
  branch: { id: string; name: string };
  warehouse: { id: string; name: string };
  neededBy: string | null;
  note: string | null;
  requestedByName: string;
  createdAt: string;
  decidedByName: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
  lines: {
    id: string;
    product: { id: string; name: string; code: string };
    unit: { id: string; abbreviation: string };
    quantity: number;
    note: string | null;
    order: { id: string; no: string; status: OrderStatus } | null;
  }[];
  can: { decide: boolean; cancel: boolean; order: boolean };
}

export interface RequestList {
  items: PurchaseRequest[];
  counts: Partial<Record<RequestStatus, number>>;
}

export interface OrderLine {
  id: string;
  product: { id: string; name: string; code: string; trackLots: boolean };
  unit: { id: string; abbreviation: string };
  quantity: number;
  receivedQuantity: number;
  remaining: number;
  over: boolean;
  unitPrice: number | null;
  lineTotal: number | null;
  note: string | null;
  /** Tedarikçinin sipariş günü geçerli anlaşma fiyatı, satırın birimiyle. */
  agreedPrice?: number | null;
  /** Yazılan fiyat anlaşmadan yüksek. */
  overAgreement?: boolean;
}

export interface OrderReceipt {
  id: string;
  receiptDate: string;
  status: 'ACTIVE' | 'CANCELLED';
  receivedByName: string;
  note: string | null;
  stockEntryId: string | null;
  late: boolean;
  cancelledAt: string | null;
  cancelledByName: string | null;
  lines: { orderLineId: string; productName: string; unit: string; quantity: number; unitPrice: number | null }[];
}

export interface CompareRow {
  productId: string | null;
  name: string;
  unit: string;
  ordered: number;
  received: number;
  invoiced: number;
  orderPrice: number | null;
  invoicePrice: number | null;
  quantityDiff: number;
  priceDiffPermille: number | null;
  flags: CompareFlag[];
}

export interface Comparison {
  rows: CompareRow[];
  quantityDiff: boolean;
  priceDiff: boolean;
  coverage: number;
}

export interface OrderMatch {
  id: string;
  invoiceId: string;
  documentNo: string;
  documentDate: string | null;
  invoiceStatus: string | null;
  total: number | null;
  quantityDiff: boolean;
  priceDiff: boolean;
  note: string | null;
  matchedByName: string;
  matchedAt: string;
  summary: Comparison | null;
}

export type OrderMailStatus = 'SENDING' | 'SENT' | 'FAILED' | 'UNKNOWN';

export interface OrderMail {
  id: string;
  to: string;
  status: OrderMailStatus;
  errorCode: string | null;
  requestedByName: string;
  createdAt: string;
  finishedAt: string | null;
}

/** Muhasebe ya da tedarikçi programının siparişe yazdığı durum; siparişin kendi durumunu değiştirmez. */
export interface ExternalOrderStatus {
  status: string;
  statusLabel: string;
  reference: string | null;
  note: string | null;
  source: string | null;
  at: string | null;
}

const EXTERNAL_TEXT: Record<string, string> = {
  ACCEPTED: tx('Kabul edildi'),
  PREPARING: tx('Hazırlanıyor'),
  SHIPPED: tx('Yola çıktı'),
  DELIVERED: tx('Teslim edildi'),
  INVOICED: tx('Faturalandı'),
  REJECTED: tx('Reddedildi'),
};
export const externalStatusText = (e: ExternalOrderStatus): string => (EXTERNAL_TEXT[e.status] ? t(EXTERNAL_TEXT[e.status]) : e.statusLabel);

export interface PurchaseOrder {
  id: string;
  no: string;
  number: number;
  businessId: string;
  status: OrderStatus;
  statusLabel: string;
  /** Dış programın bildirdiği durum; bildirim yoksa `null`, eski sunucuda alan yok. */
  external?: ExternalOrderStatus | null;
  source: string;
  sourceLabel: string;
  supplier: { id: string; name: string; email: string | null };
  branch: { id: string; name: string };
  warehouse: { id: string; name: string };
  orderDate: string;
  expectedDate: string | null;
  /** Teslimin varsayılan günü (şubenin süren iş günü); eski sunucuda yoktur. */
  receiptDay?: string;
  overdue: boolean;
  note: string | null;
  unpricedCount?: number | null;
  totalAmount: number | null;
  receivedUnpricedCount?: number | null;
  receivedAmount: number | null;
  createdByName: string;
  createdAt: string;
  approvedByName: string | null;
  approvedAt: string | null;
  sentAt: string | null;
  sentByName: string | null;
  closedAt: string | null;
  closedByName: string | null;
  closeReason: string | null;
  lines: OrderLine[];
  receipts: OrderReceipt[];
  matches: OrderMatch[];
  requests: { id: string; no: string }[];
  approvalNeedsSecondPerson: boolean;
  can: { edit: boolean; approve: boolean; send: boolean; receive: boolean; close: boolean; match: boolean; cancelReceipt: boolean; email?: boolean };
  /** Son beş e-posta denemesi, yenisi üstte. */
  mails?: OrderMail[];
}

export interface OrderList {
  items: PurchaseOrder[];
  counts: { open: number; overdue: number; unmatched: number; drafts: number };
}

export interface MatchCandidate extends Comparison {
  invoiceId: string;
  documentNo: string;
  documentDate: string;
  status: string;
  total: number;
  sameBranch: boolean;
  score: number;
}

export interface MatchCandidates {
  order: { id: string; no: string; totalAmount: number };
  tolerance: number;
  items: MatchCandidate[];
}

export interface OrderMessage {
  to: string | null;
  subject: string;
  body: string;
  sent: boolean;
  note: string;
}

export interface SuggestionItem {
  product: { id: string; name: string; code: string };
  unit: { id: string; abbreviation: string };
  supplier: { id: string; name: string } | null;
  stock: number;
  incoming: number;
  critical: number | null;
  max: number | null;
  dailyUse: number;
  deliveryDate: string;
  quantity: number;
  urgency: 'CRITICAL' | 'SOON';
  projected: number;
  target: number;
  daysUntilDelivery: number;
  coverDays: number;
  why: string[];
  deviations: string[];
  unitCost: number | null;
  estimatedAmount: number | null;
  /** Fiyatın kaynağı: geçerli anlaşma ya da son alış. */
  priceSource?: 'AGREEMENT' | 'LAST_COST' | null;
  /** Bugün en ucuz fiyatı veren tedarikçi; fiyat önerinin birimiyle. */
  bestOffer?: { supplier: { id: string; name: string }; unitPrice: number; offerCount: number } | null;
  /** Onaylı ürün taleplerinde bu depodan sevk bekleyen miktar (stoktan düşüldü). */
  requested?: number;
  requestNos?: string[];
  /** Tedarikçinin son 90 gündeki alışkanlığı; üçten az teslimde null. */
  habit?: { timed: number; late: number; delayDays: number; leadDays: number | null } | null;
  /** Bugün sipariş verilse malın gerçekte beklendiği gün. */
  expectedArrival?: string | null;
  /** Mal gelmeden bitecekse. */
  risk?: {
    day: string;
    gapDays: number;
    quantity: number;
    uncounted: { id: string; no: string; quantity: number; expectedDate: string | null }[];
    faster: { supplier: { id: string; name: string }; arrival: string; unitPrice: number | null } | null;
    warehouse: { id: string; name: string; branchId: string; branchName: string; quantity: number } | null;
    transfer: { quantity: number; plannedDate: string | null } | null;
    /** Öteki şubeden onaylanmış, yola çıkmamış kendi talebi. */
    requested?: { quantity: number; nos: string[] } | null;
  } | null;
  /** Gelmeyecek sayılan gecikmiş siparişlerin bu üründen getireceği. */
  withoutOrders?: { id: string; no: string; quantity: number }[];
  /** O siparişi geciktiren önerilen tedarikçinin kendisiyse, bu ürün için fiyatı olan başkası. */
  alternative?: { supplier: { id: string; name: string }; arrival: string | null; unitPrice: number | null } | null;
}

/** Günü geçtiği halde yolda sayılan sipariş (docs/sozlesme/geciken-siparis-onerisi.md). */
export interface OverdueSupply {
  id: string;
  no: string;
  supplier: { id: string; name: string };
  orderDate: string;
  expectedDate: string | null;
  days: number;
  sent: boolean;
  delayDays: number;
  ignored: boolean;
  items: { product: { id: string; name: string }; unit: string; quantity: number; runsOut: string | null; needed: number; suggested: number; /** Aynı ürünü getirecek öteki geciken siparişler; `runsOut` ve `needed` hiçbiri gelmediğindedir. */ alsoLate?: string[]; listed?: boolean }[];
}

export interface SuggestionGroup {
  supplier: { id: string; name: string } | null;
  count: number;
  amount: number | null;
  minOrderAmount: number | null;
  deliveryDate: string | null;
  belowMinimum: boolean;
}

export interface SuggestionList extends LevelCoverage {
  warehouse: { id: string; name: string };
  branch: { id: string; name: string };
  today: string;
  historyDays: number;
  coverDays: number;
  canOrder: boolean;
  /** Eski sunucuda yok. */
  overdue?: OverdueSupply[];
  items: SuggestionItem[];
  suppliers: SuggestionGroup[];
}

export interface ScoreRow {
  supplier: { id: string; name: string };
  orderedUnpricedCount?: number | null; orderedAmount: number | null;
  receivedUnpricedCount?: number | null;
  receivedAmount: number | null;
  openOrders: number;
  overdueOrders: number;
  unmatchedOrders: number;
  diffMatches: number;
  orders: number;
  receivedOrders: number;
  onTime: number;
  late: number;
  onTimeRate: number | null;
  fillRate: number | null;
  shortOrders: number;
  avgPriceDeviationPermille: number | null;
  avgLeadDays: number | null;
  score: number | null;
  grade: 'A' | 'B' | 'C' | 'D' | null;
  /** Puan bildirim eşiğinin altında. */
  belowAlert?: boolean;
  /** Geri çevrilen / (kabul + geri çevrilen); hiç mal gelmediyse null. */
  rejectRate?: number | null;
  rejectedLines?: number;
  rejectedAmount?: number | null;
}

export type RejectReason = 'DAMAGED' | 'EXPIRED' | 'WRONG_ITEM' | 'QUALITY' | 'TEMPERATURE' | 'OTHER';
export const REJECT_REASON_LABEL: Record<RejectReason, string> = {
  DAMAGED: tx('Hasarlı'),
  EXPIRED: tx('Tarihi geçmiş ya da kısa'),
  WRONG_ITEM: tx('Yanlış ürün'),
  QUALITY: tx('Kalitesi düşük'),
  TEMPERATURE: tx('Soğuk zincir bozuk'),
  OTHER: tx('Başka neden'),
};

export interface SupplierDelivery {
  id: string;
  receiptDate: string;
  order: { id: string; no: string; orderDate: string; expectedDate: string | null };
  branch: { id: string; name: string };
  receivedByName: string | null;
  /** null: siparişte beklenen gün yazılmamış. */
  late: boolean | null;
  acceptedLines: number;
  acceptedAmount: number | null;
  rejectedAmount: number | null;
  rejected: { product: { id: string; name: string }; quantity: number; unit: string; reason: RejectReason }[];
}

export type SupplierMeasure = 'ON_TIME' | 'FILL' | 'REJECT' | 'PRICE' | 'LEAD';
export type SupplierProblem = 'LATE' | 'WAITING' | 'SHORT' | 'REJECTED' | 'DEARER';

/** Bir üründe tekrar eden sorun: hangi siparişlerde, ne; başka kimden sorunsuz geliyor. */
export interface SupplierProductProblem {
  product: { id: string; name: string };
  orders: number;
  bad: number;
  counts: Record<SupplierProblem, number>;
  extraPaid: number;
  cases: { orderId: string; no: string; orderDate: string; problems: SupplierProblem[]; daysLate: number }[];
  alternative: { supplier: { id: string; name: string }; orders: number; pricePct: number | null } | null;
}

export interface SupplierScorecard {
  range: { from: string; to: string };
  supplier: { id: string; name: string };
  scoreAlert?: number | null;
  card: ScoreRow | null;
  rejectReasons: { reason: RejectReason; lines: number; amount: number | null }[];
  deliveries: SupplierDelivery[];
  /** Eski sunucuda yok. Önceki aynı uzunluktaki döneme göre belirgin değişenler. */
  change?: { previous: { from: string; to: string }; /** Günü geçmiş, tamamlanmamış sipariş; karşılaştırmaya daha tam girmedi. */ overdue?: number; compared: number; items: { measure: SupplierMeasure; before: number; now: number; worse: boolean }[] };
  problems?: { total: number; items: SupplierProductProblem[] };
}

export interface Scorecard {
  range: { from: string; to: string };
  rows: ScoreRow[];
  /** Karne bildirim eşiği (puan; boş: kapalı). */
  scoreAlert?: number | null;
}

/** Daha ucuza alabilirdiniz: fiyatlar `unit` birimi başına kuruş. */
export interface PurchaseSavings {
  range: { from: string; to: string };
  lookbackDays: number;
  currency: string | null;
  compared: number;
  saving: number;
  items: {
    product: { id: string; name: string };
    unit: string;
    lines: number;
    quantity: number;
    paid: number;
    saving: number;
    example: { supplierName: string; day: string; cost: number; alternative: { supplierId: string | null; supplierName: string; cost: number; source: 'OFFER' | 'PURCHASE'; day: string } };
  }[];
  rest: { count: number; saving: number };
  unknownSupplier: number;
}

export interface PurchaseSummary {
  range: { from: string; to: string };
  orderedUnpricedCount?: number | null; orderedAmount: number | null;
  receivedUnpricedCount?: number | null;
  receivedAmount: number | null;
  openOrders: number;
  overdueOrders: number;
  unmatchedOrders: number;
  pendingRequests: number;
  approvedRequests: number;
  draftOrders: number;
  topSuppliers: { supplier: { id: string; name: string }; orderedUnpricedCount?: number | null; orderedAmount: number | null; score: number | null; grade: ScoreRow['grade'] }[];
  attention: { supplier: { id: string; name: string }; score: number | null; grade: ScoreRow['grade']; late: number; shortOrders: number }[];
}

export type SupplierPriceStatus = 'ACTIVE' | 'UPCOMING' | 'EXPIRED';

export interface SupplierPrice {
  id: string;
  businessId: string;
  supplier: { id: string; name: string; archived: boolean };
  product: { id: string; name: string; code: string | null };
  unit: { id: string; abbreviation: string };
  /** `unit` başına KDV hariç kuruş; ondalıklı olabilir. */
  unitPrice: number;
  /** Stok birimi başına; birim çevrilemiyorsa null. */
  basePrice: number | null;
  baseUnit: { id: string; abbreviation: string };
  validFrom: string;
  validTo: string | null;
  status: SupplierPriceStatus;
  /** false ve ACTIVE: daha yeni başlayan bir fiyat önüne geçmiş. */
  current: boolean;
  note: string | null;
  createdByName: string | null;
  updatedByName: string | null;
  updatedAt: string;
  canManage: boolean;
}

export interface SupplierPriceList {
  items: SupplierPrice[];
  count: number;
  truncated: boolean;
}

export interface PriceOffer {
  priceId: string;
  supplierId: string;
  supplierName: string;
  unitPrice: number;
  unit: string;
  validFrom: string;
  validTo: string | null;
  basePrice: number | null;
  best: boolean;
  diffPct: number | null;
}

export interface PriceComparison {
  day: string;
  items: {
    product: { id: string; name: string; code: string | null };
    unit: { id: string; abbreviation: string };
    lastCost: number | null;
    offers: PriceOffer[];
    comparable: boolean;
    bestSupplierId: string | null;
  }[];
  truncated: boolean;
}

export interface YearlyPurchaseRow {
  /** Boşsa cari kartı olmayan tedarikçi; `name` da boşsa tedarikçi yazılmamış. */
  id: string | null;
  name: string;
  businessId: string;
  businessName: string;
  /** Ocaktan aralığa 12 tutar (kuruş). */
  months: number[];
  total: number;
  unpricedCount: number;
}

/** Yıllık alış: iptal edilmemiş stok girişleri aylara göre. */
export interface YearlyPurchases {
  year: number;
  currency: string | null;
  months: { month: string; amount: number; unpricedCount: number }[];
  suppliers: YearlyPurchaseRow[];
  categories: YearlyPurchaseRow[];
  total: { amount: number; unpricedCount: number };
}

// ---------------------------------------------------------------------------
// Sabitler ve ekran hesapları
// ---------------------------------------------------------------------------

export const PURCHASE_READERS = ['STOCK_VIEW', 'STOCK_ENTRY', 'STOCK_MANAGE'] as const;
export const PURCHASING_PATH = '/panel/stok/satin-alma';

export const REQUEST_FILTERS: { key: RequestFilter; label: string }[] = [
  { key: 'OPEN', label: tx('Açık (onay bekleyen ve onaylı)') },
  { key: 'SUBMITTED', label: tx('Onay bekliyor') },
  { key: 'APPROVED', label: tx('Onaylandı') },
  { key: 'ORDERED', label: tx('Siparişe dönüştü') },
  { key: 'REJECTED', label: tx('Reddedildi') },
  { key: 'CANCELLED', label: tx('Geri çekildi') },
  { key: 'ALL', label: tx('Tümü') },
];

export const ORDER_FILTERS: { key: OrderFilter; label: string }[] = [
  { key: 'ALL', label: tx('Tümü') },
  { key: 'OPEN', label: tx('Açık (taslak dahil)') },
  { key: 'DRAFT', label: tx('Taslak') },
  { key: 'OVERDUE', label: tx('Geciken') },
  { key: 'UNMATCHED', label: tx('Faturası eşlenmemiş') },
  { key: 'APPROVED', label: tx('Onaylandı') },
  { key: 'SENT', label: tx('Tedarikçiye gönderildi') },
  { key: 'PARTIAL', label: tx('Kısmen teslim alındı') },
  { key: 'RECEIVED', label: tx('Teslim alındı') },
  { key: 'CLOSED', label: tx('Eksikle kapatıldı') },
  { key: 'CANCELLED', label: tx('İptal edildi') },
];

/** Durumun panel dilindeki adı; sunucunun yazısı Türkçedir ve yalnız bilinmeyen durumda kullanılır. */
export function orderStatusText(status: string | undefined, fallback: string): string {
  const known = ORDER_FILTERS.find((f) => f.key === status);
  return known ? t(known.label) : fallback;
}
export function requestStatusText(status: string, fallback: string): string {
  const known = REQUEST_FILTERS.find((f) => f.key === status);
  return known ? t(known.label) : fallback;
}

const ORDER_SOURCE_TEXT: Record<string, string> = { MANUAL: tx('Elle'), REQUEST: tx('Talepten'), SUGGESTION: tx('Öneriden') };
export const orderSourceText = (o: Pick<PurchaseOrder, 'source' | 'sourceLabel'>): string => (ORDER_SOURCE_TEXT[o.source] ? t(ORDER_SOURCE_TEXT[o.source]) : o.sourceLabel);

export const ORDER_STATUS_TONE: Record<OrderStatus, 'default' | 'info' | 'success' | 'warning' | 'error' | 'primary'> = {
  DRAFT: 'default',
  APPROVED: 'info',
  SENT: 'primary',
  PARTIAL: 'warning',
  RECEIVED: 'success',
  CLOSED: 'success',
  CANCELLED: 'error',
};

export const REQUEST_STATUS_TONE: Record<RequestStatus, 'default' | 'info' | 'success' | 'warning' | 'error'> = {
  SUBMITTED: 'warning',
  APPROVED: 'info',
  ORDERED: 'success',
  REJECTED: 'error',
  CANCELLED: 'default',
};

export const FLAG_LABEL: Record<CompareFlag, { label: string; tone: 'warning' | 'error' | 'info' }> = {
  QTY: { label: tx('Miktar farkı'), tone: 'warning' },
  PRICE: { label: tx('Fiyat farkı'), tone: 'error' },
  NOT_ORDERED: { label: tx('Siparişte yok'), tone: 'info' },
  NOT_INVOICED: { label: tx('Faturada yok'), tone: 'warning' },
};

export const WEEKDAYS: { n: number; short: string; label: string }[] = [
  { n: 1, short: tx('Pzt'), label: tx('Pazartesi') },
  { n: 2, short: tx('Sal'), label: tx('Salı') },
  { n: 3, short: tx('Çar'), label: tx('Çarşamba') },
  { n: 4, short: tx('Per'), label: tx('Perşembe') },
  { n: 5, short: tx('Cum'), label: tx('Cuma') },
  { n: 6, short: tx('Cmt'), label: tx('Cumartesi') },
  { n: 7, short: tx('Paz'), label: tx('Pazar') },
];

const pctFmt = { format: (n: number) => numberFormat({ maximumFractionDigits: 1 }).format(n) };

/** 0–1 oranı yüzde metni: 0.935 → "%93,5". */
export const rateText = (r: number | null | undefined) => (r === null || r === undefined ? '–' : `%${pctFmt.format(r * 100)}`);

/** Binde değer yüzde metni, işaretli: 35 → "+%3,5", -12 → "−%1,2". */
export function permilleText(p: number | null | undefined): string {
  if (p === null || p === undefined) return '–';
  if (p === 0) return '%0';
  return `${signMark(p > 0 ? '+' : '−')}%${pctFmt.format(Math.abs(p) / 10)}`;
}

/** Teslim takvimi kısa metni: "Pzt, Per · 1 gün önceden". */
export function scheduleText(s: SupplierSchedule | null | undefined): string {
  if (!s) return t('Takvim yok');
  const days = s.weekdays.length ? WEEKDAYS.filter((d) => s.weekdays.includes(d.n)).map((d) => t(d.short)).join(', ') : t('Her gün');
  return t('{days} · {leadDays} gün önceden', { days, leadDays: s.leadDays });
}

/** Teslim al penceresinin başlangıç satırları: her satırda kalan miktar. */
export function defaultReceiptLines(order: Pick<PurchaseOrder, 'lines'>) {
  return order.lines.map((l) => ({ orderLineId: l.id, quantity: l.remaining, unitPrice: l.unitPrice }));
}

/** Sunucu hatasının makine kodu ve gövdesi. */
export function apiCode(e: unknown): string | undefined {
  return e instanceof ApiError ? e.code : undefined;
}
export function apiDetails<T>(e: unknown): T | undefined {
  return e instanceof ApiError ? (e.details as T | undefined) : undefined;
}

// ---------------------------------------------------------------------------
// Sorgular
// ---------------------------------------------------------------------------

/** Satın alma kaydı değişince yenilenecek listeler; teslim alma stoğu da etkiler. */
export const PURCHASE_INVALIDATE = [
  'purchasing-meta',
  'purchase-requests',
  'purchase-orders',
  'purchase-order',
  'purchase-candidates',
  'purchase-message',
  'purchase-suggestions',
  'purchase-scorecard',
  'purchase-scorecard-supplier',
  'purchase-summary',
  'supplier-prices',
  'supplier-price-compare',
  'purchase-yearly',
  'purchase-savings',
  ...STOCK_INVALIDATE,
];

function usePurchaseQuery<T>(name: string, path: string, enabled = true, keep: boolean | ((previous: T | undefined) => T | undefined) = false, poll?: (data: T | undefined) => number | false) {
  const { api, accountId } = useSession();
  return useQuery({
    queryKey: [name, accountId, path],
    queryFn: () => api.get<T>(path),
    enabled: !!accountId && enabled,
    placeholderData: typeof keep === 'function' ? (keep as never) : keep ? keepPreviousData : undefined,
    refetchInterval: poll ? (q) => poll(q.state.data) : undefined,
  });
}

type Scope = { businessId?: string; branchId?: string };

export const usePurchasingMeta = (enabled = true) => usePurchaseQuery<PurchasingMeta>('purchasing-meta', '/purchasing/meta', enabled);
export const usePurchaseRequests = (f: Scope & { status?: RequestFilter }, enabled = true) =>
  usePurchaseQuery<RequestList>('purchase-requests', `/purchasing/requests${stockQs(f)}`, enabled, true);
export const usePurchaseOrders = (f: Scope & { status?: OrderFilter; supplierId?: string; q?: string; from?: string; to?: string }, enabled = true) =>
  usePurchaseQuery<OrderList>('purchase-orders', `/purchasing/orders${stockQs(f)}`, enabled, true);
export const usePurchaseOrder = (id: string | null) => usePurchaseQuery<PurchaseOrder>('purchase-order', `/purchasing/orders/${id}`, !!id, false,
  // E-posta gönderimi sürerken sonuç kendiliğinden gelsin.
  (o) => (o?.mails?.[0]?.status === 'SENDING' ? 4000 : false));
export const useMatchCandidates = (id: string, enabled: boolean) => usePurchaseQuery<MatchCandidates>('purchase-candidates', `/purchasing/orders/${id}/match-candidates`, enabled);
export const useOrderMessage = (id: string, enabled: boolean) => usePurchaseQuery<OrderMessage>('purchase-message', `/purchasing/orders/${id}/message`, enabled);
/** Aynı depoda yeniden hesaplanırken liste ekranda kalır; başka deponun önerisi gösterilmez. */
export const useSuggestions = (f: { warehouseId?: string; coverDays?: number; withoutOrders?: string }) =>
  usePurchaseQuery<SuggestionList>('purchase-suggestions', `/purchasing/suggestions${stockQs(f)}`, !!f.warehouseId, (old) => (old?.warehouse.id === f.warehouseId ? old : undefined));
export const useScorecard = (f: Scope & { from?: string; to?: string }, enabled = true) =>
  usePurchaseQuery<Scorecard>('purchase-scorecard', `/purchasing/scorecard${stockQs(f)}`, enabled, true);
export const useSupplierScorecard = (supplierId: string, f: Scope & { from?: string; to?: string }) =>
  usePurchaseQuery<SupplierScorecard>('purchase-scorecard-supplier', `/purchasing/scorecard/${supplierId}${stockQs(f)}`);
export const usePurchaseSummary = (f: Scope, enabled = true) => usePurchaseQuery<PurchaseSummary>('purchase-summary', `/purchasing/summary${stockQs(f)}`, enabled, true);
export const usePurchaseSavings = (f: Scope) => usePurchaseQuery<PurchaseSavings>('purchase-savings', `/purchasing/savings${stockQs(f)}`, !!f.businessId, true);
export const useSupplierPrices = (f: { businessId?: string; supplierId?: string; q?: string; status?: SupplierPriceStatus | 'ALL' }, enabled = true) =>
  usePurchaseQuery<SupplierPriceList>('supplier-prices', `/purchasing/prices${stockQs(f)}`, enabled, true);
export const usePriceComparison = (f: { businessId?: string; supplierId?: string }, enabled = true) =>
  usePurchaseQuery<PriceComparison>('supplier-price-compare', `/purchasing/prices/compare${stockQs(f)}`, enabled && !!f.businessId, true);
export const useYearlyPurchases = (f: Scope & { year: number; supplierId?: string; categoryId?: string }, enabled = true) =>
  usePurchaseQuery<YearlyPurchases>('purchase-yearly', `/purchasing/yearly${stockQs(f)}`, enabled, true);

// ---------------------------------------------------------------------------
// Tedarikçi fiyatı yazımı: gram gibi küçük birimlerde kuruşun altı da girilir
// ---------------------------------------------------------------------------

/**
 * "0,022" (₺) → 2,2 kuruş; kuruşta en çok 4 basamak. Boş, sıfır ya da geçersizse null.
 * Nokta binlik ayırıcıdır: "1.500" bin beş yüz mü bir buçuk mu belli olmadığı için geçersiz sayılır.
 */
export function unitPriceOf(text: string): number | null {
  const tl = readQuantity(text, 6);
  return tl ? Math.round(tl * 1e6) / 1e4 : null;
}

/** 2,2 kuruş → "0,022"; en az iki basamak. */
export function unitPriceInput(kurus: number | null | undefined): string {
  if (kurus === null || kurus === undefined) return '';
  const [whole, frac = ''] = (Math.round(kurus * 1e4) / 1e6).toFixed(6).replace(/0+$/, '').split('.');
  return `${whole},${frac.padEnd(2, '0')}`;
}
