/**
 * Kişinin geçmişine göre sapma: iptal, iade ve indirim oranı, kişinin kendi
 * geçmişiyle ve şubenin geçmişiyle karşılaştırılır. Tahmin yoktur; her sonuç
 * sayılarıyla gösterilen iki orandan hesaplanır. Saf işlevler.
 *
 * Bir oran ancak hem kendi hem şube geçmişinin üstündeyse sapmadır: yeni
 * kurulmuş bir alışkanlık ya da bütün şubede artan bir oran kişiye yazılmaz.
 */
import { t } from '../i18n/dictionary';
import type { Lang } from '../i18n/language';

export const DEVIATION_METRICS = ['CANCEL', 'RETURN', 'DISCOUNT'] as const;
export type DeviationMetric = (typeof DEVIATION_METRICS)[number];

/** Puan için gereken en az fiş ve sapma eşikleri; yanıtta da döner. */
export const DEVIATION_RULES = Object.freeze({
  minReceipts: 20,
  minOwnHistory: 50,
  minBranchHistory: 100,
  /** İptal, iade ya da indirimli fiş bu sayının altındaysa sapma sayılmaz. */
  minEvents: 3,
  /** Oran, iki geçmişin de en az bu kadar katı ve bu kadar puan üstünde olmalı. */
  factor: 2,
  minPoints: 2,
});
/** Geçmişi neredeyse sıfır olan oranda kat sayısı bu tabanla hesaplanır (yüzde). */
const FLOOR_PCT = 0.5;

/** Bir kişi (ya da şube) ve dönem için sayılar. `sales`: tamamlanan satış fişi. */
export interface DeviationCounts {
  sales: number;
  cancelled: number;
  returns: number;
  discounted: number;
  discount: number;
  net: number;
}

export const NO_COUNTS: Readonly<DeviationCounts> = Object.freeze({ sales: 0, cancelled: 0, returns: 0, discounted: 0, discount: 0, net: 0 });
export const addCounts = (a: DeviationCounts, b: DeviationCounts): DeviationCounts => ({
  sales: a.sales + b.sales, cancelled: a.cancelled + b.cancelled, returns: a.returns + b.returns, discounted: a.discounted + b.discounted, discount: a.discount + b.discount, net: a.net + b.net,
});

const receiptsOf = (c: DeviationCounts) => c.sales + c.cancelled;
const pct = (part: number, whole: number) => (whole > 0 ? (part / whole) * 100 : 0);
const round1 = (n: number) => Math.round(n * 10) / 10;

/** Oran (yüzde) ve onu oluşturan fiş sayısı. */
function rateOf(metric: DeviationMetric, c: DeviationCounts): { rate: number; events: number; receipts: number } {
  switch (metric) {
    case 'CANCEL':
      return { rate: pct(c.cancelled, receiptsOf(c)), events: c.cancelled, receipts: receiptsOf(c) };
    case 'RETURN':
      return { rate: pct(c.returns, c.sales), events: c.returns, receipts: c.sales };
    case 'DISCOUNT':
      return { rate: pct(c.discount, c.net + c.discount), events: c.discounted, receipts: c.sales };
  }
}

export interface DeviationMetricResult {
  metric: DeviationMetric;
  label: string;
  /** Yüzde, bir ondalık. */
  rate: number;
  events: number;
  receipts: number;
  ownRate: number | null;
  branchRate: number | null;
  /** 0-100; 50 ve üstü sapmadır. Karşılaştırılamadıysa null. */
  score: number | null;
  deviates: boolean;
}

export interface DeviationResult {
  status: 'DEVIATES' | 'NORMAL' | 'INSUFFICIENT';
  score: number | null;
  reasons: string[];
  /** Puan verilemediyse nedeni; `code` sabittir, `text` kişinin dilindedir. */
  insufficient: { code: 'FEW_RECEIPTS' | 'FEW_OWN_HISTORY' | 'FEW_BRANCH_HISTORY'; have: number; need: number; text: string }[];
  metrics: DeviationMetricResult[];
}

