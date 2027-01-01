/**
 * Stok modülü (49. aşama): yanıt tipleri, sorgular ve ekranların ortak
 * hesapları. Sunucu miktarı ürünün stok birimiyle, tutarı kuruşla verir;
 * son alış fiyatı stok birimi başına kuruştur (ondalıklı olabilir).
 */
import { keepPreviousData, useQuery } from '@tanstack/react-query';

import { fmtMoney } from './format';
import { useSession } from './session';
import { numberFormat, t as translate, tx } from '../i18n';
import { readQuantity } from './numberInput';

// ---------------------------------------------------------------------------
// Tipler
// ---------------------------------------------------------------------------

export type UnitFamily = 'WEIGHT' | 'VOLUME' | 'LENGTH' | 'PIECE';
export type ProductType = 'RAW' | 'SEMI' | 'FINISHED';
export type MovementType =
  | 'OPENING'
  | 'PURCHASE'
  | 'PURCHASE_REVERSAL'
  | 'WASTE'
  | 'WASTE_REVERSAL'
  | 'ADJUSTMENT'
  | 'RESET'
  | 'SALE'
  | 'SALE_REVERSAL'
  | 'COUNT_CORRECTION'
  | 'TRANSFER_OUT'
  | 'TRANSFER_IN'
  | 'TRANSFER_REVERSAL'
  | 'PRODUCTION_CONSUME'
  | 'PRODUCTION_OUTPUT'
  | 'PRODUCTION_REVERSAL';
export type RecordStatus = 'ACTIVE' | 'CANCELLED';

export interface UnitRef {
  id: string;
  name: string;
  abbreviation: string;
  family: UnitFamily;
  ratio: number;
}

export interface StockUnit extends UnitRef {
  familyLabel: string;
  example: string;
  builtin: boolean;
  productCount: number;
  archived: boolean;
}

export interface StockMeta {
  unitFamilies: { key: UnitFamily; label: string; base: string }[];
  productTypes: { key: ProductType; label: string }[];
  movementTypes: { key: MovementType; label: string; direction: 'IN' | 'OUT' | 'BOTH'; reserved: boolean }[];
  adjustReasons: { key: string; label: string }[];
  resetConfirmWord: string;
  productColumns: { key: string; header: string }[];
  openingColumns: { key: string; header: string }[];
}

export interface StockBranch {
  id: string;
  name: string;
  businessId: string;
  businessName: string;
  /** Şubenin saat dilimi ve iş günü kayması (dakika); eski sunucuda yoktur. */
  timezone?: string;
  dayShift?: number;
  canManage: boolean;
}

export interface Warehouse {
  id: string;
  name: string;
  branchId: string;
  businessId: string;
  branchName: string;
  isSales: boolean;
  archived: boolean;
  stockedProducts: number;
  canManage: boolean;
}

export interface WarehouseList {
  branches: StockBranch[];
  items: Warehouse[];
}

export interface NamedItem {
  id: string;
  name: string;
  /** Hazır nedenin ekran dilindeki adı; düzenlemede `name` kullanılır. */
  label?: string;
  sortOrder: number;
  archived: boolean;
  productCount?: number;
  wasteCount?: number;
  builtin?: boolean;
  /** Kademeli stok grubu: üst grup ve altındakilerle birlikte ürün sayısı. */
  parentId?: string | null;
  totalProductCount?: number;
}

export interface NamedList {
  canManage: boolean;
  /** En çok basamak; yoksa sunucu üst grubu bilmez. */
  maxDepth?: number;
  items: NamedItem[];
}

