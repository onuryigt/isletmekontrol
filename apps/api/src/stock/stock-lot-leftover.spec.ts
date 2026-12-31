import { leftoverOf, moveTo } from './stock-lot-leftover';

const lot = (id: string, remaining: number, daysLeft: number | null) => ({ id, remaining, daysLeft });

describe('son gününe kadar bitmeyecek parti', () => {
  it('kullanım en yakın son günlü partiden başlar; kalan ve gereken hız yazılır', () => {
    // Günde 2: ilk parti 3 günde 6 biter, 4 kalır; ikinci 10 günde 20 − 6 = 14 kullanılabilir, 12 biter.
    expect(leftoverOf([lot('b', 12, 9), lot('a', 10, 2)], 2)).toEqual([{ lotId: 'a', quantity: 4, neededPerDay: 3.333 }]);
    // İkinci parti büyükse ondan da kalır.
    expect(leftoverOf([lot('a', 10, 2), lot('b', 20, 9)], 2)).toEqual([
      { lotId: 'a', quantity: 4, neededPerDay: 3.333 },
      { lotId: 'b', quantity: 6, neededPerDay: 3 },
    ]);
  });
  it('hiç kullanılmayan partinin hepsi kalır; küçük artık, geçmiş gün, tarihsiz ve uzak parti yazılmaz', () => {
    expect(leftoverOf([lot('a', 5, 4)], 0)).toEqual([{ lotId: 'a', quantity: 5, neededPerDay: 1 }]);
    expect(leftoverOf([lot('a', 10.5, 4)], 2)).toEqual([]);
    expect(leftoverOf([lot('a', 5, -1), lot('b', 5, null), lot('c', 500, 61)], 0)).toEqual([]);
  });
  it('kalanı bitirebilen şube önerilir; elindeki stok ve sevkte kalan gün düşülür', () => {
    const others = [{ branchId: 'x', perDay: 3, stock: 6 }, { branchId: 'y', perDay: 5, stock: 40 }];
    expect(moveTo(4, 3, null, others)).toEqual({ branchId: 'x', quantity: 3, perDay: 3 });
    expect(moveTo(20, 3, null, others)).toBeNull();
    expect(moveTo(4, 3, 5, others)).toBeNull();
    expect(moveTo(4, 0, null, others)).toBeNull();
    expect(moveTo(4, 3, null, [])).toBeNull();
  });
});
