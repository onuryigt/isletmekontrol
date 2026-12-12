/** Prim ve hedef (35. aşama): personelin kendi primini göstermek için biçimlendirme. */
import type { BonusMetric, BonusTier } from '../api/types';

const tl = new Intl.NumberFormat('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const num = new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 3 });

export const fmtTl = (v: number | null | undefined) => (v === null || v === undefined ? '–' : `${tl.format(v)} TL`);
export const fmtNum = (v: number | null | undefined) => (v === null || v === undefined ? '–' : num.format(v));

/** Metrik değerini birimiyle yazar: ciro TL, adet ve fiş sayı. */
export function fmtMetric(metric: BonusMetric | null, v: number | null | undefined): string {
  if (v === null || v === undefined) return '–';
  if (metric === 'REVENUE') return fmtTl(v);
  if (metric === 'QUANTITY') return `${fmtNum(v)} adet`;
  if (metric === 'RECEIPTS') return `${fmtNum(v)} fiş`;
  return fmtNum(v);
}

export function tierRange(metric: BonusMetric, t: Pick<BonusTier, 'min' | 'max'>): string {
  return t.max === null ? `${fmtMetric(metric, t.min)} ve üstü` : `${fmtMetric(metric, t.min)} – ${fmtMetric(metric, t.max)}`;
}

export function tierReward(metric: BonusMetric, t: Pick<BonusTier, 'rate' | 'fixed'>): string {
  const parts: string[] = [];
  if (t.rate > 0) parts.push(metric === 'REVENUE' ? `%${fmtNum(t.rate)}` : `${metric === 'QUANTITY' ? 'adet' : 'fiş'} başına ${fmtTl(t.rate)}`);
  if (t.fixed > 0) parts.push(`${fmtTl(t.fixed)} sabit`);
  return parts.join(' + ') || '–';
}

/** 0–1 arası ilerleme: bir sonraki kademeye ya da ödüle ne kadar yaklaşıldı. */
export function progress(value: number | null | undefined, goal: number | null | undefined): number {
  if (value === null || value === undefined || !goal || goal <= 0) return 0;
  return Math.max(0, Math.min(1, value / goal));
}
