/**
 * Parçalamanın saf kuralları: fire ve maliyetin parçalara dağıtılması.
 *
 * Maliyet payı ya bütün parçalarda elle verilir (toplamı yüzde 100) ya da hiç
 * verilmez; verilmezse maliyet ağırlığa göre bölünür. Kemik gibi değeri olmayan
 * parçaya 0 pay verilebilir. Fire ayrı bir maliyet taşımaz: girenin bütün
 * maliyeti çıkan parçalara yazılır.
 */
import { Dec, dec, roundCost, roundQty, ZERO } from '../stock/stock';

export const FULL_SHARE = 10_000;
export const MAX_CUTS = 40;

export interface Cut {
  /** Girdinin stok birimiyle miktarı; kıyaslanamayan birimde boş (`comparable`). */
  measured: Dec | null;
  shareBp: number | null;
}

export type CuttingProblem = 'SHARES_PARTIAL' | 'SHARES_TOTAL' | 'SHARES_NEEDED' | 'OUTPUT_EXCEEDS_INPUT';

export function cuttingProblem(input: Dec, cuts: readonly Cut[]): CuttingProblem | null {
  const given = cuts.filter((c) => c.shareBp !== null);
  if (given.length && given.length < cuts.length) return 'SHARES_PARTIAL';
  if (given.length && given.reduce((n, c) => n + c.shareBp!, 0) !== FULL_SHARE) return 'SHARES_TOTAL';
  if (!given.length && cuts.some((c) => !c.measured)) return 'SHARES_NEEDED';
  // Ölçülebilen parçalar bile girenden ağırsa kayıt yanlıştır. Pay, birim çevriminin yuvarlamasıdır.
  if (measuredTotal(cuts).sub(input).gt(dec('0.0001').mul(cuts.length))) return 'OUTPUT_EXCEEDS_INPUT';
  return null;
}

const measuredTotal = (cuts: readonly Cut[]): Dec => cuts.reduce((n: Dec, c) => n.add(c.measured ?? ZERO), ZERO);

/** Çıkmayan kısım; ölçülemeyen parça varsa bilinmez. */
export function wasteOf(input: Dec, cuts: readonly Cut[]): Dec | null {
  if (cuts.some((c) => !c.measured)) return null;
  const waste = roundQty(input.sub(measuredTotal(cuts)));
  return waste.isNegative() ? ZERO : waste;
}

/** Toplam maliyetin parçalara dağılımı; toplamı her zaman girenin maliyetidir (kalan son paylı parçaya yazılır). */
export function allocateCost(total: Dec, cuts: readonly Cut[]): Dec[] {
  const weights = cuts.map((c) => (c.shareBp !== null ? dec(c.shareBp) : c.measured ?? ZERO));
  const sum = weights.reduce((n: Dec, w) => n.add(w), ZERO);
  if (sum.lte(0)) return cuts.map(() => ZERO);
  const last = weights.reduce((at, w, i) => (w.gt(0) ? i : at), -1);
  let left = roundCost(total);
  return weights.map((w, i) => {
    if (i === last) return left;
    const part = roundCost(total.mul(w).div(sum));
    left = left.sub(part);
    return part;
  });
}

/**
 * Miktarı parçalanan ürünle kıyaslanabilir mi: ikisi de ağırlık, hacim ya da
 * uzunluk olmalı. Adet kıyaslanmaz: 1 bütün tavuktan 2 but, 2 kanat çıkar.
 */
export const comparable = (piece: string, input: string): boolean => piece === input && input !== 'PIECE';

/** Parti numarası (elle girilmemişse): P + gün + parçalama no. */
export const cuttingLotNo = (day: Date, no: number) => `P${day.toISOString().slice(0, 10).replace(/-/g, '')}-${no}`;

/** Yüzde, iki ondalık. */
export const percent = (part: Dec, whole: Dec): number | null => (whole.lte(0) ? null : Number(part.mul(100).div(whole).toDecimalPlaces(2)));
