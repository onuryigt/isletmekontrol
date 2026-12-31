/** Başabaş ciroda "masrafım değişirse" denemesi (docs/sozlesme/basabas-ciro.md). Tutarlar kuruş; hiçbir şey kaydedilmez. */
import { type BreakEvenReport, kurusOf } from './finance';

export interface BreakEvenTry {
  breakEven: number;
  /** Bugünkü başabaş cirodan fark: ayda ve ayın bir gününde. */
  diff: number;
  diffPerDay: number;
  /** Son dört haftanın günlük ortalamasıyla bütün ayın cirosu ve yeni ihtiyaca göre fazlası (eksiyse açığı). */
  usual: number;
  spare: number;
}

/** "58,5" → 58,5; boş, geçersiz ya da 100'den büyükse null. */
export function pctOf(text: string): number | null {
  const v = kurusOf(text);
  return v === null || v > 10_000 ? null : v / 100;
}

/** `extra` aylık sabit yüke eklenir; `pct` verilmezse raporun kendi oranı kullanılır. Masraf hiçbir ciroda çıkmıyorsa null. */
export function breakEvenIf(d: BreakEvenReport, extra: number, pct: number | null): BreakEvenTry | null {
  const now = d.result!;
  // Oran değişmediyse yuvarlanmış yüzde değil raporun kendi tutarları: değişiklik yokken sonuç bugünküyle aynı kalır.
  const keep = pct === null || pct === now.variablePct ? 1 - d.basis.variable / d.basis.revenue : 1 - pct / 100;
  if (!(keep > 0)) return null;
  const days = Number(d.month.to.slice(8));
  const breakEven = Math.ceil(Math.max(0, d.fixed.total + extra) / keep);
  const usual = now.pace * days;
  return { breakEven, diff: breakEven - now.breakEven, diffPerDay: Math.round((breakEven - now.breakEven) / days), usual, spare: usual - breakEven };
}
