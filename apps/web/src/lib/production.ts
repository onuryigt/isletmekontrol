/**
 * Üretim (merkez mutfak): reçete kategorileri ve sürümleri, üretim hatları,
 * iş emirleri ve üretim planı için yanıt tipleri, adresler ve sorgular.
 * Tutarlar kuruştur (maliyet görme yetkisi yoksa null gelir); miktarlar
 * ürünün stok birimiyledir.
 */
import { keepPreviousData, useQuery } from '@tanstack/react-query';

import type { PermissionKey } from './permissions';
import { useSession } from './session';
import { STOCK_INVALIDATE, stockQs } from './stock';
import type { ExtraCosts } from './stock2';
import { t, tx, signMark } from '../i18n';

// ---------------------------------------------------------------------------
// Adres ve izinler
// ---------------------------------------------------------------------------

export const PRODUCTION_PATH = '/panel/stok/uretim';
export const PRODUCTION_READERS = ['STOCK_VIEW', 'PRODUCTION_MANAGE', 'PRODUCTION_APPROVE'] as const satisfies readonly PermissionKey[];

export const PRODUCTION_TABS = [
  { key: 'is-emirleri', label: tx('İş emirleri') },
  { key: 'plan', label: tx('Üretim planı') },
  { key: 'parcalama', label: tx('Parçalama') },
  { key: 'receteler', label: tx('Reçeteler') },
  { key: 'onay', label: tx('Onay bekleyenler') },
  { key: 'hatlar', label: tx('Hatlar') },
  { key: 'kategoriler', label: tx('Kategoriler') },
] as const;
export type ProductionTab = (typeof PRODUCTION_TABS)[number]['key'];

// ---------------------------------------------------------------------------
// Durumlar
// ---------------------------------------------------------------------------

export type WorkOrderStatus = 'PLANNED' | 'IN_PROGRESS' | 'PAUSED' | 'COMPLETED' | 'CANCELLED' | 'REVERSED';
export type WorkOrderFilter = WorkOrderStatus | 'OPEN' | 'ALL';
export type WorkOrderAction = 'start' | 'record' | 'stop' | 'complete' | 'reverse' | 'cancel';
export type VersionStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'SUPERSEDED';
export type PlanStatus = 'DRAFT' | 'LOCKED';

export const WORK_ORDER_STATUS_LABEL: Record<WorkOrderStatus, string> = {
  PLANNED: tx('Planlandı'),
  IN_PROGRESS: tx('Üretimde'),
  PAUSED: tx('Durduruldu'),
  COMPLETED: tx('Tamamlandı'),
  CANCELLED: tx('İptal edildi'),
  REVERSED: tx('Geri alındı'),
};

export const WORK_ORDER_FILTERS: { key: WorkOrderFilter; label: string }[] = [
  { key: 'OPEN', label: tx('Açık') },
  { key: 'PLANNED', label: tx('Planlandı') },
  { key: 'IN_PROGRESS', label: tx('Üretimde') },
  { key: 'PAUSED', label: tx('Durduruldu') },
  { key: 'COMPLETED', label: tx('Tamamlandı') },
  { key: 'CANCELLED', label: tx('İptal edildi') },
  { key: 'REVERSED', label: tx('Geri alındı') },
  { key: 'ALL', label: tx('Tümü') },
];

export const STATUS_TONE: Record<WorkOrderStatus, 'default' | 'info' | 'warning' | 'success' | 'error'> = {
  PLANNED: 'info',
  IN_PROGRESS: 'warning',
  PAUSED: 'default',
  COMPLETED: 'success',
  CANCELLED: 'default',
  REVERSED: 'error',
};

/** Düğme sırası: önce ilerleten, sonra geri alan işlemler. */
export const ACTION_ORDER: WorkOrderAction[] = ['start', 'record', 'complete', 'stop', 'cancel', 'reverse'];

export const EVENT_LABEL: Record<string, string> = {
  START: tx('Başlatıldı'),
  STOP: tx('Durduruldu'),
  RECORD: tx('Üretim kaydedildi'),
  COMPLETE: tx('Tamamlandı'),
  CANCEL: tx('İptal edildi'),
  REVERSE: tx('Geri alındı'),
  STEP_START: tx('Adım başladı'),
  STEP_DONE: tx('Adım bitti'),
  STEP_SKIP: tx('Adım atlandı'),
};

