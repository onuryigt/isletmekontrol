import { classifyMenu } from './menu-engineering';

const p = (label: string, sold: number, netPrice: number | null, unitCost: number | null, category = 'Ana yemek') => ({ label, category, sold, netPrice, unitCost });
const kinds = (list: ReturnType<typeof p>[]) => Object.fromEntries(classifyMenu(list).map((r) => [r.label, r.kind]));

describe('menü kârlılığı', () => {
  it('dört sınıfa ayırır; kâr adetle ağırlıklı ortalamaya, adet eşit payın %70ine göredir', () => {
    // Ortalama kâr: (100×60 + 100×20 + 10×80 + 10×10) / 220 = 40,45. Eşik: %17,5.
    const list = [p('Kebap', 100, 100, 40), p('Köfte', 100, 50, 30), p('Kuzu', 10, 200, 120), p('Güveç', 10, 40, 30)];
    expect(kinds(list)).toEqual({ Kebap: 'STAR', Köfte: 'VOLUME', Kuzu: 'HIDDEN', Güveç: 'WEAK' });
    expect(classifyMenu(list)[0]).toMatchObject({ unitProfit: 60, profit: 6_000, categoryShare: 45.5, categoryProfit: 40 });
  });

  it('eşiğin tam üstündeki ürün çok satandır', () => {
    expect(kinds([p('A', 35, 10, 5), p('B', 35, 10, 5), p('C', 23, 10, 5), p('D', 7, 10, 5)])).toMatchObject({ C: 'STAR', D: 'HIDDEN' });
    expect(kinds([p('A', 50, 10, 5), p('B', 325, 10, 5), p('C', 87.5, 10, 5), p('D', 37.5, 10, 5)])).toMatchObject({ C: 'STAR' });
  });

  it('kategoriler birbirine karışmaz; maliyeti eksik ürün adede girer, sınıf almaz; satışsız ürün çıkmaz', () => {
    const list = [p('Kebap', 10, 100, 40), p('Köfte', 10, 50, 30), p('Yeni', 80, 100, null), p('Hiç', 0, 100, 10), p('Çay', 900, 10, 2, 'İçecek'), p('Su', 100, 5, 1, 'İçecek')];
    expect(kinds(list)).toEqual({ Kebap: 'HIDDEN', Köfte: 'WEAK', Yeni: 'NO_COST', Çay: 'FEW', Su: 'FEW' });
  });
});
