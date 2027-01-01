/**
 * QR menüde çok bakılıp az satılan ürünler ve görünen eksikleri.
 *
 * "Bakıp almadı" yalnız telefondan verilen siparişi bilir; masaya gelip garsona söyleyen misafir almamış görünür.
 * Burada bakış, ürünün şubedeki bütün satışıyla karşılaştırılır. Ölçü menünün kendi olağanıdır (ortanca):
 * herkesin bakmadan söylediği su ya da çay hesabı bozmaz.
 */
import { median } from '../approvals';

export interface LookedProduct {
  itemId: string; name: string; categoryId: string | null;
  /** Ürüne bakan misafir ve aynı günlerde satılan adet. */
  views: number; sold: number;
  /** Kuruş; fiyatı satışta sorulan üründe `null`. */
  price: number | null; photo: boolean; text: boolean;
}
export type LookedReason = 'PHOTO' | 'DESCRIPTION' | 'PRICE';
export interface LookedNotSold {
  itemId: string; name: string; views: number; sold: number;
  /** Bu kadar bakışta menünün olağan satışı. */
  usual: number;
  reasons: LookedReason[];
  /** Yalnız `PRICE` nedeninde: ürünün ve kategorisinin olağan fiyatı (kuruş). */
  price?: number; categoryPrice?: number;
}

/** Daha az bakılan ürün ne ölçüye girer ne listeye. */
const MIN_VIEWS = 10;
/** Olağan satış bu kadar ürünle bilinir. */
const MIN_PRODUCTS = 5;
/** Beklenen satış bundan azsa fark rastlantı olabilir. */
const MIN_USUAL = 8;
const MAX_ROWS = 10;
/** Kategorisindeki ortanca fiyatın bu katı pahalı sayılır; ortanca en az bu kadar başka ürün ister. */
const PRICEY = 1.5;
const MIN_PEERS = 3;

/** `prices`: satıştaki bütün ürünlerin fiyatı. Karşılaştırmaya yetecek kayıt yoksa `null`. */
export function lookedNotSold(products: LookedProduct[], prices: { itemId: string; categoryId: string | null; price: number }[]): LookedNotSold[] | null {
  const looked = products.filter((p) => p.views >= MIN_VIEWS);
  if (looked.length < MIN_PRODUCTS) return null;
  const rate = median(looked.map((p) => p.sold / p.views));
  if (!rate) return null;
  return looked.map((p) => ({ p, usual: p.views * rate }))
    .filter(({ p, usual }) => usual >= MIN_USUAL && p.sold < usual / 2)
    .sort((a, b) => (b.usual - b.p.sold) - (a.usual - a.p.sold) || a.p.name.localeCompare(b.p.name, 'tr'))
    .slice(0, MAX_ROWS)
    .map(({ p, usual }) => {
      const peers = p.categoryId ? prices.filter((x) => x.categoryId === p.categoryId && x.itemId !== p.itemId && x.price > 0).map((x) => x.price) : [];
      const typical = peers.length >= MIN_PEERS ? Math.round(median(peers)!) : null;
      const pricey = p.price !== null && typical !== null && p.price >= typical * PRICEY;
      const reasons: LookedReason[] = [...(p.photo ? [] : ['PHOTO' as const]), ...(p.text ? [] : ['DESCRIPTION' as const]), ...(pricey ? ['PRICE' as const] : [])];
      return { itemId: p.itemId, name: p.name, views: p.views, sold: p.sold, usual: Math.round(usual), reasons, ...(pricey ? { price: p.price!, categoryPrice: typical! } : {}) };
    });
}
