/**
 * Menü kârlılığı: her ürünü kendi kategorisinde satış adedi ve adet başına
 * brüt kârla dörde ayırır (saf hesap, veritabanına dokunmaz).
 *
 *  - Çok satan: kategorideki payı, eşit payın %70'ine ulaşan ürün.
 *  - Çok kazandıran: adet başına kârı kategorinin adetle ağırlıklı ortalamasına ulaşan ürün.
 *  - İkram adede girmez; satışı kalmayan ürün listede çıkmaz.
 *  - Maliyeti ya da KDV oranı eksik ürünün kârı bilinmez: adedi kıyasa girer, sınıfı boş kalır.
 */
export const MENU_CLASS = {
  STAR: { label: 'Çok satan, çok kazandıran', advice: 'Yerini ve kalitesini koruyun.' },
  VOLUME: { label: 'Çok satan, az kazandıran', advice: 'Fiyatı ya da reçete maliyetini gözden geçirin.' },
  HIDDEN: { label: 'Az satan, çok kazandıran', advice: 'Menüde öne çıkarın, garson önersin.' },
  WEAK: { label: 'Az satan, az kazandıran', advice: 'Yenileyin ya da menüden çıkarmayı düşünün.' },
  NO_COST: { label: 'Maliyeti eksik', advice: 'Reçetesini ve malzeme fiyatlarını tamamlayın.' },
  FEW: { label: 'Kıyas için ürün az', advice: null },
} as const;
export type MenuClass = keyof typeof MENU_CLASS;

/** Eşit payın bu kadarı çok satan sayılır. */
const POPULAR = 0.7;
/** Kategoride kıyas için gereken en az ürün. */
const MIN_PRODUCTS = 3;

export interface MenuProduct {
  label: string;
  category: string;
  /** Parasıyla satılan adet. */
  sold: number;
  /** Adet başına KDV hariç satış ve maliyet (kuruş); bilinmiyorsa boş. */
  netPrice: number | null;
  unitCost: number | null;
}

export function classifyMenu<T extends MenuProduct>(products: T[]) {
  const groups = new Map<string, T[]>();
  for (const p of products) if (p.sold > 0) groups.set(p.category, [...(groups.get(p.category) ?? []), p]);
  return [...groups.values()].flatMap((list) => {
    const sold = list.reduce((a, p) => a + p.sold, 0);
    const profitOf = (p: T) => (p.netPrice === null || p.unitCost === null ? null : p.netPrice - p.unitCost);
    const known = list.filter((p) => profitOf(p) !== null);
    const knownSold = known.reduce((a, p) => a + p.sold, 0);
    const average = knownSold ? known.reduce((a, p) => a + profitOf(p)! * p.sold, 0) / knownSold : null;
    return list.map((p) => {
      const unitProfit = profitOf(p);
      const popular = p.sold / sold >= POPULAR / list.length;
      let kind: MenuClass;
      if (unitProfit === null) kind = 'NO_COST';
      else if (list.length < MIN_PRODUCTS || known.length < 2) kind = 'FEW';
      else if (unitProfit >= average!) kind = popular ? 'STAR' : 'HIDDEN';
      else kind = popular ? 'VOLUME' : 'WEAK';
      return { ...p, kind, unitProfit, profit: unitProfit === null ? null : Math.round(unitProfit * p.sold), categoryShare: Math.round((p.sold / sold) * 1000) / 10, categoryProfit: average === null ? null : Math.round(average) };
    });
  });
}