function scoreOf(now: { rate: number; events: number }, own: number, branch: number): number {
  const R = DEVIATION_RULES;
  const times = Math.min(now.rate / Math.max(own, FLOOR_PCT), now.rate / Math.max(branch, FLOOR_PCT));
  if (times <= 1) return 0;
  const raw = Math.min(100, Math.round((times - 1) * (50 / (R.factor - 1))));
  // Az sayıda ya da küçük farklı olay yüksek kat verse de sapma sayılmaz.
  const solid = times >= R.factor && now.events >= R.minEvents && now.rate - Math.max(own, branch) >= R.minPoints;
  return solid ? raw : Math.min(raw, 49);
}

function metricLabel(lang: Lang, metric: DeviationMetric): string {
  return metric === 'CANCEL' ? t(lang, 'İptal oranı') : metric === 'RETURN' ? t(lang, 'İade oranı') : t(lang, 'İndirim oranı');
}

/**
 * Kişinin dönemini kendi ve şube geçmişiyle karşılaştırır. Şubede birden çok
 * para birimi varsa (`mixedCurrency`) tutara dayanan indirim oranı hesaba katılmaz.
 */
export function deviationOf(current: DeviationCounts, own: DeviationCounts, branch: DeviationCounts, lang: Lang = 'tr', mixedCurrency = false): DeviationResult {
  const R = DEVIATION_RULES;
  const insufficient: DeviationResult['insufficient'] = [];
  const need = (code: DeviationResult['insufficient'][number]['code'], have: number, min: number, text: (v: { sayi: number; gerek: number }) => string) => {
    if (have < min) insufficient.push({ code, have, need: min, text: text({ sayi: have, gerek: min }) });
  };
  need('FEW_RECEIPTS', receiptsOf(current), R.minReceipts, (v) => t(lang, 'Seçilen dönemde {sayi} fişi var; puan için en az {gerek} fiş gerekir.', v));
  need('FEW_OWN_HISTORY', receiptsOf(own), R.minOwnHistory, (v) => t(lang, 'Kişinin geçmişinde {sayi} fiş var; puan için en az {gerek} fiş gerekir.', v));
  need('FEW_BRANCH_HISTORY', receiptsOf(branch), R.minBranchHistory, (v) => t(lang, 'Şubenin geçmişinde {sayi} fiş var; puan için en az {gerek} fiş gerekir.', v));

  const show = (n: number) => round1(n).toLocaleString('tr-TR');
  const reasons: { score: number; text: string }[] = [];
  const metrics = DEVIATION_METRICS.map((metric): DeviationMetricResult => {
    const now = rateOf(metric, current);
    const [mine, theirs] = [rateOf(metric, own), rateOf(metric, branch)];
    const label = metricLabel(lang, metric);
    const usable = !insufficient.length && !(metric === 'DISCOUNT' && mixedCurrency);
    const score = usable ? scoreOf(now, mine.rate, theirs.rate) : null;
    const deviates = score !== null && score >= 50;
    if (deviates) {
      reasons.push({
        score,
        text: t(lang, '{ad} %{oran} ({sayi}/{toplam} fiş); kendi geçmişi %{kendi}, şube geçmişi %{sube}.', {
          ad: label, oran: show(now.rate), sayi: now.events, toplam: now.receipts, kendi: show(mine.rate), sube: show(theirs.rate),
        }),
      });
    }
    const hidden = metric === 'DISCOUNT' && mixedCurrency;
    return {
      metric, label, rate: round1(now.rate), events: now.events, receipts: now.receipts,
      ownRate: mine.receipts && !hidden ? round1(mine.rate) : null, branchRate: theirs.receipts && !hidden ? round1(theirs.rate) : null, score, deviates,
    };
  });
  if (insufficient.length) return { status: 'INSUFFICIENT', score: null, reasons: [], insufficient, metrics };
  reasons.sort((a, b) => b.score - a.score);
  return { status: reasons.length ? 'DEVIATES' : 'NORMAL', score: Math.max(...metrics.map((m) => m.score ?? 0)), reasons: reasons.map((r) => r.text), insufficient, metrics };
}
