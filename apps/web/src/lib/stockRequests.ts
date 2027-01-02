/**
 * Ürün talepleri: şubenin ya da deponun başka bir depodan ürün istemesi,
 * tedarik eden tarafın onayı ya da reddi, talepleri birleştirme ve onaylı
 * talepleri depo transferine dönüştürme (sevk). Miktarlar satırın birimiyle,
 * mevcutlar tedarik deposunun stok birimiyle gelir.
 */
import { keepPreviousData, useQueries, useQuery } from '@tanstack/react-query';

import { useSession } from './session';
import { stockQs, type UnitFamily } from './stock';
import { STOCK2_INVALIDATE } from './stock2';
import type { CatalogOrder, RequestPricing, Violation } from './requestRules';
import { t, tx } from '../i18n';
import type { SafePost } from './safePost';

export type RequestStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED' | 'PARTIAL' | 'SHIPPED' | 'RECEIVED';
export type RequestRole = 'REQUESTER' | 'SUPPLIER' | 'BOTH';
export type RequestDirection = 'IN' | 'OUT';

export const REQUEST_STATUS_LABEL: Record<RequestStatus, string> = {
  PENDING: tx('Onay bekliyor'),
  APPROVED: tx('Onaylandı'),
  PARTIAL: tx('Kısmen sevk edildi'),
  SHIPPED: tx('Sevk edildi'),
  RECEIVED: tx('Teslim alındı'),
  REJECTED: tx('Reddedildi'),
  CANCELLED: tx('Geri çekildi'),
};

/** Durum rengi (MUI renk adı). */
export const REQUEST_STATUS_COLOR: Record<RequestStatus, 'warning' | 'info' | 'primary' | 'success' | 'default' | 'error'> = {
  PENDING: 'warning',
  APPROVED: 'info',
  PARTIAL: 'primary',
  SHIPPED: 'primary',
  RECEIVED: 'success',
  REJECTED: 'error',
  CANCELLED: 'default',
};

export interface RequestCan {
  edit: boolean;
  cancel: boolean;
  approve: boolean;
  reject: boolean;
  revert: boolean;
  ship: boolean;
  merge: boolean;
  archive?: boolean;
  unarchive?: boolean;
}

export interface RequestTransferRef {
  id: string;
  documentNo: string;
  status: string;
  hasDifference: boolean;
}

export interface RequestView {
  id: string;
  documentNo: string;
  status: RequestStatus;
  statusLabel: string;
  /** Sevklerinden en az biri hazırlanıyor, henüz gönderilmedi. */
  preparing?: boolean;
  createdAt: string;
  neededDate: string | null;
  branchId: string;
  branchName: string;
  businessName: string;
  warehouseId: string;
  warehouseName: string;
  supplyBranchId: string;
  supplyBranchName: string;
  supplyBusinessName: string;
  supplyWarehouseId: string;
  supplyWarehouseName: string;
  crossBusiness: boolean;
  note: string | null;
  requestedByName: string;
  decidedAt: string | null;
  decidedByName: string | null;
  decisionNote: string | null;
  mergedIntoId: string | null;
  transfer: RequestTransferRef | null;
  lineCount: number;
  role: RequestRole;
  can: RequestCan;
  ruleWarningCount?: number;
  archivedAt?: string | null;
  archivedByName?: string | null;
}

export interface RequestList {
  from: string;
  to: string;
  items: RequestView[];
  total: { count: number; pending: number; approved: number; partial?: number; shipped: number };
  canCreate: boolean;
  canSupply: boolean;
  /** Sipariş kuralı yazabilir; anahtar hiç gelmezse sunucu kuralları, tutarı ve arşivi bilmez. */
  canManageRules?: boolean;
}

