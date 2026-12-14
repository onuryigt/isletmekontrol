/**
 * POS-4b: kalem(ler)de fiyat değişikliğinin planı (saf). Kardo'nun çoklu
 * fiyat değişikliği gibi (`price_changes {ids[]}` → değişen ve atlanan
 * sayısı): menü (SET) kalemi, fiyatı zaten aynı olan ve ikram edilmiş kalem
 * atlanır. Onay kapısı toplam düşüş tutarı ve en yüksek düşüş yüzdesiyle
 * bir kez tartılır; artış ayrı yetki (POS_PRICE_INCREASE) ister.
 */
import { lineTotal } from './money';
import { percentOf } from './pricing';

export interface PlanLine {
  id: string;
  name: string;
  kind: string;
  unitPrice: number;
  quantity: number;
  treat: boolean;
}

export type SkipReason = 'SET' | 'SAME_PRICE' | 'TREAT';

export const SKIP_MESSAGE: Record<SkipReason, string> = {
  SET: 'Menü ürününün fiyatı değiştirilemez.',
  SAME_PRICE: 'Fiyat zaten aynı.',
  TREAT: 'İkram kalemin fiyatı değiştirilemez.',
};

/** Tek kalemde atlanma nedeninin eski hata kodu (geriye uyum). */
export const SKIP_CODE: Record<SkipReason, string> = { SET: 'POS_PRICE_SET', SAME_PRICE: 'POS_PRICE_SAME', TREAT: 'POS_LINE_TREAT' };

export interface PriceChangePlan<L extends PlanLine> {
  changes: { line: L; from: number; to: number; drop: number; percent: number }[];
  skipped: { lineId: string; name: string; reason: SkipReason; message: string }[];
  totalDrop: number;
  maxPercent: number;
  /** En az bir kalemde fiyat artıyor. */
  increase: boolean;
}

export function planPriceChange<L extends PlanLine>(lines: L[], unitPrice: number): PriceChangePlan<L> {
  const plan: PriceChangePlan<L> = { changes: [], skipped: [], totalDrop: 0, maxPercent: 0, increase: false };
  for (const l of lines) {
    const reason: SkipReason | null = l.kind === 'SET' ? 'SET' : l.treat ? 'TREAT' : l.unitPrice === unitPrice ? 'SAME_PRICE' : null;
    if (reason) {
      plan.skipped.push({ lineId: l.id, name: l.name, reason, message: SKIP_MESSAGE[reason] });
      continue;
    }
    const drop = unitPrice < l.unitPrice ? lineTotal(l.unitPrice, l.quantity) - lineTotal(unitPrice, l.quantity) : 0;
    const percent = drop ? percentOf(l.unitPrice - unitPrice, l.unitPrice) : 0;
    if (unitPrice > l.unitPrice) plan.increase = true;
    plan.totalDrop += drop;
    plan.maxPercent = Math.max(plan.maxPercent, percent);
    plan.changes.push({ line: l, from: l.unitPrice, to: unitPrice, drop, percent });
  }
  return plan;
}
