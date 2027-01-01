/**
 * Fiyat versiyonları: ayar, liste, taslak kalemleri, yayın (hemen ya da ileri
 * tarih), zamanlamayı kaldırma, etki analizi. Tutarlar kuruş, KDV dahil.
 */
import { useQuery } from '@tanstack/react-query';

import { financeQs } from './finance';
import { useSession } from './session';
import type { Status } from '../components/ui';
import { currentLocale, t as translate, tx, signMark } from '../i18n';

export type VersionStatus = 'DRAFT' | 'SCHEDULED' | 'PUBLISHED' | 'FAILED' | 'DISCARDED';

export const PRICE_VERSIONS_PATH = '/panel/satis-ekrani/fiyat-versiyonlari';
export const priceVersionPath = (id: string) => `${PRICE_VERSIONS_PATH}/${id}`;

export const VERSION_STATUSES: VersionStatus[] = ['DRAFT', 'SCHEDULED', 'PUBLISHED', 'FAILED', 'DISCARDED'];
export const VERSION_STATUS_LABEL: Record<VersionStatus, string> = {
  DRAFT: tx('Taslak'),
  SCHEDULED: tx('Zamanlandı'),
  PUBLISHED: tx('Yayında'),
  FAILED: tx('Başarısız'),
  DISCARDED: tx('Atıldı'),
};
export const VERSION_STATUS_BADGE: Record<VersionStatus, Status> = {
  DRAFT: 'info',
  SCHEDULED: 'behind',
  PUBLISHED: 'ontrack',
  FAILED: 'critical',
  DISCARDED: 'locked',
};

export interface PriceVersion {
  id: string;
  businessId: string;
  number: number;
  name: string | null;
  status: VersionStatus;
  effectiveAt: string | null;
  publishedAt: string | null;
  failure: string | null;
  createdByName: string | null;
  publishedByName: string | null;
  createdAt: string;
  updatedAt: string;
  itemCount: number;
  /** Son 7 günde yayınlananda kaç kasanın yeni fiyatları aldığı. Eski yanıtta yok. */
  reach?: { reached: number; waiting: number; total: number } | null;
}

export interface PriceVersionList {
  enabled: boolean;
  draftId: string | null;
  versions: PriceVersion[];
}

export interface PriceVersionLine {
  id: string;
  itemId: string;
  name: string;
  code: string | null;
  category: string | null;
  archived: boolean;
  branchId: string | null;
  branchName: string | null;
  oldPrice: number;
  newPrice: number;
  currentPrice: number;
  /** Şube kaleminde şube şu an merkez fiyatını kullanıyor. */
  inherited: boolean;
  schedule: 'PENDING' | 'APPLIED' | 'CANCELLED' | null;
  /** menu2: doluysa kanal fiyatı kalemi (şubeye göre; ör. paket servis). Eski yanıtta yok. */
  channel?: string | null;
}

export interface PriceVersionDetail {
  version: PriceVersion;
  enabled: boolean;
  maxScheduleDays: number;
  branches: { id: string; name: string }[];
  items: PriceVersionLine[];
}

export type ImpactWarning =
  | { code: 'BIG_CHANGE'; count: number }
  | { code: 'INHERITED_BRANCHES'; branches: number; lines: number }
  | { code: 'OWN_PRICE_UNCHANGED'; branches: number; lines: number }
  | { code: 'NO_CHANGE'; count: number }
  | { code: 'CHANNEL_NOT_COMPUTED'; count: number };

export interface PriceVersionImpact {
  days: number;
  lines: { id: string; currentPrice: number; newPrice: number; unitDelta: number; changePct: number | null; big: boolean; quantity: number; impact: number; affectedBranches: number; ownPriceBranches: number; computed?: boolean }[];
  total: { quantity: number; before: number; after: number; impact: number; changePct: number | null };
  warnings: ImpactWarning[];
}

/** Kapsam sekmesi: hepsi, merkez (varsayılan) fiyatı, kanal fiyatları ya da tek şube. */
export type LineScope = 'all' | 'base' | 'channel' | string;

/** menu2: fiyat versiyonuna yazılabilen satış kanalları (sunucudaki `CHANNELS`). */
export const PRICE_CHANNELS = ['DELIVERY', 'TAKEAWAY', 'DINE_IN', 'QR_ORDER', 'GETIR', 'YEMEKSEPETI', 'DELIVERY_HERO', 'TRENDYOL', 'MIGROS', 'FUUDY', 'MOBILE'] as const;
export const CHANNEL_LABEL: Record<string, string> = {
  DELIVERY: tx('Paket servis'),
  TAKEAWAY: tx('Gel-al'),
  DINE_IN: tx('Salon'),
  QR_ORDER: tx('QR sipariş'),
  GETIR: 'Getir',
  YEMEKSEPETI: 'Yemeksepeti',
  DELIVERY_HERO: 'Delivery Hero',
  TRENDYOL: 'Trendyol Yemek',
  MIGROS: 'Migros Yemek',
  FUUDY: 'Fuudy',
  MOBILE: tx('Mobil uygulama'),
};
export const channelLabel = (c: string) => CHANNEL_LABEL[c] ?? c;

/** Kalemin kapsam metni: "Merkez fiyatı", "Kadıköy", "Kadıköy · Paket servis". */
export function lineScopeText(l: Pick<PriceVersionLine, 'branchId' | 'branchName' | 'channel'>): string {
  if (!l.branchId) return translate('Merkez fiyatı');
  const b = l.branchName ?? translate('Kapatılmış şube');
  return l.channel ? `${b} · ${channelLabel(l.channel)}` : b;
}

