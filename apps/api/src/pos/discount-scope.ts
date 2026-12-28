/**
 * Tanımlı indirimin kategoriye göre oranı. Kalem, kendi kategorisinden köke doğru ilk
 * tanımlı oranı alır; hiçbiri tanımlı değilse indirimin genel oranı geçerlidir. 0: indirilmez.
 */
import { ancestors, type TreeCategory } from './menu-tree';

export interface CategoryRate {
  categoryId: string;
  value: number;
}

export function categoryRatesOf(v: unknown): CategoryRate[] {
  if (!Array.isArray(v)) return [];
  return v.flatMap((x) => (x && typeof x.categoryId === 'string' && Number.isInteger(x.value) ? [{ categoryId: x.categoryId, value: x.value }] : []));
}

export function rateFor(rates: CategoryRate[], cats: readonly TreeCategory[], categoryId: string | null, fallback: number): number {
  if (!categoryId) return fallback;
  for (const id of [categoryId, ...ancestors(cats, categoryId).map((c) => c.id).reverse()]) {
    const hit = rates.find((r) => r.categoryId === id);
    if (hit) return hit.value;
  }
  return fallback;
}
