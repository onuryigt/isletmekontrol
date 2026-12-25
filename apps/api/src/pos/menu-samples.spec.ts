import { normalizeI18n } from './catalog-extras';
import { draftCategories } from './catalog.service';
import { SAMPLE_SECTORS, sampleCategoryI18n, sampleItems, suggestedSector } from './menu-samples';

describe('örnek menü', () => {
  it.each(SAMPLE_SECTORS)('%s: anahtar ve ad tekil, her ürünün ve kategorinin beş dili var', (sector) => {
    const items = sampleItems(sector);
    expect(items.length).toBeGreaterThanOrEqual(12);
    expect(new Set(items.map((i) => i.key)).size).toBe(items.length);
    expect(new Set(items.map((i) => i.name.toLocaleLowerCase('tr'))).size).toBe(items.length);
    for (const i of items) {
      expect(Object.keys(normalizeI18n(i.nameI18n)!).sort()).toEqual(['ar', 'de', 'en', 'fr', 'ru']);
      expect(Object.keys(normalizeI18n(sampleCategoryI18n.get(i.category))!)).toHaveLength(5);
    }
  });

  it.each([
    ['Kafe', 'CAFE'], ['Restoran', 'RESTAURANT'], ['Pastane / Fırın', 'BAKERY'], ['KEBAPÇI', 'KEBAB'], ['PIZZA HOUSE', 'PIZZERIA'], ['FIRIN', 'BAKERY'], ['Balık restoranı', 'SEAFOOD'], ['Pizza ve kafe', 'PIZZERIA'],
    ['İtalyan RESTORAN', 'RESTAURANT'], ['Güzellik / Kuaför', null], ['', null], [null, null],
  ])('sektör "%s" için öneri: %s', (sector, expected) => {
    expect(suggestedSector(sector)).toBe(expected);
  });

  it('yalnız taslağı olan kategori ve üstü gizlenir; satışta ürünü olan ya da hiç ürünü olmayan kalır', () => {
    const categories = [{ id: 'ust', parentId: null }, { id: 'alt', parentId: 'ust' }, { id: 'bos', parentId: null }, { id: 'karma', parentId: null }, { id: 'karma-alt', parentId: 'karma' }];
    expect([...draftCategories(categories, [{ menuCategoryId: 'karma' }, { menuCategoryId: null }], [{ menuCategoryId: 'alt' }, { menuCategoryId: 'karma-alt' }, { menuCategoryId: null }])].sort()).toEqual(['alt', 'karma-alt', 'ust']);
  });
});
