/**
 * Avans dayanağı (saf mantık): kişinin avans gününe kadar tahmini hak
 * ettiğinden (işverene maliyetiyle; kişinin eline geçecek net bilinmez), o döneme ait avans ve maaş ödemeleri düşülür. Tahmindir; yalnız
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

/**
 * Haftalık ya da on beş günlük ödenen kişi: dönemi yazılmamış iki maaş ödemesi 6-8 ya da 13-15 gün arayla
 * ve birbirine yakın tutarda. Böyle kişide ödeme, yapıldığı ayın maaşıdır.
 */
export function paidOften(payments: readonly AdvancePayment[]): boolean {
  const mine = payments.filter((p) => p.category === 'SALARY' && !p.periodEnd).sort((a, b) => a.day.localeCompare(b.day));
  return mine.some((a, i) =>
    mine.slice(i + 1).some((b) => {
      const gap = Math.round((Date.parse(b.day) - Date.parse(a.day)) / 86_400_000);
      return ((gap >= 6 && gap <= 8) || (gap >= 13 && gap <= 15)) && Math.min(a.amount, b.amount) >= Math.max(a.amount, b.amount) * 0.75;
    }),
  );
}

/** Ödemenin hangi ayın maaşı ya da avansı olduğu ("YYYY-AA"). `often`: ödeme yapıldığı ayındır. */
export function wageMonth(p: AdvancePayment, often = false): string {
  if (p.periodEnd) return p.periodEnd.slice(0, 7);
  if (often || p.category === 'ADVANCE' || Number(p.day.slice(8)) >= LATE_DAY) return p.day.slice(0, 7);
  return previousMonthEnd(p.day).slice(0, 7);
}

/**
 * `previous`: önceki ayın maaşı yazılmamışsa o aydan kalan (avans hak edilenden fazlaysa eksi). Maaş yazıldıysa
 * ay kapanmıştır ve `null` döner; yalnız avansı hak ettiğini aşan ay, maaşı yazılsa da eksiyle taşınır.
 * `earned.previous` o ay hiç ücret kaydı yoksa `null`dır: o zaman önceki aya hiçbir şey yazılmaz.
 */
export function advanceBasis(day: string, earned: { current: number; previous: number | null }, payments: AdvancePayment[]) {
  // Önceki ay çalışmamış kişinin ay başındaki ödemesi de bu ayındır.
  const often = !earned.previous || paidOften(payments);
  const month = (from: string, to: string, sum: number): MonthBasis & { salary: number } => {
    const mine = payments.filter((p) => wageMonth(p, often) === from.slice(0, 7));
    const total = (f: (p: AdvancePayment) => boolean) => mine.filter(f).reduce((a, p) => a + p.amount, 0);
    return { from, to, earned: sum, advances: total((p) => p.category === 'ADVANCE'), paid: total((p) => WAGES.has(p.category)), salary: total((p) => p.category === 'SALARY') };
  };
  const view = ({ salary: _, ...m }: MonthBasis & { salary: number }): MonthBasis => m;
  const left = (m: MonthBasis) => m.earned - m.advances - m.paid;
  const current = month(monthStart(day), day, earned.current);
  const end = previousMonthEnd(day);
  const last = month(monthStart(end), end, earned.previous ?? 0);
  const open = earned.previous !== null && left(last) !== 0 && (last.salary === 0 || last.advances > last.earned);
  return { current: view(current), previous: open ? view(last) : null, available: Math.max(0, left(current) + (open ? left(last) : 0)) };
}
