import { arrange } from './branch-order';

const item = (id: string, menuCategoryId: string | null, sortOrder: number) => ({ id, menuCategoryId, sortOrder });
const ids = (rows: { id: string }[]) => rows.map((r) => r.id).join('');

describe('şubeye özel ürün sırası', () => {
  const items = [item('a', 'x', 0), item('p', 'y', 1), item('b', 'x', 2), item('c', 'x', 5), item('q', null, 6), item('r', null, 6)];

  it('sıra yoksa işletmenin sırası aynen kalır', () => {
    expect(arrange(items, [])).toBe(items);
  });

  it('yalnız o kategorinin ürünleri yer değiştirir; sıra numarası yerle gider', () => {
    const out = arrange(items, [{ categoryId: 'x', itemIds: ['c', 'a', 'b'] }]);
    expect(ids(out)).toBe('cpabqr');
    expect(out.map((r) => r.sortOrder)).toEqual([0, 1, 2, 5, 6, 6]);
    expect(ids(items)).toBe('apbcqr');
  });

  it('listede olmayan ürün sona, silinen ya da başka kategoriye geçen ürün hesaba katılmaz', () => {
    expect(ids(arrange(items, [{ categoryId: 'x', itemIds: ['silinen', 'p', 'c'] }]))).toBe('cpabqr');
  });

  it('kategorisiz ürünler de dizilir', () => {
    expect(ids(arrange(items, [{ categoryId: null, itemIds: ['r', 'q'] }]))).toBe('apbcrq');
  });
});
