/**
 * Avans dayanağı (saf mantık): kişinin avans gününe kadar tahmini hak
 * ettiğinden, o döneme ait avans ve maaş ödemeleri düşülür. Tahmindir; yalnız
 * bilgi verir, kaydı engellemez. Tutarlar kuruş, günler "YYYY-AA-GG".
 */
export interface AdvancePayment {
  category: string;
  amount: number;
  day: string;
  periodEnd: string | null;
}
export interface MonthBasis {
  from: string;
  to: string;
  /** Tahmini hak edilen. */
  earned: number;
  advances: number;
  /** Bu ay için ödenen maaş ve fazla mesai. */
  paid: number;
}

/** Dönemi yazılmamış maaş, ayın bu gününden önce ödendiyse önceki ayın maaşıdır. */
const LATE_DAY = 25;
const WAGES = new Set(['SALARY', 'OVERTIME']);

export const monthStart = (day: string) => `${day.slice(0, 7)}-01`;
/** Ayın son günü. */
export function monthEnd(day: string): string {
  const [y, m] = day.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}
/** Önceki ayın son günü. */
export function previousMonthEnd(day: string): string {
  const [y, m] = day.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, 0)).toISOString().slice(0, 10);
}

/** Ödemenin hangi ayın maaşı ya da avansı olduğu ("YYYY-AA"). */
export function wageMonth(p: AdvancePayment): string {
  if (p.periodEnd) return p.periodEnd.slice(0, 7);
  if (p.category === 'ADVANCE' || Number(p.day.slice(8)) >= LATE_DAY) return p.day.slice(0, 7);
  return previousMonthEnd(p.day).slice(0, 7);
}

const month = (from: string, to: string, earned: number, payments: AdvancePayment[]): MonthBasis => {
  const mine = payments.filter((p) => wageMonth(p) === from.slice(0, 7));
  const sum = (f: (p: AdvancePayment) => boolean) => mine.filter(f).reduce((a, p) => a + p.amount, 0);
  return { from, to, earned, advances: sum((p) => p.category === 'ADVANCE'), paid: sum((p) => WAGES.has(p.category)) };
};

/**
 * `previous`: önceki ayın maaşı yazılmamışsa o aydan kalan; yazılmışsa `null`,
 * çünkü tahmin bordro değildir ve ödenmiş ay kapanmıştır.
 */
export function advanceBasis(day: string, earned: { current: number; previous: number }, payments: AdvancePayment[]) {
  const current = month(monthStart(day), day, earned.current, payments);
  const end = previousMonthEnd(day);
  const last = month(monthStart(end), end, earned.previous, payments);
  const previous = last.paid === 0 && last.earned - last.advances > 0 ? last : null;
  const left = (m: MonthBasis) => m.earned - m.advances - m.paid;
  return { current, previous, available: Math.max(0, left(current) + (previous ? left(previous) : 0)) };
}