export interface Product {
  id: string;
  businessId: string;
  name: string;
  code: string;
  type: ProductType;
  typeLabel: string;
  category: { id: string; name: string };
  unit: UnitRef;
  displayUnit: UnitRef | null;
  criticalLevel: number | null;
  maxLevel: number | null;
  /** Parti ve son kullanma takibi. */
  trackLots?: boolean;
  /** Raf ömrü ve sınırlar; alan hiç gelmezse sunucu bilmez. */
  shelfLifeDays?: number | null;
  minShipDays?: number | null;
  expiryWarnDays?: number | null;
  priceDeviationPct?: number | null;
  /** Şubeler merkezden ya da depodan talep edebilir. */
  requestable?: boolean;
  /** Şubeye giden malın stok birimi başına fiyatı (kuruş, küsuratlı) ve indirimi; alan hiç gelmezse sunucu bilmez. */
  branchPrice?: number | null;
  branchDiscountBp?: number | null;
  listPrice: number | null;
  lastCost: number | null;
  lastCostAt: string | null;
  barcodes: string[];
  brand: string | null;
  notes: string | null;
  archived: boolean;
  createdAt: string;
  createdByName: string;
  updatedAt: string;
}

export interface ProductRow extends Product {
  quantity: number;
  stockValue: number | null;
  criticalBranchIds: string[];
  critical: boolean;
}

/** Kritik seviyesi girilen ve eksik ürün sayıları; yoksa sunucu eskidir. "Yalnız kritik" süzgecinden etkilenmez. */
export interface LevelCoverage {
  levelProductCount?: number;
  levelTrackedCount?: number;
  levelMissingCount?: number;
}

export interface ProductList {
  items: ProductRow[];
  truncated: boolean;
  categories: { id: string; name: string; parentId?: string | null }[];
  branches: { id: string; name: string }[];
  /** Toplu talep izninde en çok kart; yoksa sunucu bilmez. */
  bulkMax?: number;
  total: { count: number; criticalCount: number; stockValue: number; unpricedCount: number; archivedCount: number } & LevelCoverage;
  canManage: boolean;
}

export interface LookupProduct {
  id: string;
  name: string;
  code: string;
  barcodes: string[];
  brand: string | null;
  categoryName: string;
  unitId: string;
  displayUnitId: string | null;
  family: UnitFamily;
  lastCost: number | null;
  /** Parti ve son kullanma takibi açık mı. */
  trackLots?: boolean;
}

export interface ProductLookup {
  items: LookupProduct[];
  units: UnitRef[];
}

export interface ProductDetail {
  product: Product;
  levels: { warehouseId: string; warehouseName: string; isSales: boolean; branchId: string; branchName: string; quantity: number; stockValue: number | null; updatedAt: string | null }[];
  byBranch: { branchId: string; branchName: string; quantity: number; critical: boolean; stockValue: number | null }[];
  summary: {
    quantity: number;
    stockValue: number | null;
    critical: boolean;
    movementCount: number;
    lastMovementAt: string | null;
    entryCount: number;
    lastEntry: { entryId: string; entryDate: string; supplierName: string | null; invoiceNo: string | null; quantity: number; unit: string; unitPrice: number | null } | null;
    waste30: { count: number; quantity: number; cost: number };
  };
  canManage: boolean;
}

export interface LevelRow {
  productId: string;
  name: string;
  code: string;
  category: { id: string; name: string };
  unit: UnitRef;
  displayUnit: UnitRef | null;
  /** Alış birimi: son stok girişindeki birim (stok biriminden farklıysa). */
  purchaseUnit?: UnitRef | null;
  criticalLevel: number | null;
  maxLevel: number | null;
  lastCost: number | null;
  lastCostAt: string | null;
  archived: boolean;
  quantity: number;
  byWarehouse: { warehouseId: string; quantity: number }[];
  stockValue: number | null;
  hasLevel: boolean;
  criticalBranchIds: string[];
  critical: boolean;
  /** Yoksa sunucu eskidir. */
  levelTracked?: boolean;
  levelMissing?: boolean;
}

export type StockValueEffectKey = 'purchase' | 'sale' | 'waste' | 'count' | 'transfer' | 'production' | 'adjustment' | 'price' | 'costGap';

interface StockValueSide {
  quantity: number;
  cost: number | null;
  value: number;
}

