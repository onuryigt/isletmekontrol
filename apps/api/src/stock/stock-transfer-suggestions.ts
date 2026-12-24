/**
 * Transfer satırına önerilen fiyat, stok birimi başına. Sıra: depo çiftinin
 * fiyat kuralı (kaynağın o günkü maliyeti, işletmenin maliyet yöntemiyle, artı
 * oran), kartın şube fiyatı ve indirimi (yalnız başka şubeye), kartın son alış
 * maliyeti. Maliyeti bilinmeyen malda kural uygulanmaz.
 * Öneri yalnız fiyatı yazılmayan yeni satıra uygulanır; yazılan ve kayıtlı
 * fiyat değişmez.
 */
import type { Tx } from '../db/prisma.service';
import { costOnDay } from './cost-on-day';
import { costRules, loadDailyCosts } from './daily-costs';
import { type Dec, dec, MAX_PRICE, ZERO } from './stock';

export type PriceSource = 'RULE' | 'CARD' | 'COST' | 'MANUAL';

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
  /** Yalnız kuralda: maliyet (stok birimi başına) ve eklenen oran. */
  cost?: Dec;
  markupBp?: number;
}

/** Depo çiftinin kuralı ve kaynağın transfer günündeki maliyetleri. */
export interface PairRule {
  markupBp: number;
  costOf(card: PriceCard): Dec | null;
}

export async function loadPairRule(tx: Tx, source: TransferSide, target: TransferSide, day: string, productIds: string[]): Promise<PairRule | null> {
  const rule = await tx.stockTransferPriceRule.findUnique({ where: { sourceWarehouseId_targetWarehouseId: { sourceWarehouseId: source.id, targetWarehouseId: target.id } }, select: { markupBp: true } });
  if (!rule) return null;
  const method = (await costRules(tx, [source.businessId])).get(source.businessId)!;
  const history = (await loadDailyCosts(tx, source.businessId, productIds, method)).of(source.branchId);
  return {
    markupBp: rule.markupBp,
    costOf(card) {
      const cost = costOnDay(history.get(card.id), day);
      const known = cost === undefined ? card.lastCost : cost === null ? null : dec(cost);
      return known?.gt(ZERO) ? known : null;
    },
  };
}

export const PRICE_CARD = { id: true, lastCost: true, branchPrice: true, branchDiscountBp: true } as const;

export function suggestPrice(card: PriceCard, source: TransferSide, target: TransferSide, rule: PairRule | null): PriceSuggestion {
  const cost = rule?.costOf(card);
  if (rule && cost) {
    const price = cost.mul(10_000 + rule.markupBp).div(10_000);
    if (price.lte(MAX_PRICE)) return { source: 'RULE', price, discountBp: 0, cost, markupBp: rule.markupBp };
  }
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
  // Satırın birimine çevrilince sınırı aşan öneri saklanmaz.
  return { priceSource: 'MANUAL', suggestedPrice: offered?.lte(MAX_PRICE) ? offered : null, suggestedDiscountBp: s.discountBp };
}