// --- Operasyon rotası (son tur) ---

export type StepStatus = 'PENDING' | 'IN_PROGRESS' | 'DONE' | 'SKIPPED';
export type StepAction = 'start' | 'done' | 'skip';
export const STEP_TONE: Record<StepStatus, 'default' | 'info' | 'success' | 'warning'> = { PENDING: 'default', IN_PROGRESS: 'info', DONE: 'success', SKIPPED: 'warning' };
export const STEP_ACTION_LABEL: Record<StepAction, string> = { start: tx('Başlat'), done: tx('Bitir'), skip: tx('Atla') };

export interface RecipeStep {
  stepNo: number;
  name: string;
  lineId: string | null;
  lineName: string | null;
  minutes: number;
  setupMinutes: number;
  note: string | null;
}

export interface StepChange {
  kind: 'added' | 'removed' | 'changed';
  name: string;
  details: string[];
}

export const STEP_CHANGE: Record<StepChange['kind'], { label: string; tone: 'success' | 'error' | 'warning' }> = {
  added: { label: tx('Eklendi'), tone: 'success' },
  removed: { label: tx('Silindi'), tone: 'error' },
  changed: { label: tx('Değişti'), tone: 'warning' },
};

/** Süre farkı: "+15 dk" (gecikme) ya da "−10 dk" (erken); 0 ise "planda". */
export function fmtDiff(min: number | null | undefined): string {
  if (min === null || min === undefined) return '–';
  if (min === 0) return 'planda';
  return `${signMark(min > 0 ? '+' : '−')}${fmtMinutes(Math.abs(min))}`;
}

export interface FromMenuOptions {
  canCreate: boolean;
  canLink: boolean;
  menus: { id: string; name: string; category: string | null; lines: { productId: string; productName: string; quantity: number; unit: string }[] }[];
  cards: { id: string; name: string; unit: string }[];
}

export interface WorkOrderStep {
  id: string;
  stepNo: number;
  name: string;
  line: { id: string; name: string } | null;
  plannedMinutes: number;
  actualMinutes: number | null;
  /** Adım sürerken iş emrinin durduğu süre. */
  pausedMinutes: number | null;
  /** Gerçek − planlanan; artı gecikme. */
  diffMinutes: number | null;
  /** Süren adım: süreler o ana kadar. */
  live: boolean;
  status: StepStatus;
  statusLabel: string;
  startedAt: string | null;
  finishedAt: string | null;
  byName: string | null;
  note: string | null;
  actions: StepAction[];
}

export const PLAN_STATUS_LABEL: Record<PlanStatus, string> = { DRAFT: tx('Taslak'), LOCKED: tx('Kilitli') };

// ---------------------------------------------------------------------------
// Tipler
// ---------------------------------------------------------------------------

export interface ProductionCategory {
  id: string;
  name: string;
  sortOrder: number;
  archived: boolean;
  recipeCount: number;
}

export interface CategoryList {
  items: ProductionCategory[];
  canManage: boolean;
}

export interface ProductionRecipe {
  id: string;
  name: string;
  productId: string | null;
  productName: string;
  unit: string;
  yieldQuantity: number;
  batchMinutes: number | null;
  stepCount: number;
  routeMinutes: number | null;
  category: { id: string; name: string } | null;
  lineCount: number;
  unitCost: number | null;
  costIncomplete: boolean;
  versioned: boolean;
  versionNo: number | null;
  pendingVersionNo: number | null;
  pendingByMe: boolean;
  archived: boolean;
}

export interface RecipeList {
  canManage: boolean;
  canApprove: boolean;
  items: ProductionRecipe[];
}

export interface Requirement {
  quantity: number;
  batches: number;
  items: { productId: string; productName: string; unit: string; required: number; available: number; /** Karantinada; `available` içinde değildir. */ blocked?: number; /** Engelli partisi yüzünden kimse kaydedemez. */ lotBlocked?: boolean; shortage: number }[];
  short: boolean;
  totalCost: number | null;
  unitCost: number | null;
  /** Toplamın işçilik, paketleme ve diğer kalemlerden gelen kısmı. */
  extraCost?: number | null;
  costIncomplete: boolean;
  /** Yalnız malzeme yetmeyince; eski sunucuda hiç gelmez. */
  shortage?: Shortage | null;
}

