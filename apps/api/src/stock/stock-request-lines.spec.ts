import { dec } from './stock';
import { sumInOneUnit } from './stock-request-lines';

const unit = (family: 'WEIGHT' | 'PIECE', ratio: number) => ({ family, ratio: dec(ratio) });
const units = new Map([['kg', unit('WEIGHT', 1000)], ['g', unit('WEIGHT', 1)], ['adet', unit('PIECE', 1)]]);

describe('ürün talebi: farklı birimlerin toplamı', () => {
  const sum = (...parts: [number, string][]) => {
    const r = sumInOneUnit(parts.map(([q, unitId]) => ({ unitId, quantity: dec(q) })), units);
    return r && [Number(r.quantity), r.unitId];
  };
  it('en büyük birimde toplar, kayıp olacaksa küçüğe iner, aile farklıysa toplamaz', () => {
    expect(sum([500, 'g'], [1, 'kg'])).toEqual([1.5, 'kg']);
    expect(sum([1, 'kg'], [2, 'kg'])).toEqual([3, 'kg']);
    expect(sum([0.05, 'g'], [1, 'kg'])).toEqual([1000.05, 'g']);
    expect(sum([1, 'kg'], [1, 'adet'])).toBeNull();
    // 3 ve 7 oranlı birimlerin toplamı (10) ikisinde de dört basamakla yazılamaz: satırlar ayrı kalır.
    const odd = new Map([...units, ['üçte', unit('WEIGHT', 3)], ['yedide', unit('WEIGHT', 7)]]);
    expect(sumInOneUnit([{ unitId: 'üçte', quantity: dec(1) }, { unitId: 'yedide', quantity: dec(1) }], odd)).toBeNull();
  });
});
