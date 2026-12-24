/**
 * Ürün satışının maliyeti ve brüt kârı: saf hesap (veritabanına dokunmaz).
 * Ürün satış raporu ile ikram raporu aynı hesabı kullanır.
 *
 * Kurallar:
 *  - Kalemin maliyeti bilinmiyorsa boştur, 0 yazılmaz; nedeni saklanır.
 *  - Kâra yalnız maliyeti ve KDV oranı bilinen satış girer. İkramda gelir
 *    olmadığı için KDV oranı aranmaz.
 *  - Tümü "Ödenmez" ya da personel puanıyla kapanan kalem satışa ikram olarak
 *    yazılır ve ikram gibi sayılır. Bir kısmı böyle kapanan kalem satıştır:
 *    tam maliyet, azalan gelir.
 *  - İade geliri azaltır; maliyeti yalnız iade malzemesi stoğa dönüyorsa azaltır.
 *  - Yuvarlama en sondadır: toplamlar yuvarlanmamış tutarlardan hesaplanır.
 */
import { Prisma } from '@prisma/client';

import { tmsg } from '../i18n/msg';
import type { CostMethod } from '../stock/daily-costs';
import { Dec, ZERO } from '../stock/stock';

/** Eksik nedenleri, gösterim sırasıyla. */
export const COST_REASON_LABEL = {
  NO_RECIPE: 'Reçete yok',
  NO_PRICE: 'Fiyatı olmayan malzeme var',
  NO_TAX_RATE: 'KDV oranı yok',
  IGNORED: 'Reçetesi izlenmiyor',
  NO_PRODUCT_KEY: 'Ürün eşleşmemiş',
  OTHER_CURRENCY: 'Para birimi farklı',
} as const;
export type CostReason = keyof typeof COST_REASON_LABEL;
const REASONS = Object.keys(COST_REASON_LABEL) as CostReason[];
export const COST_FULL_LABEL = 'Tam';
export const COST_MIXED_LABEL = 'Birden çok eksik';

export type CostState = 'OK' | 'NO_PERMISSION' | 'STOCK_OFF' | 'MIXED_CURRENCY';
export const COST_STATE_TEXT: Record<Exclude<CostState, 'OK'>, string> = {
  NO_PERMISSION: 'Maliyet sütunları gösterilmedi: raporun bütün şubelerinde stok değerini görme yetkisi gerekir.',
  STOCK_OFF: 'Maliyet için stok modülü açık olmalıdır.',
  MIXED_CURRENCY: 'Şubelerin para birimi farklı. Maliyet ve kârı görmek için tek işletme seçin.',
};

/** Satılan bir adedin yuvarlanmamış maliyeti ya da bilinmeme nedeni. */
export type UnitCostResult = { cost: Dec; reason?: undefined; missing?: undefined } | { cost: null; reason: CostReason; missing?: string[] };

/** Aynı rapor satırındaki, maliyeti ve durumu aynı olan satış kalemleri. */
export interface CostPart {
  label: string;
  businessId: string;
  productKey: string | null;
  name: string;
  treat: boolean;
  isReturn: boolean;
  /** KDV oranı biliniyor. */
  taxed: boolean;
  lines: number;
  /** Eksiye çevrilmemiş adet. */
  quantity: number;
  /** Adet x porsiyon (1,5 porsiyon 1,5 sayılır); verilmezse adet. Maliyet bununla çarpılır. */
  portions?: number;
  /** KDV dahil ve hariç tutar; iadede eksi. */
  revenue: number;
  base: number;
  unit: UnitCostResult;
  /** İade edilen malzeme stoğa döner. */
  restock: boolean;
}

export interface CostTotals {
  unitCost: number | null;
  cost: number | null;
  treatCost: number | null;
  costBase: number | null;
  grossProfit: number | null;
  margin: number | null;
  covered: number;
  lines: number;
  reasons: CostReason[];
  missing: string[];
}

export interface MissingProduct {
  reason: CostReason;
  businessId: string;
  productKey: string | null;
  name: string;
  quantity: number;
  revenue: number;
  ingredients: string[];
  link: string | null;
}

/** Raporun maliyet yöntemi. İşletmelerin ayarı farklıysa karışıktır. */
export interface CostBasis {
  method: CostMethod | 'MIXED';
  /** Her şube kendi alış fiyatıyla; işletmelerin ayarı farklıysa null. */
  byBranch: boolean | null;
  /** Ortalaması olmadığı için son alış fiyatı kullanılan malzeme sayısı. */
  withoutAverage: number;
}
const LAST_PRICE: CostBasis = { method: 'LAST', byBranch: false, withoutAverage: 0 };

