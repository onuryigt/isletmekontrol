/**
 * Transfer satırına önerilen fiyat, stok birimi başına. Sıra: kartın şube
 * fiyatı ve indirimi (yalnız başka şubeye), yoksa kartın son alış maliyeti.
 * Öneri yalnız fiyatı yazılmayan yeni satıra uygulanır; yazılan ve kayıtlı
 * fiyat değişmez.
 */
import { type Dec, ZERO } from './stock';

export type PriceSource = 'CARD' | 'COST' | 'MANUAL';

export interface TransferSide {
  id: string;
  branchId: string;
  businessId: string;
}
export interface PriceCard {
  id: string;
  lastCost: Dec | null;
  branchPrice: Dec | null;
  branchDiscountBp: number | null;
}
export interface PriceSuggestion {
  source: Exclude<PriceSource, 'MANUAL'>;
  /** Boş: maliyet de bilinmiyor. */
  price: Dec | null;
  discountBp: number;
}

export const PRICE_CARD = { id: true, lastCost: true, branchPrice: true, branchDiscountBp: true } as const;

export function suggestPrice(card: PriceCard, source: TransferSide, target: TransferSide): PriceSuggestion {
  if (card.branchPrice && source.branchId !== target.branchId) return { source: 'CARD', price: card.branchPrice, discountBp: card.branchDiscountBp ?? 0 };
  return { source: 'COST', price: card.lastCost?.gt(ZERO) ? card.lastCost : null, discountBp: 0 };
}

export interface PriceOrigin {
  priceSource: PriceSource | null;
  /** Elle değiştirilen fiyatın yerine önerilen, satırın birimiyle. */
  suggestedPrice: Dec | null;
  suggestedDiscountBp: number | null;
}
export const NO_ORIGIN: PriceOrigin = { priceSource: null, suggestedPrice: null, suggestedDiscountBp: null };

/**
 * Satırın fiyatı nereden geldi. `offered` önerinin satır birimindeki fiyatıdır.
 * Yazılan fiyat öneriyle birebir aynıysa öneri sayılır; kuruşa yuvarlanmışı elle yazılmıştır.
 */
export function originOf(line: { price: Dec | null; discountBp: number }, s: PriceSuggestion, offered: Dec | null): PriceOrigin {
  if (!line.price) return NO_ORIGIN;
  const same = !!offered?.eq(line.price);
  if (s.source === 'COST') return { ...NO_ORIGIN, priceSource: same ? 'COST' : 'MANUAL' };
  if (same && line.discountBp === s.discountBp) return { ...NO_ORIGIN, priceSource: s.source };
  return { priceSource: 'MANUAL', suggestedPrice: offered, suggestedDiscountBp: s.discountBp };
}
