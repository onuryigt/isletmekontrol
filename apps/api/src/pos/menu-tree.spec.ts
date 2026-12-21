import { ALLERGEN_CODES, ALLERGENS, AllergenError, allergenName, isAllergenCode, normalizeAllergens } from './allergens';
import { categoryPathParts, foldName, type PlanContext, planImport, unitOf } from './catalog-import.service';
import { ancestors, categoryPath, depthOf, descendants, effectiveCourseNo, flattenTree, inheritedCourseNo, MAX_CATEGORY_DEPTH, moveError, subtreeHeight } from './menu-tree';

const c = (id: string, parentId: string | null, name = id, courseNo: number | null = null) => ({ id, parentId, name, courseNo });
// A › B › C › D ; A › E ; F (kök)
const tree = [c('A', null, 'Ana', 2), c('B', 'A', 'Alt'), c('C', 'B', 'Alt2', 3), c('D', 'C', 'Alt3'), c('E', 'A', 'Yan'), c('F', null, 'Diğer')];

describe('menü kategori ağacı (M11)', () => {
  it('üst kategoriler, seviye, yol ve alt ağaç', () => {
    expect(ancestors(tree, 'D').map((x) => x.id)).toEqual(['A', 'B', 'C']);
    expect(ancestors(tree, 'A')).toEqual([]);
    expect([depthOf(tree, 'A'), depthOf(tree, 'C'), depthOf(tree, 'D'), depthOf(tree, 'yok')]).toEqual([1, 3, 4, 0]);
    expect(categoryPath(tree, 'C')).toBe('Ana › Alt › Alt2');
    expect(categoryPath(tree, 'C', ' > ')).toBe('Ana > Alt > Alt2');
    expect(descendants(tree, 'A').map((x) => x.id)).toEqual(['B', 'C', 'D', 'E']);
    expect(descendants(tree, 'D')).toEqual([]);
    expect([subtreeHeight(tree, 'A'), subtreeHeight(tree, 'B'), subtreeHeight(tree, 'F')]).toEqual([4, 3, 1]);
    expect(flattenTree(tree).map((f) => `${f.category.id}${f.depth}`)).toEqual(['A1', 'B2', 'C3', 'D4', 'E2', 'F1']);
  });

  it('döngülü veride sonsuz döngüye girmez', () => {
    const bad = [c('X', 'Y'), c('Y', 'X')];
    expect(ancestors(bad, 'X').map((x) => x.id)).toEqual(['Y']);
    expect(descendants(bad, 'X').map((x) => x.id)).toEqual(['Y']);
    expect(flattenTree(bad).length).toBe(2);
  });

  it('taşıma kuralları: kendisi, kendi alt ağacı, 5 seviye sınırı (alt ağaç dahil)', () => {
    expect(MAX_CATEGORY_DEPTH).toBe(5);
    expect(moveError(tree, null, null)).toBeNull();
    expect(moveError(tree, null, 'D')).toBeNull(); // 5. seviye
    const deep = [...tree, c('G', 'D', 'Alt4')];
    expect(moveError(deep, null, 'G')).toMatch(/en çok 5 seviye/);
    expect(moveError(tree, 'B', 'B')).toMatch(/kendisinin alt kategorisi/);
    expect(moveError(tree, 'A', 'C')).toMatch(/kendi alt ağacına taşınamaz/);
    // B alt ağacı 3 seviye; E (2. seviye) altına inerse 5'e ulaşır (izinli), C altına (3) inerse 6 (red).
    expect(moveError(tree, 'B', 'E')).toBeNull();
    expect(moveError([...tree, c('H', 'E')], 'B', 'H')).toMatch(/6\. seviyeye iner/);
    expect(moveError(tree, 'B', 'yok')).toMatch(/bulunamadı/);
  });

  it('servis sırası kategoriden (üst kategoriler dahil) miras alınır', () => {
    expect(inheritedCourseNo(tree, 'D')).toBe(3);
    expect(inheritedCourseNo(tree, 'B')).toBe(2);
    expect(inheritedCourseNo(tree, 'F')).toBeNull();
    expect(effectiveCourseNo(tree, { courseNo: 7, menuCategoryId: 'D' })).toBe(7);
    expect(effectiveCourseNo(tree, { courseNo: null, menuCategoryId: 'E' })).toBe(2);
  });
});

