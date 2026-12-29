import { afterEach, expect, it, vi } from 'vitest';

import type { MyBonusPlan } from '../../api/types';
import { bonusDay } from '../../lib/bonusDay';
import { paceLines, periodDays } from '../staff/myBonusInsights';
import { periodElapsed } from './bonusInsights';

afterEach(() => { vi.useRealTimers(); });

const period = { start: '2026-12-28', end: '2027-01-03', ended: false };
const current = { periodStart: period.start, periodEnd: period.end, ended: false, value: 0 };

it('cihaz hâlâ pazardayken işletmenin pazartesi günü panel ve personelde sayılır', () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 11, 27, 21, 7));
  const plan = { current, businessToday: period.start } as unknown as MyBonusPlan;
  expect(periodElapsed(period)).toBe(0);
  expect(periodElapsed(period, plan.businessToday)).toBe(1 / 7);
  expect(periodDays(current, plan.businessToday)).toEqual({ total: 7, elapsed: 1, left: 6 });
  expect(paceLines(plan)).toHaveLength(1);
  expect(paceLines(plan, '2026-12-27')).toBeNull();
});

it('aynı telefonda iki işletmenin günü birbirine karışmaz', () => {
  expect(periodElapsed(period, '2026-12-31')).toBe(4 / 7);
  expect(periodElapsed(period, '2027-01-01')).toBe(5 / 7);
  expect(periodDays(current, '2027-01-03').left).toBe(0);
  expect(periodElapsed({ ...period, ended: true }, period.start)).toBe(1);
});

it('eski veya geçersiz yanıtta cihaz günü korunur', () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 11, 30, 3));
  for (const today of [undefined, '', '2026-02-29', '2026-13-01', '2026-12-29T23:00:00Z']) {
    expect(bonusDay(today)).toBe('2026-12-30');
    expect(periodDays(current, today).elapsed).toBe(3);
  }
  expect(bonusDay('2028-02-29')).toBe('2028-02-29');
});
