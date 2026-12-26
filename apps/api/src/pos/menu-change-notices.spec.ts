import { foldChanges } from './menu-change-notices.service';
import type { ChangeEntry } from './menu-changes';

const row = (at: number, branchIds: string[], ...changes: ChangeEntry[]) => ({ at, branchIds, changes });

describe('menü değişikliklerinin özetlenmesi', () => {
  it('başa dönen değişiklik düşer, arka arkaya değişen fiyatın ilk ve son hâli kalır', () => {
    expect(foldChanges([
      row(2, ['a'], [0, 'cay', null, 110, 100], [1, 'tost', null, 60, 70]),
      row(1, ['a'], [0, 'cay', null, 100, 110], [1, 'tost', null, 50, 60]),
    ])).toEqual([{ branchIds: ['a'], changes: [{ itemId: 'tost', channel: null, before: 50, after: 70 }] }]);
  });

  it('aynı değişikliği gören şubeler birlikte durur, bir şubede geri alınan yalnız orada düşer', () => {
    expect(foldChanges([
      row(1, ['a', 'b', 'c'], [0, 'cay', null, 100, 110]),
      row(1, ['b'], [1, 'cay', null, 110, 100]),
    ])).toEqual([{ branchIds: ['a', 'c'], changes: [{ itemId: 'cay', channel: null, before: 100, after: 110 }] }]);
  });

  it('kanal fiyatı ürünün kendi fiyatından ayrı izlenir; açılıp arşivlenen ürün haber değildir', () => {
    expect(foldChanges([
      row(1, ['a'], [0, 'cay', null, 100, 110], [1, 'cay', 'DELIVERY', 100, 130], [2, 'yeni', null, null, 50]),
      row(2, ['a'], [0, 'yeni', null, 50, null]),
    ])[0].changes).toEqual([
      { itemId: 'cay', channel: null, before: 100, after: 110 },
      { itemId: 'cay', channel: 'DELIVERY', before: 100, after: 130 },
    ]);
  });
});