/** Eldekiyle ne kadar üretilir, eksik nereden gelir (docs/sozlesme/uretimde-eksik-malzeme.md). */
export interface Shortage {
  canMake: number;
  /** En az yeten malzeme. */
  limitedBy: string | null;
  /** Kişi başka depoyu ve siparişi görebiliyor mu. */
  searched: boolean;
  sources: {
    productId: string;
    unitId: string;
    warehouse: { id: string; name: string; branchId: string; branchName: string; quantity: number } | null;
    transfer: { quantity: number; plannedDate: string | null } | null;
    order: { id: string; no: string; supplierName: string; quantity: number; expectedDate: string | null } | null;
    recipeId: string | null;
  }[];
}

export interface VersionLine {
  /** Fire yüzdesi. */
  wastePercent?: number;
  /** Fire miktarı, satırın birimiyle. Eski sunucuda gelmez. */
  wasteQuantity?: number;
  productId: string;
  productName: string;
  quantity: number;
  unitId: string;
  unit: string;
  baseQuantity: number;
}

export interface RecipeVersion {
  id: string;
  versionNo: number;
  status: VersionStatus;
  statusLabel: string;
  yieldQuantity: number;
  batchMinutes: number | null;
  lines: VersionLine[];
  /** null: sürüm ek kalemleri değiştirmiyor ya da kişi maliyeti göremiyor. */
  extraCosts?: ExtraCosts | null;
  /** null: sürüm adımları değiştirmiyor. */
  steps: RecipeStep[] | null;
  stepChanges: StepChange[] | null;
  changeNote: string;
  submittedByName: string | null;
  submittedAt: string;
  decidedByName: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
  submittedByMe: boolean;
  canDecide: boolean;
  /** Bekleyen sürümde birim maliyet önizlemesi (kuruş, yarı mamul birimi başına). */
  cost?: VersionCost | null;
}

export interface VersionCost {
  current: number | null;
  proposed: number | null;
  diff: number | null;
  pct: number | null;
  incomplete: boolean;
  /** Maliyet belirgin artıyor: onayda karar notu zorunlu. */
  noteRequired: boolean;
  menus: string[];
  menuCount: number;
}

export interface VersionList {
  /** Ek kalemler yalnız maliyeti görebilene gelir. */
  recipe: { id: string; name: string; yieldQuantity: number; batchMinutes: number | null; lines: VersionLine[]; steps: RecipeStep[] } & Partial<ExtraCosts>;
  canPropose: boolean;
  canApprove: boolean;
  items: RecipeVersion[];
}

export interface PendingVersion {
  id: string;
  recipeId: string;
  recipeName: string;
  versionNo: number;
  changeNote: string;
  submittedByName: string | null;
  submittedAt: string;
  canDecide: boolean;
  /** Onayda karar notu gerekir (birim maliyet eşiği aşıyor). Eski sunucuda gelmeyebilir. */
  noteRequired?: boolean;
  /** Birim maliyet değişimi (%); hesaplanamazsa null. */
  costPct?: number | null;
}

export interface ProductionLine {
  id: string;
  name: string;
  businessId: string;
  branch: { id: string; name: string };
  warehouse: { id: string; name: string };
  dailyMinutes: number;
  note: string | null;
  archived: boolean;
  canManage: boolean;
}

export interface WorkOrder {
  id: string;
  no: number;
  status: WorkOrderStatus;
  statusLabel: string;
  recipe: { id: string; name: string };
  recipeVersionNo: number | null;
  product: { id: string; name: string; unit: string; trackLots: boolean };
  branch: { id: string; name: string };
  line: { id: string; name: string } | null;
  planId: string | null;
  sourceWarehouse: { id: string; name: string };
  outputWarehouse: { id: string; name: string };
  /** Ürün başka şubenin deposuna giriyorsa o şube. */
  outputBranch: { id: string; name: string } | null;
  steps: { total: number; closed: number; current: string | null; plannedMinutes: number; actualMinutes: number; diffMinutes: number | null } | null;
  plannedDate: string;
  plannedQuantity: number;
  producedQuantity: number;
  progress: number;
  totalCost: number | null;
  unitCost: number | null;
  costIncomplete: boolean;
  lotNo: string | null;
  expiryDate: string | null;
  note: string | null;
  startedAt: string | null;
  completedAt: string | null;
  closedReason: string | null;
  createdByName: string | null;
  createdAt: string;
  actions: WorkOrderAction[];
  canForce: boolean;
}

