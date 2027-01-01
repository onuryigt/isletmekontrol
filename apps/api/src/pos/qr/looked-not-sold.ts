/**
 * QR menüde çok bakılıp az satılan ürünler ve görünen eksikleri.
 *
 * "Bakıp almadı" yalnız telefondan verilen siparişi bilir; masaya gelip garsona söyleyen misafir almamış görünür.
 * Burada bakış, ürünün şubedeki bütün satışıyla karşılaştırılır. Ölçü ürünün kendi kategorisidir (ortanca):
 * yemek, bakılmadan söylenen su ve çayla karşılaştırılmaz.
 */
import { median } from '../approvals';

export interface LookedProduct {
  itemId: string; name: string; categoryId: string | null;
  /** Ürüne bakılan ziyaret ve aynı günlerde satılan adet. */
  views: number; sold: number;
  /** Misafirin gördüğü fiyat (kuruş); tartılı üründe ve fiyat gösterilmeyen menüde `null`. */
  price: number | null; photo: boolean; text: boolean;
}
export type LookedReason = 'PHOTO' | 'DESCRIPTION' | 'PRICE';
export interface LookedNotSold {
  itemId: string; name: string; views: number; sold: number;
  /** Bu kadar bakışta kategorisinin olağan satışı. */
  usual: number;
  reasons: LookedReason[];
  /** Yalnız `PRICE` nedeninde: ürünün ve kategorisinin olağan fiyatı (kuruş). */
  price?: number; categoryPrice?: number;
}

/** Daha az bakılan ürün ne ölçüye girer ne listeye. */
const MIN_VIEWS = 10;
/** Olağan satış, kategoride bakılan bu kadar ürünle bilinir. */
const MIN_PRODUCTS = 4;
/** Beklenen satış bundan azsa fark rastlantı olabilir. */
const MIN_USUAL = 8;
const MAX_ROWS = 10;
/** Kategorisindeki ortanca fiyatın bu katı pahalı sayılır; ortanca en az bu kadar başka ürün ister. */
const PRICEY = 1.5;
const MIN_PEERS = 3;

/** `prices`: satıştaki ürünlerin karşılaştırılabilir fiyatı. Hiçbir kategoride karşılaştırmaya yetecek kayıt yoksa `null`. */
export function lookedNotSold(products: LookedProduct[], prices: { itemId: string; categoryId: string | null; price: number }[]): LookedNotSold[] | null {
  const looked = products.filter((p) => p.views >= MIN_VIEWS);
  const rates = new Map<string, { rate: number; sold: number }>();
  for (const id of new Set(looked.map((p) => p.categoryId))) {
    const peers = looked.filter((p) => p.categoryId === id);
    // Bakılmadan söylenen ürünlerde oran biri aşar; ilgi bakıştan çok satış beklemek için dayanak değildir.
    const rate = id !== null && peers.length >= MIN_PRODUCTS ? Math.min(1, median(peers.map((p) => p.sold / p.views))!) : 0;
    if (rate) rates.set(id!, { rate, sold: median(peers.map((p) => p.sold))! });
  }
  if (!rates.size) return null;
  return looked.flatMap((p) => { const own = rates.get(p.categoryId ?? ''); return own ? [{ p, usual: p.views * own.rate, common: own.sold }] : []; })
    .filter(({ p, usual, common }) => usual >= MIN_USUAL && p.sold < usual / 2 && p.sold < common)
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
