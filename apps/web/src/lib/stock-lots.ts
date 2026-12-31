/**
 * Partiler (lot), son kullanma takibi ve parti geri çağırma: yanıt tipleri,
 * sorgular ve ekran hesapları. Miktarlar ürünün stok birimiyle, tutarlar kuruşla gelir.
 */
import { keepPreviousData, useQuery } from '@tanstack/react-query';

import { useSession } from './session';
import { stockQs } from './stock';
import { t, tx } from '../i18n';

export type ExpiryState = 'EXPIRED' | 'SOON' | 'OK' | 'NONE';
export type LotState = 'ACTIVE' | 'SOON' | 'EXPIRED' | 'RECALLED' | 'EMPTY' | 'ALL';
export type RecallSource = 'SUPPLIER' | 'INTERNAL' | 'OFFICIAL';
export type RecallDisposition = 'WASTED' | 'RETURNED' | 'RELEASED' | 'SPLIT';

export interface Lot {
  id: string;
  lotNo: string;
  expiryDate: string | null;
  expiryState: ExpiryState;
  daysLeft: number | null;
  /** Son gün elle yazılmadı, ürünün raf ömründen hesaplandı. */
  expiryComputed?: boolean;
  /** Bu partide "yaklaşan" sayılan gün. */
  warnDays?: number;
  product: { id: string; name: string; code: string; unit: string };
  warehouse: { id: string; name: string };
  branch: { id: string; name: string };
  received: number;
  remaining: number;
  value: number | null;
  recalled: boolean;
  recallId: string | null;
  transferred: boolean;
  sourceType: string;
  createdAt: string;
}

export interface LotList {
  today: string;
  soonDays: number;
  summary: { active: number; soon: number; expired: number; recalled: number; soonValue: number; expiredValue: number };
  truncated: boolean;
  items: Lot[];
  untracked: { productId: string; productName: string; warehouseId: string; warehouseName: string; quantity: number; unit: string }[];
}

export interface LotHistoryRow {
  id: string;
  at: string;
  day: string | null;
  type: string | null;
  typeLabel: string;
  sourceType: string;
  sourceId: string | null;
  quantity: number;
  balanceAfter: number;
  by: string;
  note: string | null;
}

export interface LotDetail {
  lot: Lot;
  history: LotHistoryRow[];
  transfers: { id: string; warehouse: { id: string; name: string } | null; branchName: string | null; received: number; remaining: number | null }[];
  recall: { id: string; status: string; reason: string; source: string; sourceLabel: string; openedAt: string } | null;
}

export interface Recall {
  id: string;
  businessId: string;
  product: { id: string; name: string; code: string; unit: string };
  lotNo: string;
  source: RecallSource;
  sourceLabel: string;
  reason: string;
  responsibleName: string;
  status: 'OPEN' | 'CLOSED' | 'CANCELLED';
  disposition: RecallDisposition | null;
  dispositionLabel: string | null;
  disposedQuantity: number | null;
  openedByName: string;
  openedAt: string;
  closedByName: string | null;
  closedAt: string | null;
  closeNote: string | null;
  canClose: boolean;
  openedByMe: boolean;
  photoRequired?: boolean;
  reportNo?: string | null;
  authorityNotifiedOn?: string | null;
  customersNotifiedOn?: string | null;
  canEdit?: boolean;
}

export interface RecallList {
  /** İmha/iade bölmesi, üretim zinciri, bildirim ve yapılacaklar; yoksa sunucu bilmez. */
  acceptsSplit?: boolean;
  openCount: number;
  canManage: boolean;
  items: (Recall & { lotCount: number; remaining: number | null; openTaskCount?: number })[];
}

export interface RecallDetail {
  recall: Recall;
  lots: (Lot & { visible: boolean; usedAfterRecall: number })[];
  branchCount: number;
  remaining: number;
  menuItems: { id: string; name: string; kind: string }[];
}

export const RECALL_SOURCE_OPTIONS: { key: RecallSource; label: string }[] = [
  { key: 'SUPPLIER', label: tx('Tedarikçi bildirimi') },
  { key: 'INTERNAL', label: tx('İç kalite kontrol') },
  { key: 'OFFICIAL', label: tx('Resmî talep') },
];

export const DISPOSITION_OPTIONS: { key: RecallDisposition; label: string; help: string }[] = [
  { key: 'WASTED', label: tx('Kalan miktarı zayi yaz'), help: tx('Her depodaki kalan miktar o partiden zayi olarak düşülür ve zayi listesinde görünür.') },
  { key: 'RETURNED', label: tx('Tedarikçiye iade edildi'), help: tx('Kalan miktar elle düzeltmeyle stoktan düşülür.') },
  { key: 'RELEASED', label: tx('Sorun yok, kullanıma aç'), help: tx('Stok değişmez; parti yeniden satış ve transferde kullanılır.') },
];

