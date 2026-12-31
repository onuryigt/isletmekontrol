/**
 * Stok 2 (50. aşama): reçete, birim maliyet, satıştan düşüm, envanter
 * sayımı, depo transferi ve tüketim raporu için yanıt tipleri, sorgular ve
 * ekranların ortak hesapları. Tutarlar kuruştur; miktarlar kartın stok
 * birimiyle gelir.
 */
import { keepPreviousData, useQuery } from '@tanstack/react-query';

import { parseDay } from './dateRange';
import { addDays, dayKey, startOfWeek } from './format';
import type { RecipeNutrition } from './nutrition';
import { useSession } from './session';
import { STOCK_INVALIDATE, stockQs } from './stock';
import { tx } from '../i18n';

// ---------------------------------------------------------------------------
// Reçeteler ve maliyet
// ---------------------------------------------------------------------------

export type RecipeKind = 'MENU' | 'SEMI';
export type RecipeStatus = 'RECIPE' | 'MISSING' | 'IGNORED' | 'OPTION';

export interface RecipeRow {
  key: string;
  recipeId: string | null;
  kind: RecipeKind;
  name: string;
  category: string | null;
  productKey: string | null;
  stockProductId: string | null;
  status: RecipeStatus;
  lineCount: number;
  groupCount: number;
  cost: number | null;
  costMin: number | null;
  costMax: number | null;
  incomplete: boolean;
  salePrice: number | null;
  margin: number | null;
  soldQuantity: number;
  lastSoldAt: string | null;
  unit: string | null;
  yieldQuantity: number | null;
  updatedAt: string | null;
  archived: boolean;
}

export interface RecipeList {
  items: RecipeRow[];
  total: { count: number; withRecipe: number; missing: number; ignored: number };
  canManage: boolean;
}

export interface RecipeLineView {
  productId: string;
  productName: string;
  productCode: string;
  productType: string;
  archived: boolean;
  quantity: number;
  unitId: string;
  unit: string;
  /** Fire yüzdesi. */
  wastePercent?: number;
  /** Fire miktarı, satırın birimiyle; yüzdeyle birlikte dolmaz. Eski sunucuda gelmez. */
  wasteQuantity?: number;
  /** Fire dahil, stok birimiyle. */
  baseQuantity: number;
  baseUnit: string;
}

export interface RecipeOptionView {
  id: string;
  name: string;
  saleKey: string | null;
  saleName: string | null;
  isDefault: boolean;
  extraPrice: number;
  cost: number | null;
  lines: RecipeLineView[];
}

export interface RecipeGroupView {
  id: string;
  name: string;
  required: boolean;
  options: RecipeOptionView[];
}

/** Reçetenin stoktan düşmeyen maliyet kalemleri (kuruş, verim miktarı için). */
export interface ExtraCosts {
  laborCost: number;
  packagingCost: number;
  otherCost: number;
  /** Eski sunucuda gelmez. */
  transferCost?: number;
}

export interface CostBreakdown {
  cost: number;
  min: number;
  max: number;
  unitCost: number;
  incomplete: boolean;
  missing: string[];
  grossProfit: number | null;
  margin: number | null;
  markup: number | null;
}

export interface RecipeDetail extends Partial<ExtraCosts> {
  id: string;
  businessId: string;
  kind: RecipeKind;
  productKey: string | null;
  stockProductId: string | null;
  stockProductUnit: string | null;
  name: string;
  category: string | null;
  yieldQuantity: number;
  explodeOnSale: boolean;
  salePrice: number | null;
  effectiveSalePrice: number | null;
  ignored: boolean;
  note: string | null;
  archived: boolean;
  createdByName: string | null;
  updatedByName: string | null;
  updatedAt: string;
  cost: CostBreakdown | null;
  /** Hiçbir malzemede değer yoksa boş; eski sunucuda alan yoktur. */
  nutrition?: RecipeNutrition | null;
  lines: RecipeLineView[];
  groups: RecipeGroupView[];
  canManage: boolean;
}

export interface CostRow extends Partial<ExtraCosts> {
  id: string;
  kind: RecipeKind;
  name: string;
  category: string | null;
  productKey: string | null;
  stockProductId: string | null;
  yieldQuantity: number;
  yieldUnit: string | null;
  lineCount: number;
  groupCount: number;
  cost: number;
  costMin: number;
  costMax: number;
  unitCost: number;
  incomplete: boolean;
  missing: string[];
  salePrice: number | null;
  salePriceSource: 'RECIPE' | 'POS' | null;
  /** KDV oranı (on binde); null: bilinmiyor, KDV ayrılamadı. Alan yoksa sunucu eskidir. */
  taxRateBp?: number | null;
  /** KDV hariç satış fiyatı; kâr ve marj bundan hesaplanır. */
  netPrice?: number | null;
  /** Hedef marj gönderilince gelir; KDV dahildir. */
  suggestedPrice?: number | null;
  suggestedDifference?: number | null;
  /** COST: maliyet eksik ya da yok. TAX: KDV oranı bilinmiyor. */
  suggestionBlocked?: 'COST' | 'TAX' | null;
  grossProfit: number | null;
  margin: number | null;
  markup: number | null;
  lastChangeAt: string | null;
  lastChangeReason: string | null;
  previousCost: number | null;
  archived: boolean;
  /** u-muhasebe A15: önceki hesaplamaya göre maliyet değişimi. */
  costBaseline?: number | null;
  costChangePct?: number | null;
  costJump?: boolean;
  costJumpPct?: number;
  /** Yalnız şube süzgecinde: şubenin kendi alış fiyatlarıyla maliyet. Eksik fiyatta null. */
  branchCost?: number | null;
  branchDifference?: number | null;
  /** Şubenin kendi fiyatı olan malzeme / bütün malzemeler ("2/3"). */
  branchPricedIngredients?: string;
}

