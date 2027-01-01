/**
 * Vardiyaya yazılan kişinin belgesi: çalışacağı gün belgesi dolmuş ya da hiç
 * olmayan kişiyi bulur (saf mantık). Belge bitiş günü dahil geçerlidir.
 */

/** Takip listesinde vardiyaya kaç gün ileriye bakılır. */
export const SHIFT_LOOKAHEAD_DAYS = 30;

/** `expiresOn`: belgenin son günü; süresiz belgede null, belge yoksa undefined. */
export function daysWithoutDocument(expiresOn: string | null | undefined, days: readonly string[]): string[] {
  if (expiresOn === null) return [];
  const bad = expiresOn === undefined ? days : days.filter((d) => d > expiresOn);
  return [...new Set(bad)].sort();
}
