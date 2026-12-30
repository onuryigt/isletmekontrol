/**
 * Fişler sayfası (37. aşama): süzgeçler adres çubuğundaki sorgudan okunur ve
 * oraya yazılır (bağlantı paylaşılabilir, bildirim doğrudan ilgili sekmeyi
 * açar). Buradaki işlevler saf: sorguyu okur, sunucu yolunu kurar, rozet
 * yazısını seçer.
 */
import type { SaleAlertRules, SaleReviewStatus, SaleStatus, SaleType, SalesSourceKind, SuspiciousKind } from '../api/types';
import type { Status } from '../components/ui';
import { parseAmount } from './bonus';
import { readMoney } from './numberInput';
import { addDays, dayKey } from './format';
import { currentLocale, t, tx } from '../i18n';

export type ReceiptTab = 'fisler' | 'supheli' | 'indirim';
export type ReceiptKind = 'ALL' | 'SALE' | 'CANCELLED' | 'RETURN' | 'DISCOUNTED' | 'OPEN';
export type PaymentFilter = '' | 'CASH' | 'CARD' | 'MEAL_CARD' | 'ONLINE' | 'OTHER';
export type AlertKindFilter = 'ALL' | 'CANCELLED' | 'CANCELLED_AFTER_CLOSE' | 'RETURN' | 'HIGH_DISCOUNT' | 'UNPAID' | 'TREAT';
/** Şüpheli işlemler sekmesinin görünümü: fiş listesi ya da kişinin geçmişine göre sapma. */
export type AlertView = 'list' | 'deviation' | 'odd';
export type ReviewFilter = 'ALL' | 'PENDING' | 'OK' | 'ISSUE';
/** Fiş listesinin sıralanabilir sütunları (57. aşama). */
export type ReceiptSort = 'soldAt' | 'total' | 'discount' | 'table' | 'guests' | 'openedAt' | 'closedAt' | 'receipt';
export type SortDir = 'asc' | 'desc';

interface Option<T extends string> {
  value: T;
  /** Adres çubuğundaki karşılığı ("" = varsayılan, yazılmaz). */
  slug: string;
  label: string;
}

export const RECEIPT_TABS: Option<ReceiptTab>[] = [
  { value: 'fisler', slug: '', label: tx('Fişler') },
  { value: 'supheli', slug: 'supheli', label: tx('Şüpheli işlemler') },
  { value: 'indirim', slug: 'indirim', label: tx('İndirim raporu') },
];

export const RECEIPT_KINDS: Option<ReceiptKind>[] = [
  { value: 'ALL', slug: '', label: tx('Bütün fişler') },
  { value: 'SALE', slug: 'satis', label: tx('Tamamlanan satışlar') },
  { value: 'CANCELLED', slug: 'iptal', label: tx('İptaller') },
  { value: 'RETURN', slug: 'iade', label: tx('İadeler') },
  { value: 'DISCOUNTED', slug: 'indirimli', label: tx('İndirimli fişler') },
  { value: 'OPEN', slug: 'acik', label: tx('Açık adisyonlar') },
];

export const PAYMENT_FILTERS: Option<PaymentFilter>[] = [
  { value: '', slug: '', label: tx('Bütün ödeme tipleri') },
  { value: 'CASH', slug: 'nakit', label: tx('Nakit') },
  { value: 'CARD', slug: 'kart', label: tx('Kredi/banka kartı') },
  { value: 'MEAL_CARD', slug: 'yemek-karti', label: tx('Yemek kartı') },
  { value: 'ONLINE', slug: 'online', label: tx('Online / paket platformu') },
  { value: 'OTHER', slug: 'diger', label: tx('Diğer') },
];

