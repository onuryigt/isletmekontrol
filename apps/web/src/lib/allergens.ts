import { t, tx } from '../i18n';
/**
 * AB 14 alerjen listesi (1169/2011 sayılı tüzük, Ek II) — M31.
 * Ürün kartında kodlar saklanır; ekranda Türkçe ad gösterilir.
 *
 * API karşılığı: apps/api/src/pos/allergens.ts (aynı kodlar ve sıra).
 */

export const ALLERGENS = [
  { code: 'GLUTEN', name: tx('Gluten içeren tahıllar') },
  { code: 'CRUSTACEANS', name: tx('Kabuklu deniz ürünleri') },
  { code: 'EGGS', name: tx('Yumurta') },
  { code: 'FISH', name: tx('Balık') },
  { code: 'PEANUTS', name: tx('Yer fıstığı') },
  { code: 'SOY', name: tx('Soya') },
  { code: 'MILK', name: tx('Süt (laktoz dahil)') },
  { code: 'NUTS', name: tx('Sert kabuklu yemişler') },
  { code: 'CELERY', name: tx('Kereviz') },
  { code: 'MUSTARD', name: tx('Hardal') },
  { code: 'SESAME', name: tx('Susam') },
  { code: 'SULPHITES', name: tx('Kükürt dioksit ve sülfitler') },
  { code: 'LUPIN', name: tx('Acı bakla (lupin)') },
  { code: 'MOLLUSCS', name: tx('Yumuşakçalar') },
] as const;

export type AllergenCode = (typeof ALLERGENS)[number]['code'];

export const ALLERGEN_CODES: readonly AllergenCode[] = ALLERGENS.map((a) => a.code);

const NAMES = new Map<string, string>(ALLERGENS.map((a) => [a.code, a.name]));

export const isAllergenCode = (v: unknown): v is AllergenCode => typeof v === 'string' && NAMES.has(v);

/** Kodun Türkçe adı (bilinmeyen kod olduğu gibi döner). */
export const allergenName = (code: string) => { const n = NAMES.get(code); return n ? t(n) : code; };

export class AllergenError extends Error {}

/**
 * Gelen alerjen listesini doğrular: bilinmeyen kod hata; tekrarlar atılır,
 * sonuç listedeki sırayla döner.
 */
export function normalizeAllergens(input: unknown): AllergenCode[] {
  if (input === null || input === undefined) return [];
  if (!Array.isArray(input)) throw new AllergenError(t('Alerjenler kod listesi olmalı.'));
  const unknown = input.filter((v) => !isAllergenCode(v));
  if (unknown.length) throw new AllergenError(`Bilinmeyen alerjen kodu: ${unknown.map(String).join(', ')}`);
  const set = new Set(input as AllergenCode[]);
  return ALLERGEN_CODES.filter((c) => set.has(c));
}
