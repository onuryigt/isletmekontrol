/**
 * Derin satış raporları (38. aşama): sunucu her raporu aynı biçimde döndürür
 * (sütunlar, satırlar, toplam, kartlar, grafik); burada o biçimin türleri,
 * hücre yazımı, süzgeçlerin adres çubuğundaki karşılığı ve sorgular durur.
 */
import { useQuery } from '@tanstack/react-query';

import type { MyAccess } from '../api/types';
import { presetRange } from './dateRange';
import { can } from './permissions';
import { fmtMoney, pctFraction } from './format';
import { SALE_SEARCH_PARAMS } from './saleSearch';
import { useSession } from './session';
import { currentLocale, numberFormat, t, tx, useLanguage, signMark } from '../i18n';

// Raporlar arasında ve tarih, şube ya da işletme değişince önceki tutarları göstermeyiz.
function sameReportScope(previous: unknown, path: string) {
  if (typeof previous !== 'string') return false;
  const [before, a] = previous.split('?');
  const [after, b] = path.split('?');
  const old = new URLSearchParams(a);
  const next = new URLSearchParams(b);
  // Maliyet açıkken başka süzgecin kârı bir an için dahi yeni kapsamda görünmesin.
  if (old.get('cost') === 'yes' || next.get('cost') === 'yes') return previous === path;
  return before === after && ['businessId', 'branchId', 'from', 'to', 'from2', 'to2', 'day', 'day2', 'days', 'until']
    .every((key) => old.get(key) === next.get(key));
}

/** Hesaba bağlı sorgu; süzgeç değişirken eski satırlar yerinde kalır (liste boşalıp dolmaz). */
function useReportQuery<T>(name: string, path: string, enabled = true, keep = false) {
  const { api, accountId } = useSession();
  // Rapor adı ve notları sunucudan seçili dilde gelir: dil değişince yeniden istenir.
  const { language } = useLanguage();
  const cost = name === 'sales-report' && new URLSearchParams(path.split('?')[1]).get('cost') === 'yes';
  return useQuery<T>({
    ...(cost ? { gcTime: 0, staleTime: 0 } : {}),
    queryKey: [name, accountId, path, language],
    queryFn: () => api.get<T>(path),
    enabled: !!accountId && enabled,
    placeholderData: keep ? (prev, prevQuery) => (prevQuery?.queryKey[1] === accountId && (name !== 'sales-report' || sameReportScope(prevQuery.queryKey[2], path)) ? prev : undefined) : undefined,
  });
}

export type ColKind = 'text' | 'money' | 'number' | 'percent' | 'minutes' | 'bool' | 'rowkind';

export interface ReportCol {
  key: string;
  label: string;
  kind: ColKind;
}

export interface ReportLink {
  slug: string;
  params: Record<string, string>;
}

export type ReportRow = Record<string, unknown> & { _link?: ReportLink; _saleId?: string; _kind?: ColKind;
  /** Maliyeti bilinmeyen ürünün reçete sayfası (s-rapor). */
  _recipe?: string;
  /** Hücreye özel inme bağlantısı (sütun anahtarı → rapor), ör. silinenlerde personel × gün. */
  _cells?: Record<string, ReportLink> };

export interface ReportCard {
  key: string;
  label: string;
  value: number | string | null;
  kind: ColKind;
  hint?: string;
}

export interface ReportSection {
  title: string;
  columns: ReportCol[];
  rows: ReportRow[];
}

export interface ReportChart {
  labels: string[];
  series: { name: string; values: number[] }[];
  kind: ColKind;
  /** Seriler üst üste (yığılmış) çizilir. */
  stacked?: boolean;
}

// Önceki süzgecin geçici satırları yeni şube sorgusuna girmemeli.
export function branchSignalIds(access: MyAccess | undefined, slug: string | undefined,
  report: { data?: SalesReport; isPlaceholderData: boolean }) {
  if (slug !== 'branches' || report.isPlaceholderData || report.data?.slug !== 'branches'
    || !can(access, 'PANO_VIEW') || !can(access, 'SALES_VIEW')) return [];
  return report.data.rows.map(row => row._link?.params?.branchId).filter((id): id is string => !!id);
}