export interface RequestLine {
  id: string;
  productId: string;
  productName: string;
  productCode: string;
  unitId: string;
  unit: string;
  stockUnit: string;
  quantity: number;
  approvedQuantity: number | null;
  /** Sevk edilen (satırın birimiyle) ve sevk bekleyen kalan. */
  shippedQuantity?: number;
  remaining?: number;
  /** Tedarik deposundaki mevcut, stok birimiyle. */
  available: number;
  note: string | null;
  /** Bu talep gidince kalacak; eksi olabilir, kapanmış talepte null. */
  stockAfter?: number | null;
  /** Aynı depodan onaylanıp gitmemiş öteki talepler; yalnız tedarik eden görür. */
  reserved?: number | null;
  stockAfterReserved?: number | null;
  /** Satır biriminin stok birimi karşılığı. */
  stockRatio?: number;
  unitPrice?: number | null;
  lineTotal?: number | null;
}

export interface RequestDetail extends RequestView {
  merged: { id: string; documentNo: string }[];
  lines: RequestLine[];
  ruleWarnings?: Violation[];
  pricing?: RequestPricing | null;
  /** Sunucu paylaşım önerisi verebilir. */
  canShare?: boolean;
  /** Eksiği taşıyan taslak ve bu talebin geldiği belge. */
  nextShipment?: { id: string; documentNo: string; status: RequestStatus } | null;
  carriedFrom?: { type: 'REQUEST' | 'TRANSFER'; id: string; documentNo: string } | null;
}

export interface RequestSource {
  id: string;
  name: string;
  branchId: string;
  branchName: string;
  businessId: string;
  businessName: string;
  sameBranch: boolean;
  crossBusiness: boolean;
  requestableCount: number;
}

export interface CatalogProduct {
  id: string;
  name: string;
  code: string;
  categoryName: string;
  barcodes: string[];
  /** Varsayılan talep birimi. */
  unitId: string;
  stockUnitId: string;
  stockUnit: string;
  family: UnitFamily;
  available: number;
  /** Koli katı, stok birimiyle. */
  packQuantity?: number | null;
  /** `unitId` birimiyle; kişi maliyet görmüyorsa null. */
  unitPrice?: number | null;
}

export interface CatalogUnit {
  id: string;
  name: string;
  abbreviation: string;
  family: UnitFamily;
}

export interface RequestCatalog {
  items: CatalogProduct[];
  units: CatalogUnit[];
  order?: CatalogOrder | null;
  pricesCurrency?: string;
}

export interface ShipResult {
  transfers: { transferId: string; transferNo: string; requests: { id: string; documentNo: string; partial?: boolean }[] }[];
}

export interface PendingDemand {
  supplyWarehouseId: string;
  supplyWarehouseName: string;
  productId: string;
  productName: string;
  productCode: string;
  unit: string;
  quantity: number;
  approved: number;
  pending: number;
  available: number;
  shortage: number;
  requestCount: number;
  requestIds: string[];
  branches: string[];
  neededDate: string | null;
  /** Ürünün son alındığı tedarikçi (satın almaya geçişte varsayılan). */
  lastSupplierId?: string | null;
}

export interface ShareBranch {
  branchId: string;
  branchName: string;
  /** Önerilen ve istenen, ürünün stok birimiyle. */
  quantity: number;
  asked: number;
  /** Bunun önceki onaydan sonraki sevkiyata bırakılan kısmı. */
  carried?: number;
  /** Şube koliyle istediyse payının katı olan koli (stok birimiyle). */
  packQuantity?: number | null;
  perDay: number | null;
  daysNow: number | null;
  daysAfter: number | null;
  /** Kişi bu şubenin stoğunu görmüyor. */
  hidden: boolean;
  /** Satır miktarı satırın kendi birimiyle. */
  requests: { id: string; documentNo: string; asked: number; lines: { lineId: string; quantity: number }[] }[];
}

/** Bekleyen taleplere yetmeyen ürün. */
export interface ShareItem {
  productId: string;
  productName: string;
  unit: string;
  free: number;
  reserved: number;
  asked: number;
  packQuantity: number | null;
  /** Tedarik eden şubenin kendi kullanımı için kalan. */
  keep: Omit<ShareBranch, 'asked' | 'hidden' | 'requests'> | null;
  branches: ShareBranch[];
}

export type ShareQuery = { requestId: string } | { supplyWarehouseId: string; productId: string };