export interface CostList {
  items: CostRow[];
  total: { count: number; incomplete: number; averageMargin: number | null; lowMargin: number; costJump?: number; costJumpPct?: number };
  canManage: boolean;
  /** Sunucu hedef marjdan fiyat önerebilir. */
  priceSuggestion?: boolean;
  profitBase?: 'NET';
}

/** Hedef marj; ikisi birlikte gönderilir. */
export interface PriceTarget {
  targetMargin?: number;
  roundTo?: number;
}

export interface CostLine {
  productId: string;
  productName: string;
  quantity: number;
  unit: string;
  wastePercent?: number;
  wasteQuantity?: number;
  baseQuantity: number;
  baseUnit: string;
  unitCost: number | null;
  cost: number | null;
  semi: boolean;
  /** Seçilen şubenin alış fiyatıyla; `branchPriced` değilse işletmenin fiyatı kullanıldı. */
  branchUnitCost?: number | null;
  branchCost?: number | null;
  branchPriced?: boolean;
}

export interface CostDetail extends CostRow {
  lines: CostLine[];
  groups: { id: string; name: string; required: boolean; options: { id: string; name: string; isDefault: boolean; extraPrice: number; cost: number; lines: CostLine[] }[] }[];
  history: { id: string; createdAt: string; cost: number; costMin: number; costMax: number; salePrice: number | null; incomplete: boolean; reason: string; grossProfit: number | null; margin: number | null }[];
}

export interface ProductCosts {
  lastCost: number | null;
  lastCostAt: string | null;
  unit: string;
  canManage: boolean;
  items: { id: string; effectiveDate: string; unitCost: number; previousCost: number | null; source: string; sourceLabel: string; sourceId: string | null; status: string; note: string | null; createdByName: string | null; createdAt: string; cancellable?: boolean; cancelledAt?: string | null; cancelledByName?: string | null; cancelReason?: string | null }[];
}

export interface ProductInsights {
  unit: string;
  lastCost: number | null;
  lastCostAt: string | null;
  averageCost90: number | null;
  purchaseQuantity90: number;
  /** Bugünkü ağırlıklı ortalama; fiyatlı alış yoksa null. */
  movingAverageCost: number | null;
  /** İşletmenin satış raporunda kullandığı yöntem. */
  costMethod: CostMethod;
  recipeCost: number | null;
  semiRecipeId: string | null;
  usedIn: { recipeId: string; recipeName: string; kind: RecipeKind; option: string | null; quantity: number; unit: string; baseQuantity: number; soldQuantity: number; consumed: number; share: number | null }[];
}

export interface SaleProduct {
  onMenu?: boolean;
  key: string;
  name: string;
  category: string | null;
  price: number | null;
  quantity: number;
}

// ---------------------------------------------------------------------------
// Satıştan düşüm
// ---------------------------------------------------------------------------

export type SaleLineStatus = 'DEDUCTED' | 'OPTION' | 'NO_RECIPE' | 'IGNORED' | 'INSUFFICIENT' | 'SKIPPED';
export type SaleSyncStatus = 'DEDUCTED' | 'PARTIAL' | 'NO_RECIPE' | 'SKIPPED' | 'REVERSED';

/** Satış raporundaki maliyet: son alış fiyatı ya da ağırlıklı ortalama. */
export type CostMethod = 'LAST' | 'AVERAGE';

export interface SaleSettings {
  saleDeduction: boolean;
  allowNegative: boolean;
  restockReturns: boolean;
  deductSince: string | null;
  /** Sayımda ikinci sayım eşiği (kuruş; boş: kapalı). */
  recountAmount?: number | null;
  /** Tüketim raporunda ürün sapma eşiği (%; boş: kapalı). */
  usageDeviationAlert?: number | null;
  costMethod: CostMethod;
  /** Her şube kendi alış fiyatıyla hesaplanır. */
  costByBranch: boolean;
  updatedByName: string | null;
  updatedAt: string | null;
  canManage: boolean;
}

export interface SaleSync {
  id: string;
  saleId: string;
  businessDate: string;
  branchId: string;
  branchName: string;
  receiptNo: string | null;
  status: SaleSyncStatus;
  missingCount: number;
  insufficientCount: number;
  lines: { name: string; key: string | null; quantity: number; status: SaleLineStatus; recipeId?: string }[];
  syncedAt: string;
}

export interface SaleSyncList {
  from: string;
  to: string;
  page: number;
  pageSize: number;
  count: number;
  items: SaleSync[];
  total: { byStatus: Partial<Record<SaleSyncStatus, number>>; receipts: number };
  missing: { key: string; name: string; quantity: number; receipts: number }[];
  canBackfill: boolean;
}