export interface StockValueProduct {
  productId: string;
  productName: string;
  unit: UnitRef;
  displayUnit: UnitRef | null;
  before: StockValueSide;
  after: StockValueSide;
  diff: number;
  cause: StockValueEffectKey;
}

/** Stok değeri neden değişti: `from` gün sonundan `to` gününe; `firstDay` hareketlerin ilk günü. */
export interface StockValueWhy {
  days: number;
  from: string;
  firstDay: string;
  to: string;
  before: number;
  after: number;
  diff: number;
  effects: { key: StockValueEffectKey; effect: number; products: number }[];
  products: { items: StockValueProduct[]; rest: { count: number; diff: number } };
  unpriced: number;
}

export interface LevelStatus {
  businessId: string | null;
  businesses: { id: string; name: string }[];
  branches: { id: string; name: string; canAdjust: boolean }[];
  warehouses: { id: string; name: string; branchId: string; branchName: string; isSales: boolean }[];
  shownWarehouseIds: string[];
  categories: { id: string; name: string; parentId?: string | null }[];
  /** Üst grubun değeri altındakileri kapsar; satırlar birbirine eklenmez. */
  categoryTotals?: { id: string; name: string; parentId: string | null; depth: number; count: number; criticalCount: number; stockValue: number | null; unpricedCount: number }[];
  items: LevelRow[];
  truncated: boolean;
  total: { count: number; criticalCount: number; zeroCount: number; negativeCount: number; stockValue: number; unpricedCount: number } & LevelCoverage;
}

export interface Movement {
  id: string;
  createdAt: string;
  businessDate: string;
  type: MovementType;
  typeLabel: string;
  productId: string;
  productName: string;
  productCode: string;
  unit: string;
  warehouseId: string;
  warehouseName: string;
  branchId: string;
  branchName: string;
  quantity: number;
  balanceAfter: number;
  enteredQuantity: number;
  enteredUnit: string;
  unitCost: number | null;
  value: number | null;
  sourceType: string;
  sourceId: string | null;
  reasonCode: string | null;
  reasonLabel: string | null;
  note: string | null;
  createdByName: string;
}

export interface MovementList {
  from: string;
  to: string;
  page: number;
  pageSize: number;
  count: number;
  items: Movement[];
  byType: { type: MovementType; label: string; count: number; quantity: number | null }[];
  types: { type: MovementType; label: string; reserved: boolean }[];
}

export interface EntryLineRow {
  id: string;
  entryId: string;
  entryDate: string;
  status: RecordStatus;
  productId: string;
  productName: string;
  productCode: string;
  brand: string | null;
  quantity: number;
  unit: string;
  baseQuantity: number;
  baseUnit: string;
  unitPrice: number | null;
  lineTotal: number | null;
  baseCost: number | null;
  previousCost: number | null;
  warehouseId: string;
  warehouseName: string;
  branchId: string;
  branchName: string;
  supplierName: string | null;
  invoiceNo: string | null;
  note: string | null;
  createdByName: string;
  createdAt: string;
}

export interface EntryList {
  from: string;
  to: string;
  page: number;
  pageSize: number;
  count: number;
  items: EntryLineRow[];
  total: { lineCount: number; entryCount: number; unpricedCount?: number | null; amount: number | null };
  suppliers: string[];
  canCreate: boolean;
}

export interface EntryDetail {
  id: string;
  entryDate: string;
  status: RecordStatus;
  branchId: string;
  branchName: string;
  warehouseId: string;
  warehouseName: string;
  supplierName: string | null;
  invoiceNo: string | null;
  note: string | null;
  unpricedCount?: number | null;
  totalAmount: number | null;
  createdByName: string;
  createdAt: string;
  cancelledAt: string | null;
  cancelledByName: string | null;
  cancelReason: string | null;
  canCancel: boolean;
  lines: {
    id: string;
    productId: string;
    productName: string;
    productCode: string;
    brand: string | null;
    quantity: number;
    unit: string;
    baseQuantity: number;
    baseUnit: string;
    unitPrice: number | null;
    lineTotal: number | null;
    baseCost: number | null;
    previousCost: number | null;
  }[];
}

