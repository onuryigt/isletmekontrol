
import { tmsg } from '../i18n/msg';/**
 * AB 14 alerjen listesi (1169/2011 sayılı tüzük, Ek II) — M31.
 * Ürün kartında kodlar saklanır; ekranda Türkçe ad gösterilir.
 *
 * Web karşılığı: apps/web/src/lib/allergens.ts (aynı kodlar ve sıra).
 */

export const ALLERGENS = [
  { code: 'GLUTEN', name: 'Gluten içeren tahıllar' },
  { code: 'CRUSTACEANS', name: 'Kabuklu deniz ürünleri' },
  { code: 'EGGS', name: 'Yumurta' },
  { code: 'FISH', name: 'Balık' },
  { code: 'PEANUTS', name: 'Yer fıstığı' },
  { code: 'SOY', name: 'Soya' },
  { code: 'MILK', name: 'Süt (laktoz dahil)' },
  { code: 'NUTS', name: 'Sert kabuklu yemişler' },
  { code: 'CELERY', name: 'Kereviz' },
  { code: 'MUSTARD', name: 'Hardal' },
  { code: 'SESAME', name: 'Susam' },
  { code: 'SULPHITES', name: 'Kükürt dioksit ve sülfitler' },
  { code: 'LUPIN', name: 'Acı bakla (lupin)' },
  { code: 'MOLLUSCS', name: 'Yumuşakçalar' },
] as const;

export type AllergenCode = (typeof ALLERGENS)[number]['code'];

export const ALLERGEN_CODES: readonly AllergenCode[] = ALLERGENS.map((a) => a.code);

const NAMES = new Map<string, string>(ALLERGENS.map((a) => [a.code, a.name]));

export const isAllergenCode = (v: unknown): v is AllergenCode => typeof v === 'string' && NAMES.has(v);

/** Kodun Türkçe adı (bilinmeyen kod olduğu gibi döner). */
export const allergenName = (code: string) => NAMES.get(code) ?? code;

export class AllergenError extends Error {}

/**
 * Gelen alerjen listesini doğrular: bilinmeyen kod hata; tekrarlar atılır,
 * sonuç listedeki sırayla döner.
 */
export function normalizeAllergens(input: unknown): AllergenCode[] {
  if (input === null || input === undefined) return [];
  if (!Array.isArray(input)) throw new AllergenError(tmsg('Alerjenler kod listesi olmalı.'));
  const unknown = input.filter((v) => !isAllergenCode(v));
  if (unknown.length) throw new AllergenError(tmsg('Bilinmeyen alerjen kodu: {codes}', { codes: unknown.map(String).join(', ') }));
  const set = new Set(input as AllergenCode[]);
  return ALLERGEN_CODES.filter((c) => set.has(c));
}
