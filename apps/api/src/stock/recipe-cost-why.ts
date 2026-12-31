/**
 * Ürün maliyeti neden değişti (docs/sozlesme/urun-maliyeti-neden-degisti.md).
 *
 * Bugünkü reçete, malzemeler sırayla eski fiyattan bugünküne çevrilerek
 * hesaplanır; her adımdaki fark o malzemenin payıdır. Kalan fark reçetedendir.
 * Bütün paylar yuvarlanmış tutarların farkıdır, toplamları farka tam eşittir.
 */
import { zonedInstant } from '../common/clock';
import type { Tx } from '../db/prisma.service';
import { addDays, localParts } from '../workforce/availability';
import { costsAt } from './cost-on-day';
import { type Dec, dec } from './stock';
import { type CostLookup, recipeCost, type RecipeShape } from './stock-calc';
import { unitMap } from './stock-common';
import { type RecipeData, recipeIngredients, type RecipeRow, toShape } from './stock-recipe-data';

/** Reçete kaydedilince maliyet geçmişine yazılan gerekçenin başı (stock-recipes.service). */
export const RECIPE_CHANGED = 'Reçete değiştirildi';
/** Üretim sürümü ve yarı mamul reçetesi değişince yazılan gerekçenin sonu. */
const SEMI_CHANGED = 'reçetesi değişti';
const CHANGES = 5;

export interface CostWhyIngredient { productId: string; name: string; unit: string; before: number; after: number; effect: number }
export interface CostWhy {
  status: 'OK' | 'NO_HISTORY' | 'INCOMPLETE';
  /** Kıyasın başladığı gün; geçmiş daha kısaysa ilk kaydın günü. */
  from: string;
  /** Geçmiş istenen günden sonra başlıyor. */
  short: boolean;
  before: number | null;
  now: number | null;
  change: number | null;
  ingredients: CostWhyIngredient[];
  /** Fiyatlarla açıklanmayan pay. */
  recipe: number;
  /** Dönemdeki reçete değişiklikleri, yeniden eskiye. */
  recipeChanges: { at: Date; text: string }[];
  missing: string[];
}

/** Fiyatı değişen malzemelerin payları; sıra `ids` sırasıdır. */
export function priceShares(shape: RecipeShape, lookup: CostLookup, old: Map<string, Dec>, ids: string[]): { start: number; now: number; shares: { id: string; effect: number }[] } {
  const left = new Set(ids.filter((id) => old.has(id)));
  const mixed: CostLookup = (id) => {
    const info = lookup(id);
    return info && left.has(id) ? { ...info, unitCost: old.get(id)! } : info;
  };
  const start = recipeCost(shape, mixed).cost;
  let last = start;
  const shares: { id: string; effect: number }[] = [];
  for (const id of [...left]) {
    left.delete(id);
    const next = recipeCost(shape, mixed).cost;
    shares.push({ id, effect: next - last });
    last = next;
  }
  return { start, now: last, shares };
}

export async function recipeCostWhy(tx: Tx, recipe: RecipeRow, data: RecipeData, tz: string, days: number, instant = new Date()): Promise<CostWhy> {
  const wanted = addDays(localParts(instant, tz).day, -days);
  const shape = toShape(recipe);
  const current = recipeCost(shape, data.lookup);
  const result = (rest: Partial<CostWhy>): CostWhy => ({ status: 'OK', from: wanted, short: false, before: null, now: current.cost, change: null, ingredients: [], recipe: 0, recipeChanges: [], missing: [], ...rest });
  if (current.incomplete) return result({ status: 'INCOMPLETE', now: null, missing: current.missing });

  const full = { recipeId: recipe.id, incomplete: false };
  const atDay = (day: string) => tx.stockRecipeCost.findFirst({ where: { ...full, createdAt: { lt: zonedInstant(addDays(day, 1), 0, tz) } }, orderBy: { createdAt: 'desc' } });
  let from = wanted;
  let base = await atDay(from);
  if (!base) {
    const first = await tx.stockRecipeCost.findFirst({ where: full, orderBy: { createdAt: 'asc' } });
    if (!first) return result({ status: 'NO_HISTORY' });
    from = localParts(first.createdAt, tz).day;
    base = await atDay(from);
  }

  const ids = [...recipeIngredients([recipe], data.semiByProduct)];
  // Üretimden ve parçalamadan gelen malzemenin fiyatı da o günküdür.
  const costs = await costsAt(tx, ids, new Date(`${from}T00:00:00.000Z`));
  const old = new Map<string, Dec>();
  for (const id of ids) {
    const then = costs.get(id);
    const now = data.products.get(id)?.lastCost;
    if (then && now?.gt(0) && !dec(then).eq(now)) old.set(id, dec(then));
  }
  const { start, shares } = priceShares(shape, data.lookup, old, ids);
  // Maliyet geçmişine yazılmamış fiyat değişikliği (eski üretim ve parçalama kayıtları) kıyas gününden önceyse eski tutara eklenir.
  const baseDay = localParts(base!.createdAt, tz).day;
  let before = base!.cost;
  if (baseDay < from) {
    const then = await costsAt(tx, ids, new Date(`${baseDay}T00:00:00.000Z`));
    const at = (m: Map<string, number>) => recipeCost(shape, (id) => { const info = data.lookup(id); return info && m.has(id) ? { ...info, unitCost: dec(m.get(id)!) } : info; }).cost;
    before += at(costs) - at(then);
  }
  const units = await unitMap(tx);
  const edits = await tx.stockRecipeCost.findMany({ where: { recipeId: recipe.id, createdAt: { gt: base!.createdAt }, OR: [{ reason: { startsWith: RECIPE_CHANGED } }, { reason: { endsWith: SEMI_CHANGED } }] }, orderBy: { createdAt: 'desc' }, take: CHANGES, select: { createdAt: true, reason: true } });
  return result({
    from,
    short: from !== wanted,
    before,
    change: current.cost - before,
    recipe: start - before,
    recipeChanges: edits.map((e) => ({ at: e.createdAt, text: e.reason.startsWith(RECIPE_CHANGED) ? e.reason.slice(RECIPE_CHANGED.length).replace(/^:\s*/, '') : e.reason })),
    ingredients: shares
      .filter((s) => s.effect !== 0)
      .map((s) => {
        const p = data.products.get(s.id)!;
        return { productId: s.id, name: p.name, unit: units.get(p.unitId)?.abbreviation ?? '', before: Number(old.get(s.id)), after: Number(p.lastCost), effect: s.effect };
      })
      .sort((a, b) => Math.abs(b.effect) - Math.abs(a.effect) || a.name.localeCompare(b.name, 'tr')),
  });
}
