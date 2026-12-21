import { Prisma } from '@prisma/client';

import { countReceipt, lossValue } from './stock-shipping';

const D = (n: number) => new Prisma.Decimal(n);
const line = (id: string, q: number, base = q, target = q) => ({ id, quantity: D(q), baseQuantity: D(base), targetQuantity: D(target), product: { name: id } });

describe('countReceipt', () => {
  it('gövdesiz teslimde fark yok (sıfır miktar fark sayılmaz)', () => {
    const [c] = countReceipt([line('a', 5)], {});
    expect(c.differs).toBe(false);
    expect(c.reason).toBeNull();
    expect(c.short.gt(0)).toBe(false);
    expect(c.targetIn.toNumber()).toBe(5);
    expect(c.recorded).toBe(false);
  });

  it('eksik, fazla ve hasarlı satırları ayırır; hedefe yalnız sağlam gelen girer', () => {
    const [a, b, d] = countReceipt([line('a', 10), line('b', 10, 10_000, 10), line('c', 4)], {
      lines: [
        { lineId: 'a', receivedQuantity: 8, damagedQuantity: 1 },
        { lineId: 'b', receivedQuantity: 11 },
        { lineId: 'c', receivedQuantity: 4, damagedQuantity: 2 },
      ],
    });
    expect(a).toMatchObject({ reason: 'SHORT', differs: true });
    expect(a.shortBase.toNumber()).toBe(2);
    expect(a.targetIn.toNumber()).toBe(7);
    expect(b.reason).toBe('OVER');
    expect(b.overBase.toNumber()).toBe(1000);
    expect(b.targetIn.toNumber()).toBe(11);
    expect(d.reason).toBe('DAMAGED');
    expect(d.targetIn.toNumber()).toBe(2);
  });

  it('yabancı satır ve gelenden çok hasarlı reddedilir', () => {
    expect(() => countReceipt([line('a', 1)], { lines: [{ lineId: 'x', receivedQuantity: 1 }] })).toThrow('bu transfere ait değil');
    expect(() => countReceipt([line('a', 1)], { lines: [{ lineId: 'a', receivedQuantity: 1, damagedQuantity: 2 }] })).toThrow('hasarlı');
  });
});

describe('lossValue', () => {
  const l = { quantity: D(10), baseQuantity: D(10), baseCost: D(1000), receivedQuantity: D(8), damagedQuantity: D(1) };
  it('eksik yalnız yolda kayıp seçilince değere girer', () => {
    expect(lossValue(l, 'RETURN_TO_SOURCE')).toBe(1000);
    expect(lossValue(l, 'WRITE_OFF')).toBe(3000);
    expect(lossValue({ ...l, baseCost: null }, 'WRITE_OFF')).toBe(0);
  });
});
