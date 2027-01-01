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

const gapDays = (a: AdvancePayment, b: AdvancePayment) => Math.round((Date.parse(b.day) - Date.parse(a.day)) / 86_400_000);
const similar = (a: AdvancePayment, b: AdvancePayment) => Math.min(a.amount, b.amount) >= Math.max(a.amount, b.amount) * 0.75;
const undatedSalaries = (payments: readonly AdvancePayment[]) => payments.filter((p) => p.category === 'SALARY' && !p.periodEnd).sort((a, b) => a.day.localeCompare(b.day));

/** Haftalık ödenen kişi: dönemi yazılmamış en az üç maaş, yakın tutarda ve 6-8 gün arayla art arda. Böyle kişide ödeme yapıldığı ayındır. */
export function paidWeekly(payments: readonly AdvancePayment[]): boolean {
  const mine = undatedSalaries(payments);
  const step = (i: number) => i > 0 && gapDays(mine[i - 1], mine[i]) >= 6 && gapDays(mine[i - 1], mine[i]) <= 8 && similar(mine[i - 1], mine[i]);
  return mine.some((_, i) => step(i) && step(i - 1));
}

/** Haftalık mı, on beş günlük mü, yoksa tek maaşın iki parçası mı olduğu bilinemeyen ödemeler: 6-8 ya da 13-15 gün arayla, yakın tutarda. */
function unclear(payments: readonly AdvancePayment[]): Set<AdvancePayment> {
  const mine = undatedSalaries(payments);
  const out = new Set<AdvancePayment>();
  mine.forEach((a, i) =>
    mine.slice(i + 1).forEach((b) => {
      const gap = gapDays(a, b);
      if (((gap >= 6 && gap <= 8) || (gap >= 13 && gap <= 15)) && similar(a, b)) out.add(a).add(b);
    }),
  );
  return out;
}

/** Ödemenin hangi ayın maaşı ya da avansı olduğu ("YYYY-AA"). `sameMonth`: dönemi yazılmamış maaş da ödendiği ayındır. */
export function wageMonth(p: AdvancePayment, sameMonth = false): string {
  if (p.periodEnd) return p.periodEnd.slice(0, 7);
  if (sameMonth || p.category === 'ADVANCE' || Number(p.day.slice(8)) >= LATE_DAY) return p.day.slice(0, 7);
  return previousMonthEnd(p.day).slice(0, 7);
}

export interface Earned {
  current: number;
  /** Önceki ayda hak ettiği: o ay işe başlamamışsa 0, ücreti bilinmiyorsa `null`. */
  previous: number | null;
  /** Önceki ayın bir kısmında ücret kaydı yok: eksik hesaptan borç çıkarılmaz. */
  previousPartial?: boolean;
}

/**
 * `previous`: önceki ayın maaşı yazılmamışsa o aydan kalan (avans hak edilenden fazlaysa eksi). Maaş yazıldıysa
 * ay kapanmıştır ve `null` döner; yalnız avansı hak ettiğini aşan ay, maaşı yazılsa da eksiyle taşınır.
 * `undated`: ayı bilinemeyen maaş ödemesi. Hiçbir aya yazılmaz, önceki aydan kalan da eklenmez; ekran söyler.
 */
export function advanceBasis(day: string, earned: Earned, payments: AdvancePayment[]) {
  const sameMonth = earned.previous === 0 || paidWeekly(payments);
  const pairs = unclear(payments);
  const loose = sameMonth ? [] : payments.filter((p) => WAGES.has(p.category) && !p.periodEnd && Number(p.day.slice(8)) < LATE_DAY && (earned.previous === null || pairs.has(p)));
  const known = payments.filter((p) => !loose.includes(p));
  const month = (from: string, to: string, sum: number): MonthBasis & { salary: number } => {
    const mine = known.filter((p) => wageMonth(p, sameMonth) === from.slice(0, 7));
    const total = (f: (p: AdvancePayment) => boolean) => mine.filter(f).reduce((a, p) => a + p.amount, 0);
    return { from, to, earned: sum, advances: total((p) => p.category === 'ADVANCE'), paid: total((p) => WAGES.has(p.category)), salary: total((p) => p.category === 'SALARY') };
  };
  const view = ({ salary: _, ...m }: MonthBasis & { salary: number }): MonthBasis => m;
  const left = (m: MonthBasis) => m.earned - m.advances - m.paid;
  const current = month(monthStart(day), day, earned.current);
  const end = previousMonthEnd(day);
  const last = month(monthStart(end), end, earned.previous ?? 0);
  const debt = last.advances > last.earned && !earned.previousPartial;
  const open = earned.previous !== null && left(last) !== 0 && (debt || (last.salary === 0 && !loose.length && left(last) > 0));
  const rest = left(current) + (open ? left(last) : 0);
  const sum = (list: AdvancePayment[]) => list.reduce((a, p) => a + p.amount, 0);
  return {
    current: view(current),
    previous: open ? view(last) : null,
    available: Math.max(0, rest),
    /** Hak ettiğinden fazla aldığı. */
    overdrawn: Math.max(0, -rest),
    undated: sum(loose.filter((p) => p.day >= monthStart(day))) || sum(loose),
  };
}
