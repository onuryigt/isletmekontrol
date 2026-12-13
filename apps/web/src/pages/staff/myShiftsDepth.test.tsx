import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import type { Shift } from '../../api/types';
import { addDays, startOfWeek } from '../../lib/format';
import { ACCOUNT_ID, BRANCH_ID, signedInRoutes, staffAccess } from '../../test/fakeApi';
import { renderApp } from '../../test/render';
import { hoursText, nextShift, untilText, weekTotals } from './myShiftInsights';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const me = staffAccess().membershipId!;

function shift(start: Date, hours: number, over: Partial<Shift> = {}): Shift {
  return {
    id: `s-${start.getTime()}`, branchId: BRANCH_ID, branchName: 'Kadıköy', membershipId: me, personName: 'Ayşe Yılmaz',
    startsAt: start.toISOString(), endsAt: new Date(start.getTime() + hours * 3_600_000).toISOString(), note: null, ...over,
  };
}

describe('vardiyam yardımcıları', () => {
  it('süre metinleri, sıradaki vardiya ve hafta toplamları', () => {
    expect(hoursText(450)).toBe('7,5 sa');
    expect(untilText(45)).toBe('45 dk');
    expect(untilText(200)).toBe('3 sa 20 dk');
    expect(untilText(52 * 60)).toBe('2 gün 4 sa');
    const now = new Date('2026-12-09T12:00:00');
    const mon = startOfWeek(now);
    const at = (dayOffset: number, h: number) => { const d = addDays(mon, dayOffset); d.setHours(h, 0, 0, 0); return d; };
    const list = [shift(at(0, 9), 8), shift(at(2, 10), 8), shift(at(3, 9), 8), shift(at(8, 9), 6), shift(at(3, 9), 8, { membershipId: 'other' })];
    expect(nextShift(list, me, now)).toMatchObject({ state: 'now', minutesLeft: 360 });
    expect(nextShift(list, me, new Date(at(2, 19)))).toMatchObject({ state: 'next', minutesUntil: 14 * 60 });
    expect(weekTotals(list, me, now)).toEqual([
      { label: 'Bu hafta', minutes: 24 * 60, days: 3 },
      { label: 'Gelecek hafta', minutes: 6 * 60, days: 1 },
    ]);
  });
});

describe('vardiyam ekranı (derinlik)', () => {
  it('sıradaki vardiya, hafta toplamları ve vardiya süresi', async () => {
    const start = new Date(Date.now() + 3 * 3_600_000 + 20 * 60_000 + 30_000);
    renderApp('/m/vardiya', {
      ...signedIn,
      routes: { ...signedInRoutes(staffAccess()), 'GET /shifts': [shift(start, 7.5)], 'GET /shift-requests/mine': [] },
    });
    const summary = await screen.findByRole('region', { name: 'Özet' });
    expect(summary).toHaveTextContent('Sıradaki vardiyanız 3 sa 20 dk sonra başlıyor.');
    expect(summary).toHaveTextContent('Kadıköy · 7,5 sa');
    expect(within(summary).getAllByText('7,5 sa').length).toBeGreaterThan(0);
  });
});
