/**
 * D1b (geriye dönük düzeltme): satış kataloğu ekleri — kategori tipi,
 * ürün detay sayfası, katalogda arama ve görünüm tercihleri, son 30 gün
 * satış, toplu fiyatın geri alınması, kişi kartında PIN durumu.
 * Tutarlar kuruş, KDV dahil.
 */
import { useQuery } from '@tanstack/react-query';

import { financeQs } from './finance';
import type { CategoryKind, MenuCategory, MenuItem } from './pos';
import { POS_PATHS } from './posPanel';
import { useSession } from './session';
import { ancestors } from './menuTree';
import { tx } from '../i18n';
import { searchKey } from './searchKey';

// ---- Kategori tipi ----

export const CATEGORY_KINDS: CategoryKind[] = ['MAIN', 'EXTRA', 'EXCLUDED'];
export const CATEGORY_KIND_LABEL: Record<CategoryKind, string> = { MAIN: tx('Ana ürünler'), EXTRA: tx('Ekstralar'), EXCLUDED: tx('Ciro dışı') };
export const CATEGORY_KIND_HINT: Record<CategoryKind, string> = {
  MAIN: tx('Satış ve ciro raporlarında olağan ürün olarak sayılır.'),
  EXTRA: tx('Ek ürünler (sos, ekstra malzeme). Ciroya girer; raporlarda ayrı görülebilir.'),
  EXCLUDED: tx('Depozito, emanet, bağış gibi kalemler. Fişte tahsil edilir ama ciroya girmez.'),
};
export const kindOf = (c: Pick<MenuCategory, 'kind'> | undefined): CategoryKind => c?.kind ?? 'MAIN';

// ---- Adresler ----

/** Ürün detay sayfası: `/panel/satis-ekrani/katalog/urun/:id` (birden çok işletmede `?isletme=`). */
export const itemPath = (id: string, businessId?: string) => `${POS_PATHS.catalog}/urun/${id}${businessId ? `?isletme=${businessId}` : ''}`;
/** Kategori görünümü: katalog listesi `?kategori=` süzgeciyle. */
export const categoryPath = (id: string, businessId: string) => `${POS_PATHS.catalog}?kategori=${id}&isletme=${businessId}`;

// ---- Arama ----

/**
 * Katalog araması: ürünün adı, kodu, barkodları (ek barkodlar dahil) ve
 * kategorisinin (ya da üst kategorisinin) adı. Büyük/küçük harf ve Türkçe
 * harfler (İ/ı) gözetilmez.
 */
export function matchesCatalogSearch(item: Pick<MenuItem, 'name' | 'code' | 'barcode' | 'barcodes' | 'menuCategoryId'>, query: string, categories: Pick<MenuCategory, 'id' | 'name' | 'parentId'>[]): boolean {
  const t = searchKey(query);
  if (!t) return true;
  const has = (s: string | null | undefined) => !!s && searchKey(s).includes(t);
  if (has(item.name) || has(item.code) || has(item.barcode) || (item.barcodes ?? []).some(has)) return true;
  const cat = categories.find((c) => c.id === item.menuCategoryId);
  if (!cat) return false;
  if (has(cat.name)) return true;
  // Derin ağaçta bütün üstler (yalnız doğrudan üst değil).
  return ancestors(categories, cat.id).some((c) => has(c.name));
}

// ---- Satış ekranı görünümü tercihleri ----

export function useCatalogPrefKey() {
  const { accountId, user } = useSession();
  return accountId && user ? `ik.pos.catalog.pref.${accountId}.${user.id}` : null;
}
export interface CatalogPref {
  /** Son açılan katalog sekmesi (adres boşsa bu açılır). */
  view?: 'urunler' | 'toplu' | 'onizleme' | 'subeler' | 'sira' | 'etiketler' | 'alanlar';
  /** Ön izlemede düzenleme kipi açık mı. */
  editPreview?: boolean;
  /** Ürün listesinde görünen sütunlar; yoksa baştaki düzen. */
  columns?: string[];
}