export interface BackfillResult {
  dryRun: boolean;
  from: string;
  to: string;
  saleCount: number;
  syncedCount: number;
  pendingCount: number;
  orphanCount: number;
  result: { processed: number; changed: number; deducted: number; partial: number; noRecipe: number; reversed: number } | null;
}

export const SYNC_STATUS_LABEL: Record<SaleSyncStatus, string> = {
  DEDUCTED: tx('Düşüldü'),
  PARTIAL: tx('Kısmen düşüldü'),
  NO_RECIPE: tx('Reçetesiz'),
  SKIPPED: tx('Atlandı'),
  REVERSED: tx('Geri alındı'),
};

export const LINE_STATUS_LABEL: Record<SaleLineStatus, string> = {
  DEDUCTED: tx('Reçeteyle düşüldü'),
  OPTION: tx('Opsiyon olarak düşüldü'),
  NO_RECIPE: tx('Reçete yok'),
  IGNORED: tx('Yok sayılıyor'),
  INSUFFICIENT: tx('Stok yetersiz'),
  SKIPPED: tx('Atlandı'),
};

// ---------------------------------------------------------------------------
// Sayım
// ---------------------------------------------------------------------------

export type CountStatus = 'OPEN' | 'SUBMITTED' | 'APPROVED';

export const COUNT_STATUS_LABEL: Record<CountStatus, string> = { OPEN: tx('Sayılıyor'), SUBMITTED: tx('Onay bekliyor'), APPROVED: tx('Onaylandı') };

export interface CountRow {
  createdAt?: string;
  id: string;
  countDate: string;
  status: CountStatus;
  statusLabel: string;
  branchId: string;
  branchName: string;
  warehouseId: string;
  warehouseName: string;
  lineCount: number;
  countedCount: number;
  diffAmount: number | null;
  createdByName: string;
  submittedByName: string | null;
  approvedByName: string | null;
  approvedAt: string | null;
  archived: boolean;
}

export interface CountList {
  from: string;
  to: string;
  items: CountRow[];
  total: { count: number; open: number; submitted: number; approved: number; diffAmount: number | null };
  canCreate: boolean;
}

export interface CountLine {
  id: string;
  productId: string;
  productName: string;
  productCode: string;
  barcodes: string[];
  categoryId: string;
  categoryName: string;
  unitId: string;
  unit: string;
  countedQuantity: number | null;
  enteredQuantity: number | null;
  enteredUnit: string | null;
  outOfStock: boolean;
  countedAt: string | null;
  countedByName: string | null;
  approved: boolean;
  expectedQuantity: number | null;
  diff: number | null;
  diffAmount: number | null;
  errorRate: number | null;
  unitCost: number | null;
  correction: number | null;
  /** Fark tutarı ikinci sayım eşiğini aşıyor, henüz ikinci kez sayılmadı: eşitleme bunu bekler. */
  needsRecount?: boolean;
  firstCountedQuantity?: number | null;
  firstCountedByName?: string | null;
  recountedAt?: string | null;
  recountedByName?: string | null;
}

export type CountWhyGroup = 'PURCHASE' | 'SALE' | 'WASTE' | 'TRANSFER' | 'PRODUCTION' | 'ADJUSTMENT' | 'COUNT' | 'OTHER';
export interface CountWhyMovement { id: string; type: string; typeLabel: string; quantity: number; businessDate: string; createdAt: string; createdByName: string }
/** Sayım farkının nedeni (docs/sozlesme/sayim-farki-nedeni.md). `start` ile grupların toplamı `expected` olur. */
export interface CountWhy {
  countId: string;
  productId: string;
  productName: string;
  unit: string;
  status: CountStatus;
  warehouseId: string;
  branchId: string;
  at: string;
  counted: number | null;
  expected: number;
  diff: number | null;
  diffAmount: number | null;
  since: { countId: string; countDate: string; at: string } | null;
  start: number;
  groups: { key: CountWhyGroup; quantity: number; records: number; from: string | null; to: string | null; types: string[] }[];
  late: { quantity: number; items: CountWhyMovement[] };
  unexplained: number | null;
  hints: {
    sameDay: CountWhyMovement[];
    equal: CountWhyMovement[];
    inTransit: { transferId: string; documentNo: string; quantity: number }[];
    otherWarehouses: { countId: string; warehouseName: string; countDate: string; diff: number }[];
    unit: { entered: number; enteredUnit: string; unit: string } | null;
  };
  history: { countId: string; countDate: string; counted: number | null; diff: number | null }[];
}

export interface CountDetail {
  pendingCountId?: string | null;
  id: string;
  countDate: string;
  status: CountStatus;
  statusLabel: string;
  businessId: string;
  branchId: string;
  branchName: string;
  warehouseId: string;
  warehouseName: string;
  note: string | null;
  blind: boolean;
  createdByName: string;
  createdAt: string;
  submittedAt: string | null;
  submittedByName: string | null;
  approvedAt: string | null;
  approvedByName: string | null;
  reopenedAt: string | null;
  reopenedByName: string | null;
  reopenReason: string | null;
  archived: boolean;
  lines: CountLine[];
  total: { lineCount: number; countedCount: number; approvedCount: number; diffAmount: number | null; plus: number | null; minus: number | null; recountPending?: number };
  /** İkinci sayım eşiği (kuruş; boş: kapalı). */
  recountAmount?: number | null;
  can: { count: boolean; submit: boolean; approve: boolean; reopen: boolean; archive: boolean; recount?: boolean };
}

