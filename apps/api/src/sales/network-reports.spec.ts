import { dimensionRows, suppress } from './network-reports';

const hidden = (counts: number[]) => suppress(counts.map((count, i) => ({ label: `g${i}`, count }))).map((g) => g.count);

describe('küçük grup gizleme', () => {
  it('3 kişiden az grup gizlenir; tek başına kalırsa en küçük komşusu da', () => {
    expect(hidden([5, 4, 3])).toEqual([5, 4, 3]);
    expect(hidden([5, 4, 1])).toEqual([5, null, null]);
    expect(hidden([5, 1, 2])).toEqual([5, null, null]);
  });

  it('gizli grupların toplamı grup sayısına eşitse her birinin 1 kişi olduğu okunurdu: en küçük komşu da gizlenir', () => {
    // 8 kişi, görünen 6: iki gizli grup ancak birer kişi olabilir.
    expect(hidden([6, 1, 1])).toEqual([null, null, null]);
    expect(hidden([9, 1, 6, 1, 1])).toEqual([9, null, null, null, null]);
  });

  it('boyuttaki bütün gruplar gizliyse adları da yazılmaz; görünen grup varsa yazılır', () => {
    const of = (...counts: number[]) => dimensionRows('Rol', counts.map((count, i) => ({ label: `g${i}`, count })), counts.reduce((a, b) => a + b, 0));
    expect(of(1, 1, 1)).toEqual([{ dimension: 'Rol', group: 'Bütün gruplar (gizli)', count: null, share: null }]);
    expect(of(3, 1)).toEqual(of(1, 1, 1));
    expect(of(5, 1, 2).map((r) => r.group)).toEqual(['g0', 'g1 (gizli)', 'g2 (gizli)']);
    expect(dimensionRows('Rol', [], 0)).toEqual([]);
  });
});