export interface WorkOrderList {
  summary: { open: number; inProgress: number; paused: number; planned: number; completed: number };
  canCreate: boolean;
  truncated: boolean;
  items: WorkOrder[];
}

export interface WorkOrderEvent {
  id: string;
  type: string;
  quantity: number | null;
  cost: number | null;
  day: string | null;
  note: string | null;
  byName: string | null;
  at: string;
}

export interface WorkOrderMovement {
  id: string;
  type: string;
  typeLabel: string;
  product: { id: string; name: string; unit: string };
  warehouse: string;
  quantity: number;
  unitCost: number | null;
  day: string;
  byName: string | null;
  lots: { lotId: string; lotNo: string; quantity: number; recalled: boolean }[];
}

export interface WorkOrderDetail {
  order: WorkOrder;
  steps: WorkOrderStep[];
  recipeLines: { productId: string; productName: string; unit: string; perBatch: number }[];
  yieldQuantity: number;
  events: WorkOrderEvent[];
  movements: WorkOrderMovement[];
}

export interface PlanRow {
  id: string;
  name: string;
  branch: { id: string; name: string };
  startDate: string;
  endDate: string;
  status: PlanStatus;
  itemCount: number;
  lockedByName: string | null;
  lockedAt: string | null;
  createdByName: string | null;
}

export interface PlanList {
  canCreate: boolean;
  items: PlanRow[];
}

export interface PlanItem {
  id: string;
  recipeId: string;
  recipeName: string;
  productId: string | null;
  lineId: string | null;
  lineName: string | null;
  plannedDate: string;
  quantity: number;
  batches: number;
  minutes: number | null;
  stepCount: number;
  warehouseId: string;
  workOrder: { id: string; no: number; status: WorkOrderStatus; statusLabel: string; produced: number } | null;
}

export interface CapacityRow {
  lineId: string;
  lineName: string;
  day: string;
  required: number;
  available: number;
  load: number;
  over: boolean;
  unknown: number;
}

export interface PlanMaterial {
  warehouseId: string;
  warehouseName: string;
  productId: string;
  productName: string;
  unit: string;
  required: number;
  available: number;
  shortage: number;
}

export interface RebalanceSuggestion {
  itemId: string;
  name: string;
  day: string;
  fromLineId: string;
  fromLineName: string;
  toLineId: string;
  toLineName: string;
  minutes: number;
  freeAfter: number;
}

export interface PlanDetail {
  plan: {
    id: string;
    name: string;
    businessId: string;
    branch: { id: string; name: string };
    warehouse: { id: string; name: string };
    startDate: string;
    endDate: string;
    status: PlanStatus;
    note: string | null;
    lockedByName: string | null;
    lockedAt: string | null;
    createdByName: string | null;
  };
  days: string[];
  items: PlanItem[];
  materials: PlanMaterial[];
  shortageCount: number;
  capacity: CapacityRow[];
  overloaded: number;
  /** Kapasite aşımında kalemi başka hatta alma önerileri (sunucu hesaplar). */
  rebalance?: RebalanceSuggestion[];
  noLine: number;
  canEdit: boolean;
  canLock: boolean;
  canUnlock: boolean;
}

// ---------------------------------------------------------------------------
// Parçalama (docs/sozlesme/parcalama.md)
// ---------------------------------------------------------------------------

export interface Cutting {
  id: string;
  no: number;
  status: 'DONE' | 'REVERSED';
  businessDate: string;
  branch: { id: string; name: string };
  sourceWarehouse: { id: string; name: string };
  outputBranch: { id: string; name: string };
  outputWarehouse: { id: string; name: string };
  product: { id: string; name: string };
  quantity: number;
  unit: string;
  /** Birimler kıyaslanamıyorsa boş. */
  waste: { quantity: number; unit: string; percent: number | null } | null;
  totalCost: number | null;
  costIncomplete: boolean;
  costHidden: boolean;
  lines: { product: { id: string; name: string }; quantity: number; unit: string; yieldPercent: number | null; costShareBp: number | null; cost: number | null; lotNo: string | null }[];
  note: string | null;
  createdByName: string | null;
  createdAt: string;
  reversed: { at: string; byName: string | null; reason: string | null } | null;
  canReverse: boolean;
}