export const ALERT_KINDS: Option<AlertKindFilter>[] = [
  { value: 'ALL', slug: '', label: tx('Bütün türler') },
  { value: 'CANCELLED', slug: 'iptal', label: tx('İptaller (hepsi)') },
  { value: 'CANCELLED_AFTER_CLOSE', slug: 'sonradan-iptal', label: tx('Kapandıktan sonra iptal') },
  { value: 'RETURN', slug: 'iade', label: tx('İade') },
  { value: 'HIGH_DISCOUNT', slug: 'indirim', label: tx('Yüksek indirim') },
  { value: 'TREAT', slug: 'ikram', label: tx('İkram') },
  { value: 'UNPAID', slug: 'odenmez', label: tx('Ödenmez') },
];

export const ALERT_VIEWS: Option<AlertView>[] = [
  { value: 'list', slug: '', label: tx('İşlemler') },
  { value: 'deviation', slug: 'sapma', label: tx('Kişiye göre fark') },
  { value: 'odd', slug: 'puan', label: tx('Sıra dışı fişler') },
];
/** Sapmada karşılaştırılan geçmişin uzunluğu (gün); sunucu 28-366 kabul eder. */
export const HISTORY_DAYS = [30, 90, 180, 365] as const;
const DEFAULT_HISTORY = 90;

export const REVIEW_FILTERS: Option<ReviewFilter>[] = [
  { value: 'ALL', slug: '', label: tx('Bütün inceleme durumları') },
  { value: 'PENDING', slug: 'bekleyen', label: tx('İnceleme bekleyen') },
  { value: 'OK', slug: 'sorun-yok', label: tx('Sorun yok') },
  { value: 'ISSUE', slug: 'sorunlu', label: tx('Sorunlu') },
];

/** Sıralama sütunlarının adresteki adları; satış zamanı varsayılandır. */
export const RECEIPT_SORTS: Option<ReceiptSort>[] = [
  { value: 'soldAt', slug: '', label: tx('Satış zamanı') },
  { value: 'total', slug: 'tutar', label: tx('Toplam') },
  { value: 'discount', slug: 'indirim', label: tx('İndirim') },
  { value: 'table', slug: 'masa', label: tx('Masa') },
  { value: 'guests', slug: 'kisi', label: tx('Kişi|sayı') },
  { value: 'openedAt', slug: 'acilis', label: tx('Açılış') },
  { value: 'closedAt', slug: 'kapanis', label: tx('Kapanış') },
  { value: 'receipt', slug: 'fisno', label: tx('Fiş no') },
];

export const PAGE_SIZE = 50;

