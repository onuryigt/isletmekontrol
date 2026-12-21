import { describe, expect, it } from 'vitest';

import { groupByRegion } from './network';

const branches = [
  { id: 'a', name: 'Kadıköy' },
  { id: 'b', name: 'Bornova' },
  { id: 'c', name: 'Çankaya' },
  { id: 'd', name: 'Ataşehir' },
];

describe('şube seçicide bölge kırılımı', () => {
  it('bölge tanımı yoksa düz liste döner', () => {
    expect(groupByRegion(branches, undefined)).toEqual([{ label: null, items: branches }]);
    expect(groupByRegion(branches, [])).toEqual([{ label: null, items: branches }]);
  });

  it('bölge › alan başlıkları altında toplar, bölgesizler sonda', () => {
    const groups = groupByRegion(branches, [
      { branchId: 'a', regionId: 'm', regionName: 'Marmara', areaId: 'ay', areaName: 'Anadolu Yakası' },
      { branchId: 'd', regionId: 'm', regionName: 'Marmara', areaId: 'ay', areaName: 'Anadolu Yakası' },
      { branchId: 'b', regionId: 'e', regionName: 'Ege', areaId: null, areaName: null },
      { branchId: 'c', regionId: null, regionName: null, areaId: null, areaName: null },
    ]);
    expect(groups.map((g) => g.label)).toEqual(['Ege', 'Marmara › Anadolu Yakası', 'Bölgesiz']);
    expect(groups[1].items.map((b) => b.id)).toEqual(['a', 'd']);
    expect(groups[2].items.map((b) => b.id)).toEqual(['c']);
  });
});