/** Kalem girişi sorunu (istemci): kanal fiyatı şubesiz girilmez. */
export function lineInputProblem(v: { branchId: string | null; channel: string | null; price: number | null }): string | null {
  if (v.channel && !v.branchId) return translate('Kanal fiyatı şubeye göredir; önce şube seçin.');
  if (v.price === null || v.price < 0) return translate('Yeni fiyatı TL olarak yazın.');
  return null;
}

export function versionTitle(v: Pick<PriceVersion, 'number' | 'name'>): string {
  return v.name ? `#${v.number} · ${v.name}` : translate('Versiyon #{no}', { no: v.number });
}

/** Yüzde değişim metni: "+%12,5", "−%3", şu anki fiyat 0 ise "yeni". */
export function pctText(pct: number | null): string {
  if (pct === null) return translate('yeni');
  if (pct === 0) return '%0';
  const abs = Math.abs(pct).toLocaleString(currentLocale(), { maximumFractionDigits: 1 });
  return `${signMark(pct > 0 ? '+' : '−')}%${abs}`;
}

export function changePct(before: number, after: number): number | null {
  if (before === 0) return null;
  return Math.round(((after - before) * 1000) / before) / 10;
}

/** Arama ve kapsam süzgeci: ürün adı, kodu, kategorisi ve şube adı (Türkçe harf duyarsız). */
export function filterLines(lines: PriceVersionLine[], query: string, scope: LineScope): PriceVersionLine[] {
  const q = query.trim().toLocaleLowerCase('tr');
  return lines.filter((l) => {
    if (scope === 'base' && l.branchId) return false;
    if (scope === 'channel' && !l.channel) return false;
    if (scope !== 'all' && scope !== 'base' && scope !== 'channel' && l.branchId !== scope) return false;
    if (!q) return true;
    return [l.name, l.code, l.category, l.branchName, l.channel ? channelLabel(l.channel) : null].some((s) => !!s && s.toLocaleLowerCase('tr').includes(q));
  });
}

/** Uyarı metinleri (yayın penceresinde). */
export function warningText(w: ImpactWarning): string {
  switch (w.code) {
    case 'BIG_CHANGE':
      return translate('{count} kalemde fiyat %20 ya da daha fazla değişiyor. Tutarları bir kez daha kontrol edin.', { count: w.count });
    case 'INHERITED_BRANCHES':
      return translate('{lines} merkez fiyatı değişikliği, kendi fiyatı olmayan {branches} şubeyi birlikte etkiler.', { lines: w.lines, branches: w.branches });
    case 'OWN_PRICE_UNCHANGED':
      return translate('{lines} üründe kendi fiyatı olan {branches} şubenin fiyatı değişmez (merkez fiyatını kullanmıyorlar).', { lines: w.lines, branches: w.branches });
    case 'NO_CHANGE':
      return translate('{count} kalemin yeni fiyatı şu anki fiyatla aynı; yayında bir şey değiştirmez.', { count: w.count });
    case 'CHANNEL_NOT_COMPUTED':
      return translate('{count} kanal fiyatı kaleminin ciro etkisi hesaplanamadı: salon, gel-al ve QR satışlarında kayıt fiyatın hangi kanaldan geldiğini ayırmıyor. Birim fark gösterilir; paket servis ve platform kalemleri hesaba katıldı.', { count: w.count });
  }
}

/** `datetime-local` değeri ileri tarih ve sınır içinde mi; sorun varsa metni. */
export function scheduleProblem(iso: string | null, maxDays: number, now = Date.now()): string | null {
  if (!iso) return translate('Geçerli bir tarih ve saat girin.');
  const t = new Date(iso).getTime();
  if (t <= now) return translate('Yayın zamanı gelecekte olmalı.');
  if (t > now + maxDays * 86_400_000) return translate('Yayın en çok {maxDays} gün sonrası için zamanlanır.', { maxDays });
  return null;
}

export const PRICE_VERSIONS_INVALIDATE = ['pos-price-versions', 'pos-price-version', 'pos-price-version-impact', 'pos-menu'];

/** Açık kasalar yeni fiyatları alana kadar liste ve ayrıntı bu aralıkla yenilenir. */
export const REACH_REFRESH_MS = 10_000;

function useVersionQuery<T>(name: string, path: string, enabled = true) {
  const { api, accountId } = useSession();
  return useQuery({ queryKey: [name, accountId, path], queryFn: () => api.get<T>(path), enabled: !!accountId && enabled });
}

export const usePriceVersioning = (businessId: string | undefined, enabled = true) =>
  useVersionQuery<{ enabled: boolean }>('pos-price-versions', `/pos/price-versions/setting${financeQs({ businessId })}`, enabled && !!businessId);
export function usePriceVersions(businessId: string | undefined, status: VersionStatus | '') {
  const { api, accountId } = useSession();
  const path = `/pos/price-versions${financeQs({ businessId, status: status || undefined })}`;
  return useQuery({
    queryKey: ['pos-price-versions', accountId, path],
    queryFn: () => api.get<PriceVersionList>(path),
    enabled: !!accountId && !!businessId,
    refetchInterval: ({ state }) => (state.data?.versions.some((v) => v.reach?.waiting) ? REACH_REFRESH_MS : false),
  });
}
export const usePriceVersion = (id: string | undefined) => useVersionQuery<PriceVersionDetail>('pos-price-version', `/pos/price-versions/${id}`, !!id);
export const usePriceVersionImpact = (id: string | undefined, days: number, enabled = true) =>
  useVersionQuery<PriceVersionImpact>('pos-price-version-impact', `/pos/price-versions/${id}/impact${financeQs({ days })}`, enabled && !!id);
