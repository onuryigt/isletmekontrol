/**
 * Fiyat versiyonunun etki analizi (saf hesap, veritabanına dokunmaz).
 *
 * Her kalem için son N gün satış adedi × birim fiyat farkı = tahmini ciro
 * etkisi. Merkez (varsayılan) fiyat kalemi yalnız kendi fiyatı olmayan ve bu
 * versiyonda ayrıca şube kalemi bulunmayan şubeleri etkiler; o şubelerin
 * satışı sayılır. Şube kalemi yalnız o şubenin satışını sayar.
 *
 * Uyarılar: büyük değişiklik (en az %20), merkez fiyatını miras alan şubeler,
 * kendi fiyatı olduğu için merkez değişikliğinden etkilenmeyen şubeler,
 * şu anki fiyatla aynı (değişiklik yaratmayan) kalemler.
 */

export const BIG_CHANGE_PCT = 20;

export interface ImpactLine {
  id: string;
  itemId: string;
  /** Boş: merkez (varsayılan) fiyat. */
  branchId: string | null;
  newPrice: number;
}

export interface ImpactItem {
  /** Ürünün şu anki varsayılan fiyatı. */
  price: number;
  /** Kendi fiyatı olan şubeler: şube → fiyat. */
  branchPrices: Map<string, number>;
}

export interface ImpactSale {
  itemId: string;
  branchId: string;
  quantity: number;
}

export interface LineImpact {
  id: string;
  /** Şu an geçerli fiyat (merkez kaleminde varsayılan fiyat). */
  currentPrice: number;
  newPrice: number;
  unitDelta: number;
  /** Yüzde değişim, bir ondalık; şu anki fiyat 0 ise null. */
  changePct: number | null;
  big: boolean;
  quantity: number;
  /** Tahmini ciro etkisi (kuruş, KDV dahil). */
  impact: number;
  /** Bu kalemden etkilenen şube sayısı. */
  affectedBranches: number;
  /** Merkez kaleminde: kendi fiyatı olduğu için etkilenmeyen şube sayısı. */
  ownPriceBranches: number;
}

export type ImpactWarning =
  | { code: 'BIG_CHANGE'; count: number }
  | { code: 'INHERITED_BRANCHES'; branches: number; lines: number }
  | { code: 'OWN_PRICE_UNCHANGED'; branches: number; lines: number }
  | { code: 'NO_CHANGE'; count: number };

export interface VersionImpact {
  days: number;
  lines: LineImpact[];
  total: { quantity: number; before: number; after: number; impact: number; changePct: number | null };
  warnings: ImpactWarning[];
}

export function changePct(before: number, after: number): number | null {
  if (before === 0) return null;
  return Math.round(((after - before) * 1000) / before) / 10;
}

export function isBigChange(before: number, after: number): boolean {
  if (before === after) return false;
  const pct = changePct(before, after);
  return pct === null ? after > 0 : Math.abs(pct) >= BIG_CHANGE_PCT;
}

export function versionImpact(input: { days: number; lines: ImpactLine[]; items: Map<string, ImpactItem>; branchIds: string[]; sales: ImpactSale[] }): VersionImpact {
  const qty = new Map<string, number>();
  for (const s of input.sales) qty.set(`${s.itemId}:${s.branchId}`, (qty.get(`${s.itemId}:${s.branchId}`) ?? 0) + s.quantity);
  const branchLines = new Set(input.lines.filter((l) => l.branchId).map((l) => `${l.itemId}:${l.branchId}`));

  const lines: LineImpact[] = [];
  let inheritedBranches = 0;
  let inheritedLines = 0;
  let ownBranches = 0;
  let ownLines = 0;
  for (const l of input.lines) {
    const item = input.items.get(l.itemId);
    if (!item) continue;
    let branches: string[];
    let current: number;
    let own = 0;
    if (l.branchId) {
      branches = input.branchIds.includes(l.branchId) ? [l.branchId] : [];
      current = item.branchPrices.get(l.branchId) ?? item.price;
    } else {
      current = item.price;
      branches = input.branchIds.filter((b) => !item.branchPrices.has(b) && !branchLines.has(`${l.itemId}:${b}`));
      own = input.branchIds.filter((b) => item.branchPrices.has(b) && !branchLines.has(`${l.itemId}:${b}`)).length;
    }
    const quantity = round3(branches.reduce((sum, b) => sum + (qty.get(`${l.itemId}:${b}`) ?? 0), 0));
    const unitDelta = l.newPrice - current;
    lines.push({
      id: l.id,
      currentPrice: current,
      newPrice: l.newPrice,
      unitDelta,
      changePct: changePct(current, l.newPrice),
      big: isBigChange(current, l.newPrice),
      quantity,
      impact: Math.round(quantity * unitDelta),
      affectedBranches: branches.length,
      ownPriceBranches: own,
    });
    if (!l.branchId && unitDelta !== 0) {
      if (branches.length) {
        inheritedBranches = Math.max(inheritedBranches, branches.length);
        inheritedLines += 1;
      }
      if (own) {
        ownBranches = Math.max(ownBranches, own);
        ownLines += 1;
      }
    }
  }

  const before = lines.reduce((s, l) => s + Math.round(l.quantity * l.currentPrice), 0);
  const after = lines.reduce((s, l) => s + Math.round(l.quantity * l.newPrice), 0);
  const warnings: ImpactWarning[] = [];
  const big = lines.filter((l) => l.big).length;
  if (big) warnings.push({ code: 'BIG_CHANGE', count: big });
  if (inheritedLines && inheritedBranches > 1) warnings.push({ code: 'INHERITED_BRANCHES', branches: inheritedBranches, lines: inheritedLines });
  if (ownLines) warnings.push({ code: 'OWN_PRICE_UNCHANGED', branches: ownBranches, lines: ownLines });
  const same = lines.filter((l) => l.unitDelta === 0).length;
  if (same) warnings.push({ code: 'NO_CHANGE', count: same });
  return {
    days: input.days,
    lines,
    total: { quantity: round3(lines.reduce((s, l) => s + l.quantity, 0)), before, after, impact: after - before, changePct: changePct(before, after) },
    warnings,
  };
}

const round3 = (n: number) => Math.round(n * 1000) / 1000;
