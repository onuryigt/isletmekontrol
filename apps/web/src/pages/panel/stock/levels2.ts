/**
 * Stok ikinci tur: şube × ürün matrisi, şubeler geneli kritik liste ve
 * şubeye özel seviyeler için tipler ve sorgular. Sorgu adları "stock-levels"
 * ve "stock-product" ile başlar: stok kaydı değişince birlikte yenilenirler.
 */
import { useAccountQuery } from '../../../lib/queries';
import { type LevelCoverage, stockQs, type UnitRef } from '../../../lib/stock';
import { t, tx } from '../../../i18n';

export type CellStatus = 'CRITICAL' | 'OVER' | 'OK' | 'NONE';

export interface MatrixCell {
  branchId: string;
  quantity: number;
  criticalLevel: number | null;
  maxLevel: number | null;
  overridden: boolean;
  status: CellStatus;
}

export interface MatrixRow {
  productId: string;
  name: string;
  code: string;
  category: { id: string; name: string };
  unit: UnitRef;
  displayUnit: UnitRef | null;
  cells: MatrixCell[];
  total: number;
  criticalCount: number;
  /** Yoksa sunucu arşivli ürün süzgecini tanımaz. */
  archived?: boolean;
}

export interface StockMatrix {
  businessId: string | null;
  businesses: { id: string; name: string }[];
  branches: { id: string; name: string }[];
  categories: { id: string; name: string }[];
  items: MatrixRow[];
  truncated: boolean;
  total: { count: number; criticalCells: number; criticalProducts: number } & LevelCoverage;
}

export interface CriticalRow {
  productId: string;
  name: string;
  code: string;
  category: { id: string; name: string };
  unit: UnitRef;
  displayUnit: UnitRef | null;
  branchId: string;
  branchName: string;
  quantity: number;
  criticalLevel: number;
  maxLevel: number | null;
  criticalSource: 'BRANCH' | 'CARD';
  shortage: number;
  suggestion: number;
  suggestionBasis: 'MAX' | 'CRITICAL';
  lastCost: number | null;
  suggestionValue: number | null;
  /** Miktarın depolara dağılımı; eski sunucu göndermez. */
  warehouses?: { id: string; name: string; quantity: number }[];
}

export interface CrossBranchCritical {
  businessId: string | null;
  branches: { id: string; name: string }[];
  categories: { id: string; name: string }[];
  items: CriticalRow[];
  total: { count: number; productCount: number; branchCount: number; suggestionValue: number; unpricedCount: number } & LevelCoverage;
}

export interface BranchLevelRow {
  branchId: string;
  branchName: string;
  criticalLevel: number | null;
  maxLevel: number | null;
  effectiveCritical: number | null;
  effectiveMax: number | null;
  criticalSource: 'BRANCH' | 'CARD';
  maxSource: 'BRANCH' | 'CARD';
  monitoringOff: boolean;
  quantity: number;
  status: CellStatus;
  canEdit: boolean;
  updatedByName: string | null;
  updatedAt: string | null;
}

export interface BranchLevels {
  product: { id: string; name: string; code: string; archived: boolean; unit: UnitRef; displayUnit: UnitRef | null; criticalLevel: number | null; maxLevel: number | null };
  branches: BranchLevelRow[];
  canEdit: boolean;
}

export interface MatrixFilter {
  businessId?: string;
  categoryId?: string;
  q?: string;
  critical?: boolean;
  archived?: 'include' | 'only';
}

export interface CriticalFilter {
  businessId?: string;
  branchId?: string;
  categoryId?: string;
  q?: string;
}

export const matrixPath = (f: MatrixFilter) => `/stock/levels/matrix${stockQs(f)}`;
export const criticalPath = (f: CriticalFilter) => `/stock/levels/critical${stockQs(f)}`;

export const useStockMatrix = (f: MatrixFilter, enabled = true) => useAccountQuery<StockMatrix>('stock-levels', matrixPath(f), enabled, ['matrix', matrixPath(f)]);
export const useCrossBranchCritical = (f: CriticalFilter, enabled = true) => useAccountQuery<CrossBranchCritical>('stock-levels', criticalPath(f), enabled, ['critical', criticalPath(f)]);
export const useBranchLevels = (productId: string) => useAccountQuery<BranchLevels>('stock-product', `/stock/products/${productId}/branch-levels`, !!productId, ['branch-levels', productId]);

export const STATUS_TEXT: Record<CellStatus, string> = { CRITICAL: tx('Kritik'), OVER: tx('Azaminin üstünde'), OK: tx('Yeterli'), NONE: tx('Hareket yok') };

/** Seviyesi olmayan dolu hücre sunucudan "OK" gelir; ona "yeterli" denmez. */
export const statusText = (status: CellStatus, critical: number | null) => (status === 'OK' && critical === null ? t('Kritik seviye yok') : t(STATUS_TEXT[status]));

/** Sayı → giriş kutusu metni ("2500" → "2500", "2,5"). */
export const qtyText = (n: number | null | undefined) => (n === null || n === undefined ? '' : String(n).replace('.', ','));
