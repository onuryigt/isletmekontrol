/**
 * Derin satış raporları (38. aşama): sunucu her raporu aynı biçimde döndürür
 * (sütunlar, satırlar, toplam, kartlar, grafik); burada o biçimin türleri,
 * hücre yazımı, süzgeçlerin adres çubuğundaki karşılığı ve sorgular durur.
 */
import { useQuery } from '@tanstack/react-query';

import { fmtMoney } from './format';
import { useSession } from './session';

/** Hesaba bağlı sorgu; süzgeç değişirken eski satırlar yerinde kalır (liste boşalıp dolmaz). */
function useReportQuery<T>(name: string, path: string, enabled = true, keep = false) {
  const { api, accountId } = useSession();
  return useQuery<T>({
    queryKey: [name, accountId, path],
    queryFn: () => api.get<T>(path),
    enabled: !!accountId && enabled,
    placeholderData: keep ? (prev, prevQuery) => (prevQuery?.queryKey[1] === accountId ? prev : undefined) : undefined,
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

export interface SalesReport {
  slug: string;
  title: string;
  description: string;
  paged: boolean;
  limit: number;
  offset: number;
  branchCount: number;
  generatedAt: string;
  columns: ReportCol[];
  rows: ReportRow[];
  totals?: ReportRow | null;
  cards?: ReportCard[];
  sections?: ReportSection[];
  chart?: ReportChart;
  notes?: string[];
  count?: number;
  range?: { fromDay: string; toDay: string };
  /** u-rapor-satis: ortalama hesabının tabanı (başlıkta gösterilir). */
  basis?: string;
  /** Kapatma turu (37): ortalamadan hariç tutulan ödeme türleri ve fişler (ayar açıksa). */
  averageExcluded?: string[];
}

export interface CatalogEntry {
  slug: string;
  title: string;
  group: string;
  description: string;
  filters: string[];
  paged?: boolean;
  hidden?: boolean;
}

export interface ReportOptions {
  today?: string;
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

const numFmt = new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 3 });
const pctFmt = new Intl.NumberFormat('tr-TR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

export function fmtMinutes(minutes: number): string {
  const m = Math.round(minutes);
  if (m < 60) return `${m} dk`;
  const h = Math.floor(m / 60);
  return m % 60 ? `${h} sa ${m % 60} dk` : `${h} sa`;
}

/** Hücrenin ekranda görünen metni. Boş değer uzun çizgi yerine kısa tireyle gösterilir. */
export function cellText(kind: ColKind, value: unknown, rowKind?: ColKind): string {
  if (value === null || value === undefined || value === '') return '–';
  const k = kind === 'rowkind' ? (rowKind ?? 'number') : kind;
  if (k === 'bool') return value ? 'Evet' : 'Hayır';
  if (typeof value !== 'number') return String(value);
  if (k === 'money') return fmtMoney(value);
  if (k === 'percent') return `%${pctFmt.format(value)}`;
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

/** Sunucuya giden süzgeç adları; adres çubuğunda da aynı adlarla durur. */
export const FILTER_PARAMS = [
  'from', 'to', 'from2', 'to2', 'day', 'day2', 'days', 'until', 'branchId', 'staff', 'category', 'product', 'products', 'groupId', 'device', 'channel', 'orderType', 'table', 'method', 'payState',
  'state', 'line', 'groupBy', 'bucket', 'dim', 'measure', 'minQty', 'q', 'limit', 'offset',
  // d1c: seçenek raporlarında seçim grubu çoklu süzgeci.
  'optionGroups', 'optionArchive',
  // t-rapor2: çoklu personel ve cihaz süzgeci, seçim gruplarında dönem kullanımı.
  'staffs', 'devices', 'usage',
  'treated', 'discounted', 'deleted', 'waste', 'unposted', 'approved', 'unknownKitchen', 'excludeStaff', 'includeBundle', 'archived', 'segment', 'platform', 'categories', 'methods', 'integrations', 'discountGroup', 'discountLabel', 'weekly',
  // rapor3: olağandışı ikram eşiği.
  'factor', 'minTreat',
] as const;

export function reportQs(params: URLSearchParams | Record<string, string | undefined>): string {
  const out = new URLSearchParams();
  for (const key of FILTER_PARAMS) {
    const v = params instanceof URLSearchParams ? params.get(key) : params[key];
    if (v) out.set(key, v);
  }
  return out.toString();
}

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const shift = (d: Date, days: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + days);

/** Hazır tarih aralıkları. */
export function datePresets(now = new Date()): { key: string; label: string; from: string; to: string }[] {
  const today = iso(now);
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  return [
    { key: 'today', label: 'Bugün', from: today, to: today },
    { key: 'yesterday', label: 'Dün', from: iso(shift(now, -1)), to: iso(shift(now, -1)) },
    { key: '7', label: 'Son 7 gün', from: iso(shift(now, -6)), to: today },
    { key: '30', label: 'Son 30 gün', from: iso(shift(now, -29)), to: today },
    { key: 'month', label: 'Bu ay', from: iso(monthStart), to: today },
    { key: 'prevMonth', label: 'Geçen ay', from: iso(new Date(now.getFullYear(), now.getMonth() - 1, 1)), to: iso(shift(monthStart, -1)) },
    ...[2, 3, 6, 12, 24].map(months => {
      const start = new Date(now.getFullYear(), now.getMonth() - months, 1);
      const end = new Date(start.getFullYear(), start.getMonth() + 1, 0).getDate();
      start.setDate(Math.min(now.getDate(), end));
      return { key: `m${months}`, label: months < 12 ? `Son ${months} ay` : `Son ${months / 12} yıl`, from: iso(shift(start, 1)), to: today };
    }),
    { key: 'year', label: 'Bu yıl', from: iso(new Date(now.getFullYear(), 0, 1)), to: today },
  ];
}

type Opt = { value: string; label: string };

/** POS-2 seçim grubu raporlarının tür süzgeci. */
const OPTION_KINDS: Opt[] = [
  { value: 'all', label: 'Tümü' },
  { value: 'required', label: 'Zorunlu' },
  { value: 'optional', label: 'İsteğe bağlı' },
  { value: 'portion', label: 'Porsiyon' },
];

/** Raporun "göre" seçenekleri. */
export const GROUP_BY: Record<string, Opt[]> = {
  register: [
    { value: 'payment', label: 'Ödeme tipine göre' },
    { value: 'channel', label: 'Kanala göre' },
    { value: 'orderType', label: 'Satış türüne göre' },
    { value: 'device', label: 'Cihaza göre' },
    { value: 'staff', label: 'Kasiyere / garsona göre' },
    { value: 'bank', label: 'Bankaya göre' },
    { value: 'origin', label: 'Ödeme kaynağına göre' },
    { value: 'section', label: 'Bölüme göre' },
  ],
  'sell-counts': [
    { value: 'product', label: 'Ürüne göre' },
    { value: 'category', label: 'Kategoriye göre' },
    { value: 'group', label: 'Rapor grubuna göre' },
    { value: 'accounting', label: 'Muhasebe koduna göre' },
  ],
  'category-compare': [
    { value: 'category', label: 'Kategoriye göre' },
    { value: 'product', label: 'Ürüne göre' },
  ],
  removed: [
    { value: 'list', label: 'Tek tek' },
    { value: 'person', label: 'Silene göre' },
    { value: 'product', label: 'Ürüne göre' },
    { value: 'reason', label: 'Sebebe göre' },
    { value: 'matrix', label: 'Personel × gün' },
  ],
  discounts: [
    { value: 'name', label: 'İndirim adına göre' },
    { value: 'reason', label: 'Sebebe göre' },
    { value: 'staff', label: 'Garsona göre' },
  ],
  treats: [
    { value: 'product', label: 'Ürüne göre' },
    { value: 'staff', label: 'Garsona göre' },
    { value: 'day', label: 'Güne göre' },
  ],
  'staff-matrix': [
    { value: 'category', label: 'Kategoriler' },
    { value: 'product', label: 'Ürünler' },
  ],
  // rapor3: personel-saat başı satış.
  'staff-hours': [
    { value: 'staff', label: 'Personele göre' },
    { value: 'branch', label: 'Şubeye göre' },
  ],
  'days-side': [
    { value: 'total', label: 'Yalnızca toplamlar' },
    { value: 'category', label: 'Kategori satırları' },
    { value: 'product', label: 'Ürün satırları' },
  ],
  // POS-2: seçim grubu raporlarında grup türü sekmesi.
  'option-sales': OPTION_KINDS,
  'product-options': OPTION_KINDS,
  'option-groups': OPTION_KINDS,
};

/** Satış türü süzgeci (kasa gönderdiyse). */
export const ORDER_TYPES: Opt[] = [
  { value: 'DINE_IN', label: 'Masada' },
  { value: 'TAKEAWAY', label: 'Gel-al' },
  { value: 'DELIVERY', label: 'Paket servis' },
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
  { slug: 'tables', label: 'Masalar' },
  { slug: 'table-history', label: 'Masa geçmişi' },
  { slug: 'tables-none', label: 'Masasız' },
  { slug: 'takeaway', label: 'Gel-al (Take Away)' },
] as const;

/** "Günler yan yana" için hazır gün kümeleri: son 4 haftanın bugünkü günü, son 7 gün. */
export function dayPresets(now = new Date()): { key: string; label: string; days: string }[] {
  return [
    { key: 'sameDay4', label: 'Son 4 aynı gün', days: [21, 14, 7, 0].map((n) => iso(shift(now, -n))).join(',') },
    { key: 'last7', label: 'Son 7 gün', days: '' },
  ];
}

export const BUCKETS: Record<string, Opt[]> = {
  matrix: [
    { value: 'day', label: 'Gün' },
    { value: 'hour', label: 'Saat' },
    { value: 'weekday', label: 'Haftanın günü' },
    { value: 'week', label: 'Hafta' },
    { value: 'month', label: 'Ay' },
    { value: 'year', label: 'Yıl' },
  ],
  covers: [
    { value: 'day', label: 'Günlük' },
    { value: 'week', label: 'Haftalık' },
    { value: 'month', label: 'Aylık' },
    { value: 'year', label: 'Yıllık' },
  ],
};

export const DIMS: Opt[] = [
  { value: 'total', label: 'Toplam' },
  { value: 'product', label: 'Ürün' },
  { value: 'category', label: 'Kategori' },
  { value: 'staff', label: 'Garson' },
  { value: 'payment', label: 'Ödeme tipi' },
  { value: 'channel', label: 'Kanal' },
  { value: 'branch', label: 'Şube' },
];

export const MEASURES: Opt[] = [
  { value: 'revenue', label: 'Tutar' },
  { value: 'quantity', label: 'Adet' },
  { value: 'receipts', label: 'Fiş sayısı' },
];

export const STATES: Opt[] = [
  { value: 'done', label: 'Tamamlanan' },
  { value: 'all', label: 'Hepsi' },
  { value: 'cancelled', label: 'İptal' },
  { value: 'open', label: 'Açık adisyon' },
];

export const PAY_STATES: Opt[] = [
  { value: 'ok', label: 'Geçerli' },
  { value: 'failed', label: 'Başarısız' },
  { value: 'pending', label: 'Bekleyen' },
  { value: 'removed', label: 'Silinen' },
];

export const LINES: Record<string, Opt[]> = {
  items: [
    { value: 'treat', label: 'İkramlar' },
    { value: 'discounted', label: 'İndirimli kalemler' },
    { value: 'bundle', label: 'Menü içindekiler' },
  ],
  removed: [
    { value: 'waste', label: 'Atık' },
    { value: 'plain', label: 'Atık olmayan' },
  ],
};

/** İş günü kuralının kısa açıklaması. */
export function dayRuleText(r: Pick<DayRule, 'effectiveHour' | 'source'>): string {
  const hour = `${String(r.effectiveHour).padStart(2, '0')}:00`;
  if (r.source === 'BRANCH') return `Gece ${hour}'a kadar yapılan satış önceki güne yazılır.`;
  if (r.source === 'HOURS') return `Çalışma saatlerinden: ${hour}'a kadar yapılan satış önceki güne yazılır.`;
  return 'İş günü takvim günüdür (gece yarısında değişir).';
}

export const useSalesReportCatalog = (enabled = true) => useReportQuery<CatalogEntry[]>('sales-report-catalog', '/sales-reports', enabled);
export const useSalesReport = (slug: string | undefined, qs: string, enabled = true) =>
  useReportQuery<SalesReport>('sales-report', `/sales-reports/${slug}${qs ? `?${qs}` : ''}`, enabled && !!slug, true);
export const useSalesReportOptions = (qs: string, enabled = true) => useReportQuery<ReportOptions>('sales-report-options', `/sales-reports/options${qs ? `?${qs}` : ''}`, enabled, true);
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
  const n = (v: number) => v.toLocaleString('tr-TR', { maximumFractionDigits: 3 });
  const pct = row.qtyChangePercent;
  const pctText = typeof pct === 'number' ? ` (${pct >= 0 ? '+' : '−'}%${Math.abs(pct).toLocaleString('tr-TR', { maximumFractionDigits: 1 })})` : '';
  return `${n(before)} → ${n(after)} adet${pctText}${row.partial ? ' · sürüyor' : ''}`;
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
    columns: [...report.columns, { key: 'qtyImpact7', label: '7 günlük adet etkisi', kind: 'text' }],
    rows: report.rows.map((r) => ({ ...r, qtyImpact7: qtyImpactText(r) ?? '—' })),
    notes: [...(report.notes ?? []), '7 günlük adet etkisi: değişiklikten önceki 7 gün ile sonraki 7 gün satılan adet. "Sürüyor": 7 gün henüz dolmadı.'],
  };
}
