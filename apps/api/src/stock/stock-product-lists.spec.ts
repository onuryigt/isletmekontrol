import { keepHidden } from './stock-product-lists.service';

const line = (productId: string, hidden = false) => ({ productId, quantity: null, unitId: null, hidden });
const ids = (old: string[], hidden: string[], next: string[]) => keepHidden(old.map((p) => line(p, hidden.includes(p))), next.map((p) => ({ productId: p, quantity: null, unitId: null }))).map((l) => l.productId).join('');

describe('hazır listede arşivdeki ürünün yeri', () => {
  it('görünen satırlar değişince gizli satır önündekinin ardında kalır', () => {
    expect(ids(['a', 'x', 'b'], ['x'], ['a', 'b'])).toBe('axb');
    expect(ids(['a', 'x', 'b'], ['x'], ['b', 'a'])).toBe('bax');
    expect(ids(['x', 'y', 'a'], ['x', 'y'], ['a'])).toBe('xya');
    expect(ids(['a', 'b', 'x', 'y'], ['x', 'y'], ['a', 'c'])).toBe('axyc');
  });
  it('gizli satır yoksa gönderilen sıra aynen yazılır', () => expect(ids(['a', 'b'], [], ['c', 'a'])).toBe('ca'));
});