export interface Waste {
  id: string;
  wasteDate: string;
  status: RecordStatus;
  productId: string;
  productName: string;
  productCode: string;
  quantity: number;
  unit: string;
  baseQuantity: number;
  baseUnit: string;
  costAmount: number | null;
  reasonId: string;
  reasonName: string;
  note: string | null;
  warehouseId: string;
  warehouseName: string;
  branchId: string;
  branchName: string;
  hasPhoto: boolean;
  batchId: string | null;
  createdByName: string;
  createdAt: string;
  cancelledAt: string | null;
  cancelledByName: string | null;
  cancelReason: string | null;
  canCancel: boolean;
  /** POS-4b: satış ekranından (adisyondan) gelen zayi; iptali satış ekranındaki geri almayla olur. */
  source?: 'POS' | 'MANUAL';
  posTicketId?: string | null;
  posTicketNumber?: number | string | null;
}

export type WasteGroupBy = 'reason' | 'product' | 'day';

export interface WasteList {
  from: string;
  to: string;
  page: number;
  pageSize: number;
  count: number;
  items: Waste[];
  total: { count: number; cost: number | null; unpricedCount: number | null };
  groupBy: WasteGroupBy;
  groups: { key: string; label: string; count: number; quantity: number | null; unit: string | null; cost: number | null; unpricedCount?: number | null }[];
  reasons: { id: string; name: string; businessId: string; archived: boolean }[];
  canCreate: boolean;
  seesCost: boolean;
}

/** Kritik ürünün kaç gün yeteceği; gün bilinmiyorsa `state` nedenini söyler. */
export interface StockOutlook {
  state: 'DAYS' | 'OUT' | 'NO_USE' | 'SHORT_HISTORY' | 'SALES_NOT_DEDUCTED' | 'PRODUCTION' | 'TRANSFER';
  daysLeft: number | null;
  dailyUse: number | null;
  historyDays: number;
}

export interface StockOverview extends LevelCoverage {
  branches: { id: string; name: string; stockValue: number }[];
  productCount: number;
  warehouseCount: number;
  stockValue: number;
  unpricedCount: number;
  criticalCount: number;
  critical: { productId: string; name: string; code: string; branchId: string; branchName: string; quantity: number; criticalLevel: number; unit: string; /** Eski sunucuda yoktur; hesaplanamadıysa `null`. */ outlook?: StockOutlook | null }[];
  recentMovements: Movement[];
  wasteWeek: { from: string; to: string; count: number; cost: number; previousCount: number; previousCost: number; byReason: { reasonId: string; name: string; count: number; cost: number }[] };
  entryMonth: { from: string; to: string; count: number; total: number };
  can: { entry: boolean; waste: boolean; adjust: boolean; manage: boolean };
}

export interface ImportRow {
  row: number;
  action: 'CREATE' | 'UPDATE' | 'SKIP' | 'ERROR';
  name: string;
  code: string;
  messages: string[];
  quantity?: number | null;
  unit?: string;
}

export interface ImportResult {
  dryRun: boolean;
  summary: { total: number; create: number; update?: number; skip?: number; error: number; newCategories?: string[] };
  rows: ImportRow[];
}

// ---------------------------------------------------------------------------
// Hesaplar ve biçimler
// ---------------------------------------------------------------------------

const qtyFmt = { format: (n: number) => numberFormat({ maximumFractionDigits: 4 }).format(n) };
const costFmt = { format: (n: number) => numberFormat({ style: 'currency', currency: 'TRY', minimumFractionDigits: 2, maximumFractionDigits: 4 }).format(n) };

/** Miktar: "1.250,5". */
export const fmtQty = (n: number) => qtyFmt.format(n);