export interface CountCheck {
  date: string;
  branchId: string;
  branchName: string;
  today: string;
  blind: boolean;
  warehouses: { id: string; name: string; countId: string; status: CountStatus }[];
  items: {
    productId: string;
    productName: string;
    productCode: string;
    categoryName: string;
    unit: string;
    cells: { warehouseId: string; counted: number | null; expected: number | null; diff: number | null; previousCounted: number | null; consumed: number | null }[];
    counted: number | null;
    expected: number | null;
    diff: number | null;
    diffAmount: number | null;
    errorRate: number | null;
  }[];
  recurring: { productId: string; productName: string; times: number; total: number; amount: number | null }[];
  /** `unpriced`: alış fiyatı bilinmediği için tutara girmeyen farklı ürün sayısı. */
  total: { diffAmount: number | null; unpriced?: number | null; products: number; counted: number };
}

// ---------------------------------------------------------------------------
// Transfer
// ---------------------------------------------------------------------------

export type TransferStatus = 'PREPARING' | 'IN_TRANSIT' | 'RECEIVED' | 'CANCELLED';

export const TRANSFER_STATUS_LABEL: Record<TransferStatus, string> = { PREPARING: tx('Hazırlanıyor|sevkiyat'), IN_TRANSIT: tx('Yolda'), RECEIVED: tx('Teslim alındı'), CANCELLED: tx('İptal edildi') };

export interface TransferRow {
  id: string;
  documentNo: string;
  /** Dış programın yazdığı e-irsaliye; eski sunucuda alan yok. */
  despatch?: { number: string; source: string | null; at: string | null } | null;
  transferDate: string;
  status: TransferStatus;
  statusLabel: string;
  direction: 'IN' | 'OUT' | 'BOTH';
  sourceBusinessId: string;
  sourceBranchId: string;
  sourceBranchName: string;
  sourceBusinessName: string;
  sourceWarehouseId: string;
  sourceWarehouseName: string;
  targetBusinessId: string;
  targetBranchId: string;
  targetBranchName: string;
  targetBusinessName: string;
  targetWarehouseId: string;
  targetWarehouseName: string;
  crossBusiness: boolean;
  invoiced: boolean;
  vatRate: number;
  unpricedCount?: number | null;
  totalAmount: number | null;
  lineCount: number;
  note: string | null;
  /** Hazırlanan sevkiyatta gönderilene kadar boş. */
  sentByName: string | null;
  createdAt: string;
  receivedAt: string | null;
  receivedByName: string | null;
  cancelledAt: string | null;
  cancelledByName: string | null;
  cancelReason: string | null;
  /** Teslimde eksik, fazla ya da hasarlı satır var. */
  hasDifference?: boolean;
  /** Plan ve aşamalar; alan hiç gelmezse sunucu bilmez. */
  plannedAt?: string | null;
  vehicle?: string | null;
  route?: string | null;
  late?: boolean;
  deliveredLate?: boolean;
  preparedByName?: string | null;
  sentAt?: string | null;
  sourceDecides?: boolean;
  differenceDecision?: 'PENDING' | 'DECIDED' | null;
}

export interface TransferList {
  /** Açık iş süzgecinde (hazırlanan, geciken, karar bekleyen) tarih sınırı yoktur. */
  from: string | null;
  to: string | null;
  items: TransferRow[];
  groups: { productId: string; productName: string; productCode: string; unit: string; quantity: number; amount: number | null; unpricedCount?: number | null; transfers: number }[] | null;
  total: { count: number; amount: number | null; unpricedCount?: number | null; inTransit: number; preparing?: number; late?: number; pendingDecisions?: number };
  canCreate: boolean;
  acceptsPreparing?: boolean;
}

export interface TransferDetail extends TransferRow {
  handover?: boolean;
  lines: {
    id: string;
    productId: string;
    productName: string;
    productCode: string;
    targetProductId: string;
    targetProductName: string;
    quantity: number;
    unitId: string;
    unit: string;
    baseQuantity: number;
    baseUnit: string;
    targetQuantity: number;
    targetUnit: string;
    exactUnitPrice?: number | null;
    unitPrice: number | null;
    discountBp: number;
    lineTotal: number | null;
    baseCost: number | null;
    receivedQuantity?: number | null;
    damagedQuantity?: number | null;
    differenceReason?: DifferenceReason | null;
    differenceReasonLabel?: string | null;
    differenceNote?: string | null;
    /** Kayıp değeri (kuruş): yolda kayıp sayılan eksik ve hasarlı kısım. */
    lossAmount?: number | null;
    priceSource?: PriceSource | null;
    /** Öneriden elle ayrılan satırda öneri. */
    suggestedUnitPrice?: number | null;
    suggestedDiscountBp?: number | null;
  }[];
  shortageProposal?: ShortageAction | null;
  shortageProposalLabel?: string | null;
  differenceDecidedAt?: string | null;
  differenceDecidedByName?: string | null;
  differenceDecisionNote?: string | null;
  /** Sonraki sevkiyata bırakılan eksiğin sevke hazır talebi. */
  nextShipment?: { id: string; documentNo: string; status: string } | null;
  shortageAction?: ShortageAction | null;
  shortageActionLabel?: string | null;
  receiveNote?: string | null;
  photos?: TransferPhoto[];
  requests?: { id: string; documentNo: string }[];
  invoices: { id: string; kind: 'SALES' | 'PURCHASE' | 'DISPATCH'; status: string; documentNo: string; branchId: string; grandTotal: number | null }[];
  /** Teslim farkından açılmış fark (iade) faturası taslakları. */
  differenceInvoices?: { id: string; kind: 'SALES' | 'PURCHASE'; status: string; documentNo: string; branchId: string; grandTotal: number | null }[];
  can: { edit: boolean; receive: boolean; cancel: boolean; invoice: boolean; addPhoto?: boolean; differenceInvoice?: boolean; dispatch?: boolean; plan?: boolean; decideDifference?: boolean };
}

