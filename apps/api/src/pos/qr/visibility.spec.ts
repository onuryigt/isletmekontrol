import { categoryNames, hiddenByCategory, hiddenCategoryIds, type VisibilityCategory } from './visibility';

const c = (id: string, parentId: string | null, flags: Partial<VisibilityCategory> = {}): VisibilityCategory =>
  ({ id, parentId, name: id.toUpperCase(), showOnQr: true, showOnKiosk: true, ...flags });

describe('M22 kanal görünürlüğü', () => {
  // a › b › c › d; x (QR'de kapalı) › y › z; k (kioskta kapalı)
  const cats = [c('d', 'c'), c('c', 'b'), c('b', 'a'), c('a', null), c('z', 'y'), c('y', 'x'), c('x', null, { showOnQr: false }), c('k', null, { showOnKiosk: false })];

  it('kapalı kategorinin her derinlikteki alt kategorisi de gizli', () => {
    expect([...hiddenCategoryIds(cats, 'QR')].sort()).toEqual(['x', 'y', 'z']);
    expect([...hiddenCategoryIds(cats, 'KIOSK')]).toEqual(['k']);
    expect(hiddenByCategory(hiddenCategoryIds(cats, 'QR'), 'z')).toBe(true);
    expect(hiddenByCategory(hiddenCategoryIds(cats, 'QR'), null)).toBe(false);
  });

  it('döngülü veride sonsuz döngüye girmez', () => {
    const loop = [c('p', 'q', { showOnQr: false }), c('q', 'p')];
    expect([...hiddenCategoryIds(loop, 'QR')].sort()).toEqual(['p', 'q']);
  });

  it('kategori yolu kökten yaprağa', () => {
    expect(categoryNames(cats, 'd')).toEqual(['A', 'B', 'C', 'D']);
    expect(categoryNames(cats, null)).toEqual([]);
  });
});