export interface CostInfo {
  state: CostState;
  method: CostBasis['method'] | null;
  /** Yalnız şube fiyatı kullanılınca bulunur; `null`: işletmelerin ayarı farklı. */
  byBranch?: boolean | null;
  text: string;
  coveredLines: number;
  totalLines: number;
  uncoveredRevenue: number;
  fallbackIngredients: number;
  missingCount: number;
  missing: MissingProduct[];
}

const MAX_MISSING = 20;
const kurus = (d: Dec) => Number(d.toDecimalPlaces(0, Prisma.Decimal.ROUND_HALF_UP));
const round3 = (n: number) => Math.round(n * 1000) / 1000;
const byName = (a: string, b: string) => a.localeCompare(b, 'tr');

export const recipeLink = (name: string) => `/panel/stok/receteler?ara=${encodeURIComponent(name)}`;
/** Neden reçete sayfasında giderilebilir. */
export const fixableInRecipe = (reason: CostReason) => reason === 'NO_RECIPE' || reason === 'NO_PRICE';

const reasonOf = (p: CostPart): CostReason | null => p.unit.reason ?? (p.taxed || p.treat ? null : 'NO_TAX_RATE');

class Sum {
  private cost = ZERO;
  private treat = ZERO;
  private base = 0;
  private covered = 0;
  private lines = 0;
  /** İkram kalemleri ve bunlardan maliyeti bilinenler. */
  private treatLines = 0;
  private treatCovered = 0;
  /** Birim maliyet: iadeler hariç, maliyeti bilinen satış ve ikramlar. */
  private soldCost = ZERO;
  private sold = ZERO;
  private readonly reasons = new Set<CostReason>();
  private readonly missing = new Set<string>();

  add(p: CostPart, reason: CostReason | null, amount: Dec | null) {
    this.lines += p.lines;
    if (p.treat) this.treatLines += p.lines;
    if (amount && !p.isReturn) {
      this.soldCost = this.soldCost.add(amount);
      this.sold = this.sold.add(p.quantity);
    }
    if (reason || !amount) {
      if (reason) this.reasons.add(reason);
      for (const m of p.unit.missing ?? []) this.missing.add(m);
      return;
    }
    this.covered += p.lines;
    this.base += p.base;
    const cost = !p.isReturn ? amount : p.restock ? amount.neg() : ZERO;
    this.cost = this.cost.add(cost);
    if (p.treat) {
      this.treat = this.treat.add(cost);
      this.treatCovered += p.lines;
    }
  }

  result(): CostTotals {
    const known = this.covered > 0;
    const cost = known ? kurus(this.cost) : null;
    const grossProfit = cost === null ? null : this.base - cost;
    return {
      unitCost: this.sold.gt(0) ? kurus(this.soldCost.div(this.sold)) : null,
      cost,
      // İkram yoksa 0'dır; ikram var ama hiçbirinin maliyeti bilinmiyorsa boştur.
      treatCost: known && (this.treatCovered || !this.treatLines) ? kurus(this.treat) : null,
      costBase: known ? this.base : null,
      grossProfit,
      margin: grossProfit !== null && this.base > 0 ? Math.round((grossProfit / this.base) * 1000) / 10 : null,
      covered: this.covered,
      lines: this.lines,
      reasons: REASONS.filter((r) => this.reasons.has(r)),
      missing: [...this.missing].sort(byName),
    };
  }
}

function basisText(b: CostBasis, vars: { bilinen: number; toplam: number; yedek: number }): string {
  if (b.method === 'MIXED' || b.byBranch === null) return tmsg('Tahmini maliyet: her işletmenin kendi maliyet yöntemi ve bugünkü reçete. Ortalaması olmayan malzeme: {yedek}. Maliyeti bilinen kalem {bilinen}/{toplam}.', vars);
  if (b.method === 'AVERAGE')
    return b.byBranch
      ? tmsg('Tahmini maliyet: satış günündeki ağırlıklı ortalama (şubenin kendi alışları) ve bugünkü reçete. Ortalaması olmayan malzeme: {yedek}. Maliyeti bilinen kalem {bilinen}/{toplam}.', vars)
      : tmsg('Tahmini maliyet: satış günündeki ağırlıklı ortalama ve bugünkü reçete. Ortalaması olmayan malzeme: {yedek}. Maliyeti bilinen kalem {bilinen}/{toplam}.', vars);
  return b.byBranch
    ? tmsg('Tahmini maliyet: satış günündeki son alış fiyatı (şubenin kendi alışları) ve bugünkü reçete. Maliyeti bilinen kalem {bilinen}/{toplam}.', vars)
    : tmsg('Tahmini maliyet: satış günündeki son alış fiyatı ve bugünkü reçete. Maliyeti bilinen kalem {bilinen}/{toplam}.', vars);
}