export interface PendingDemandList {
  canShare?: boolean;
  items: PendingDemand[];
  total: { products: number; short: number; requests: number };
}

export interface RequestFilter {
  from?: string;
  to?: string;
  businessId?: string;
  branchId?: string;
  direction?: string;
  status?: string;
  warehouseId?: string;
  q?: string;
  archived?: boolean;
}

export interface DemandFilter {
  supplyWarehouseId?: string;
  businessId?: string;
  branchId?: string;
  includePending?: boolean;
}

export interface RequestLineInput {
  productId: string;
  quantity: number;
  unitId: string;
  note?: string;
}

export interface RequestCreateBody {
  warehouseId: string;
  supplyWarehouseId: string;
  neededDate?: string;
  note?: string;
  lines: RequestLineInput[];
  /** `false`: uyarı varsa kaydetmeden sorulur. */
  confirmRules?: boolean;
}

export interface RequestUpdateBody {
  neededDate?: string;
  note?: string;
  lines: RequestLineInput[];
  /** `false`: uyarı varsa kaydetmeden sorulur. */
  confirmRules?: boolean;
}

export interface ApproveBody {
  lines?: { lineId: string; approvedQuantity: number }[];
  note?: string;
  /** Düşürülen miktar sevke hazır yeni taslak olur. */
  deferShortage?: boolean;
}

export interface ShipBody {
  ids: string[];
  transferDate?: string;
  note?: string;
  force?: boolean;
  /** Kısmi sevk: satır başına şimdi gönderilecek miktar (satırın birimiyle). */
  lines?: { lineId: string; quantity: number; shippedBefore: number; lots?: { lotId: string; quantity: number }[] }[];
  /** `false`: son kullanması yakın partide sunucu önce sorar (409 `LOT_SHORT_LIFE`). */
  confirmShortLife?: boolean;
  prepare?: boolean;
  plannedAt?: string | null;
  vehicle?: string | null;
  route?: string | null;
  sourceDecides?: boolean;
}

/** Sayfayı açabilen izinler. */
export const REQUEST_READERS = ['STOCK_VIEW', 'STOCK_TRANSFER', 'STOCK_REQUEST'] as const;

export const REQUEST_PATH = '/panel/stok/urun-talepleri';

/** Talepler transferi, stok bakiyesini ve birbirini etkiler. */
export const REQUEST_INVALIDATE = [...STOCK2_INVALIDATE, 'stock-requests', 'stock-request', 'stock-request-demands', 'stock-request-catalog', 'stock-request-share'];

export const REQUEST_API = '/stock/product-requests';
const BASE = REQUEST_API;

export const requestPaths = {
  list: (f: RequestFilter) => `${BASE}${stockQs(f)}`,
  export: (f: RequestFilter) => `${BASE}/export${stockQs(f)}`,
  detail: (id: string) => `${BASE}/${id}`,
  sources: (warehouseId: string) => `${BASE}/sources${stockQs({ warehouseId })}`,
  catalog: (supplyWarehouseId: string, warehouseId?: string) => `${BASE}/catalog${stockQs({ supplyWarehouseId, warehouseId })}`,
  share: (q: ShareQuery) => `${BASE}/share${stockQs({ ...q })}`,
  demands: (f: DemandFilter) => `${BASE}/pending-demands${stockQs({ ...f, includePending: f.includePending === undefined ? undefined : String(f.includePending) })}`,
  demandsExport: (f: DemandFilter) => `${BASE}/pending-demands/export${stockQs({ ...f, includePending: f.includePending === undefined ? undefined : String(f.includePending) })}`,
};

function useQ<T>(name: string, path: string, enabled = true, keep = false) {
  const { api, accountId } = useSession();
  return useQuery({
    queryKey: [name, accountId, path],
    queryFn: () => api.get<T>(path),
    enabled: !!accountId && enabled,
    placeholderData: keep ? keepPreviousData : undefined,
  });
}

