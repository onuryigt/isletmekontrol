import { ALLERGENS, type AllergenCode, isAllergenCode } from '../../lib/allergens';
import type { SaleItem } from '../../lib/pos';

const names: Record<AllergenCode, string> = {
  GLUTEN: 'Cereals containing gluten', CRUSTACEANS: 'Crustaceans', EGGS: 'Eggs', FISH: 'Fish',
  PEANUTS: 'Peanuts', SOY: 'Soybeans', MILK: 'Milk including lactose', NUTS: 'Tree nuts',
  CELERY: 'Celery', MUSTARD: 'Mustard', SESAME: 'Sesame', SULPHITES: 'Sulphur dioxide and sulphites',
  LUPIN: 'Lupin', MOLLUSCS: 'Molluscs',
};
const originals = new Map<string, string>(ALLERGENS.map(a => [a.code, a.name]));

// Yalnız ürün kaydındaki bilgiler. Seçeneklerden ya da porsiyon adedinden türetilmez.
export function productFoodData(item: Pick<SaleItem, 'allergens' | 'calories'>, t: (tr: string, en: string) => string) {
  const codes = Array.isArray(item.allergens) ? item.allergens.filter(c => typeof c === 'string' && c.trim()) : [];
  const allergens = [...new Set(codes)].map(code =>
    isAllergenCode(code) ? t(originals.get(code) ?? code, names[code]) : code);
  const kcal = item.calories;
  return {
    allergens: allergens.join(', '),
    calories: typeof kcal === 'number' && Number.isFinite(kcal) && kcal >= 0 ? kcal + ' kcal' : '',
  };
}

export function productFood(item: Pick<SaleItem, 'allergens' | 'calories'>, t: (tr: string, en: string) => string) {
  const { allergens, calories } = productFoodData(item, t);
  return [allergens ? t('Alerjenler', 'Allergens') + ' · ' + allergens : '', calories].filter(Boolean).join(' · ');
}