const NOTHING: CostTotals = new Sum().result();

/**
 * Rapor satırlarının maliyeti. Yalnız `labels`daki satırlar hesaba girer; böylece
 * toplam, ekranda görünen satırların toplamıdır. `repeated`: bir ürün birden çok
 * satırda sayılabilir (rapor grupları); eksik ürün listesinde yine bir kez yazar.
 */
export function productCosts(parts: Iterable<CostPart>, labels: Iterable<string>, repeated = false, basis: CostBasis = LAST_PRICE): { of: (label: string) => CostTotals; totals: CostTotals; info: CostInfo } {
  const rows = new Map([...labels].map((l) => [l, new Sum()]));
  const total = new Sum();
  const missing = new Map<string, Omit<MissingProduct, 'reason' | 'ingredients' | 'link'> & { reasons: Set<CostReason>; ingredients: Set<string>; label: string }>();
  let uncoveredRevenue = 0;
  for (const p of parts) {
    const row = rows.get(p.label);
    if (!row) continue;
    const amount = p.unit.cost ? p.unit.cost.mul(p.portions ?? p.quantity) : null;
    const reason = reasonOf(p);
    row.add(p, reason, amount);
    total.add(p, reason, amount);
    if (!reason) continue;
    uncoveredRevenue += p.revenue;
    if (reason === 'IGNORED') continue;
    const key = JSON.stringify([p.businessId, p.productKey, p.productKey === null ? p.name : null]);
    let m = missing.get(key);
    if (!m) missing.set(key, (m = { businessId: p.businessId, productKey: p.productKey, name: p.name, quantity: 0, revenue: 0, reasons: new Set(), ingredients: new Set(), label: p.label }));
    if (repeated && m.label !== p.label) continue;
    m.quantity += p.isReturn ? -p.quantity : p.quantity;
    m.revenue += p.revenue;
    m.reasons.add(reason);
    for (const i of p.unit.missing ?? []) m.ingredients.add(i);
  }
  const results = new Map([...rows].map(([l, s]) => [l, s.result()]));
  const totals = total.result();
  const list = [...missing.values()].sort((a, b) => b.revenue - a.revenue || b.quantity - a.quantity || byName(a.name, b.name));
  return {
    of: (label) => results.get(label) ?? NOTHING,
    totals,
    info: {
      state: 'OK',
      method: basis.method,
      ...(basis.byBranch === false ? {} : { byBranch: basis.byBranch }),
      text: basisText(basis, { bilinen: totals.covered, toplam: totals.lines, yedek: basis.withoutAverage }),
      coveredLines: totals.covered,
      totalLines: totals.lines,
      uncoveredRevenue,
      fallbackIngredients: basis.withoutAverage,
      missingCount: list.length,
      missing: list.slice(0, MAX_MISSING).map(({ reasons, ingredients, label: _label, ...m }) => {
        const reason = REASONS.find((r) => reasons.has(r))!;
        return { reason, businessId: m.businessId, productKey: m.productKey, name: m.name, quantity: round3(m.quantity), revenue: m.revenue, ingredients: [...ingredients].sort(byName), link: fixableInRecipe(reason) ? recipeLink(m.name) : null };
      }),
    },
  };
}

/** Maliyet gösterilemeyen raporun bilgisi. */
export const noCostInfo = (state: Exclude<CostState, 'OK'>): CostInfo => ({ state, method: null, text: COST_STATE_TEXT[state], coveredLines: 0, totalLines: 0, uncoveredRevenue: 0, fallbackIngredients: 0, missingCount: 0, missing: [] });

/** Rapor satırına eklenen alanlar. */
export function costRow(r: CostTotals, product: string | null) {
  return {
    unitCost: r.unitCost, cost: r.cost, treatCost: r.treatCost, costBase: r.costBase, grossProfit: r.grossProfit, margin: r.margin,
    coverage: `${r.covered}/${r.lines}`,
    costStatus: !r.lines ? null : !r.reasons.length ? COST_FULL_LABEL : r.reasons.length > 1 ? COST_MIXED_LABEL : COST_REASON_LABEL[r.reasons[0]],
    _costState: !r.lines ? 'EMPTY' : r.covered === r.lines ? 'FULL' : r.covered ? 'PARTIAL' : 'NONE',
    _costReasons: r.reasons,
    _missingIngredients: r.missing,
    ...(product !== null && r.reasons.some(fixableInRecipe) ? { _recipe: recipeLink(product) } : {}),
  };
}