/** Stok birimi başına fiyat: kuruş ondalıklı olabildiği için dört haneye kadar gösterilir. */
export const fmtUnitCost = (kurus: number | null | undefined) => (kurus === null || kurus === undefined ? '–' : costFmt.format(kurus / 100));

/** Miktarı bir birimden diğerine çevirir (aynı aile). Sunucudaki hesapla aynıdır; yalnızca gösterim içindir. */
export function convertQty(quantity: number, from: { ratio: number }, to: { ratio: number }): number {
  return Math.round(((quantity * from.ratio) / to.ratio) * 10_000) / 10_000;
}

/** Miktarı gösterim birimiyle yazar: stok birimi g, gösterim kg ise "12,5 kg". */
export function showQty(quantity: number, unit: UnitRef, displayUnit?: UnitRef | null): string {
  const u = displayUnit && displayUnit.family === unit.family ? displayUnit : unit;
  return `${fmtQty(u === unit ? quantity : convertQty(quantity, unit, u))} ${u.abbreviation}`;
}

/** "12,5" ya da "1.250,75" → sayı. Boş, geçersiz, eksi ya da belirsiz ("1.500") ise null. */
export function parseQty(text: string): number | null {
  return readQuantity(text);
}

/** Sayıyı giriş kutusu metnine çevirir: 12.5 → "12,5". */
export const qtyInput = (n: number | null | undefined) => (n === null || n === undefined ? '' : String(n).replace('.', ','));

/** Sorgu metni; boş değerler atlanır. */
export function stockQs(params: object): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params) as [string, unknown][]) {
    if (v === undefined || v === null || v === '' || v === false) continue;
    p.set(k, String(v));
  }
  const s = p.toString();
  return s ? `?${s}` : '';
}

