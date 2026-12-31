import { runningCuts } from './revenue-why.service';

describe('runningCuts', () => {
  const b = (dayShift: number, timezone = 'Europe/Istanbul') => ({ id: 'a', timezone, dayShift });
  const day = (d: string) => ({ fromDay: d, toDay: d });
  it("04.00'te kapanan şubede gece 01.00 dünün devamıdır", () => {
    const night = new Date('2026-12-30T22:00:00Z'); // 31 Aralık 01.00
    expect(runningCuts([b(240)], day('2026-12-30'), 7, night)).toEqual([{ id: 'a', at: new Date('2026-12-23T22:00:00Z') }]);
    // Yeni günü başlamamış şubede kıyas gününün tamamı değil, bu saate kadarı sayılır.
    expect(runningCuts([b(240)], day('2026-12-31'), 7, night)).toHaveLength(1);
    expect(runningCuts([b(0)], day('2026-12-30'), 7, night)).toEqual([]);
    expect(runningCuts([b(0)], day('2026-12-31'), 7, night)).toHaveLength(1);
  });
  it('yaz saati değişse de duvar saati aynıdır; biten dönemde kesim yok', () => {
    // Berlin 29 Mart'ta ileri alındı: 1 Nisan 12.00 = 10.00Z, 25 Mart 12.00 = 11.00Z.
    expect(runningCuts([b(0, 'Europe/Berlin')], day('2026-04-01'), 7, new Date('2026-04-01T10:00:00Z'))).toEqual([{ id: 'a', at: new Date('2026-03-25T11:00:00Z') }]);
    expect(runningCuts([b(0)], day('2026-12-01'), 7, new Date('2026-12-31T10:00:00Z'))).toEqual([]);
  });
});