export interface CuttingList {
  from: string;
  to: string;
  page: number;
  pageSize: number;
  total: number;
  canCreate: boolean;
  items: Cutting[];
}

export interface CuttingYield {
  product: { id: string; name: string };
  cuttings: number;
  wastePercent: number | null;
  pieces: { product: { id: string; name: string }; cuttings: number; yieldPercent: number | null }[];
}

/** Alıştığından çok fire veren parçalama. Tutar kuruş; maliyeti görmeyende ve fiyat bilinmiyorken null. */
export interface CuttingShortfall {
  id: string;
  no: number;
  day: string;
  branch: { id: string; name: string };
  product: { id: string; name: string };
  createdByName: string | null;
  unit: string;
  wastePercent: number;
  usualPercent: number;
  extra: number;
  amount: number | null;
  piece: { product: { id: string; name: string }; missing: number } | null;
}
export interface CuttingShortfallList {
  from: string;
  to: string;
  count: number;
  amount: number | null;
  items: CuttingShortfall[];
  branches: { branch: { id: string; name: string }; product: { id: string; name: string }; wastePercent: number; othersPercent: number; cuttings: number; extra: number; unit: string; amount: number | null }[];
}

// ---------------------------------------------------------------------------
// Hesaplar
// ---------------------------------------------------------------------------

/** Kapasite tablosu: hat × gün hücreleri. Yük yoksa hücre boştur. */
export function capacityGrid(rows: CapacityRow[]): { lines: { id: string; name: string }[]; days: string[]; cell(lineId: string, day: string): CapacityRow | undefined } {
  const lines = new Map<string, string>();
  const days = new Set<string>();
  const byKey = new Map<string, CapacityRow>();
  for (const r of rows) {
    lines.set(r.lineId, r.lineName);
    days.add(r.day);
    byKey.set(`${r.lineId}|${r.day}`, r);
  }
  return {
    lines: [...lines.entries()].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name, 'tr')),
    days: [...days].sort(),
    cell: (lineId, day) => byKey.get(`${lineId}|${day}`),
  };
}

/** Dakikayı "2 sa 15 dk" biçiminde yazar. */
export function fmtMinutes(min: number | null | undefined): string {
  if (min === null || min === undefined) return '–';
  const h = Math.floor(min / 60);
  const m = min % 60;
  if (!h) return t('{n} dk', { n: m });
  return m ? t('{h} sa {m} dk', { h, m }) : t('{h} sa', { h });
}

/** API hata kodu (ör. INSUFFICIENT_STOCK). */
export function errorCode(e: unknown): string | undefined {
  return e && typeof e === 'object' && 'code' in e ? ((e as { code?: string }).code ?? undefined) : undefined;
}

// ---------------------------------------------------------------------------
// Sorgular
// ---------------------------------------------------------------------------

export const PRODUCTION_INVALIDATE = [
  ...STOCK_INVALIDATE,
  'stock-recipes',
  'stock-recipe',
  'stock-costs',
  'production-recipes',
  'production-requirement',
  'production-versions',
  'production-from-menu',
  'production-pending',
  'production-categories',
  'production-lines',
  'production-orders',
  'production-suggest',
  'production-order',
  'production-preview',
  'production-plans',
  'production-plan',
  'production-cuttings',
  'production-cutting',
  'production-cutting-yields',
  'production-cutting-shortfalls',
];

/** Bugün ne kadar üretmeli (docs/sozlesme/uretim-onerisi.md). */
export interface ProductionSuggestion {
  recipe: { id: string; name: string };
  product: { id: string; name: string; unit: string };
  branch: { id: string; name: string };
  quantity: number;
  batches: number;
  yieldQuantity: number;
  need: number;
  missing: number;
  /** Eldeki, bugünün kalanına da yetmiyor. */
  today: boolean;
  usedToday: number;
  stock: number;
  open: number;
  /** Plan günü geçmiş, başlatılmamış iş emirlerinden; gelecek sayılmaz. */
  late?: number;
  /** Eldekinin, son günü geldiğinde kullanılmadan kalacak kısmı; sonraki günlere sayılmaz. */
  expiring?: number;
  expected: { day: string; quantity: number; basis: number; sameWeekday: boolean }[];
  short: string[];
  last: { sourceWarehouseId: string; outputWarehouseId: string; lineId: string | null } | null;
}

