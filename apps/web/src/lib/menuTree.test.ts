import { describe, expect, it } from 'vitest';
import { ALLERGEN_CODES, allergenName, AllergenError, normalizeAllergens } from './allergens';
import { ancestors, categoryPath, depthOf, descendants, effectiveCourseNo, flattenTree, inheritedCourseNo, MAX_CATEGORY_DEPTH, moveError, subtreeHeight } from './menuTree';
import { categoryTree, parentChoices } from './posCatalog';
import type { MenuCategory } from './pos';

const c = (id: string, parentId: string | null, extra: Partial<MenuCategory> = {}) => ({ id, parentId, name: id.toUpperCase(), sortOrder: 0, archived: false, ...extra }) as MenuCategory;
// a > b > c > d ; e kök
const cats = [c('a', null), c('b', 'a'), c('c', 'b', { courseNo: 2 }), c('d', 'c'), c('e', null)];

describe('menuTree', () => {
  it('yol, seviye, ata ve alt ağaç', () => {
    expect(categoryPath(cats, 'd')).toBe('A › B › C › D');
    expect(categoryPath(cats, 'd', ' > ')).toBe('A > B > C > D');
    expect(depthOf(cats, 'a')).toBe(1);
    expect(depthOf(cats, 'd')).toBe(4);
    expect(depthOf(cats, 'yok')).toBe(0);
    expect(ancestors(cats, 'd').map((x) => x.id)).toEqual(['a', 'b', 'c']);
    expect(descendants(cats, 'b').map((x) => x.id)).toEqual(['c', 'd']);
    expect(subtreeHeight(cats, 'b')).toBe(3);
    expect(flattenTree(cats).map((x) => [x.category.id, x.depth])).toEqual([['a', 1], ['b', 2], ['c', 3], ['d', 4], ['e', 1]]);
  });

  it('döngüde takılmaz', () => {
    const loop = [c('x', 'y'), c('y', 'x')];
    expect(ancestors(loop, 'x').length).toBeLessThanOrEqual(1);
    expect(categoryPath(loop, 'x')).toContain('X');
  });

  it('taşıma kuralları: kendisi, alt ağacı ve 5 seviye sınırı', () => {
    expect(MAX_CATEGORY_DEPTH).toBe(5);
    expect(moveError(cats, 'b', 'b')).toMatch(/kendisinin alt kategorisi/);
    expect(moveError(cats, 'a', 'c')).toMatch(/kendi alt ağacına/);
    expect(moveError(cats, null, 'd')).toBeNull(); // 5. seviye açılabilir
    const five = [...cats, c('f', 'd')];
    expect(moveError(five, null, 'f')).toMatch(/en çok 5 seviye/);
    // b (3 seviyelik alt ağaç) e > yeni altına: 2 + 3 = 5 → olur; d altına olmaz
    expect(moveError([...cats, c('g', 'e')], 'b', 'g')).toBeNull();
    expect(moveError([...cats, c('g', 'e'), c('h', 'g')], 'b', 'h')).toMatch(/6\. seviyeye iner/);
    expect(moveError(cats, 'b', 'yok')).toMatch(/bulunamadı/);
  });

  it('servis sırası en yakın atadan miras alınır', () => {
    expect(inheritedCourseNo(cats, 'd')).toBe(2);
    expect(inheritedCourseNo(cats, 'b')).toBeNull();
    expect(effectiveCourseNo(cats, { courseNo: null, menuCategoryId: 'd' })).toBe(2);
    expect(effectiveCourseNo(cats, { courseNo: 4, menuCategoryId: 'd' })).toBe(4);
  });
});

describe('panel ağaç yardımcıları', () => {
  it('categoryTree çok seviyeyi sırayla düzler', () => {
    expect(categoryTree(cats).map((n) => [n.category.id, n.depth])).toEqual([['a', 0], ['b', 1], ['c', 2], ['d', 3], ['e', 0]]);
  });

  it('üst kategori seçenekleri tam yol taşır, kendi alt ağacını dışlar, sınırı aşanı kapatır', () => {
    const choices = parentChoices(cats, 'b');
    expect(choices.map((x) => x.id)).toEqual(['a', 'e']);
    expect(choices.find((x) => x.id === 'a')?.label).toBe('A');
    const forNew = parentChoices(cats, null);
    expect(forNew.find((x) => x.id === 'd')).toMatchObject({ label: 'A › B › C › D', disabled: false });
    // c (2 seviyelik alt ağaç) d altına giderse 6 olur
    expect(parentChoices([...cats, c('k', 'e'), c('l', 'k'), c('m', 'l'), c('n', 'm')], 'c').find((x) => x.id === 'n')?.disabled).toBe(true);
  });
});

describe('alerjenler', () => {
  it('14 AB alerjeni; bilinmeyen kod reddedilir, sıra sabitlenir', () => {
    expect(ALLERGEN_CODES).toHaveLength(14);
    expect(allergenName('MILK')).toMatch(/Süt/);
    expect(normalizeAllergens(['MILK', 'GLUTEN', 'MILK'])).toEqual(['GLUTEN', 'MILK']);
    expect(normalizeAllergens(null)).toEqual([]);
    expect(() => normalizeAllergens(['HONEY'])).toThrow(AllergenError);
    expect(() => normalizeAllergens('MILK')).toThrow(/kod listesi/);
  });
});