// Teslim farkı (satır satır teslim alma)
export type DifferenceReason = 'SHORT' | 'OVER' | 'DAMAGED' | 'WRONG_ITEM' | 'OTHER';
export type ShortageAction = 'RETURN_TO_SOURCE' | 'WRITE_OFF' | 'NEXT_SHIPMENT';
export const DIFFERENCE_REASON_LABEL: Record<DifferenceReason, string> = { SHORT: tx('Eksik geldi'), OVER: tx('Fazla geldi'), DAMAGED: tx('Hasarlı geldi'), WRONG_ITEM: tx('Yanlış ürün'), OTHER: tx('Diğer') };
export const SHORTAGE_ACTION_LABEL: Record<ShortageAction, string> = { RETURN_TO_SOURCE: tx('Kaynağa geri al'), WRITE_OFF: tx('Yolda kayıp say'), NEXT_SHIPMENT: tx('Sonraki sevkiyata bırak') };

export interface TransferPhoto {
  id: string;
  lineId: string | null;
  createdByName: string;
  createdAt: string;
}

export interface ReceiveBody {
  lines?: { lineId: string; receivedQuantity: number; damagedQuantity?: number; reason?: DifferenceReason; note?: string }[];
  shortageAction?: ShortageAction | 'SOURCE_DECIDES';
  note?: string;
}

export interface TransferDifferenceRow {
  transferId: string;
  lineId: string;
  documentNo: string;
  transferDate: string;
  receivedAt: string | null;
  receivedByName: string | null;
  source: string;
  target: string;
  productId: string;
  productName: string;
  productCode: string;
  unit: string;
  sent: number;
  received: number;
  damaged: number;
  difference: number;
  reason: DifferenceReason | null;
  reasonLabel: string;
  note: string | null;
  shortageAction: ShortageAction | null;
  shortageActionLabel: string;
  lossAmount: number | null;
  photoCount: number;
  decision?: 'PENDING' | 'DECIDED' | null;
  decidedByName?: string | null;
  decisionNote?: string | null;
}

export interface TransferDifferences {
  from: string;
  to: string;
  items: TransferDifferenceRow[];
  total: { transfers: number; lines: number; short: number; over: number; damaged: number; lossAmount: number | null; pendingDecisions?: number };
}

export interface TransferTargets {
  items: { id: string; name: string; branchId: string; branchName: string; businessId: string; businessName: string; sameBranch: boolean; crossBusiness: boolean; canReceive: boolean; hasPriceRule?: boolean }[];
  financeActive: boolean;
  acceptsPreparing?: boolean;
  acceptsPriceSuggestions?: boolean;
  acceptsPriceRules?: boolean;
}

export type PriceSource = 'RULE' | 'CARD' | 'COST' | 'MANUAL';

export interface TransferPrices {
  priceHidden: boolean;
  markupBp?: number | null;
  items: { productId: string; unitId: string; source: Exclude<PriceSource, 'MANUAL'> | null; unitPrice: number | null; exactUnitPrice: number | null; discountBp: number | null; unitCost?: number | null }[];
}

export interface TransferPriceRule {
  id: string;
  sourceWarehouseId: string;
  sourceWarehouseName: string;
  sourceBranchName: string;
  targetWarehouseId: string;
  targetWarehouseName: string;
  targetBranchName: string;
  targetBusinessName: string;
  crossBusiness: boolean;
  targetArchived: boolean;
  /** Gönderenin maliyetini görmeyene boş gelir. */
  markupBp: number | null;
  note: string | null;
  updatedByName: string;
  updatedAt: string;
  canEdit: boolean;
}

/** Yüzde metnini on bine çevirir ("12,5" → 1250); boş 0, geçersiz null. */
export function discountBpOf(text: string, max = 100): number | null {
  if (!text.trim()) return 0;
  const n = Number(text.replace(',', '.'));
  if (!Number.isFinite(n) || n < 0 || n > max) return null;
  return Math.round(n * 100);
}

export const INVOICE_KIND_LABEL: Record<string, string> = { SALES: tx('Satış faturası'), PURCHASE: tx('Alış faturası'), DISPATCH: tx('İrsaliye') };

// ---------------------------------------------------------------------------
// Raporlar
// ---------------------------------------------------------------------------

