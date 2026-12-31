/**
 * "Kâr neden değişti?" hesabının saf kısmı (docs/sozlesme/kar-neden-degisti.md).
 * Etkilerin toplamı her zaman kâr farkıdır.
 */
import { addDays } from '../common/clock';
import type { ProfitInput } from './finance';

export type ProfitPart = 'revenue' | 'expenses' | 'fixedCosts' | 'staffCost' | 'otherPayments' | 'otherCollections';
export interface ProfitEffect {
  key: ProfitPart;
  before: number;
  after: number;
  /** Kâra etkisi: gider artarsa eksi. */
  effect: number;
}

const SIGN: Record<ProfitPart, 1 | -1> = { revenue: 1, expenses: -1, fixedCosts: -1, staffCost: -1, otherPayments: -1, otherCollections: 1 };

/** Personel maliyeti iki dönemden birinde bilinmiyorsa kıyasa hiç girmez: yarısı bilinen maliyet fark gibi görünmesin. */
export function profitEffects(before: ProfitInput, after: ProfitInput): ProfitEffect[] {
  const staff = before.staffCost !== null && after.staffCost !== null;
  return (Object.keys(SIGN) as ProfitPart[]).filter((k) => k !== 'staffCost' || staff)
    .map((key) => ({ key, before: before[key] ?? 0, after: after[key] ?? 0, effect: SIGN[key] * ((after[key] ?? 0) - (before[key] ?? 0)) || 0 }))
    .filter((e) => e.before || e.after)
    .sort((a, b) => Math.abs(b.effect) - Math.abs(a.effect));
}

const pad = (n: number) => String(n).padStart(2, '0');
const lastDay = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
/** `months` ay önce aynı gün; ayın son günü yine ayın son gününe gider. */
function monthsBack(day: string, months: number): string {
  const [y, m, d] = day.split('-').map(Number);
  const at = y * 12 + (m - 1) - months;
  const end = lastDay(Math.floor(at / 12), (at % 12) + 1);
  return day === lastDay(y, m) || d > Number(end.slice(8)) ? end : `${end.slice(0, 8)}${pad(d)}`;
}

/**
 * Kıyas dönemi. Ayın 1'inde başlayan dönem önceki ayların aynı günleriyle
 * kıyaslanır (kira ve maaş her iki yanda da bulunsun); ötekiler haftanın
 * günleri denk gelsin diye 7 günün katı kadar geri gider.
 */
export function profitWhyRange(from: string, to: string, compare: 'previous' | 'lastYear'): { from: string; to: string } {
  if (compare === 'lastYear') return { from: monthsBack(from, 12), to: monthsBack(to, 12) };
  if (from.endsWith('-01')) {
    const span = (Number(to.slice(0, 4)) - Number(from.slice(0, 4))) * 12 + Number(to.slice(5, 7)) - Number(from.slice(5, 7)) + 1;
    return { from: `${monthsBack(from, span).slice(0, 8)}01`, to: monthsBack(to, span) };
  }
  const days = Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1;
  const shift = Math.ceil(days / 7) * 7;
  return { from: addDays(from, -shift), to: addDays(to, -shift) };
}
