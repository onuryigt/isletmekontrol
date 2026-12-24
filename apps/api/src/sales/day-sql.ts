import { Prisma } from '@prisma/client';

/**
 * Gün sınırı (YYYY-AA-GG). `$1::date` metin parametresini her satırda yeniden tarihe çevirir: toplamın
 * süzgecinde (FILTER) milyonlarca kalemde saniyeler tutar. `make_date` planlanırken bir kez hesaplanır.
 */
export function sqlDay(day: string): Prisma.Sql {
  const [y, m, d] = day.split('-').map(Number);
  return Prisma.sql`make_date(${y}::int, ${m}::int, ${d}::int)`;
}

/** Satışın iş günü aralıkta mı (`s`: sales; uçlar dahil). */
export const saleDays = (r: { fromDay: string; toDay: string }) => Prisma.sql`s.business_date >= ${sqlDay(r.fromDay)} AND s.business_date <= ${sqlDay(r.toDay)}`;