export function readCatalogPref(key: string | null): CatalogPref {
  if (!key) return {};
  try {
    const raw = localStorage.getItem(key);
    const v = raw ? (JSON.parse(raw) as CatalogPref) : {};
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
}

export function writeCatalogPref(key: string | null, patch: CatalogPref) {
  if (!key) return;
  try {
    localStorage.setItem(key, JSON.stringify({ ...readCatalogPref(key), ...patch }));
  } catch {
    // Tarayıcı izin vermezse tercih yalnız bu oturumda kalır.
  }
}

// ---- Yanıtlar ----

export interface ItemSales {
  today?: string;
  days: number;
  quantity: number;
  revenue: number;
  receipts: number;
  daily: { day: string; quantity: number; revenue: number; receipts: number }[];
}

export interface MenuSales {
  days: number;
  items: { itemId: string; quantity: number; revenue: number }[];
}

/** Kasada adı elle yazılıp sık satılan ürün. `itemId`: menüde bu adla ürün var. */
export interface CustomSale { name: string; sales: number; days: number; lastDay: string; /** Her seferinde değişiyorsa boş. */ price: number | null; minPrice: number; maxPrice: number; taxRateBp: number | null; itemId: string | null }

/** Fiyatı satışta sorulan ama hep aynı yazılan ürün. `others`: başka fiyattan satılan. */
export interface SteadyPrice { itemId: string; name: string; price: number; sales: number; days: number; others: number }

/** Kasada okutulup hiçbir üründe bulunamayan barkod. */
export interface UnknownBarcode { barcode: string; scans: number; lastAt: string; branches: string[]; stockName: string | null; /** Stok kartıyla aynı adlı menü ürünü. */ item: { id: string; name: string } | null }

export interface PriceBatch {
  id: string;
  source: 'BULK' | 'IMPORT';
  reason: string | null;
  effectiveFrom: string | null;
  createdByName: string | null;
  createdAt: string;
  itemCount: number;
  priceCount: number;
  taxCount: number;
  scheduledCount: number;
  branchPriceCount?: number;
  branchAvailabilityCount?: number;
}

export interface PriceBatchUndo {
  prices: number;
  taxes: number;
  cancelled: number;
  branchPrices?: number;
  branchAvailability?: number;
  branchSkipped?: {
    itemId: string;
    itemName: string;
    branchId: string;
    branchName: string;
    field: 'price' | 'available';
    reason: 'CHANGED' | 'NO_ACCESS';
    previous: number | boolean | null;
    imported: number | boolean | null;
    current: number | boolean | null;
  }[];
  skipped: string[];
}

export interface PinStatus {
  eligible: boolean;
  canManage: boolean;
  qrOnly?: boolean | null;
  hasPin: boolean | null;
  locked: boolean | null;
  lockedUntil: string | null;
  pinSetAt: string | null;
  setByName: string | null;
  lastUsedAt: string | null;
}

/** Son `days` günün her günü (bugün dahil), satış olmayan günler 0. */
export function fillDays(daily: ItemSales['daily'], days: number, today = new Date()): ItemSales['daily'] {
  const by = new Map(daily.map((d) => [d.day, d]));
  const out: ItemSales['daily'] = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(today.getTime() - i * 86_400_000).toISOString().slice(0, 10);
    out.push(by.get(d) ?? { day: d, quantity: 0, revenue: 0, receipts: 0 });
  }
  return out;
}

// ---- Sorgular ----

function useD1bQuery<T>(name: string, path: string, enabled = true) {
  const { api, accountId } = useSession();
  return useQuery({ queryKey: [name, accountId, path], queryFn: () => api.get<T>(path), enabled: !!accountId && enabled });
}

export const POS_PRICE_BATCH_INVALIDATE = ['pos-price-batch', 'pos-menu'];
export const POS_PIN_STATUS_INVALIDATE = ['pos-pin-status', 'pos-staff'];

export const useItemSales = (itemId: string | undefined, days = 30) => useD1bQuery<ItemSales>('pos-item-sales', `/pos/menu/items/${itemId}/sales${financeQs({ days })}`, !!itemId);
export const useMenuSales = (businessId: string | undefined, enabled = true, days = 30) => useD1bQuery<MenuSales>('pos-menu-sales', `/pos/menu/sales${financeQs({ businessId, days })}`, enabled && !!businessId);
export const useCustomSales = (businessId: string | undefined, enabled = true) =>
  useD1bQuery<{ days: number; items: CustomSale[] }>('pos-menu-custom-sales', `/pos/menu/custom-sales${financeQs({ businessId })}`, enabled && !!businessId);
export const useSteadyPrices = (businessId: string | undefined, enabled = true) =>
  useD1bQuery<{ days: number; items: SteadyPrice[] }>('pos-steady-prices', `/pos/menu/steady-prices${financeQs({ businessId })}`, enabled && !!businessId);
export const useUnknownBarcodes = (businessId: string | undefined, enabled = true) =>
  useD1bQuery<{ days: number; items: UnknownBarcode[] }>('pos-unknown-barcodes', `/pos/menu/unknown-barcodes${financeQs({ businessId })}`, enabled && !!businessId);
export const useLastPriceBatch = (businessId: string | undefined, enabled = true) =>
  useD1bQuery<{ batch: PriceBatch | null }>('pos-price-batch', `/pos/menu/price-batches/last${financeQs({ businessId })}`, enabled && !!businessId);
export const usePinStatus = (membershipId: string | undefined, enabled = true) => useD1bQuery<PinStatus>('pos-pin-status', `/pos/staff/${membershipId}/pin-status`, enabled && !!membershipId);