export interface ProductCostInfo {
  fallbackIngredients?: number;
  method?: 'AVERAGE' | 'LAST' | 'MIXED' | null;
  byBranch?: boolean | null;
  state: 'OK' | 'NO_PERMISSION' | 'STOCK_OFF' | 'MIXED_CURRENCY';
  text: string;
  coveredLines: number;
  totalLines: number;
  uncoveredRevenue: number;
  missingCount: number;
  missing: {
    name: string;
    businessId: string;
    productKey: string | null;
    reason: string;
    revenue: number;
    ingredients: string[];
    link: string | null;
  }[];
}

export interface SalesReport {
  currency?: string | null;
  currencies?: string[];
  slug: string;
  title: string;
  description: string;
  paged: boolean;
  limit: number;
  offset: number;
  branchCount: number;
  generatedAt: string;
  /** Seçilen şubelerin süren iş günü: gece yarısından sonra kapanan şubede takvimden bir gün geridir (eski sunucuda yok). */
  businessDay?: string | null;
  /** Menü kârlılığı: maliyet gösterilemiyorsa nedeni, gösteriliyorsa nasıl hesaplandığı. */
  costInfo?: ProductCostInfo | { state: string; text: string };
  columns: ReportCol[];
  rows: ReportRow[];
  totals?: ReportRow | null;
  cards?: ReportCard[];
  sections?: ReportSection[];
  chart?: ReportChart;
  notes?: string[];
  count?: number;
  range?: { fromDay: string; toDay: string };
  /** Kullanılan zaman kırılımı; istekte yoksa sunucu aralığa göre seçer. Eski sunucu göndermez. */
  bucket?: string;
  /** u-rapor-satis: ortalama hesabının tabanı (başlıkta gösterilir). */
  basis?: string;
  /** Kapatma turu (37): ortalamadan hariç tutulan ödeme türleri ve fişler (ayar açıksa). */
  averageExcluded?: string[];
  /** Sabit durum adlarının (Tamamlandı, Nakit…) ekran dilindeki karşılığı; eski sunucu göndermez. */
  valueLabels?: Record<string, string>;
  appliedUnits?: { regions: string[]; formats: string[]; excluded: string[] };
}

export interface CatalogEntry {
  slug: string;
  title: string;
  group: string;
  description: string;
  filters: string[];
  paged?: boolean;
  hidden?: boolean;
  /** Seçilen masanın ilk adisyonundan bugüne açılabilir. Yoksa sunucu eskidir, `allTime` gönderilmez. */
  allTime?: boolean;
  /** Dosya türleri. Yoksa sunucu eskidir: bölge ve format süzgeci, şube çıkarma, sütun seçimi ve PDF yoktur. */
  exportFormats?: ('csv' | 'xlsx' | 'pdf')[];
}

export interface ReportOptions {
  today?: string;
  /** Gün başlangıcına göre şu anki iş günü; eski sunucuda yoktur. */
  businessDay?: string | null;
  platforms?: string[];
  paymentLabels?: string[];
  integrations?: string[];
  categoryParents?: { name: string; parent: string | null }[];
  staff: { value: string; label: string }[];
  categories: string[];
  devices: string[];
  channels: string[];
  tables: { value: string; label: string; branch: string }[];
  groups: { id: string; name: string; accountingCode: string | null }[];
  methods: { value: string; label: string }[];
  /** d1c: seçenek raporlarının seçim grubu süzgeci (eski sunucuda yok). */
  optionGroups?: { value: string; label: string }[];
  /** Kişinin görebildiği şubelerin bölgeleri, formatları ve kendileri (eski sunucuda yok). */
  regions?: { value: string; label: string; parentId: string | null }[];
  formats?: { value: string; label: string }[];
  branches?: { value: string; label: string; business: string; archived: boolean }[];
}

export interface ReportGroup {
  reportType?: 'PRODUCT' | 'OPTION' | 'BOTH';
  id: string;
  name: string;
  accountingCode: string | null;
  description: string | null;
  archived: boolean;
  updatedAt: string;
  items: { key: string; name: string }[];
}

export interface ReportGroupList {
  canManage: boolean;
  groups: ReportGroup[];
}

export interface GroupProduct {
  key: string;
  name: string;
  code: string | null;
  category: string | null;
  quantity: number;
}