export interface TypeCell {
  in: number;
  out: number;
  value: number;
}

export interface ConsumptionReport {
  from: string;
  to: string;
  types: { key: string; label: string; direction: 'IN' | 'OUT' | 'BOTH' }[];
  warehouses: { id: string; name: string; branchId: string }[];
  items: {
    productId: string;
    productName: string;
    productCode: string;
    categoryName: string;
    unit: string;
    opening: number;
    openingValue: number;
    byType: Record<string, TypeCell>;
    totalIn: number;
    totalOut: number;
    closing: number;
    consumption: number;
    consumptionValue: number;
    purchaseValue: number;
    closingValue: number | null;
    unpriced: boolean;
  }[];
  total: { products: number; consumptionValue: number; purchaseValue: number; closingValue: number; byType: Record<string, number> };
}

export type UsagePeriod = 'day' | 'week' | 'month' | 'year';

interface UsageCells {
  recipe: number;
  waste: number;
  count: number;
  recipeValue: number;
  wasteValue: number;
  countValue: number;
  actual: number;
  actualValue: number;
  deviation: number | null;
}

interface ConsumptionShare {
  quantity: number;
  value: number | null;
  receipts: number;
  share: number | null;
}

export interface ConsumptionBreakdown {
  product: { name: string; unit: string };
  seesCost: boolean;
  total: Pick<ConsumptionShare, 'quantity' | 'value'>;
  items: (ConsumptionShare & { productKey: string; name: string; via: 'RECIPE' | 'OPTION'; soldQuantity: number })[];
  unmatched: ConsumptionShare;
  withoutRecipe: { count: number; items: { productKey: string; name: string; quantity: number }[] };
}

export interface UsageWhyItem {
  key: string;
  name: string;
  before: { soldQuantity: number; quantity: number };
  after: { soldQuantity: number; quantity: number };
  diff: number;
  soldEffect: number;
  perItemEffect: number;
}
interface UsageWhySide {
  recipe: number;
  waste: number;
  count: number;
  actual: number;
  value: number | null;
}
/** `GET /stock/products/:id/usage-why` */
export interface UsageWhy {
  product: { id: string; name: string; unit: string };
  from: string;
  to: string;
  previous: { from: string; to: string };
  seesCost: boolean;
  before: UsageWhySide;
  after: UsageWhySide;
  diff: number;
  effects: { sold: number; perItem: number; unmatched: number; waste: number; count: number };
  items: UsageWhyItem[];
  rest: { count: number; diff: number };
  deductSince: string | null;
}

/** Aralıktaki bütün dönemlerin başlangıçları; hareketsiz dönem yanıtta gelmez, grafikte boş kalmalıdır. */
export function usagePeriodStarts(from: string, to: string, period: UsagePeriod): string[] {
  const first = parseDay(from);
  let at = period === 'week' ? startOfWeek(first) : period === 'month' ? new Date(first.getFullYear(), first.getMonth(), 1) : period === 'year' ? new Date(first.getFullYear(), 0, 1) : first;
  const out: string[] = [];
  for (; dayKey(at) <= to; at = period === 'year' ? new Date(at.getFullYear() + 1, 0, 1) : period === 'month' ? new Date(at.getFullYear(), at.getMonth() + 1, 1) : addDays(at, period === 'week' ? 7 : 1)) out.push(dayKey(at));
  return out;
}

export interface UsageReport {
  periodExport?: boolean;
  /** Yetenek: satırda "Neden değişti?". */
  why?: boolean;
  from: string;
  to: string;
  period: UsagePeriod;
  periods: (UsageCells & { period: string })[];
  /** Ürün sapma eşiği (%; boş: kapalı). Eşiği aşan satırda "Sayım iste" ve "Reçeteyi düzelt" görünür. */
  threshold?: number | null;
  items: (UsageCells & { productId: string; productName: string; productCode: string; unit: string; overThreshold?: boolean })[];
  total: { recipeValue: number; wasteValue: number; countValue: number; actualValue: number; deviation: number | null } | null;
}

// ---------------------------------------------------------------------------
// Hesaplar
// ---------------------------------------------------------------------------

/** Brüt kâr ve marj (yüzde, bir ondalık). Satış fiyatı yoksa boş. */
export function profitOf(salePrice: number | null, cost: number | null): { grossProfit: number | null; margin: number | null } {
  if (salePrice === null || salePrice <= 0 || cost === null) return { grossProfit: null, margin: null };
  const grossProfit = salePrice - cost;
  return { grossProfit, margin: Math.round((grossProfit / salePrice) * 1000) / 10 };
}

/** Transfer satır tutarı: miktar × birim fiyat, iskonto (on binde) düşülmüş, kuruşa yuvarlanmış. */
export function transferLineTotal(quantity: number, unitPrice: number, discountBp: number): number {
  const gross = quantity * unitPrice;
  return Math.round(gross - (gross * discountBp) / 10_000);
}

/** Sayım farkı: sayılan − beklenen; tutar birim maliyetle. */
export function countDifference(counted: number | null, expected: number | null, unitCost: number | null): { diff: number | null; amount: number | null } {
  if (counted === null || expected === null) return { diff: null, amount: null };
  const diff = Math.round((counted - expected) * 10_000) / 10_000;
  return { diff, amount: unitCost === null ? null : Math.round(diff * unitCost) };
}

