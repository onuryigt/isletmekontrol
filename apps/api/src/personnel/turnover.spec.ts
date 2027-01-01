import { addDays } from '../common/clock';
import { TurnoverPerson, turnoverReport } from './turnover';

const today = '2027-01-01';
const ago = (n: number) => addDays(today, -n);
const p = (over: Partial<TurnoverPerson> = {}): TurnoverPerson => ({ hiredOn: ago(1000), addedOn: ago(900), leftOn: null, reason: null, branchIds: [], ...over });
const gone = (daysAgo: number, worked: number, reason = 'RESIGNED') => p({ hiredOn: ago(daysAgo + worked), leftOn: ago(daysAgo), reason });

describe('işten ayrılma', () => {
  it('oran ortalama kişi sayısına göredir; nedenler çoktan aza; kalış süresi ayrılır', () => {
    const r = turnoverReport([...Array.from({ length: 10 }, () => p()), gone(0, 89), gone(364, 500, 'DISMISSED'), gone(100, 200), gone(365, 30)], ago(900), today);
    expect(r).toMatchObject({ from: ago(364), to: today, months: 12, left: 3, reasons: [{ reason: 'RESIGNED', count: 2 }, { reason: 'DISMISSED', count: 1 }], stay: { early: 1, firstYear: 1, longer: 1, unknown: 0 } });
    expect(r.average).toBeGreaterThan(10);
    expect(r.average).toBeLessThan(12);
    expect(r.rate).toBeCloseTo((3 / r.average) * 100, 0);
    expect(r.previous?.left).toBe(1);
  });

  it('küçük ekipte ve kısa kayıtta oran yok; yeni hesapta dönem ilk kişiden başlar, önceki yıl yok', () => {
    expect(turnoverReport([p(), p(), gone(10, 400)], ago(900), today).rate).toBeNull();
    const team = Array.from({ length: 10 }, () => p());
    expect(turnoverReport([...team, gone(10, 400)], ago(60), today)).toMatchObject({ from: ago(60), months: 2, left: 1, rate: null, previous: null });
    expect(turnoverReport(team, ago(300), today)).toMatchObject({ rate: 0, previous: null });
  });

  it('işe giriş günü boşsa eklendiği günden sayılır, kalış süresi bilinmez', () => {
    const r = turnoverReport([p({ hiredOn: null, addedOn: ago(200), leftOn: ago(150), reason: null })], ago(900), today);
    expect(r.stay).toEqual({ early: 0, firstYear: 0, longer: 0, unknown: 1 });
    expect(r.reasons).toEqual([{ reason: 'OTHER', count: 1 }]);
    expect(turnoverReport([], null, today)).toMatchObject({ left: 0, average: 0, rate: null, previous: null });
  });
});