/** "YYYY-MM-DD" gününe gün ekler. */
export function shiftDay(day: string, n: number): string {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

export type RangePreset = 'last7' | 'today' | 'week' | 'month' | 'last30';
export const RANGE_PRESETS: { key: RangePreset; label: string }[] = [
  { key: 'today', label: tx('Bugün') },
  { key: 'week', label: tx('Bu hafta') },
  { key: 'month', label: tx('Bu ay') },
  { key: 'last30', label: tx('Son 30 gün') },
];

/** Aralıkların bugünü. Günü farklı saatte dönen şubeler birlikteyse en geride ve en ileride olan gün. */
export type RangeDay = string | { first: string; last: string };

/** Hazır tarih aralıkları (hafta pazartesi başlar). */
export function presetRange(preset: RangePreset, day: RangeDay): { from: string; to: string } {
  if (typeof day !== 'string') return { from: presetRange(preset, day.first).from, to: day.last };
  const today = day;
  if (preset === 'today') return { from: today, to: today };
  if (preset === 'month') return { from: `${today.slice(0, 7)}-01`, to: today };
  if (preset === 'last7') return { from: shiftDay(today, -6), to: today };
  if (preset === 'last30') return { from: shiftDay(today, -29), to: today };
  const [y, m, d] = today.split('-').map(Number);
  const dow = (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7;
  return { from: shiftDay(today, -dow), to: today };
}

/**
 * Barkod ya da stok kodu ile tam eşleşen ürün. Barkod okuyucu (klavye gibi
 * yazar ve Enter gönderir) ile ürün seçmenin tek kuralı budur.
 */
export function findByCode<T extends { code: string; barcodes: string[] }>(items: readonly T[], text: string): T | undefined {
  const t = text.trim();
  if (!t) return undefined;
  const upper = t.toLocaleUpperCase('tr');
  return items.find((p) => p.barcodes.includes(t)) ?? items.find((p) => p.code.toLocaleUpperCase('tr') === upper);
}

/** Ürün seçicide arama: ad, kod, marka ve barkod içinde geçenler. */
export function matchProduct(p: LookupProduct, text: string): boolean {
  const t = text.trim().toLocaleLowerCase('tr');
  if (!t) return true;
  return [p.name, p.code, p.brand ?? '', ...p.barcodes].some((v) => v.toLocaleLowerCase('tr').includes(t));
}

/** Giriş satırının maliyete etkisi: önceki son alış fiyatına göre yüzde değişim. */
export function costChangePct(previous: number | null, current: number | null): number | null {
  if (previous === null || current === null || previous <= 0) return null;
  return Math.round(((current - previous) / previous) * 1000) / 10;
}

/** Kritik seviyeye göre doluluk: 0 = boş, 1 = kritik seviyede, 1'den büyük = üstünde. */
export function criticalRatio(quantity: number, critical: number | null): number | null {
  return critical && critical > 0 ? quantity / critical : null;
}

/** İçe aktarma: dosyadaki başlıkları sütun anahtarlarına eşler (büyük küçük harf ve boşluk duyarsız). */
export function mapImportRows(table: (string | number | null)[][], columns: { key: string; header: string }[]): { rows: Record<string, string | number | null>[]; missing: string[]; unknown: string[] } {
  const norm = (v: unknown) => String(v ?? '').trim().toLocaleLowerCase('tr').replace(/\s+/g, ' ');
  const [head = [], ...body] = table;
  const index = new Map<string, number>();
  const unknown: string[] = [];
  head.forEach((h, i) => {
    const col = columns.find((c) => norm(c.header) === norm(h) || norm(c.key) === norm(h));
    if (col) index.set(col.key, i);
    else if (norm(h)) unknown.push(String(h));
  });
  const rows = body
    .filter((r) => r.some((c) => c !== null && String(c).trim() !== ''))
    .map((r) => Object.fromEntries([...index.entries()].map(([key, i]) => [key, r[i] ?? null])));
  return { rows, missing: columns.filter((c) => !index.has(c.key)).map((c) => c.header), unknown };
}

/** Başlık satırından sütun tahmini (sütun eşleme seçicisinin başlangıcı): alan anahtarı → sütun sırası. */
export function guessImportColumns(head: (string | number | null)[], columns: { key: string; header: string }[]): { index: Map<string, number>; unknown: string[] } {
  const norm = (v: unknown) => String(v ?? '').trim().toLocaleLowerCase('tr').replace(/\s+/g, ' ');
  const index = new Map<string, number>();
  const unknown: string[] = [];
  head.forEach((h, i) => {
    const col = columns.find((c) => !index.has(c.key) && [c.header, translate(c.header), c.key].some((v) => norm(v) === norm(h)));
    if (col) index.set(col.key, i);
    else if (norm(h)) unknown.push(String(h));
  });
  return { index, unknown };
}

/** İçe aktarma raporu (CSV): satır, sonuç ve açıklama. */
export function importReportCsv(rows: ImportRow[]): string {
  const label: Record<ImportRow['action'], string> = { CREATE: translate('Eklenecek'), UPDATE: translate('Güncellenecek'), SKIP: translate('Atlanacak'), ERROR: translate('Hata') };
  const esc = (v: string) => (/[";\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  return [translate('Satır;Stok kodu;Ürün adı;Sonuç;Açıklama'), ...rows.map((r) => [String(r.row), r.code, r.name, label[r.action], r.messages.join(' ')].map(esc).join(';'))].join('\r\n');
}

export const IMPORT_ACTION_LABEL: Record<ImportRow['action'], string> = { CREATE: tx('Eklenecek'), UPDATE: tx('Güncellenecek'), SKIP: tx('Atlanacak'), ERROR: tx('Hata') };

// ---------------------------------------------------------------------------
// İzin grupları ve adresler
// ---------------------------------------------------------------------------

export const STOCK_ALL = ['STOCK_VIEW', 'STOCK_MANAGE', 'STOCK_ENTRY', 'STOCK_WASTE', 'STOCK_ADJUST', 'STOCK_COUNT', 'STOCK_TRANSFER', 'STOCK_REQUEST'] as const;
export const STOCK_ENTRY_READERS = ['STOCK_VIEW', 'STOCK_ENTRY'] as const;
export const STOCK_WASTE_READERS = ['STOCK_VIEW', 'STOCK_WASTE'] as const;

export const STOCK_PATHS = {
  overview: '/panel/stok/genel',
  products: '/panel/stok/urunler',
  entries: '/panel/stok/giris',
  levels: '/panel/stok/durum',
  movements: '/panel/stok/hareketler',
  wastes: '/panel/stok/zayi',
  settings: '/panel/stok/tanimlar',
  lots: '/panel/stok/partiler',
  reports: '/panel/stok/raporlar',
} as const;

export const productPath = (id: string, tab?: string) => `${STOCK_PATHS.products}/${id}${tab ? `?sekme=${tab}` : ''}`;

// ---------------------------------------------------------------------------
// Sorgular
// ---------------------------------------------------------------------------

/** Bir kayıt değişince yenilenecek listeler: stok kayıtları birbirini etkiler. */
export const STOCK_INVALIDATE = [
  'stock-overview',
  'stock-products',
  'stock-product',
  'stock-lookup',
  'stock-levels',
  'stock-movements',
  'stock-entries',
  'stock-entries-usual',
  'stock-entry',
  'stock-wastes',
  'stock-waste-limits',
  'stock-warehouses',
  'stock-units',
  'stock-categories',
  'stock-waste-reasons',
  'stock-lots',
  'stock-lot',
  'stock-recalls',
  'stock-recall',
  'notifications',
  'notifications-count',
];

/**
 * `keep`: süzgeç değişirken önceki liste ekranda kalır (tablo yanıp sönmez);
 * tek kayıt sorgularında kullanılmaz, yoksa başka kaydın verisi görünürdü.
 */
function useStockQuery<T>(name: string, path: string, enabled = true, keep = false) {
  const { api, accountId } = useSession();
  return useQuery({
    queryKey: [name, accountId, path],
    queryFn: () => api.get<T>(path),
    enabled: !!accountId && enabled,
    placeholderData: keep ? keepPreviousData : undefined,
  });
}

export const useStockMeta = () => useStockQuery<StockMeta>('stock-meta', '/stock/meta');
export const useStockOverview = (f: { branchId?: string }) => useStockQuery<StockOverview>('stock-overview', `/stock/overview${stockQs(f)}`, true, true);
export const useWarehouses = (f: { includeArchived?: boolean } = {}, enabled = true) => useStockQuery<WarehouseList>('stock-warehouses', `/stock/warehouses${stockQs(f)}`, enabled);
export const useUnits = (includeArchived = false) => useStockQuery<{ canManage: boolean; items: StockUnit[] }>('stock-units', `/stock/units${stockQs({ includeArchived })}`);
export const useCategories = (businessId: string | undefined, includeArchived = false) =>
  useStockQuery<NamedList>('stock-categories', `/stock/categories${stockQs({ businessId, includeArchived })}`, !!businessId);
export const useWasteReasons = (businessId: string | undefined, includeArchived = false) =>
  useStockQuery<NamedList>('stock-waste-reasons', `/stock/waste-reasons${stockQs({ businessId, includeArchived })}`, !!businessId);
export const useProducts = (f: { businessId?: string; branchId?: string; categoryId?: string; type?: string; q?: string; archived?: boolean; critical?: boolean }) =>
  useStockQuery<ProductList>('stock-products', `/stock/products${stockQs(f)}`, !!f.businessId, true);
export const useProductLookup = (businessId: string | undefined, enabled = true) =>
  useStockQuery<ProductLookup>('stock-lookup', `/stock/products/lookup${stockQs({ businessId })}`, enabled && !!businessId);
export const useProduct = (id: string | undefined) => useStockQuery<ProductDetail>('stock-product', `/stock/products/${id}`, !!id);
export const useLevels = (f: { businessId?: string; branchId?: string; warehouseId?: string; categoryId?: string; q?: string; critical?: boolean; hideZero?: boolean }) =>
  useStockQuery<LevelStatus>('stock-levels', `/stock/levels${stockQs(f)}`, true, true);
export const useStockValueWhy = (f: { businessId?: string; branchId?: string; warehouseId?: string; categoryId?: string; q?: string; critical?: boolean; days: string }) =>
  useStockQuery<StockValueWhy>('stock-value-why', `/stock/levels/value-why${stockQs(f)}`, !!f.businessId, true);
export const useMovements = (f: { branchId?: string; warehouseId?: string; productId?: string; types?: string; writtenFrom?: string; writtenTo?: string; q?: string; from?: string; to?: string; page?: number }, enabled = true) =>
  useStockQuery<MovementList>('stock-movements', `/stock/movements${stockQs(f)}`, enabled, true);
export const useEntries = (f: { branchId?: string; warehouseId?: string; productId?: string; supplier?: string; q?: string; status?: string; from?: string; to?: string; page?: number }, enabled = true) =>
  useStockQuery<EntryList>('stock-entries', `/stock/entries${stockQs(f)}`, enabled, true);
/** Yeni girişte alışılmış mal: tedarikçiden genelde alınanlar ve ürünün olağan giriş aralığı (stok birimi). */
export interface EntryUsual {
  warehouseId: string;
  suppliers: { name: string; deliveries: number; lastDay: string; items: { productId: string; seen: number; unitId: string; quantity: number; lastDay: string }[] }[];
  ranges: { productId: string; low: number; high: number; count: number }[];
}
export const useEntryUsual = (warehouseId: string | undefined) => useStockQuery<EntryUsual>('stock-entries-usual', `/stock/entries/usual${stockQs({ warehouseId })}`, !!warehouseId);
export const useEntry = (id: string | null) => useStockQuery<EntryDetail>('stock-entry', `/stock/entries/${id}`, !!id);
export const useWastes = (f: { branchId?: string; warehouseId?: string; productId?: string; reasonId?: string; q?: string; status?: string; groupBy?: string; from?: string; to?: string; page?: number }) =>
  useStockQuery<WasteList>('stock-wastes', `/stock/wastes${stockQs(f)}`, true, true);

export interface WasteWhySide {
  quantity: number;
  cost: number;
  count: number;
}
export interface WasteWhyGroup {
  key: string;
  label: string;
  before: WasteWhySide;
  after: WasteWhySide;
  diff: number;
}
export interface WasteWhyProduct extends WasteWhyGroup {
  unit: UnitRef;
  displayUnit: UnitRef | null;
}
interface WasteWhyTop<T> {
  items: T[];
  rest: { count: number; diff: number };
}
export interface WasteWhy {
  from: string;
  to: string;
  previous: { from: string; to: string };
  before: { cost: number; count: number };
  after: { cost: number; count: number };
  diff: number;
  quantityEffect: number;
  priceEffect: number;
  unpriced: { before: number; after: number };
  products: WasteWhyTop<WasteWhyProduct>;
  reasons: WasteWhyTop<WasteWhyGroup>;
  branches: WasteWhyTop<WasteWhyGroup>;
  bigDay: { day: string; cost: number } | null;
}
export type WasteWhyFilter = { branchId?: string; warehouseId?: string; reasonId?: string; q?: string; from?: string; to?: string };
export const useWasteWhy = (f: WasteWhyFilter) => useStockQuery<WasteWhy>('stock-wastes', `/stock/wastes/why${stockQs({ ...f })}`);

// Gizli, eksik fiyatlı ve gerçekten sıfır olan tutarlar birbirinden farklıdır.
export function pricedTotal(value: number | null | undefined, missing?: number | null): string {
  if (value == null) return '–';
  return missing ? translate('{unpricedCount} satırın alış fiyatı yok', { unpricedCount: missing }) : fmtMoney(value);
}
