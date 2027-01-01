export const leap = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;

/** Doğum günü bugün mü? 29 Şubat doğumlular artık yıl olmayan yılda 28 Şubat'ta kutlanır. */
export function isBirthdayToday(month: number | null | undefined, day: number | null | undefined, today: { year: number; month: number; day: number }) {
  if (!month || !day) return false;
  if (month === today.month && day === today.day) return true;
  return month === 2 && day === 29 && today.month === 2 && today.day === 28 && !leap(today.year);
}