export interface DayRule {
  branchId: string;
  branchName: string;
  businessName: string;
  cutoffHour: number | null;
  effectiveHour: number;
  source: 'BRANCH' | 'HOURS' | 'NONE';
  canManage: boolean;
}

export const REPORTS_PATH = '/panel/satis-raporlari';
export const SALES_REPORT_INVALIDATE = ['sales-report', 'sales-report-options', 'sales-report-groups', 'sales-day-rules'];

const numFmt = { format: (n: number) => numberFormat({ maximumFractionDigits: 3 }).format(n) };
const pctFmt = { format: (n: number) => numberFormat({ style: 'percent', minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(n) };

export function fmtMinutes(minutes: number): string {
  const m = Math.round(minutes);
  if (m < 60) return t('{n} dk', { n: m });
  const h = Math.floor(m / 60);
  return m % 60 ? t('{h} sa {m} dk', { h, m: m % 60 }) : t('{h} sa', { h });
}

/** Hücrenin ekranda görünen metni. Boş değer uzun çizgi yerine kısa tireyle gösterilir. */
export function cellsForCurrency(currency?: string | null) {
  return (kind: ColKind, value: unknown, rowKind?: ColKind) => cellText(kind, value, rowKind, currency);
}

export function cellText(kind: ColKind, value: unknown, rowKind?: ColKind, currency?: string | null): string {
  if (value === null || value === undefined || value === '') return '–';
  const k = kind === 'rowkind' ? (rowKind ?? 'number') : kind;
  if (k === 'bool') return value ? t('Evet') : t('Hayır');
  if (typeof value !== 'number') return String(value);
  if (k === 'money') return fmtMoney(value, currency);
  if (k === 'percent') return `${value < 0 ? signMark('-') : ''}${pctFmt.format(pctFraction(Math.abs(value)))}`;
  if (k === 'minutes') return fmtMinutes(value);
  return numFmt.format(value);
}

export const isNumeric = (kind: ColKind) => kind !== 'text' && kind !== 'bool';

/** Satırları bir sütuna göre sıralar; boş değerler sonda kalır. */
export function sortRows(rows: ReportRow[], key: string, dir: 'asc' | 'desc'): ReportRow[] {
  const sign = dir === 'asc' ? 1 : -1;
  return [...rows].sort((a, b) => {
    const x = a[key];
    const y = b[key];
    const xe = x === null || x === undefined || x === '';
    const ye = y === null || y === undefined || y === '';
    if (xe || ye) return xe === ye ? 0 : xe ? 1 : -1;
    if (typeof x === 'number' && typeof y === 'number') return (x - y) * sign;
    return String(x).localeCompare(String(y), 'tr', { numeric: true }) * sign;
  });
}

/** Bölge, şube formatı ve rapordan çıkarılan şubeler. */
export const BRANCH_FILTERS = ['regions', 'formats', 'excludeBranches'] as const;

/** Sunucuya giden süzgeç adları; adres çubuğunda da aynı adlarla durur. */
export const FILTER_PARAMS = [
  'from', 'to', 'from2', 'to2', 'day', 'day2', 'days', 'until', 'businessId', 'branchId', 'staff', 'category', 'product', 'products', 'groupId', 'device', 'channel', 'orderType', 'table', 'method', 'payState',
  'state', 'line', 'groupBy', 'bucket', 'dim', 'measure', 'minQty', 'q', 'limit', 'offset',
  // d1c: seçenek raporlarında seçim grubu çoklu süzgeci.
  'optionGroups', 'optionArchive',
  // t-rapor2: çoklu personel ve cihaz süzgeci, seçim gruplarında dönem kullanımı.
  'staffs', 'devices', 'usage',
  'treated', 'discounted', 'deleted', 'waste', 'unposted', 'approved', 'unknownKitchen', 'excludeStaff', 'includeBundle', 'archived', 'segment', 'platform', 'categories', 'methods', 'integrations', 'discountGroup', 'discountLabel', 'weekly',
  // rapor3: olağandışı ikram eşiği.
  'factor', 'minTreat',
  // Şube ağı raporları: menü sütunları, şube sütunları, alış ya da satış faturası.
  'bundle', 'byBranch', 'side',
  // Satışı bulma: tutar aralığı (kuruş) ve adisyonun özellikleri.
  ...SALE_SEARCH_PARAMS,
  ...BRANCH_FILTERS,
] as const;

export function reportQs(params: URLSearchParams | Record<string, string | undefined>, slug?: string): string {
  const out = new URLSearchParams();
  for (const key of FILTER_PARAMS) {
    const v = params instanceof URLSearchParams ? params.get(key) : params[key];
    if (v) out.set(key, v);
  }
  // Adres, dosya ve arka plan çıktısında yalnızca ürün satışlarında ve açıkça seçildiğinde.
  if (slug === 'sell-counts' && (params instanceof URLSearchParams ? params.get('cost') : params.cost) === 'yes') {
    out.set('cost', 'yes');
  }
  // Bütün zamanlar yalnız tek masada açılır; tarih aralığı o zaman geçmez.
  if (slug === 'table-history' && out.get('table') && (params instanceof URLSearchParams ? params.get('allTime') : params.allTime) === 'yes') {
    out.delete('from');
    out.delete('to');
    out.set('allTime', 'yes');
  }
  return out.toString();
}

/** Seçili sütunlar adreste `columns` olarak durur; yalnız dosyaya ve tabloya uygulanır, raporu yeniden hesaplatmaz. */
export function withColumns(qs: string, columns: string | null): string {
  if (!columns) return qs;
  const out = new URLSearchParams(qs);
  out.set('columns', columns);
  return out.toString();
}

/** İlk sütun satırın adıdır, hep kalır. Dönemde olmayan seçili sütun atlanır. */
export function visibleColumns(columns: ReportCol[], selected: string | null): ReportCol[] {
  const keys = productKeys(selected);
  return keys.length ? columns.filter((c, i) => i === 0 || keys.includes(c.key)) : columns;
}

const columnsKey = (scope: string) => `panel.rapor.sutun.${scope}`;

/** Bu cihazda raporun son seçilen sütunları; seçim yoksa boş. */
export function readReportColumns(scope: string): string[] {
  try {
    return productKeys(localStorage.getItem(columnsKey(scope)));
  } catch {
    return [];
  }
}

export function writeReportColumns(scope: string, keys: string[]): void {
  try {
    if (keys.length) localStorage.setItem(columnsKey(scope), productsParam(keys));
    else localStorage.removeItem(columnsKey(scope));
  } catch {
    /* Depolama kapalıysa seçim yalnız adreste kalır. */
  }
}

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const shift = (d: Date, days: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + days);

/** Hazır aralıkların "bugünü": sunucunun bildirdiği iş günü, yoksa cihazın günü. */
export const presetNow = (day: string | null | undefined) => (day ? new Date(`${day}T12:00:00`) : new Date());

/** Hazır tarih aralıkları. */
export const TABLE_SLUGS = ['tables', 'tables-none', 'table-history'];

/** Raporun kaldırabildiği en uzun aralık (gün). `bucket`: sunucunun kendi seçtiği kırılım. */
export function reportCap(slug: string, params: URLSearchParams, bucket?: string): number {
  const v = (k: string) => params.get(k) ?? '';
  const auto = !v('bucket') && !!bucket;
  if (slug === 'removed') return 90;
  if (slug === 'staff-hours') return 93;
  if (['price-changes', 'discounts'].includes(slug)) return 365;
  if (slug === 'matrix' && v('weekly') === 'yes' && v('dim') === 'product' && v('bucket') === 'day') return 7;
  if (['matrix', 'covers'].includes(slug) && (auto || ['week', 'month', 'year'].includes(v('bucket')))) return 1830;
  const daily = slug === 'ledger' || slug === 'ledger-receipts' || (slug === 'matrix' && !auto && (v('bucket') || bucket || 'day') === 'day');
  if (slug === 'covers' || (daily && slug === 'matrix' && v('dim') === 'payment')) return 731;
  if (daily) return 92;
  if (['option-sales', 'product-options', 'set-components', 'option-groups'].includes(slug)) return 730;
  return slug === 'sell-counts' || TABLE_SLUGS.includes(slug) ? 731 : 366;
}

export function datePresets(now = new Date()): { key: string; label: string; from: string; to: string }[] {
  const today = iso(now);
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  return [
    { key: 'today', label: t('Bugün'), from: today, to: today },
    { key: 'yesterday', label: t('Dün'), from: iso(shift(now, -1)), to: iso(shift(now, -1)) },
    { key: 'week', label: t('Bu hafta'), ...presetRange('thisWeek', now) },
    { key: 'prevWeek', label: t('Geçen hafta'), ...presetRange('lastWeek', now) },
    { key: '7', label: t('Son 7 gün'), from: iso(shift(now, -6)), to: today },
    { key: '30', label: t('Son 30 gün'), from: iso(shift(now, -29)), to: today },
    { key: 'month', label: t('Bu ay'), from: iso(monthStart), to: today },
    { key: 'prevMonth', label: t('Geçen ay'), from: iso(new Date(now.getFullYear(), now.getMonth() - 1, 1)), to: iso(shift(monthStart, -1)) },
    ...[2, 3, 6, 12, 24].map(months => {
      const start = new Date(now.getFullYear(), now.getMonth() - months, 1);
      const end = new Date(start.getFullYear(), start.getMonth() + 1, 0).getDate();
      start.setDate(Math.min(now.getDate(), end));
      return { key: `m${months}`, label: months < 12 ? t('Son {months} ay', { months }) : t('Son {deger} yıl', { deger: months / 12 }), from: iso(shift(start, 1)), to: today };
    }),
    { key: 'year', label: t('Bu yıl'), from: iso(new Date(now.getFullYear(), 0, 1)), to: today },
    { key: 'prevYear', label: t('Geçen yıl'), from: iso(new Date(now.getFullYear() - 1, 0, 1)), to: iso(new Date(now.getFullYear() - 1, 11, 31)) },
  ];
}

type Opt = { value: string; label: string };

/** POS-2 seçim grubu raporlarının tür süzgeci. */
const OPTION_KINDS: Opt[] = [
  { value: 'all', label: tx('Tümü') },
  { value: 'required', label: tx('Zorunlu') },
  { value: 'optional', label: tx('İsteğe bağlı') },
  { value: 'portion', label: tx('Porsiyon') },
];

/** Raporun "göre" seçenekleri. */
export const GROUP_BY: Record<string, Opt[]> = {
  register: [
    { value: 'payment', label: tx('Ödeme tipine göre') },
    { value: 'channel', label: tx('Kanala göre') },
    { value: 'orderType', label: tx('Satış türüne göre') },
    { value: 'device', label: tx('Cihaza göre') },
    { value: 'staff', label: tx('Kasiyere / garsona göre') },
    { value: 'bank', label: tx('Bankaya göre') },
    { value: 'origin', label: tx('Ödeme kaynağına göre') },
    { value: 'section', label: tx('Bölüme göre') },
    { value: 'revenueCenter', label: tx('Gelir merkezine göre') },
    { value: 'revenueCenterGroup', label: tx('Merkez grubuna göre') },
  ],
  'sell-counts': [
    { value: 'product', label: tx('Ürüne göre') },
    { value: 'category', label: tx('Kategoriye göre') },
    { value: 'group', label: tx('Rapor grubuna göre') },
    { value: 'accounting', label: tx('Muhasebe koduna göre') },
  ],
  'category-compare': [
    { value: 'category', label: tx('Kategoriye göre') },
    { value: 'product', label: tx('Ürüne göre') },
  ],
  removed: [
    { value: 'list', label: tx('Tek tek') },
    { value: 'person', label: tx('Silene göre') },
    { value: 'product', label: tx('Ürüne göre') },
    { value: 'reason', label: tx('Sebebe göre') },
    { value: 'matrix', label: tx('Personel × gün') },
  ],
  discounts: [
    { value: 'name', label: tx('İndirim adına göre') },
    { value: 'reason', label: tx('Sebebe göre') },
    { value: 'staff', label: tx('Garsona göre') },
  ],
  treats: [
    { value: 'product', label: tx('Ürüne göre') },
    { value: 'staff', label: tx('Garsona göre') },
    { value: 'day', label: tx('Güne göre') },
  ],
  'staff-matrix': [
    { value: 'category', label: tx('Kategoriler') },
    { value: 'product', label: tx('Ürünler') },
  ],
  // rapor3: personel-saat başı satış.
  'staff-hours': [
    { value: 'staff', label: tx('Personele göre') },
    { value: 'branch', label: tx('Şubeye göre') },
  ],
  'days-side': [
    { value: 'total', label: tx('Yalnızca toplamlar') },
    { value: 'category', label: tx('Kategori satırları') },
    { value: 'product', label: tx('Ürün satırları') },
  ],
  // POS-2: seçim grubu raporlarında grup türü sekmesi.
  'option-sales': OPTION_KINDS,
  'product-options': OPTION_KINDS,
  'option-groups': OPTION_KINDS,
};

/** Satış türü süzgeci (kasa gönderdiyse). */
export const ORDER_TYPES: Opt[] = [
  { value: 'DINE_IN', label: tx('Masada') },
  { value: 'TAKEAWAY', label: tx('Gel-al') },
  { value: 'DELIVERY', label: tx('Paket servis') },
];

/** Ürün süzgeci (57. aşama): her ürün anahtarı ayrı kodlanır, virgülle birleşir. */
export function productKeys(value: string | null | undefined): string[] {
  if (!value) return [];
  return value
    .split(',')
    .filter(Boolean)
    .map((k) => {
      try {
        return decodeURIComponent(k);
      } catch {
        return k;
      }
    });
}
export const productsParam = (keys: string[]) => keys.map(encodeURIComponent).join(',');

/** Masa raporunun sekmeleri: masalı ve masasız satışlar. */
export const TABLE_TABS = [
  { slug: 'tables', label: tx('Masalar') },
  { slug: 'table-history', label: tx('Masa geçmişi') },
  { slug: 'tables-none', label: tx('Masasız') },
  { slug: 'takeaway', label: tx('Gel-al (Take Away)') },
] as const;

/** "Günler yan yana" için hazır gün kümeleri: son 4 haftanın bugünkü günü, son 7 gün. */
export function dayPresets(now = new Date()): { key: string; label: string; days: string }[] {
  return [
    { key: 'sameDay4', label: t('Son 4 aynı gün'), days: [21, 14, 7, 0].map((n) => iso(shift(now, -n))).join(',') },
    { key: 'last7', label: t('Son 7 gün'), days: '' },
  ];
}

export const BUCKETS: Record<string, Opt[]> = {
  matrix: [
    { value: 'day', label: tx('Gün') },
    { value: 'hour', label: tx('Saat') },
    { value: 'weekday', label: tx('Haftanın günü') },
    { value: 'week', label: tx('Hafta') },
    { value: 'month', label: tx('Ay') },
    { value: 'year', label: tx('Yıl') },
  ],
  covers: [
    { value: 'day', label: tx('Günlük') },
    { value: 'week', label: tx('Haftalık') },
    { value: 'month', label: tx('Aylık') },
    { value: 'year', label: tx('Yıllık') },
  ],
};

export const DIMS: Opt[] = [
  { value: 'total', label: tx('Toplam') },
  { value: 'product', label: tx('Ürün') },
  { value: 'category', label: tx('Kategori') },
  { value: 'staff', label: tx('Garson') },
  { value: 'payment', label: tx('Ödeme tipi') },
  { value: 'channel', label: tx('Kanal') },
  { value: 'branch', label: tx('Şube') },
  { value: 'section', label: tx('Bölüm') },
  { value: 'revenueCenter', label: tx('Gelir merkezi') },
  { value: 'revenueCenterGroup', label: tx('Merkez grubu') },
];

export const MEASURES: Opt[] = [
  { value: 'revenue', label: tx('Tutar') },
  { value: 'quantity', label: tx('Adet') },
  { value: 'receipts', label: tx('Fiş sayısı') },
];

export const STATES: Opt[] = [
  { value: 'done', label: tx('Tamamlanan') },
  { value: 'all', label: tx('Hepsi') },
  { value: 'cancelled', label: tx('İptal|durum') },
  { value: 'open', label: tx('Açık adisyon') },
];

export const PAY_STATES: Opt[] = [
  { value: 'ok', label: tx('Geçerli') },
  { value: 'failed', label: tx('Başarısız') },
  { value: 'pending', label: tx('Bekleyen') },
  { value: 'removed', label: tx('Silinen') },
];

export const LINES: Record<string, Opt[]> = {
  items: [
    { value: 'treat', label: tx('İkramlar') },
    { value: 'discounted', label: tx('İndirimli kalemler') },
    { value: 'bundle', label: tx('Menü içindekiler') },
  ],
  removed: [
    { value: 'waste', label: tx('Atık') },
    { value: 'plain', label: tx('Atık olmayan') },
  ],
};

/** İş günü kuralının kısa açıklaması. */
export function dayRuleText(r: Pick<DayRule, 'effectiveHour' | 'source'>): string {
  const hour = `${String(r.effectiveHour).padStart(2, '0')}:00`;
  if (r.source === 'BRANCH') return t('Gece {hour}\'a kadar yapılan satış önceki güne yazılır.', { hour });
  if (r.source === 'HOURS') return t('Çalışma saatlerinden: {hour}\'a kadar yapılan satış önceki güne yazılır.', { hour });
  return t('İş günü takvim günüdür (gece yarısında değişir).');
}

export const useSalesReportCatalog = (enabled = true) => useReportQuery<CatalogEntry[]>('sales-report-catalog', '/sales-reports', enabled);
export const useSalesReport = (slug: string | undefined, qs: string, enabled = true) =>
  useReportQuery<SalesReport>('sales-report', `/sales-reports/${slug}${qs ? `?${qs}` : ''}`, enabled && !!slug, true);
export const useSalesReportOptions = (qs: string, enabled = true) => useReportQuery<ReportOptions>('sales-report-options', `/sales-reports/options${qs ? `?${qs}` : ''}`, enabled);
export const useReportGroups = (archived: boolean, enabled = true) => useReportQuery<ReportGroupList>('sales-report-groups', `/sales-report-groups${archived ? '?archived=true' : ''}`, enabled);
export const useGroupProducts = (q: string, enabled = true) =>
  useReportQuery<GroupProduct[]>('sales-report-group-products', `/sales-report-groups/products${q ? `?q=${encodeURIComponent(q)}` : ''}`, enabled, true);
export const useDayRules = (enabled = true) => useReportQuery<DayRule[]>('sales-day-rules', '/sales-reports/day-rule', enabled);

// ---- POS-4b: fiyat değişikliği raporunda 7 günlük adet etkisi ----

/** "12 → 18 adet (+%50,0)"; partial ise " · sürüyor". */
export function qtyImpactText(row: ReportRow): string | null {
  const before = row.qtyBefore7;
  const after = row.qtyAfter7;
  if (typeof before !== 'number' || typeof after !== 'number') return null;
  const n = (v: number) => v.toLocaleString(currentLocale(), { maximumFractionDigits: 3 });
  const pct = row.qtyChangePercent;
  const pctText = typeof pct === 'number' ? ` (${signMark(pct >= 0 ? '+' : '−')}%${Math.abs(pct).toLocaleString(currentLocale(), { maximumFractionDigits: 1 })})` : '';
  return `${t('{once} → {sonra} adet', { once: n(before), sonra: n(after) })}${pctText}${row.partial ? t(' · sürüyor') : ''}`;
}

/**
 * Fiyat değişiklikleri raporuna "7 günlük adet etkisi" sütunu: sunucu
 * satırlara qtyBefore7/qtyAfter7/qtyChangePercent/partial ekler; sütun
 * tanımı gelmezse burada metin sütunu olarak eklenir.
 */
export function withQtyImpact(report: SalesReport): SalesReport {
  if (report.slug !== 'price-changes' || !report.rows.some((r) => typeof r.qtyBefore7 === 'number')) return report;
  if (report.columns.some((c) => ['qtyImpact7', 'qtyBefore7', 'qtyAfter7'].includes(c.key))) return report;
  return {
    ...report,
    columns: [...report.columns, { key: 'qtyImpact7', label: t('7 günlük adet etkisi'), kind: 'text' }],
    rows: report.rows.map((r) => ({ ...r, qtyImpact7: qtyImpactText(r) ?? '—' })),
    notes: [...(report.notes ?? []), t('7 günlük adet etkisi: değişiklikten önceki 7 gün ile sonraki 7 gün satılan adet. "Sürüyor": 7 gün henüz dolmadı.')],
  };
}
