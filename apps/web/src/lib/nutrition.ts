/** Besin değeri: stok kartındaki alanlar ve reçetenin tahmini toplamı (docs/sozlesme/stok-besin-ve-miktar-sapmasi.md). */
import { t, tx } from '../i18n';
import { fmtNumber } from './format';
import { parseQty, qtyInput, type UnitFamily } from './stock';

export const NUTRIENTS = [
  { key: 'energyKcal', label: tx('Enerji'), unit: 'kcal' },
  { key: 'fat', label: tx('Yağ|besin'), unit: 'g' },
  { key: 'saturatedFat', label: tx('Doymuş yağ'), unit: 'g' },
  { key: 'carbs', label: tx('Karbonhidrat'), unit: 'g' },
  { key: 'sugar', label: tx('Şeker|besin'), unit: 'g' },
  { key: 'fiber', label: tx('Lif'), unit: 'g' },
  { key: 'protein', label: tx('Protein'), unit: 'g' },
  { key: 'salt', label: tx('Tuz|besin'), unit: 'g' },
] as const;
export type Nutrient = (typeof NUTRIENTS)[number]['key'];
export type Nutrition = Partial<Record<Nutrient, number>>;
export type NutritionDraft = Partial<Record<Nutrient, string>>;

/** Ürün kartı yanıtına yeni sunucunun eklediği alanlar; eski sunucuda yoktur. */
export interface ProductNutrition {
  nutrition?: Nutrition | null;
  nutritionBasis?: string | null;
}

/** Reçetenin bir porsiyonu ya da yarı mamulün bir stok birimi için toplam. */
export interface RecipeNutrition {
  per: 'PORTION' | 'UNIT';
  unit: string | null;
  values: Nutrition;
  complete: boolean;
  missing: { productId: string; name: string; fields: Nutrient[] }[];
  menuItem: { id: string; calories: number | null } | null;
}

/** Değerlerin ölçüsü; uzunlukla ölçülen üründe değer girilmez. */
export const basisText = (family: UnitFamily | undefined): string | null =>
  family === 'WEIGHT' ? '100 g' : family === 'VOLUME' ? '100 ml' : family === 'PIECE' ? t('1 adet|besin') : null;

export const nutrientText = (key: Nutrient, value: number) => `${fmtNumber(value)} ${NUTRIENTS.find((n) => n.key === key)!.unit}`;

export const nutritionDraft = (n: Nutrition | null | undefined): NutritionDraft => Object.fromEntries(NUTRIENTS.map(({ key }) => [key, qtyInput(n?.[key])]));

/** Kutulardaki metinler; hatalıysa ileti. Boş kutu "bilinmiyor", 0 "içermiyor" demektir. */
export function readNutrition(d: NutritionDraft, family: UnitFamily | undefined): Nutrition | null | string {
  const out: Nutrition = {};
  for (const { key, label } of NUTRIENTS) {
    const text = d[key]?.trim();
    if (!text) continue;
    const n = parseQty(text);
    const energy = key === 'energyKcal';
    const max = family === 'PIECE' ? (energy ? 10_000 : 1000) : energy ? 1000 : 150;
    if (n === null || n < 0 || n > max) return t('{alan}: {olcu} için 0 ile {max} arasında bir sayı yazın.', { alan: t(label), olcu: basisText(family) ?? '', max: fmtNumber(max) });
    out[key] = Math.round(n * 100) / 100;
  }
  return Object.keys(out).length ? out : null;
}
