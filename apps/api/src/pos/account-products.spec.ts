import { droppedProducts, type ProductCharge } from './account-products';

const day = (n: number) => new Date(Date.UTC(2026, 8, 1) + n * 86_400_000).toISOString().slice(0, 10);
const buy = (n: number, ...items: string[]): ProductCharge => ({ day: day(n), net: items.length * 1000, refunds: [], rows: items.map((id) => ({ lineId: id + n, menuItemId: id, name: id.toUpperCase(), amount: 1000, quantity: 1 })) });
const every = (from: number, to: number, ...items: string[]) => Array.from({ length: to - from }, (_, i) => buy(from + i, ...items));

describe('carinin almayı bıraktığı ürünler', () => {
  it('düzenli alınan ürün sonraki alışverişlerde hiç alınmadıysa yazılır', () => {
    expect(droppedProducts([...every(0, 10, 'kebap', 'cay'), ...every(10, 14, 'cay')])).toEqual([
      { menuItemId: 'kebap', name: 'KEBAP', days: 10, of: 10, lastPurchase: day(9), since: 4, monthly: 10_000, branchIds: [] },
    ]);
  });

  it('seyrek alınan, yeni kesilen ve hiç gelmeyen carinin ürünü yazılmaz', () => {
    // Üç alışverişin birinde alınan ürünün dört kez alınmaması olağandır.
    const rare = Array.from({ length: 12 }, (_, i) => buy(i, 'cay', ...(i % 3 ? [] : ['tatli'])));
    expect(droppedProducts([...rare, ...every(12, 16, 'cay')])).toEqual([]);
    expect(droppedProducts([...rare, ...every(12, 24, 'cay')])).toMatchObject([{ menuItemId: 'tatli', days: 4, of: 10, since: 14 }]);
    expect(droppedProducts([...every(0, 10, 'kebap', 'cay'), buy(10, 'cay')])).toEqual([]);
    expect(droppedProducts(every(0, 10, 'kebap', 'cay'))).toEqual([]);
    expect(droppedProducts([...every(0, 3, 'kebap', 'cay'), ...every(3, 20, 'cay')])).toEqual([]);
  });

  it('alışkanlığı değişmeyen carinin ürünü yazılmaz', () => {
    let seed = 11;
    const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    const pick = (i: number) => Array.from({ length: 20 }, (_, n) => 'u' + n).filter((_, n) => random() < 0.1 + (n % 5) * 0.1).concat(i < 0 ? [] : ['ekmek']);
    const wrong = Array.from({ length: 200 }, () => droppedProducts(Array.from({ length: 78 }, (_, i) => buy(i * 2, ...pick(i))))).filter((r) => r.length);
    expect(wrong.length).toBeLessThanOrEqual(20);
  });

  it('yerine başka ürün alıp aynı parayı harcayan carinin ürünü yazılmaz', () => {
    expect(droppedProducts([...every(0, 10, 'kebap', 'cay'), ...every(10, 16, 'pide', 'cay')])).toEqual([]);
    expect(droppedProducts([...every(0, 10, 'kebap', 'cay'), ...every(10, 16, 'cay')])).toMatchObject([{ menuItemId: 'kebap' }]);
  });

  it('iade edilen kalem alınmış sayılmaz', () => {
    const back: ProductCharge = { ...buy(12, 'kebap', 'cay'), net: 1000, refunds: [{ amount: 1000, lines: [{ lineId: 'kebap12', amount: 1000 }] }] };
    expect(droppedProducts([...every(0, 10, 'kebap', 'cay'), ...every(10, 12, 'cay'), back, buy(13, 'cay')])).toMatchObject([{ menuItemId: 'kebap', since: 4 }]);
  });
});