export const useProductRequests = (f: RequestFilter) => useQ<RequestList>('stock-requests', requestPaths.list(f), true, true);
/** Birden çok talebin ayrıntısı (çoklu seçimde satır satır kısmi sevk için). */
export function useProductRequestDetails(ids: string[], enabled = true) {
  const { api, accountId } = useSession();
  return useQueries({
    queries: ids.map((id) => ({
      queryKey: ['stock-request', accountId, requestPaths.detail(id)],
      queryFn: () => api.get<RequestDetail>(requestPaths.detail(id)),
      enabled: !!accountId && enabled,
    })),
  });
}

export const useProductRequest = (id: string | null) => useQ<RequestDetail>('stock-request', requestPaths.detail(id ?? ''), !!id);
export const useRequestSources = (warehouseId: string) => useQ<{ items: RequestSource[] }>('stock-request-sources', requestPaths.sources(warehouseId), !!warehouseId);
export const useRequestCatalog = (supplyWarehouseId: string, warehouseId?: string) => useQ<RequestCatalog>('stock-request-catalog', requestPaths.catalog(supplyWarehouseId, warehouseId), !!supplyWarehouseId);
export const usePendingDemands = (f: DemandFilter, enabled = true) => useQ<PendingDemandList>('stock-request-demands', requestPaths.demands(f), enabled, true);
export const useRequestShare = (q: ShareQuery) => useQ<{ items: ShareItem[] }>('stock-request-share', requestPaths.share(q));

type Api = ReturnType<typeof useSession>['api'];

/** Yazma çağrıları; `useAccountMutation` ile birlikte kullanılır. */
export const requestApi = {
  /** Kural onayı isteğin kimliğini değiştirmez. */
  create: (safe: SafePost, api: Api, body: RequestCreateBody) => safe.post<RequestDetail>(api, REQUEST_API, body, { ...body, confirmRules: undefined }),
  update: (api: Api, id: string, body: RequestUpdateBody) => api.put<RequestDetail>(`${BASE}/${id}`, body),
  approve: (api: Api, id: string, body: ApproveBody) => api.post<RequestDetail>(`${BASE}/${id}/approve`, body),
  reject: (api: Api, id: string, reason: string) => api.post<RequestDetail>(`${BASE}/${id}/reject`, { reason }),
  revert: (api: Api, id: string) => api.post<RequestDetail>(`${BASE}/${id}/revert`, {}),
  cancel: (api: Api, id: string, note?: string) => api.post<RequestDetail>(`${BASE}/${id}/cancel`, note ? { note } : {}),
  merge: (api: Api, ids: string[]) => api.post<RequestDetail>(`${BASE}/merge`, { ids }),
  archive: (api: Api, ids: string[], archived: boolean) => api.post<{ ids: string[] }>(`${BASE}/${archived ? 'archive' : 'unarchive'}`, { ids }),
  ship: (api: Api, body: ShipBody) => api.post<ShipResult>(`${BASE}/ship`, body),
};

/** Seçili taleplerden sevk edilebilenler (onaylı ve `can.ship`). */
export function shippableIds(items: RequestView[], selected: ReadonlySet<string>): string[] {
  return items.filter((r) => selected.has(r.id) && (r.status === 'APPROVED' || r.status === 'PARTIAL') && r.can.ship).map((r) => r.id);
}

/**
 * Seçili taleplerden birleştirilebilenler: onay bekleyen, `can.merge`, aynı
 * talep eden depo ve aynı tedarik deposu. Uygun değilse nedeni döner.
 */
export function mergeable(items: RequestView[], selected: ReadonlySet<string>): { ids: string[]; reason: string | null } {
  const picked = items.filter((r) => selected.has(r.id));
  const ok = picked.filter((r) => r.status === 'PENDING' && r.can.merge);
  if (ok.length < 2) return { ids: [], reason: t('Birleştirmek için en az iki onay bekleyen talep seçin.') };
  const first = ok[0];
  if (ok.some((r) => r.warehouseId !== first.warehouseId || r.supplyWarehouseId !== first.supplyWarehouseId)) {
    return { ids: [], reason: t('Yalnız aynı depodan aynı tedarik deposuna açılmış talepler birleştirilebilir.') };
  }
  return { ids: ok.map((r) => r.id), reason: null };
}
