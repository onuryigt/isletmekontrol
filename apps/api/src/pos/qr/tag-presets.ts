import { I18N_LANGS } from '../catalog-extras';

/** Etiket adının yazılabildiği diller: katalog dilleri ve sunucu dillerinden eksik kalan İspanyolca. */
export const TAG_LANGS = [...I18N_LANGS, 'es'] as const;
export type TagNames = Partial<Record<(typeof TAG_LANGS)[number], string>>;
export interface TagPreset { name: string; names: TagNames; group: string; groupNames: TagNames }

const FOOD = { group: 'Beslenme', groupNames: { en: 'Dietary', de: 'Ernährung', fr: 'Régime', es: 'Dieta', ru: 'Питание', ar: 'النظام الغذائي' } };
const TASTE = { group: 'Lezzet', groupNames: { en: 'Taste', de: 'Geschmack', fr: 'Goût', es: 'Sabor', ru: 'Вкус', ar: 'المذاق' } };
const PICK = { group: 'Öne çıkan', groupNames: { en: 'Highlights', de: 'Empfehlungen', fr: 'À la une', es: 'Destacados', ru: 'Рекомендуем', ar: 'مختارات' } };
const row = (at: typeof FOOD, name: string, en: string, de: string, fr: string, es: string, ru: string, ar: string): TagPreset => ({ name, names: { en, de, fr, es, ru, ar }, ...at });

/** Hazır etiketler. Kendiliğinden eklenmez; ekran listeden seçtirir. */
export const TAG_PRESETS: TagPreset[] = [
  row(FOOD, 'Vegan', 'Vegan', 'Vegan', 'Végan', 'Vegano', 'Веганское', 'نباتي صرف'),
  row(FOOD, 'Vejetaryen', 'Vegetarian', 'Vegetarisch', 'Végétarien', 'Vegetariano', 'Вегетарианское', 'نباتي'),
  row(FOOD, 'Glutensiz', 'Gluten-free', 'Glutenfrei', 'Sans gluten', 'Sin gluten', 'Без глютена', 'خالٍ من الغلوتين'),
  row(FOOD, 'Laktozsuz', 'Lactose-free', 'Laktosefrei', 'Sans lactose', 'Sin lactosa', 'Без лактозы', 'خالٍ من اللاكتوز'),
  row(FOOD, 'Şekersiz', 'Sugar-free', 'Zuckerfrei', 'Sans sucre', 'Sin azúcar', 'Без сахара', 'خالٍ من السكر'),
  row(TASTE, 'Acılı', 'Spicy', 'Scharf', 'Épicé', 'Picante', 'Острое', 'حار'),
  row(TASTE, 'Tatlı', 'Sweet', 'Süß', 'Sucré', 'Dulce', 'Сладкое', 'حلو'),
  row(PICK, 'Yeni', 'New', 'Neu', 'Nouveau', 'Nuevo', 'Новинка', 'جديد'),
  row(PICK, 'Çok satan', 'Best seller', 'Beliebt', 'Populaire', 'Más vendido', 'Популярное', 'الأكثر مبيعًا'),
  row(PICK, 'Şefin önerisi', "Chef's choice", 'Empfehlung des Küchenchefs', 'Suggestion du chef', 'Recomendación del chef', 'Выбор шефа', 'اختيار الشيف'),
  row(PICK, 'Çocuklara uygun', 'Kid-friendly', 'Für Kinder', 'Pour enfants', 'Para niños', 'Для детей', 'مناسب للأطفال'),
];
export const tagKey = (name: string) => name.trim().replace(/\s+/g, ' ').toLocaleLowerCase('tr');
const byName = new Map(TAG_PRESETS.map((p) => [tagKey(p.name), p.names]));
const byGroup = new Map(TAG_PRESETS.map((p) => [tagKey(p.group), p.groupNames]));
/** Hazır etiketle aynı adı taşıyan etikette yazılmamış dil hazır çeviriden gelir. */
export const presetNames = (name: string | null) => (name && byName.get(tagKey(name))) || {};
export const presetGroupNames = (name: string | null) => (name && byGroup.get(tagKey(name))) || {};