describe('alerjenler (M31)', () => {
  it('AB 14 alerjen, Türkçe ad, doğrulama', () => {
    expect(ALLERGENS).toHaveLength(14);
    expect(ALLERGEN_CODES).toEqual(['GLUTEN', 'CRUSTACEANS', 'EGGS', 'FISH', 'PEANUTS', 'SOY', 'MILK', 'NUTS', 'CELERY', 'MUSTARD', 'SESAME', 'SULPHITES', 'LUPIN', 'MOLLUSCS']);
    expect(allergenName('MILK')).toBe('Süt (laktoz dahil)');
    expect(isAllergenCode('NUTS')).toBe(true);
    expect(isAllergenCode('nuts')).toBe(false);
    expect(normalizeAllergens(['SESAME', 'GLUTEN', 'SESAME'])).toEqual(['GLUTEN', 'SESAME']);
    expect(normalizeAllergens(null)).toEqual([]);
    expect(() => normalizeAllergens(['GLUTEN', 'HONEY'])).toThrow(AllergenError);
    expect(() => normalizeAllergens(['HONEY'])).toThrow(/HONEY/);
    expect(() => normalizeAllergens('GLUTEN')).toThrow(AllergenError);
  });
});

describe('içe aktarmada çok seviyeli kategori yolu (M11)', () => {
  const KAHVE = '00000000-0000-4000-8000-000000000001';
  const SOGUK = '00000000-0000-4000-8000-000000000002';
  const ctx = (): PlanContext => ({
    categories: [
      { id: KAHVE, name: 'Kahveler', parentId: null, archived: false },
      { id: SOGUK, name: 'Soğuk kahveler', parentId: KAHVE, archived: false },
    ],
    items: [],
    barcodes: new Map(),
  });

  it('yol parçaları ve gece birimi', () => {
    expect(categoryPathParts('Ana > Alt > Alt2', null)).toEqual(['Ana', 'Alt', 'Alt2']);
    expect(categoryPathParts('Ana', 'Alt › Alt2')).toEqual(['Ana', 'Alt', 'Alt2']);
    expect(categoryPathParts('Çay/Kahve', '')).toEqual(['Çay/Kahve']);
    expect([unitOf('gece'), unitOf('Konaklama')]).toEqual(['LODGING', 'LODGING']);
  });

  it('var olan yolu izler, eksik seviyeleri sırayla açar; 6 seviyeyi reddeder', () => {
    const plan = planImport(
      [
        { row: 2, category: 'Kahveler > Soğuk kahveler > Buzlu', name: 'Buzlu latte', price: '90' },
        { row: 3, category: 'Kahveler', subCategory: 'Soğuk kahveler > Buzlu > Şuruplu', name: 'Karamelli', price: '95' },
        { row: 4, category: 'A > B > C > D > E > F', name: 'Derin', price: '10' },
        { row: 5, category: 'Oda > Standart', name: 'Gecelik oda', price: '1500', unit: 'gece' },
      ],
      ctx(),
    );
    expect(plan.rows.map((r) => [r.row, r.status, r.category])).toEqual([
      [2, 'create', 'Kahveler › Soğuk kahveler › Buzlu'],
      [3, 'create', 'Kahveler › Soğuk kahveler › Buzlu › Şuruplu'],
      [4, 'error', null],
      [5, 'create', 'Oda › Standart'],
    ]);
    expect(plan.rows[2].message).toMatch(/en çok 5 seviye/);
    const buzlu = `new:${['Kahveler', 'Soğuk kahveler', 'Buzlu'].map(foldName).join('/')}`;
    expect(plan.newCategories.map((x) => [x.name, x.parentKey])).toEqual([
      ['Buzlu', `id:${SOGUK}`],
      ['Şuruplu', buzlu],
      ['Oda', null],
      ['Standart', `new:${foldName('Oda')}`],
    ]);
    expect(plan.items.find((i) => i.name === 'Gecelik oda')?.saleUnit).toBe('LODGING');
  });
});
