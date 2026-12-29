import { branchMovers, MoverInput } from './period-range';

const row = (id: string, net: number, previousNet: number, over: Partial<MoverInput> = {}): MoverInput => ({ id, name: id, businessName: 'Kafe', net, previousNet, salesDays: 7, previousSalesDays: 7, ...over });
const MONDAY = '2026-12-07';

describe('yükselen ve düşen şubeler', () => {
  it('son biten hafta önceki haftayla karşılaştırılır', () => {
    const m = branchMovers([row('A', 12_000, 10_000), row('B', 5_000, 10_000, { salesDays: 4 }), row('C', 10_001, 10_000)], MONDAY)!;
    expect(m.comparison).toEqual({ from: '2026-11-30', to: '2026-12-06', previousFrom: '2026-11-23', previousTo: '2026-11-29' });
    expect(m).toMatchObject({ risingCount: 1, fallingCount: 1, unchangedCount: 1, notComparedCount: 0, notCompared: [] });
    expect(m.rising).toEqual([{ id: 'A', name: 'A', businessName: 'Kafe', net: 12_000, previousNet: 10_000, changePct: 20, salesDays: 7, previousSalesDays: 7 }]);
    expect(m.falling).toEqual([{ id: 'B', name: 'B', businessName: 'Kafe', net: 5_000, previousNet: 10_000, changePct: -50, salesDays: 4, previousSalesDays: 7 }]);
  });

  it('satışı ya da artı tabanı olmayan şube karşılaştırılmaz; nedenler sıralıdır', () => {
    const m = branchMovers(
      [
        row('Hiç', 0, 0, { salesDays: 0, previousSalesDays: 0 }),
        row('Yeni', 900, 0, { previousSalesDays: 0 }),
        row('Eksi', 900, -100),
        row('Sıfır', 900, 0),
        row('Zil', 0, 900, { salesDays: 0 }),
        row('Çan', -50, 900, { salesDays: 0 }),
        row('Artan', 200, 100),
      ],
      MONDAY,
    )!;
    expect(m.notComparedCount).toBe(6);
    expect(m.notCompared).toEqual([
      { id: 'Çan', name: 'Çan', businessName: 'Kafe', reason: 'NO_SALES_LAST_WEEK' },
      { id: 'Zil', name: 'Zil', businessName: 'Kafe', reason: 'NO_SALES_LAST_WEEK' },
      { id: 'Eksi', name: 'Eksi', businessName: 'Kafe', reason: 'NO_POSITIVE_BASE' },
      { id: 'Sıfır', name: 'Sıfır', businessName: 'Kafe', reason: 'NO_POSITIVE_BASE' },
      { id: 'Yeni', name: 'Yeni', businessName: 'Kafe', reason: 'NO_SALES_PREVIOUS_WEEK' },
    ]);
    expect(m.falling).toEqual([]);
    expect(m.rising.map((r) => r.id)).toEqual(['Artan']);
  });

  it('eşiğin içinde kalan değişim aynı kaldı sayılır; eşik değeri de dahildir', () => {
    const rows = [row('A', 105, 100), row('B', 95, 100), row('C', 106, 100), row('D', 94, 100), row('E', 100, 100)];
    expect(branchMovers(rows, MONDAY)).toMatchObject({ risingCount: 2, fallingCount: 2, unchangedCount: 1, flatPct: 0 });
    const m = branchMovers(rows, MONDAY, 5)!;
    expect(m).toMatchObject({ risingCount: 1, fallingCount: 1, unchangedCount: 3, flatPct: 5 });
    expect([...m.rising, ...m.falling].map((r) => r.id)).toEqual(['C', 'D']);
  });

  it('listeler en çok beş satır, sayılar tamdır; eşitlikte Türkçe ad', () => {
    const up = ['Şile', 'Ilgaz', 'İzmir', 'Çeşme', 'Söke', 'Zara'].map((n) => row(n, 110, 100));
    const down = [1, 2, 3, 4, 5, 6].map((i) => row(`D${i}`, 100 - i * 10, 100));
    const m = branchMovers([...up, ...down], MONDAY)!;
    expect(m).toMatchObject({ risingCount: 6, fallingCount: 6 });
    expect(m.rising.map((r) => r.name)).toEqual(['Çeşme', 'Ilgaz', 'İzmir', 'Söke', 'Şile']);
    expect(m.falling.map((r) => r.changePct)).toEqual([-60, -50, -40, -30, -20]);
  });

  it('tek şubede ya da şubesiz karşılaştırma yoktur', () => {
    expect(branchMovers([row('A', 2, 1)], MONDAY)).toBeNull();
    expect(branchMovers([], MONDAY)).toBeNull();
  });
});
