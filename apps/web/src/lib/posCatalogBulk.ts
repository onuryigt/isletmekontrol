/**
 * Katalogda toplu ürün işlemleri (taşı, arşivle, arşivden çıkar), ürün
 * ayrıntısında panelden günlük satış sınırı ve ürünün rapor grupları.
 */
import { ApiError } from '../api/client';
import { financeQs } from './finance';
import type { MenuItem } from './pos';
import { POS_MENU_INVALIDATE } from './posPanel';
import { useAccountMutation, useAccountQuery } from './queries';
import { type ReportGroup, SALES_REPORT_INVALIDATE } from './salesReports';
import { currentLocale, t as translate, tx } from '../i18n';

// ---- Toplu işlemler ----

export interface BulkSkip {
  id: string;
  name: string;
  reason: string;
}
export interface BulkArchiveResult {
  archived: number;
  ids: string[];
}
export interface BulkRestoreResult {
  restored: number;
  ids: string[];
  skipped: BulkSkip[];
}

/** Bir istekte en çok bu kadar ürün gönderilir; yeni sunucu kendi sınırını `MenuAdmin.bulkMax` ile söyler. */
export const BULK_MAX = 500;

export const useBulkMove = () =>
  useAccountMutation((api, v: { businessId: string; ids: string[]; menuCategoryId: string }) => api.post<{ moved: number; category: string }>('/pos/menu/items/bulk-move', v), POS_MENU_INVALIDATE);
export const useBulkArchive = () =>
  useAccountMutation((api, v: { businessId: string; ids: string[] }) => api.post<BulkArchiveResult>('/pos/menu/items/bulk-archive', v), POS_MENU_INVALIDATE);
export const useBulkUnarchive = () =>
  useAccountMutation((api, v: { businessId: string; ids: string[] }) => api.post<BulkRestoreResult>('/pos/menu/items/bulk-unarchive', v), POS_MENU_INVALIDATE);

// ---- Toplu düzenleme ve şube farklarını merkeze döndürme ----

/** Ürünler: ya kimlik listesi ya da kategori (alt kategorileriyle). */
export type BulkTarget = { ids: string[] } | { categoryId: string };

/** Yalnız gönderilen alan değişir; `available` ve altındakiler yalnız `branchId` ile gider. */
export interface BulkEditSet {
  active?: boolean;
  favorite?: boolean;
  courseNo?: number | null;
  description?: string | null;
  stationIds?: string[];
  addGroupIds?: string[];
  removeGroupIds?: string[];
  available?: boolean;
  /** null: ürünün kendi oranı. */
  branchTaxRateBp?: number | null;
  /** Şubedeki doğrudan yazıcılar, tam liste. */
  branchPrinterIds?: string[];
  hideGroupIds?: string[];
  showGroupIds?: string[];
}
export type BulkEditBody = BulkTarget & { businessId: string; branchId?: string; set: BulkEditSet; expected?: number };
export interface BulkEditResult {
  scope: 'BUSINESS' | 'BRANCH';
  branchId: string | null;
  selected: number;
  changed: number;
  unchanged: number;
  /** Alan başına değişecek ürün. */
  fields: Partial<Record<keyof BulkEditSet, number>>;
}
export type ResetPart = 'PRICE' | 'AVAILABLE' | 'TAX';
export type BranchResetBody = BulkTarget & { businessId: string; branchIds: string[]; parts: ResetPart[]; reason?: string; expected?: number };
export interface BranchResetResult {
  /** Ürün × şube sayısı; kayıtta `expected` buna bakar. */
  changed: number;
  prices: number;
  availability: number;
  taxes?: number;
  /** Seçilmediği için yerinde kalan şube KDV oranı. */
  taxesKept?: number;
  branches: { id: string; name: string; cells: number }[];
  batchId: string | null;
}
export interface BranchResetBatch {
  id: string;
  reason: string | null;
  createdByName: string | null;
  createdAt: string;
  items: number;
  prices: number;
  availability: number;
  taxes?: number;
}
export interface BranchResetUndo {
  prices: number;
  availability: number;
  taxes?: number;
  skipped: string[];
}

const BRANCH_RESET_INVALIDATE = [...POS_MENU_INVALIDATE, 'pos-branch-reset', 'pos-price-history'];
export const useBulkEditPreview = () => useAccountMutation((api, v: BulkEditBody) => api.post<BulkEditResult>('/pos/menu/items/bulk-edit/preview', v), []);
/** `pos6`: istasyon ekranlarının okuduğu yönlendirmeler. */
export const useBulkEdit = () => useAccountMutation((api, v: BulkEditBody) => api.post<BulkEditResult>('/pos/menu/items/bulk-edit', v), [...POS_MENU_INVALIDATE, 'pos-option-groups', 'pos6']);
export const useBranchResetPreview = () => useAccountMutation((api, v: BranchResetBody) => api.post<BranchResetResult>('/pos/menu/items/branch-reset/preview', v), []);
export const useBranchReset = () => useAccountMutation((api, v: BranchResetBody) => api.post<BranchResetResult>('/pos/menu/items/branch-reset', v), BRANCH_RESET_INVALIDATE);
export const useLastBranchReset = (businessId: string, enabled: boolean) =>
  useAccountQuery<{ batch: BranchResetBatch | null }>('pos-branch-reset', `/pos/menu/branch-resets/last${financeQs({ businessId })}`, enabled, [businessId]);
