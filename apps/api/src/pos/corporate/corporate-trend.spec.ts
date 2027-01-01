import { addDays } from '../../common/clock';
import { corporateTrend } from './corporate-trend';

const SPLIT = '2026-10-05', FULL = { last: 20, before: 20 };
/** `id` çalışanının `start` gününden başlayarak hafta içi `n` gün yediği öğünler. */
const eats = (id: string, start: string, n: number) => {
  const out: { employeeId: string; day: string; key: string; amount: number }[] = [];
  for (let d = start; out.length < n; d = addDays(d, 1)) if (![0, 6].includes(new Date(d).getUTCDay())) out.push({ employeeId: id, day: d, key: id + d, amount: 10_000 });
  return out;
};
const BEFORE = addDays(SPLIT, -28);
const staff = (...ids: string[]) => ids.map((id) => ({ id, name: id.toUpperCase(), unused: false }));
const run = (meals: ReturnType<typeof eats>, employees = staff('a', 'b', 'c'), days = FULL) => corporateTrend({ meals, employees, split: SPLIT, days });

describe('anlaşmalı şirketin son dört haftası', () => {
  it('belirgin azalan şirketi ve düzenli gelirken gelmeyeni söyler', () => {
    const meals = [...eats('a', BEFORE, 20), ...eats('b', BEFORE, 15), ...eats('c', BEFORE, 3), ...eats('a', SPLIT, 16)];
    expect(run(meals)).toEqual({
      last: { meals: 16, amount: 160_000, employees: 1 }, before: { meals: 38, amount: 380_000, employees: 3 },
      falling: true, stopped: [{ name: 'B', lastDay: addDays(BEFORE, 18) }], stoppedCount: 1, unused: 0,
    });
  });

  it('olağan oynama, az öğün ve tatil yüzünden eksilen gün azalma sayılmaz', () => {
    expect(run([...eats('a', BEFORE, 20), ...eats('a', SPLIT, 15)])).toBeNull();
    expect(run([...eats('a', BEFORE, 11), ...eats('a', SPLIT, 1)])).toBeNull();
    const holiday = [...eats('a', BEFORE, 20), ...eats('b', BEFORE, 20), ...eats('a', SPLIT, 10), ...eats('b', SPLIT, 10)];
    expect(run(holiday)?.falling).toBe(true);
    expect(run(holiday, undefined, { last: 11, before: 20 })).toBeNull();
  });

  it('kullanılmayan kart ancak çoksa tek başına yazılır', () => {
    const meals = [...eats('a', BEFORE, 10), ...eats('a', SPLIT, 10)];
    const withUnused = (n: number) => [...staff('a', 'b', 'c'), ...Array.from({ length: n }, (_, i) => ({ id: 'x' + i, name: 'X' + i, unused: true }))];
    expect(run(meals, withUnused(2))).toBeNull();
    expect(run(meals, withUnused(3))).toMatchObject({ falling: false, stopped: [], unused: 3 });
  });
});
