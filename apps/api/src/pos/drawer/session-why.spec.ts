import { counted, gapWindow, openingHint, swapOf } from './session-why';

describe('kasa farkının nedeni', () => {
  const at = (h: number) => new Date(Date.UTC(2026, 11, 31, h));

  it('bir türde eksik kadar ötekinde fazla varsa ödeme yanlış türle yazılmış olabilir', () => {
    expect(swapOf({ cash: -25000, card: 25000, mobile: 0 })).toEqual({ recorded: 'CASH', actual: 'CARD', amount: 25000 });
    expect(swapOf({ cash: 4000, card: 100, mobile: -4000 })).toEqual({ recorded: 'MOBILE', actual: 'CASH', amount: 4000 });
    for (const diff of [{ cash: 0, card: 0, mobile: 0 }, { cash: -100, card: 90, mobile: 0 }, { cash: -100, card: -100, mobile: 0 }]) expect(swapOf(diff)).toBeNull();
  });

  it('fark, farksız son sayımdan sonra çıkmıştır', () => {
    const close = { at: at(22), diff: -500 };
    expect(gapWindow([], close)).toBeNull();
    expect(gapWindow([{ at: at(12), diff: 0 }], { at: at(22), diff: 0 })).toBeNull();
    expect(gapWindow([{ at: at(12), diff: 0 }, { at: at(16), diff: -500 }], close)).toEqual({ from: at(12), to: at(16), diff: -500 });
    expect(gapWindow([{ at: at(12), diff: -200 }, { at: at(16), diff: 0 }], close)).toEqual({ from: at(16), to: at(22), diff: -500 });
    expect(gapWindow([{ at: at(12), diff: -500 }], close)).toEqual({ from: null, to: at(12), diff: -500 });
  });

  it('nakitte para üstü ve bahşiş, kartta yalnız bahşiş hesaba girer', () => {
    expect(counted({ kind: 'CASH', amount: 30000, tip: 0, tendered: 50000, change: 20000 })).toBe(30000);
    expect(counted({ kind: 'CASH', amount: 30000, tip: 1000, tendered: null, change: 0 })).toBe(30000);
    expect(counted({ kind: 'CARD', amount: 30000, tip: 1000, tendered: null, change: 0 })).toBe(31000);
  });
});

describe('openingHint', () => {
  it('açılış yalnız yönü farkı açıklıyorsa neden sayılır, tutarı farkı aşmaz', () => {
    expect(openingHint(50_000, 55_000, -5_000)).toEqual({ left: 50_000, opening: 55_000, diff: 5_000, explains: 5_000 });
    expect(openingHint(55_000, 50_000, 2_000)).toEqual({ left: 55_000, opening: 50_000, diff: -5_000, explains: 2_000 });
    // 550 bırakılmış, 500 yazılmış: eksik açılış fazla çıkarır, 120 eksiği açıklamaz.
    expect(openingHint(55_000, 50_000, -12_000)).toBeNull();
    expect(openingHint(55_000, 50_000, 0)).toBeNull();
    expect(openingHint(50_000, 50_000, -12_000)).toBeNull();
    expect(openingHint(null, 50_000, -12_000)).toBeNull();
  });
});
