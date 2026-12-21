import { changePct, isBigChange, versionImpact } from './price-version-impact';

describe('fiyat versiyonu etki analizi', () => {
  const B1 = 'b1';
  const B2 = 'b2';
  const B3 = 'b3';
  const items = new Map([
    ['latte', { price: 10_000, branchPrices: new Map([[B3, 11_000]]) }],
    ['cay', { price: 2_000, branchPrices: new Map<string, number>() }],
  ]);
  const sales = [
    { itemId: 'latte', branchId: B1, quantity: 10 },
    { itemId: 'latte', branchId: B2, quantity: 5 },
    { itemId: 'latte', branchId: B3, quantity: 100 },
    { itemId: 'cay', branchId: B1, quantity: 40 },
    { itemId: 'cay', branchId: B2, quantity: 2.5 },
  ];

  it('yüzde ve büyük değişiklik', () => {
    expect(changePct(10_000, 12_000)).toBe(20);
    expect(changePct(3_000, 3_100)).toBe(3.3);
    expect(changePct(0, 100)).toBeNull();
    expect(isBigChange(10_000, 12_000)).toBe(true);
    expect(isBigChange(10_000, 8_000)).toBe(true);
    expect(isBigChange(10_000, 11_900)).toBe(false);
    expect(isBigChange(0, 100)).toBe(true);
    expect(isBigChange(0, 0)).toBe(false);
  });

  it('merkez fiyatı yalnız miras alan şubelerin satışıyla hesaplanır', () => {
    const r = versionImpact({ days: 30, items, branchIds: [B1, B2, B3], sales, lines: [{ id: 'l1', itemId: 'latte', branchId: null, newPrice: 11_000 }] });
    expect(r.lines[0]).toMatchObject({ currentPrice: 10_000, unitDelta: 1_000, quantity: 15, impact: 15_000, affectedBranches: 2, ownPriceBranches: 1, big: false, changePct: 10 });
    expect(r.total).toMatchObject({ quantity: 15, before: 150_000, after: 165_000, impact: 15_000, changePct: 10 });
    expect(r.warnings).toEqual([
      { code: 'INHERITED_BRANCHES', branches: 2, lines: 1 },
      { code: 'OWN_PRICE_UNCHANGED', branches: 1, lines: 1 },
    ]);
  });

  it('aynı versiyondaki şube kalemi o şubeyi merkez kaleminden çıkarır', () => {
    const r = versionImpact({
      days: 7,
      items,
      branchIds: [B1, B2, B3],
      sales,
      lines: [
        { id: 'l1', itemId: 'cay', branchId: null, newPrice: 2_500 },
        { id: 'l2', itemId: 'cay', branchId: B2, newPrice: 2_000 },
        { id: 'l3', itemId: 'latte', branchId: B3, newPrice: 8_000 },
      ],
    });
    const [merkez, sube, latte] = r.lines;
    expect(merkez).toMatchObject({ quantity: 40, affectedBranches: 2, impact: 20_000, big: true, changePct: 25 });
    expect(sube).toMatchObject({ currentPrice: 2_000, unitDelta: 0, quantity: 2.5, impact: 0 });
    expect(latte).toMatchObject({ currentPrice: 11_000, unitDelta: -3_000, quantity: 100, impact: -300_000, big: true });
    expect(r.total.impact).toBe(20_000 - 300_000);
    expect(r.warnings).toEqual(
      expect.arrayContaining([
        { code: 'BIG_CHANGE', count: 2 },
        { code: 'INHERITED_BRANCHES', branches: 2, lines: 1 },
        { code: 'NO_CHANGE', count: 1 },
      ]),
    );
  });

  it('satış yoksa etki sıfır; tek şubede miras uyarısı çıkmaz; arşiv şube sayılmaz', () => {
    const r = versionImpact({ days: 30, items, branchIds: [B1], sales: [], lines: [{ id: 'l1', itemId: 'cay', branchId: null, newPrice: 2_100 }, { id: 'l2', itemId: 'cay', branchId: B2, newPrice: 2_200 }] });
    expect(r.lines[0]).toMatchObject({ quantity: 0, impact: 0, affectedBranches: 1 });
    expect(r.lines[1]).toMatchObject({ affectedBranches: 0, quantity: 0 });
    expect(r.total).toMatchObject({ impact: 0, changePct: null });
    expect(r.warnings).toEqual([]);
  });
});