function useQ<T>(name: string, path: string, enabled = true, keep = false) {
  const { api, accountId } = useSession();
  return useQuery({
    queryKey: [name, accountId, path],
    queryFn: () => api.get<T>(path),
    enabled: !!accountId && enabled,
    placeholderData: keep ? keepPreviousData : undefined,
  });
}

export const useProductionRecipes = (businessId: string | undefined, archived = false) =>
  useQ<RecipeList>('production-recipes', `/production/recipes${stockQs({ businessId, archived })}`, !!businessId, true);
export const useRequirement = (recipeId: string, warehouseId: string, quantity: number | null) =>
  useQ<Requirement>('production-requirement', `/production/recipes/${recipeId}/requirement${stockQs({ warehouseId, quantity })}`, !!recipeId && !!warehouseId && !!quantity && quantity > 0, true);
export const useFromMenuOptions = (businessId: string | undefined, enabled: boolean) =>
  useQ<FromMenuOptions>('production-from-menu', `/production/recipes/from-menu/options?businessId=${businessId}`, !!businessId && enabled);
export const useVersions = (recipeId: string | null) => useQ<VersionList>('production-versions', `/production/recipes/${recipeId}/versions`, !!recipeId);
export const usePendingVersions = (businessId: string | undefined) =>
  useQ<{ items: PendingVersion[] }>('production-pending', `/production/versions/pending${stockQs({ businessId })}`, !!businessId);
export const useProductionCategories = (businessId: string | undefined, archived = false) =>
  useQ<CategoryList>('production-categories', `/production/categories${stockQs({ businessId, archived })}`, !!businessId, true);
export const useProductionLines = (f: { businessId?: string; branchId?: string; archived?: boolean }, enabled = true) =>
  useQ<{ items: ProductionLine[] }>('production-lines', `/production/lines${stockQs(f)}`, enabled, true);
export const useWorkOrders = (f: { businessId?: string; branchId?: string; status?: string; from?: string; to?: string; q?: string; planId?: string }) =>
  useQ<WorkOrderList>('production-orders', `/production/work-orders${stockQs(f)}`, true, true);
export const useProductionSuggestions = (f: { businessId?: string; branchId?: string; days: number }) =>
  useQ<{ days: number; items: ProductionSuggestion[]; unknown: number }>('production-suggest', `/production/suggestions${stockQs(f)}`, true, true);
export const useWorkOrder = (id: string | null) => useQ<WorkOrderDetail>('production-order', `/production/work-orders/${id}`, !!id);
export const useWorkOrderPreview = (id: string, quantity: number | null) =>
  useQ<Requirement>('production-preview', `/production/work-orders/${id}/preview${stockQs({ quantity })}`, !!id && !!quantity && quantity > 0, true);
export const usePlans = (f: { businessId?: string; branchId?: string }) => useQ<PlanList>('production-plans', `/production/plans${stockQs(f)}`, true, true);
export const usePlan = (id: string | null) => useQ<PlanDetail>('production-plan', `/production/plans/${id}`, !!id);

export const useCuttings = (f: { businessId?: string; branchId?: string; productId?: string; status?: string; from?: string; to?: string; page?: number }) =>
  useQ<CuttingList>('production-cuttings', `/production/cuttings${stockQs(f)}`, !!f.businessId, true);
export const useCutting = (id: string) => useQ<Cutting>('production-cutting', `/production/cuttings/${id}`, !!id);
export const useCuttingYields = (f: { businessId?: string; branchId?: string; productId?: string; from?: string; to?: string }, enabled = true) =>
  useQ<{ from: string; to: string; items: CuttingYield[] }>('production-cutting-yields', `/production/cuttings/yields${stockQs(f)}`, !!f.businessId && enabled);
export const useCuttingShortfalls = (f: { businessId?: string; branchId?: string; productId?: string; from?: string; to?: string }) =>
  useQ<CuttingShortfallList>('production-cutting-shortfalls', `/production/cuttings/shortfalls${stockQs(f)}`, !!f.businessId);

export const workOrdersExportPath = (f: { businessId?: string; branchId?: string; status?: string; from?: string; to?: string; q?: string }) => `/production/work-orders/export${stockQs(f)}`;