export interface ReceiptFilters {
  tab: ReceiptTab;
  from: string;
  to: string;
  businessId: string;
  branchId: string;
  /** Fişin eşlenmiş personeli (üyelik); üç sekmede de geçerlidir. */
  staffId: string;
  // Fişler sekmesi
  kind: ReceiptKind;
  method: PaymentFilter;
  q: string;
  // Şüpheli işlemler sekmesi
  alertKind: AlertKindFilter;
  review: ReviewFilter;
  alertView: AlertView;
  historyDays: number;
  /** Fişler sekmesinin sıralaması (57. aşama); varsayılan yeniden eskiye satış zamanı. */
  sort: ReceiptSort;
  dir: SortDir;
  /** Sıfırdan başlayan sayfa. */
  page: number;
  /** Ayrıntısı açık fiş. */
  saleId: string;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const uuid = (v: string | null) => (v && UUID.test(v) ? v : '');
const fromSlug = <T extends string>(options: Option<T>[], slug: string | null): T => (options.find((o) => o.slug === (slug ?? '')) ?? options[0]).value;
const slugOf = <T extends string>(options: Option<T>[], value: T) => options.find((o) => o.value === value)?.slug ?? '';

/** Son 7 gün, bugün dahil. */
export function defaultReceiptRange(now = new Date()): { from: string; to: string } {
  return { from: dayKey(addDays(now, -6)), to: dayKey(now) };
}

export interface RangePreset {
  key: string;
  label: string;
  from: string;
  to: string;
}

/** Hazır tarih aralıkları. */
export function rangePresets(now = new Date()): RangePreset[] {
  const today = dayKey(now);
  const yesterday = dayKey(addDays(now, -1));
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const prevMonthStart = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const prevMonthEnd = new Date(now.getFullYear(), now.getMonth(), 0);
  return [
    { key: 'today', label: t('Bugün'), from: today, to: today },
    { key: 'yesterday', label: t('Dün'), from: yesterday, to: yesterday },
    { key: 'last7', label: t('Son 7 gün'), ...defaultReceiptRange(now) },
    { key: 'last30', label: t('Son 30 gün'), from: dayKey(addDays(now, -29)), to: today },
    { key: 'month', label: t('Bu ay'), from: dayKey(monthStart), to: today },
    { key: 'prevMonth', label: t('Geçen ay'), from: dayKey(prevMonthStart), to: dayKey(prevMonthEnd) },
  ];
}

/** Adres çubuğundaki sorgudan süzgeçler. Tanınmayan ya da bozuk değer varsayılana düşer. */
export function parseReceiptFilters(p: URLSearchParams, now = new Date()): ReceiptFilters {
  const range = defaultReceiptRange(now);
  const page = Number(p.get('sayfa'));
  return {
    tab: fromSlug(RECEIPT_TABS, p.get('sekme') === 'fisler' ? '' : p.get('sekme')),
    from: DAY.test(p.get('bas') ?? '') ? p.get('bas')! : range.from,
    to: DAY.test(p.get('bit') ?? '') ? p.get('bit')! : range.to,
    businessId: uuid(p.get('isletme')),
    branchId: uuid(p.get('sube')),
    staffId: uuid(p.get('personel')),
    kind: fromSlug(RECEIPT_KINDS, p.get('tur')),
    method: fromSlug(PAYMENT_FILTERS, p.get('odeme')),
    q: (p.get('ara') ?? '').slice(0, 60),
    alertKind: fromSlug(ALERT_KINDS, p.get('islem')),
    review: fromSlug(REVIEW_FILTERS, p.get('inceleme')),
    alertView: fromSlug(ALERT_VIEWS, p.get('gorunum')),
    historyDays: HISTORY_DAYS.find((d) => String(d) === p.get('gecmis')) ?? DEFAULT_HISTORY,
    sort: fromSlug(RECEIPT_SORTS, p.get('sirala')),
    dir: p.get('yon') === 'artan' ? 'asc' : 'desc',
    page: Number.isInteger(page) && page > 1 && page <= 2000 ? page - 1 : 0,
    saleId: uuid(p.get('fis')),
  };
}

/** Süzgeçlerin adres çubuğu karşılığı; varsayılan değerler yazılmaz. */
export function receiptSearch(f: ReceiptFilters, now = new Date()): URLSearchParams {
  const p = new URLSearchParams();
  const put = (key: string, value: string) => {
    if (value) p.set(key, value);
  };
  const range = defaultReceiptRange(now);
  put('sekme', slugOf(RECEIPT_TABS, f.tab));
  if (f.from !== range.from || f.to !== range.to) {
    p.set('bas', f.from);
    p.set('bit', f.to);
  }
  put('isletme', f.branchId ? '' : f.businessId);
  put('sube', f.branchId);
  put('personel', f.staffId);
  if (f.tab === 'fisler') {
    put('tur', slugOf(RECEIPT_KINDS, f.kind));
    put('odeme', slugOf(PAYMENT_FILTERS, f.method));
    put('ara', f.q.trim());
    put('sirala', slugOf(RECEIPT_SORTS, f.sort));
    put('yon', f.dir === 'asc' ? 'artan' : '');
  }
  if (f.tab === 'supheli') {
    put('islem', slugOf(ALERT_KINDS, f.alertKind));
    put('inceleme', slugOf(REVIEW_FILTERS, f.review));
    put('gorunum', slugOf(ALERT_VIEWS, f.alertView));
    if (f.historyDays !== DEFAULT_HISTORY) p.set('gecmis', String(f.historyDays));
  }
  if (f.page > 0 && f.tab !== 'indirim') p.set('sayfa', String(f.page + 1));
  put('fis', f.saleId);
  return p;
}

/** Üç sekmenin ortak kapsamı: tarih, şube ya da işletme, personel. */
function scope(f: ReceiptFilters): URLSearchParams {
  const p = new URLSearchParams();
  p.set('from', f.from);
  p.set('to', f.to);
  if (f.branchId) p.set('branchId', f.branchId);
  else if (f.businessId) p.set('businessId', f.businessId);
  if (f.staffId) p.set('staffId', f.staffId);
  return p;
}

function paged(p: URLSearchParams, f: ReceiptFilters) {
  p.set('limit', String(PAGE_SIZE));
  if (f.page > 0) p.set('offset', String(f.page * PAGE_SIZE));
  return p;
}

function listQuery(f: ReceiptFilters): URLSearchParams {
  const p = scope(f);
  if (f.kind !== 'ALL') p.set('kind', f.kind);
  if (f.method) p.set('method', f.method);
  if (f.q.trim()) p.set('q', f.q.trim());
  if (f.sort !== 'soldAt') p.set('sort', f.sort);
  if (f.dir === 'asc' || f.sort === 'receipt' || f.sort === 'table') p.set('dir', f.dir);
  return p;
}

/** Fiş listesi isteği. */
export function salesListPath(f: ReceiptFilters): string {
  return `/sales?${paged(listQuery(f), f)}`;
}

/** Fiş listesinin Excel / CSV dışa aktarımı: aynı süzgeç ve sıralama, sayfasız (57. aşama). */
export function salesListExportPath(f: ReceiptFilters): string {
  return `/sales/receipts/export?${listQuery(f)}`;
}

function alertFilters(p: URLSearchParams, f: ReceiptFilters) {
  if (f.alertKind !== 'ALL') p.set('kind', f.alertKind);
  if (f.review !== 'ALL') p.set('review', f.review);
  return p;
}

/** Şüpheli işlem listesi isteği. */
export const alertsPath = (f: ReceiptFilters) => `/sales-alerts?${paged(alertFilters(scope(f), f), f)}`;
export const alertSummaryPath = (f: ReceiptFilters) => `/sales-alerts/summary?${scope(f)}`;
export const discountsPath = (f: ReceiptFilters) => `/sales-alerts/discounts?${scope(f)}`;

export type AlertExportTable = 'suspicious' | 'discount-staff' | 'discount-days';

/** CSV isteği; şüpheli işlem dökümü listedeki tür ve inceleme süzgecini de taşır. */
export function alertExportPath(f: ReceiptFilters, table: AlertExportTable): string {
  const p = table === 'suspicious' ? alertFilters(scope(f), f) : scope(f);
  p.set('table', table);
  return `/sales-alerts/export?${p}`;
}

// ---- Yazılar ve rozetler ----

/** Satış türü (kasanın gönderdiği): masada, gel-al, paket servis. */
export const ORDER_TYPE_LABEL: Record<string, string> = { DINE_IN: tx('Masada'), TAKEAWAY: tx('Gel-al'), DELIVERY: tx('Paket servis') };

/** Fiş satırının masa hücresi: "Bahçe / B4"; masa yoksa satış türü ya da boş. */
export function receiptTableText(r: { tableName?: string | null; tableSection?: string | null; orderType?: string | null }): string | null {
  if (r.tableName) return [r.tableSection, r.tableName].filter(Boolean).join(' / ');
  return r.orderType ? (ORDER_TYPE_LABEL[r.orderType] ?? null) : null;
}

export const SUSPICIOUS_LABEL: Record<SuspiciousKind, string> = {
  CANCELLED_AFTER_CLOSE: tx('Kapandıktan sonra iptal'),
  CANCELLED: tx('İptal|durum'),
  RETURN: tx('İade'),
  HIGH_DISCOUNT: tx('Yüksek indirim'),
  UNPAID: tx('Ödenmez'),
  TREAT: tx('İkram'),
};

export interface Badge {
  key: string;
  status: Status;
  label: string;
}

/** Kapanmış fişin sonradan iptali en ciddi tür: kritik. Öbürleri dikkat. */
export function suspiciousBadge(kind: SuspiciousKind): Badge {
  return { key: kind, status: kind === 'CANCELLED_AFTER_CLOSE' ? 'critical' : 'behind', label: t(SUSPICIOUS_LABEL[kind]) };
}

export function reviewBadge(status: SaleReviewStatus | null | undefined): Badge {
  if (status === 'OK') return { key: 'review', status: 'ahead', label: t('Sorun yok') };
  if (status === 'ISSUE') return { key: 'review', status: 'critical', label: t('Sorunlu') };
  return { key: 'review', status: 'info', label: t('İnceleme bekliyor') };
}

/**
 * Fişin durum rozetleri: iptal ve iade her zaman görünür (şubenin kuralı
 * kapalı olsa da fiş iptaldir); yüksek indirim ve inceleme durumu yalnızca
 * fiş şubenin kurallarına göre şüpheliyse.
 */
export function receiptBadges(s: {
  type: SaleType;
  status: SaleStatus;
  cancelledAfterClose: boolean;
  flags: SuspiciousKind[];
  reviewStatus?: SaleReviewStatus | null;
}): Badge[] {
  const out: Badge[] = [];
  if (s.status === 'OPEN') out.push({ key: 'open', status: 'info', label: t('Açık adisyon') });
  if (s.status === 'CANCELLED') out.push(suspiciousBadge(s.cancelledAfterClose ? 'CANCELLED_AFTER_CLOSE' : 'CANCELLED'));
  if (s.type === 'RETURN') out.push(suspiciousBadge('RETURN'));
  for (const kind of ['HIGH_DISCOUNT', 'UNPAID', 'TREAT'] as const) if (s.flags.includes(kind)) out.push(suspiciousBadge(kind));
  if (s.flags.length > 0 || s.reviewStatus) out.push(reviewBadge(s.reviewStatus));
  return out;
}

export const receiptTitle = (s: { receiptNo: string | null; externalId: string }) => s.receiptNo || s.externalId;

export const SOURCE_KIND_LABEL: Record<SalesSourceKind, string> = {
  FILE: tx('Dosyadan içe aktarma'),
  API: tx('Kasa bağlantısı (kasa gönderiyor)'),
  PULL: tx('Kasa bağlantısı (kasadan çekiliyor)'),
  POS: tx('Satış ekranı'),
};

/** KDV oranı baz puandan: 1000 → "%10". */
export function fmtTaxRate(bp: number | null | undefined, label?: string | null): string {
  if (bp === null || bp === undefined) return label || '–';
  return `%${(bp / 100).toLocaleString(currentLocale(), { maximumFractionDigits: 2 })}`;
}

// ---- Şube kuralları formu ----

export interface RulesForm {
  notifyEnabled: boolean;
  cancelEnabled: boolean;
  cancelMinTotal: string;
  returnEnabled: boolean;
  returnMinTotal: string;
  discountEnabled: boolean;
  discountMinPct: string;
  discountMinTotal: string;
  /** Sunucu tanımıyorsa yoktur; gövdeye de yazılmaz. */
  treatEnabled?: boolean;
  treatMinTotal?: string;
  unpaidEnabled?: boolean;
  unpaidMinTotal?: string;
}

const tlInput = (kurus: number) => (kurus ? String(kurus / 100).replace('.', ',') : '');

export function rulesToForm(r: SaleAlertRules): RulesForm {
  return {
    notifyEnabled: r.notifyEnabled,
    cancelEnabled: r.cancelEnabled,
    cancelMinTotal: tlInput(r.cancelMinTotal),
    returnEnabled: r.returnEnabled,
    returnMinTotal: tlInput(r.returnMinTotal),
    discountEnabled: r.discountEnabled,
    discountMinPct: String(r.discountMinPct),
    discountMinTotal: tlInput(r.discountMinTotal),
    ...(r.treatEnabled === undefined
      ? {}
      : { treatEnabled: r.treatEnabled, treatMinTotal: tlInput(r.treatMinTotal ?? 0), unpaidEnabled: !!r.unpaidEnabled, unpaidMinTotal: tlInput(r.unpaidMinTotal ?? 0) }),
  };
}

export interface RulesBody {
  notifyEnabled: boolean;
  cancelEnabled: boolean;
  /** TL. */
  cancelMinTotal: number;
  returnEnabled: boolean;
  returnMinTotal: number;
  discountEnabled: boolean;
  discountMinPct: number;
  discountMinTotal: number;
  treatEnabled?: boolean;
  treatMinTotal?: number;
  unpaidEnabled?: boolean;
  unpaidMinTotal?: number;
  /** Yalnız değiştiyse gönderilir; boş dizi seçimi kaldırır. */
  notifyMemberIds?: string[];
}

const MAX_TL = 10_000_000;
export type AmountKey = 'cancelMinTotal' | 'returnMinTotal' | 'discountMinTotal' | 'treatMinTotal' | 'unpaidMinTotal';

/** Formu sunucunun beklediği gövdeye çevirir (tutarlar TL). Hata varsa alan → mesaj. */
export function rulesFormToBody(form: RulesForm): { body: RulesBody | null; errors: Partial<Record<keyof RulesForm, string>> } {
  const errors: Partial<Record<keyof RulesForm, string>> = {};
  const amount = (key: AmountKey) => {
    const text = form[key] ?? '';
    if (!text.trim()) return 0;
    const v = readMoney(text);
    if (v === null || v < 0 || v > MAX_TL) {
      errors[key] = t('Geçerli bir tutar yazın (ör. 250 ya da 99,90).');
      return 0;
    }
    return v;
  };
  const cancelMinTotal = amount('cancelMinTotal');
  const returnMinTotal = amount('returnMinTotal');
  const discountMinTotal = amount('discountMinTotal');
  const extra = form.treatEnabled === undefined
    ? {}
    : { treatEnabled: form.treatEnabled, treatMinTotal: amount('treatMinTotal'), unpaidEnabled: !!form.unpaidEnabled, unpaidMinTotal: amount('unpaidMinTotal') };
  const pct = parseAmount(form.discountMinPct);
  if (pct === null || !Number.isInteger(pct) || pct < 1 || pct > 100) errors.discountMinPct = t('1 ile 100 arasında tam sayı yazın.');
  if (Object.keys(errors).length) return { body: null, errors };
  return {
    body: {
      notifyEnabled: form.notifyEnabled,
      cancelEnabled: form.cancelEnabled,
      cancelMinTotal,
      returnEnabled: form.returnEnabled,
      returnMinTotal,
      discountEnabled: form.discountEnabled,
      discountMinPct: pct as number,
      discountMinTotal,
      ...extra,
    },
    errors,
  };
}

// ---- k5-kapanis 6: e-Adisyon PDF'i ve SAP Excel'i ----

/** Birden çok adisyonun PDF'i: tek birleşik dosya ya da her biri ayrı PDF olan zip. */
export type EAdisyonPdfMode = 'merged' | 'zip';

/** SAP şirket kodu (BUKRS): en çok 4 harf ya da rakam (sunucudaki kuralla aynı). */
export const SAP_COMPANY_CODE = /^[A-Za-z0-9]{1,4}$/;

/** Seçili adisyonların PDF ya da SAP Excel isteği (yol, yedek dosya adı, gövde). */
export function eAdisyonExportRequest(kind: 'pdf' | 'sap', ids: string[], opts: { mode?: EAdisyonPdfMode; companyCode?: string } = {}): { path: string; fallback: string; body: Record<string, unknown> } {
  if (kind === 'pdf') {
    return { path: '/sales/receipts/e-adisyon/pdf', fallback: ids.length > 1 && opts.mode === 'zip' ? 'e-adisyon-pdf.zip' : 'e-adisyon.pdf', body: ids.length > 1 ? { ids, mode: opts.mode ?? 'merged' } : { ids } };
  }
  const code = opts.companyCode?.trim();
  return { path: '/sales/receipts/e-adisyon/sap', fallback: 'e-adisyon-sap.xlsx', body: code ? { ids, companyCode: code } : { ids } };
}
