/** Adlı fiyat listeleri (docs/sozlesme/fiyat-listeleri.md). */
import { kurusOf, signedKurusOf } from './finance';
import { useAccountQuery } from './queries';
import { t } from '../i18n';

export const PRICE_LISTS_PATH = '/panel/satis-ekrani/fiyat-listeleri';
export const PRICE_LISTS_INVALIDATE = ['pos-price-lists', 'pos-price-list', 'pos-menu'];

interface PriceListPlaces { branchIds: string[]; areaIds: string[]; orderTypes?: string[] }
export interface PriceListRow extends PriceListPlaces { id: string; name: string; priceCount: number; updatedByName: string | null; updatedAt: string }
export interface PriceListDetail extends PriceListPlaces {
  id: string; businessId: string; name: string; updatedByName: string | null; updatedAt: string;
  prices: { target: string; name: string; centerPrice: number; price: number }[];
  /** Kayıtta görülen fiyat (`was`) alınır; eski sunucuda alan yoktur ve gönderilmez. */
  acceptsWas?: boolean;
}

export const usePriceLists = (businessId: string | undefined) =>
  useAccountQuery<{ canEdit: boolean; lists: PriceListRow[] }>('pos-price-lists', `/pos-admin/price-lists?businessId=${businessId}`, !!businessId, [businessId]);
export const usePriceList = (id: string) => useAccountQuery<PriceListDetail>('pos-price-list', `/pos-admin/price-lists/${id}`, !!id, [id]);

/** Fiyatı yazılabilen satır: ürün ya da seçenek. Yalnız boy seçeneği ürünü ucuzlatabilir. */
export interface PriceTarget { target: string; name: string; group: string; centerPrice: number; negative: boolean; delta: boolean }

/** Satırın girişinden gönderilecek fiyat: boş `null` (listeden çıkar), hatalıysa neden. */
export function readPrice(row: PriceTarget, text: string): { price: number | null } | { problem: string } {
  if (!text.trim()) return { price: null };
  const signed = signedKurusOf(text);
  if (signed !== null && signed < 0 && row.delta && !row.negative) return { problem: t('Bu seçenekte ek fiyat eksi olamaz.') };
  const price = row.negative ? signed : kurusOf(text);
  return price === null || Math.abs(price) > 1_000_000_000 ? { problem: t('Fiyatı TL olarak yazın.') } : { price };
}

/** "1 şube · 2 bölüm · Wolt"; bağ yoksa boş. */
export function placesText(l: PriceListPlaces): string {
  return [
    l.branchIds.length ? t('{n} şube', { n: l.branchIds.length }) : '',
    l.areaIds.length ? t('{n} bölüm', { n: l.areaIds.length }) : '',
    ...(l.orderTypes ?? []),
  ].filter(Boolean).join(' · ');
}
