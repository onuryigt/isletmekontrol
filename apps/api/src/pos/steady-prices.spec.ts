import { type PriceDay, steadyPrices } from './steady-prices';

const rows = (days: number[], over: Partial<PriceDay> = {}): PriceDay[] => days.map((d) => ({ key: 'n:pasta', branchId: 'b1', day: `2027-03-${String(d).padStart(2, '0')}`, price: 40_000, sales: 3, ...over }));
const often = [1, 4, 7, 10, 13, 16, 19, 22, 25, 28];
const items = [{ id: 'i1', name: 'Pasta', productKey: 'n:pasta', keptPrice: null as number | null }];

describe('hep aynı fiyattan satılan açık fiyatlı ürün', () => {
  it('en az yirmi satış, on gün ve üç haftada tek fiyat yazıldıysa önerilir', () => {
    expect(steadyPrices(rows(often), items)).toEqual([{ itemId: 'i1', name: 'Pasta', price: 40_000, sales: 30, days: 10, others: 0 }]);
    expect(steadyPrices(rows(often, { sales: 1 }), items)).toEqual([]);          // on satış
    expect(steadyPrices(rows(often.slice(0, 9)), items)).toEqual([]);            // dokuz gün
    expect(steadyPrices(rows([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]), items)).toEqual([]); // on gün üst üste
  });

  it('yirmide bir satışa kadar başka fiyat öneriyi düşürmez, fazlası düşürür', () => {
    expect(steadyPrices([...rows(often, { sales: 4 }), ...rows([14], { price: 55_000, sales: 2 })], items)).toMatchObject([{ price: 40_000, sales: 42, others: 2 }]);
    expect(steadyPrices([...rows(often, { sales: 4 }), ...rows([14], { price: 55_000, sales: 3 })], items)).toEqual([]);
  });

  it('son gün başka fiyat yazıldıysa fiyat değişmiş olabilir: önerilmez', () => {
    expect(steadyPrices([...rows(often, { sales: 9 }), ...rows([29], { price: 45_000, sales: 1 })], items)).toEqual([]);
    expect(steadyPrices([...rows(often, { sales: 9 }), ...rows([28], { price: 45_000, sales: 1 })], items)).toEqual([]);
  });

  it('bir şube başka fiyattan satıyorsa önerilmez', () => {
    expect(steadyPrices([...rows(often, { sales: 20 }), ...rows([10, 11], { branchId: 'b2', price: 42_000, sales: 1 })], items)).toEqual([]);
  });

  it('bir şubenin son günü başka fiyatsa, öteki şube sonra satmış olsa da önerilmez', () => {
    expect(steadyPrices([...rows(often, { sales: 9 }), ...rows([10], { branchId: 'b2', sales: 9 }), ...rows([20], { branchId: 'b2', price: 45_000, sales: 1 })], items)).toEqual([]);
  });

  it('"sorulmaya devam etsin" denen fiyat bir daha önerilmez, başka fiyata oturursa önerilir', () => {
    expect(steadyPrices(rows(often), [{ ...items[0], keptPrice: 40_000 }])).toEqual([]);
    expect(steadyPrices(rows(often), [{ ...items[0], keptPrice: 35_000 }])).toHaveLength(1);
  });
});