/** Marj rengi: %60 altı uyarı, %30 altı kritik (maliyet listesindeki "düşük marj" eşiğiyle aynı). */
export function marginTone(margin: number | null): 'ahead' | 'behind' | 'critical' | 'info' {
  if (margin === null) return 'info';
  if (margin < 30) return 'critical';
  if (margin < 60) return 'behind';
  return 'ahead';
}

// ---------------------------------------------------------------------------
// İzinler, adresler, sorgular
// ---------------------------------------------------------------------------

export const COUNT_READERS = ['STOCK_VIEW', 'STOCK_COUNT', 'STOCK_ADJUST'] as const;
export const TRANSFER_READERS = ['STOCK_VIEW', 'STOCK_TRANSFER'] as const;
export const RECIPE_READERS = ['STOCK_VIEW', 'STOCK_MANAGE'] as const;
export const SALE_DEDUCTION_READERS = ['STOCK_VIEW', 'STOCK_ADJUST'] as const;

export const STOCK2_PATHS = {
  recipes: '/panel/stok/receteler',
  costs: '/panel/stok/maliyet',
  saleDeduction: '/panel/stok/satis-dusumu',
  counts: '/panel/stok/sayim',
  countCheck: '/panel/stok/sayim/kontrol',
  transfers: '/panel/stok/transfer',
  consumption: '/panel/stok/tuketim',
} as const;

export const countPath = (id: string) => `${STOCK2_PATHS.counts}/${id}`;

/** Stok 2 kayıtları birbirini ve 49. aşama listelerini etkiler. */
export const STOCK2_INVALIDATE = [
  ...STOCK_INVALIDATE,
  'stock-recipes',
  'stock-recipe',
  'stock-costs',
  'stock-price-rises',
  'stock-cost',
  'stock-product-costs',
  'stock-product-insights',
  'stock-sale-settings',
  'stock-sale-syncs',
  'stock-counts',
  'stock-count',
  'stock-count-why',
  'stock-usage-why',
  'stock-count-check',
  'stock-transfers',
  'stock-transfer',
  'stock-transfer-differences',
  'stock-transfer-prices',
  'stock-transfer-price-rules',
  'stock-transfer-targets',
  'stock-requests',
  'stock-request',
  'stock-consumption',
  'stock-usage',
];

function useQ<T>(name: string, path: string, enabled = true, keep = false) {
  const { api, accountId } = useSession();
  return useQuery({
    queryKey: [name, accountId, path],
    queryFn: () => api.get<T>(path),
    enabled: !!accountId && enabled,
    placeholderData: keep ? keepPreviousData : undefined,
  });
}

export const useRecipes = (f: { businessId?: string; kind: RecipeKind; status?: string; q?: string; archived?: boolean; ingredientId?: string }) =>
  useQ<RecipeList>('stock-recipes', `/stock/recipes${stockQs(f)}`, !!f.businessId, true);
export const useRecipe = (id: string | null) => useQ<RecipeDetail>('stock-recipe', `/stock/recipes/${id}`, !!id);
export const useSaleProducts = (businessId: string | undefined, q: string, enabled = true) =>
  useQ<{ items: SaleProduct[] }>('stock-sale-products', `/stock/recipes/sale-products${stockQs({ businessId, q })}`, enabled && !!businessId, true);
export const useCosts = (f: { businessId?: string; branchId?: string; kind?: string; q?: string; archived?: boolean; jump?: boolean } & PriceTarget) => useQ<CostList>('stock-costs', `/stock/costs${stockQs(f)}`, !!f.businessId, true);
export interface PriceRiseRow {
  recipeId: string; name: string; category: string | null; itemId: string | null; branchPrices: number;
  costBefore: number; costNow: number; priceBefore: number; priceNow: number; marginBefore: number; marginNow: number;
  drop: number; sold: number; loss: number;
  causes: { productId: string; name: string; unit: string; before: number; after: number; effect: number }[];
  /** Kaybı kapatan fiyat; `marginPrice` eski marj yüzdesini de geri getirir. */
  suggestedPrice: number; marginPrice: number | null;
  /** Açık fiyat taslağında bu ürüne yazılmış fiyat; eski sunucuda gelmez. */
  draftPrice?: number | null;
}
/** Zamdan etkilenen ürünler (docs/sozlesme/zamdan-etkilenenler.md). Tutarlar kuruş, `loss` son 30 günün satışıyla. */
export interface PriceRiseList {
  from: string; soldDays: number; items: PriceRiseRow[]; loss: number; covered: number; unknown: number; canDraft: boolean;
  materials: { productId: string; name: string; unit: string; before: number; after: number; pct: number; products: number }[];
}
export const usePriceRises = (f: { businessId?: string; days: string; roundTo: number }) => useQ<PriceRiseList>('stock-price-rises', `/stock/costs/price-rises${stockQs(f)}`, !!f.businessId, true);
export const useCost = (id: string | null, target: PriceTarget & { branchId?: string } = {}) => useQ<CostDetail>('stock-cost', `/stock/costs/${id}${stockQs(target)}`, !!id);
/** Ürün maliyetinin dönem başından bugüne neden değiştiği; payların toplamı `change`. */
export interface CostWhy {
  status: 'OK' | 'NO_HISTORY' | 'INCOMPLETE';
  from: string;
  short: boolean;
  before: number | null;
  now: number | null;
  change: number | null;
  ingredients: { productId: string; name: string; unit: string; before: number; after: number; effect: number }[];
  recipe: number;
  recipeChanges: { at: string; text: string }[];
  missing: string[];
}
export const useCostWhy = (id: string, days: number) => useQ<CostWhy>('stock-cost-why', `/stock/costs/${id}/why${stockQs({ days })}`, true, true);
export const useProductCosts = (id: string | undefined, enabled = true) => useQ<ProductCosts>('stock-product-costs', `/stock/products/${id}/costs`, !!id && enabled);
export const useProductInsights = (id: string | undefined, enabled = true) => useQ<ProductInsights>('stock-product-insights', `/stock/products/${id}/insights`, !!id && enabled);
export const useSaleSettings = (businessId: string | undefined) => useQ<SaleSettings>('stock-sale-settings', `/stock/sale-deduction/settings${stockQs({ businessId })}`, !!businessId);
export const useSaleSyncs = (f: { businessId?: string; branchId?: string; status?: string; q?: string; from?: string; to?: string; page?: number }) =>
  useQ<SaleSyncList>('stock-sale-syncs', `/stock/sale-deduction${stockQs(f)}`, true, true);