export const useUndoBranchReset = () => useAccountMutation((api, id: string) => api.post<BranchResetUndo>(`/pos/menu/branch-resets/${id}/undo`, {}), BRANCH_RESET_INVALIDATE);
/** Ön izlemeden sonra katalog değişmiş; hiçbir şey yazılmadı, yeniden onay istenir. */
export const isStale = (error: unknown) => error instanceof ApiError && error.code === 'POS_BULK_STALE';

/** "3 ürün seçildi" */
export const selectedText = (n: number) => translate('{n} ürün seçildi', { n: n.toLocaleString(currentLocale()) });

/** Görünen satırlardaki seçim: süzgeç değişince görünmeyenler sayılmaz. */
export function visibleSelection(selected: ReadonlySet<string>, items: Pick<MenuItem, 'id'>[]) {
  return items.filter((i) => selected.has(i.id)).map((i) => i.id);
}

/** Tümünü seç kutusu: hepsi seçiliyse temizler, değilse görünenlerin hepsini ekler. */
export function toggleAll(selected: ReadonlySet<string>, items: Pick<MenuItem, 'id'>[]): Set<string> {
  const next = new Set(selected);
  const all = items.length > 0 && items.every((i) => next.has(i.id));
  for (const i of items) {
    if (all) next.delete(i.id);
    else next.add(i.id);
  }
  return next;
}

export function toggleOne(selected: ReadonlySet<string>, id: string): Set<string> {
  const next = new Set(selected);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
}

/** Arşivden çıkarma sonucu, tek cümle. */
export function restoreText(r: BulkRestoreResult) {
  if (!r.skipped.length) return translate('{restored} ürün arşivden çıkarıldı.', { restored: r.restored });
  return translate('{restored} ürün arşivden çıkarıldı, {n} ürün atlandı.', { restored: r.restored, n: r.skipped.length });
}

// ---- Günlük satış sınırı ----

export const WEEK_DAYS = [tx('Pazartesi'), tx('Salı'), tx('Çarşamba'), tx('Perşembe'), tx('Cuma'), tx('Cumartesi'), tx('Pazar')] as const;
export const WEEK_SHORT = [tx('Pzt'), tx('Sal'), tx('Çar'), tx('Per'), tx('Cum'), tx('Cmt'), tx('Paz')] as const;

export interface BranchDailyLimit {
  branchId: string;
  branchName: string;
  /** Pazartesiden pazara; 0 sınırsız. */
  limits: number[];
  /** Bugün kalan; bugün sınır yoksa null. */
  remaining: number | null;
  canEdit: boolean;
}

export const useItemDailyLimits = (itemId: string, enabled = true) =>
  useAccountQuery<{ branches: BranchDailyLimit[] }>('pos-item-daily-limits', `/pos/menu/items/${itemId}/daily-limits`, enabled, [itemId]);
export const useSaveDailyLimit = (itemId: string) =>
  useAccountMutation((api, v: { branchId: string; limits: number[] }) => api.put<{ branches: BranchDailyLimit[] }>(`/pos/menu/items/${itemId}/daily-limits`, v), ['pos-item-daily-limits']);

/** "Sınır yok", "Her gün 20", ya da "Pzt 20 · Cum 40" (sınırsız günler yazılmaz). */
export function limitSummary(limits: number[]) {
  if (!limits.some(Boolean)) return translate('Sınır yok');
  if (limits.every((l) => l === limits[0])) return translate('Her gün {n}', { n: limits[0].toLocaleString(currentLocale()) });
  return limits.map((l, i) => (l ? `${WEEK_SHORT[i]} ${l.toLocaleString(currentLocale())}` : null)).filter(Boolean).join(' · ');
}

/** Form alanı → sayı; boş 0 (sınırsız), geçersiz null. */
export function parseLimit(v: string): number | null {
  const t = v.trim();
  if (!t) return 0;
  if (!/^\d{1,5}$/.test(t)) return null;
  return Number(t);
}

// ---- Rapor grupları ----

/** Ürünün rapor grubu kaydı: kısa kodla bağlıysa kod, değilse ad (sunucu anahtarı aynı kuralla üretir). */
export function groupItemOf(item: Pick<MenuItem, 'name' | 'productKey'>): { name: string; code?: string } {
  return item.productKey.startsWith('c:') ? { name: item.name, code: item.productKey.slice(2) } : { name: item.name };
}

export const inGroup = (g: Pick<ReportGroup, 'items'>, productKey: string) => g.items.some((i) => i.key === productKey);

/** Grubu kaydetme gövdesi: ürünü ekler ya da çıkarır, diğer üyeler korunur. */
export function groupBody(g: ReportGroup, item: Pick<MenuItem, 'name' | 'productKey'>, add: boolean) {
  const others = g.items.filter((i) => i.key !== item.productKey).map((i) => ({ name: i.name, ...(i.key.startsWith('c:') && { code: i.key.slice(2) }) }));
  return {
    reportType: g.reportType,
    name: g.name,
    accountingCode: g.accountingCode ?? undefined,
    description: g.description ?? undefined,
    items: add ? [...others, groupItemOf(item)] : others,
  };
}

export const useSaveReportGroup = () =>
  useAccountMutation((api, v: { id: string; body: ReturnType<typeof groupBody> }) => api.patch<ReportGroup>(`/sales-report-groups/${v.id}`, v.body), SALES_REPORT_INVALIDATE);
