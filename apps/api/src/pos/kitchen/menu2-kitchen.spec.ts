/** M11 ve M23: derin ağaçta yönlendirme mirası ve varsayılan marş. */
import type { Tx } from '../../db/prisma.service';
import { defaultCourse } from './default-course';
import { rulesFor } from './kitchen-routing';

describe('derin kategoride mutfak yönlendirmesi', () => {
  it('kuralı olmayan alt kategori en yakın atanın kuralını alır (5 seviye)', () => {
    const categories = new Map<string, string | null>([['l1', null], ['l2', 'l1'], ['l3', 'l2'], ['l4', 'l3'], ['l5', 'l4']]);
    const routes = [
      { menuItemId: null, menuCategoryId: 'l1', stationId: 'bar', printerId: null },
      { menuItemId: null, menuCategoryId: 'l3', stationId: 'sicak', printerId: null },
    ];
    const items = new Map([['urun', { menuCategoryId: 'l5', printAsSingleLine: false }], ['ust', { menuCategoryId: 'l2', printAsSingleLine: false }]]);
    expect(rulesFor('urun', { items, categories, routes }).map((r) => r.stationId)).toEqual(['sicak']);
    expect(rulesFor('ust', { items, categories, routes }).map((r) => r.stationId)).toEqual(['bar']);
  });
});

describe('varsayılan marş', () => {
  const cats = [
    { id: 'ana', parentId: null, name: 'Ana', courseNo: 2 },
    { id: 'izgara', parentId: 'ana', name: 'Izgara', courseNo: null },
    { id: 'kebap', parentId: 'izgara', name: 'Kebap', courseNo: null },
  ];
  const tx = (enabled: boolean) => ({
    posPrintSettings: { findUnique: jest.fn().mockResolvedValue({ settings: { coursesEnabled: enabled } }) },
    posMenuCategory: { findMany: jest.fn().mockResolvedValue(cats) },
  }) as unknown as Tx;
  const scope = { businessId: 'iş', tableId: 'masa' };

  it('ürününki, yoksa kategori zincirinde en yakın', async () => {
    expect(await defaultCourse(tx(true), scope, { courseNo: 1, menuCategoryId: 'kebap' })).toBe(1);
    expect(await defaultCourse(tx(true), scope, { courseNo: null, menuCategoryId: 'kebap' })).toBe(2);
    expect(await defaultCourse(tx(true), scope, { courseNo: null, menuCategoryId: null })).toBeNull();
  });

  it('marş sistemi kapalıyken ya da masasız adisyonda atanmaz', async () => {
    expect(await defaultCourse(tx(false), scope, { courseNo: 1, menuCategoryId: 'kebap' })).toBeNull();
    expect(await defaultCourse(tx(true), { ...scope, tableId: null }, { courseNo: 1, menuCategoryId: 'kebap' })).toBeNull();
  });
});