export const SPLIT_OPTION = { key: 'SPLIT' as const, label: tx('Bir kısmı imha, bir kısmı iade'), help: tx('Her parti için imha ve iade miktarını yazarsınız; toplamı kalana eşit olmalı.') };

const RESULT_LABEL: Record<RecallDisposition, string> = {
  WASTED: tx('Kalan miktar zayi yazıldı'),
  RETURNED: tx('Kalan miktar tedarikçiye iade edildi'),
  RELEASED: tx('Sorun yok, parti kullanıma açıldı'),
  SPLIT: tx('Kalan miktar imha ve iade arasında bölündü'),
};
/** Kapanış sonucu ve kaynak, panel dilinde; tanınmayan değerde sunucunun metni. */
export const recallResult = (r: Pick<Recall, 'disposition' | 'dispositionLabel'>) => (r.disposition && RESULT_LABEL[r.disposition] ? t(RESULT_LABEL[r.disposition]) : r.dispositionLabel);
export const recallSource = (r: { source: string; sourceLabel: string }) => {
  const o = RECALL_SOURCE_OPTIONS.find((x) => x.key === r.source);
  return o ? t(o.label) : r.sourceLabel;
};

export const LOT_STATE_OPTIONS: { key: LotState; label: string }[] = [
  { key: 'ACTIVE', label: tx('Stokta olanlar') },
  { key: 'SOON', label: tx('Son kullanması yaklaşanlar') },
  { key: 'EXPIRED', label: tx('Son kullanması geçenler') },
  { key: 'RECALLED', label: tx('Geri çağrılanlar') },
  { key: 'EMPTY', label: tx('Tükenenler') },
  { key: 'ALL', label: tx('Tümü') },
];

/** Son kullanma durumunun kısa metni ve rengi. */
export function expiryText(lot: Pick<Lot, 'expiryState' | 'daysLeft'>): { label: string; tone: 'error' | 'warning' | 'success' | 'default' } {
  switch (lot.expiryState) {
    case 'EXPIRED':
      return { label: t('{n} gün geçti', { n: Math.abs(lot.daysLeft ?? 0) }), tone: 'error' };
    case 'SOON':
      return { label: lot.daysLeft === 0 ? t('Bugün bitiyor') : t('{n} gün kaldı', { n: lot.daysLeft ?? 0 }), tone: 'warning' };
    case 'OK':
      return { label: t('{n} gün kaldı', { n: lot.daysLeft ?? 0 }), tone: 'success' };
    default:
      return { label: t('Tarih yok'), tone: 'default' };
  }
}

/** Gün biçimi: 2026-12-24 -> 24.12.2026 */
export const fmtDay = (day: string | null) => (day ? day.split('-').reverse().join('.') : '–');

function useLotQuery<T>(name: string, path: string, enabled = true, keep = false) {
  const { api, accountId } = useSession();
  return useQuery({
    queryKey: [name, accountId, path],
    queryFn: () => api.get<T>(path),
    enabled: !!accountId && enabled,
    placeholderData: keep ? keepPreviousData : undefined,
  });
}

export const useLots = (f: { businessId?: string; branchId?: string; warehouseId?: string; productId?: string; q?: string; state?: LotState; soonDays?: number }, enabled = true) =>
  useLotQuery<LotList>('stock-lots', `/stock/lots${stockQs(f)}`, enabled, true);
/** Bugünkü hızla son gününe kadar bitmeyecek parti. */
export interface LeftoverLot {
  id: string;
  lotNo: string;
  expiryDate: string;
  daysLeft: number;
  product: Lot['product'] & { unitId: string };
  warehouse: { id: string; name: string };
  branch: { id: string; name: string };
  remaining: number;
  leftover: number;
  /** Kalacak miktarın tutarı; maliyeti görmeyene boş. */
  value: number | null;
  perDay: number;
  neededPerDay: number;
  moveTo: { branch: { id: string; name: string }; quantity: number; perDay: number } | null;
}
export interface LotLeftoverList {
  today: string;
  horizonDays: number;
  value: number;
  /** Hızı bilinmediği için hesaplanmayan ürün. */
  unknown: number;
  items: LeftoverLot[];
}
export const useLotLeftover = (f: { businessId?: string; branchId?: string }) => useLotQuery<LotLeftoverList>('stock-lots', `/stock/lots/leftover${stockQs(f)}`);
export const useLot = (id: string | null) => useLotQuery<LotDetail>('stock-lot', `/stock/lots/${id}`, !!id);
export const useRecalls = (f: { businessId?: string; status?: 'OPEN' | 'CLOSED' | 'ALL' }, enabled = true) => useLotQuery<RecallList>('stock-recalls', `/stock/recalls${stockQs(f)}`, enabled, true);
export const useRecall = (id: string | null) => useLotQuery<RecallDetail>('stock-recall', `/stock/recalls/${id}`, !!id);