export const useCounts = (f: { branchId?: string; warehouseId?: string; status?: string; archived?: boolean; from?: string; to?: string }) =>
  useQ<CountList>('stock-counts', `/stock/counts${stockQs(f)}`, true, true);
/** Hangi malzemeyi saymalı (docs/sozlesme/sayim-onerisi.md). */
export interface CountSuggestion {
  product: { id: string; name: string; unit: string };
  negative: boolean;
  stock: number;
  lastCountAt: string | null;
  days: number | null;
  used: number;
  usedValue: number | null;
  past: { counts: number; short: number; over: number; net: number; value: number | null };
}
export interface CountSuggestions {
  warehouses: { warehouse: { id: string; name: string }; branch: { id: string; name: string }; unpriced: number; share: number | null; items: CountSuggestion[] }[];
}
export const useCountSuggestions = (f: { businessId?: string; branchId?: string; warehouseId?: string }, enabled: boolean) => useQ<CountSuggestions>('stock-counts', `/stock/counts/suggestions${stockQs(f)}`, enabled, true);
export const useCount = (id: string | undefined) => useQ<CountDetail>('stock-count', `/stock/counts/${id}`, !!id);
export const useCountWhy = (countId: string, productId: string) => useQ<CountWhy>('stock-count-why', `/stock/counts/${countId}/lines/${productId}/why`);
export const useCountCheck = (f: { branchId?: string; date: string; warehouseId?: string; q?: string }) => useQ<CountCheck>('stock-count-check', `/stock/counts/check${stockQs(f)}`, !!f.branchId && !!f.date);
export const useTransfers = (f: { branchId?: string; warehouseId?: string; direction?: string; status?: string; q?: string; from?: string; to?: string; groupByProduct?: boolean; includePreparing?: boolean; late?: boolean; decision?: string }, enabled = true) =>
  useQ<TransferList>('stock-transfers', `/stock/transfers${stockQs(f)}`, enabled, true);
export const useTransferPriceRules = () => useQ<{ items: TransferPriceRule[] }>('stock-transfer-price-rules', '/stock/transfer-price-rules');
export const useTransfer = (id: string | null) => useQ<TransferDetail>('stock-transfer', `/stock/transfers/${id}`, !!id);
export const useTransferTargets = (sourceWarehouseId: string) => useQ<TransferTargets>('stock-transfer-targets', `/stock/transfers/targets${stockQs({ sourceWarehouseId })}`, !!sourceWarehouseId);
export const useConsumption = (f: { branchId?: string; warehouseId?: string; categoryId?: string; q?: string; from?: string; to?: string }, enabled = true) =>
  useQ<ConsumptionReport>('stock-consumption', `/stock/consumption${stockQs(f)}`, enabled, true);
export const useConsumptionBreakdown = (id: string, f: { from?: string; to?: string; branchId?: string; warehouseId?: string }) =>
  useQ<ConsumptionBreakdown>('stock-consumption-breakdown', `/stock/products/${encodeURIComponent(id)}/consumption-breakdown${stockQs(f)}`);
export const useUsageWhy = (id: string, f: { from?: string; to?: string; branchId?: string; warehouseId?: string }) =>
  useQ<UsageWhy>('stock-usage-why', `/stock/products/${encodeURIComponent(id)}/usage-why${stockQs(f)}`);
export const useUsage = (f: { branchId?: string; warehouseId?: string; q?: string; from?: string; to?: string; period?: UsagePeriod }, enabled = true) =>
  useQ<UsageReport>('stock-usage', `/stock/usage${stockQs(f)}`, enabled, true);
export const useTransferDifferences = (f: { branchId?: string; warehouseId?: string; reason?: string; decision?: string; from?: string; to?: string }, enabled = true) =>
  useQ<TransferDifferences>('stock-transfer-differences', `/stock/transfer-differences${stockQs(f)}`, enabled, true);
