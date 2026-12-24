import { assertGroupParent, groupDepths, rollUp, withDescendants, type GroupNode } from './stock-category-tree';

const node = (id: string, parentId: string | null = null): GroupNode => ({ id, name: id, parentId });
const tree = [node('icecek'), node('kanat', 'tavuk'), node('et'), node('tavuk', 'et')];
const code = (fn: () => void) => { try { fn(); return null; } catch (e) { return (e as { getResponse(): { code: string } }).getResponse().code; } };

describe('stok grubu ağacı', () => {
  it('altındakileri ve basamağı bulur', () => {
    expect(withDescendants(tree, ['et']).sort()).toEqual(['et', 'kanat', 'tavuk']);
    expect(withDescendants(tree, ['kanat'])).toEqual(['kanat']);
    expect(withDescendants(tree, ['yok'])).toEqual(['yok']);
    expect(Object.fromEntries(groupDepths(tree))).toEqual({ icecek: 1, et: 1, tavuk: 2, kanat: 3 });
  });

  it('döngü ve derinlik', () => {
    expect(code(() => assertGroupParent(tree, 'et', 'et'))).toBe('STOCK_GROUP_CYCLE');
    expect(code(() => assertGroupParent(tree, 'et', 'kanat'))).toBe('STOCK_GROUP_CYCLE');
    expect(code(() => assertGroupParent(tree, 'et', 'icecek'))).toBeNull();
    expect(code(() => assertGroupParent([...tree, node('sos', 'kanat')], 'et', 'icecek'))).toBe('STOCK_GROUP_DEPTH');
    expect(code(() => assertGroupParent(tree, null, 'kanat'))).toBeNull();
    expect(code(() => assertGroupParent([...tree, node('sos', 'kanat')], null, 'sos'))).toBe('STOCK_GROUP_DEPTH');
  });

  it('toplam bütün üstlere yazılır, alt grup üstünün ardından gelir', () => {
    const rows = [{ g: 'et', v: 1 }, { g: 'kanat', v: 10 }, { g: 'icecek', v: 5 }];
    const out = rollUp(tree, rows, (r) => r.g, () => ({ v: 0 }), (s, r) => { s.v += r.v; });
    expect(out.map((o) => [o.id, o.depth, o.v])).toEqual([['icecek', 1, 5], ['et', 1, 11], ['tavuk', 2, 10], ['kanat', 3, 10]]);
  });

  it('bozuk veride sonsuza dönmez', () => {
    const broken = [node('a', 'b'), node('b', 'a')];
    expect(withDescendants(broken, ['a']).sort()).toEqual(['a', 'b']);
    expect(rollUp(broken, [{ g: 'a' }], (r) => r.g, () => ({}), () => undefined)).toEqual([]);
  });
});
