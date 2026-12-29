import { t } from '../i18n/dictionary';
import type { Lang } from '../i18n/language';
import { MONTH_LABELS } from './budgets';
import { formatTl } from './targets';

export interface BudgetAlertInput {
  branch: string;
  /** Tutarların arkasındaki birim ('TL', 'USD'). */
  unit?: string;
  /** 1–12 */
  month: number;
  /** Kuruş. */
  actual: number;
  expected: number;
  expectedPct: number;
  budget: number;
  forecast: number | null;
}

/** "Ay adı" sözlükte Türkçe adla aranır. */
function monthName(lang: Lang, month: number): string {
  return t(lang, MONTH_LABELS[month - 1]);
}

/**
 * Bütçenin gerisinde kalma bildirimi, alıcının dilinde. Türkçe metin eski
 * bildirimle bayt bayt aynıdır.
 */
export function budgetAlertText(lang: Lang, i: BudgetAlertInput): { title: string; body: string } {
  const money = (kurus: number) => formatTl(kurus, i.unit);
  const vars = {
    gercek: money(i.actual),
    beklenen: money(i.expected),
    oran: i.expectedPct.toLocaleString('tr-TR'),
    butce: money(i.budget),
  };
  return {
    title: t(lang, '{sube}: {ay} cirosu bütçenin gerisinde', { sube: i.branch, ay: monthName(lang, i.month) }),
    body:
      i.forecast !== null
        ? t(lang, "Ay başından bu yana net ciro {gercek}; bu güne kadar beklenen {beklenen} (bütçenin %{oran}'i). Aylık bütçe {butce}, bu hızla ay sonu tahmini {tahmin}.", { ...vars, tahmin: money(i.forecast) })
        : t(lang, "Ay başından bu yana net ciro {gercek}; bu güne kadar beklenen {beklenen} (bütçenin %{oran}'i). Aylık bütçe {butce}.", vars),
  };
}
