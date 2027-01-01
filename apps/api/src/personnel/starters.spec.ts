import { addDays } from '../workforce/leave-terms';
import { probationEnd, starterDate } from './starters';

describe('yeni başlayanlar', () => {
  it('deneme süresi iki ay sonra aynı günden bir gün önce biter; o gün yoksa ayın sonunda', () => {
    expect(probationEnd('2026-11-10')).toBe('2027-01-09');
    expect(probationEnd('2026-11-01')).toBe('2026-12-31');
    expect(probationEnd('2026-12-31')).toBe('2027-02-28');
    expect(probationEnd('2027-12-29')).toBe('2028-02-28');
    expect(probationEnd('2026-12-29')).toBe('2027-02-28');
  });

  it('son 14 gün listelenir, son gün dahil; bitince bir yıla 30 gün kalana kadar söylenmez', () => {
    const at = (today: string) => starterDate('2026-11-10', today);
    expect(at('2026-12-25')).toBeNull();
    expect(at('2026-12-26')).toEqual({ kind: 'PROBATION', day: '2027-01-09', daysLeft: 14 });
    expect(at('2027-01-09')).toMatchObject({ kind: 'PROBATION', daysLeft: 0 });
    expect(at('2027-01-10')).toBeNull();
    expect(at('2027-10-10')).toBeNull();
    expect(at('2027-10-11')).toEqual({ kind: 'YEAR', day: '2027-11-10', daysLeft: 30 });
    expect(at('2027-11-10')).toMatchObject({ kind: 'YEAR', daysLeft: 0 });
    expect(at('2027-11-11')).toBeNull();
  });

  it('ileri tarihli işe giriş söylenmez', () => {
    expect(starterDate(addDays('2027-01-01', 1), '2027-01-01')).toBeNull();
  });
});
