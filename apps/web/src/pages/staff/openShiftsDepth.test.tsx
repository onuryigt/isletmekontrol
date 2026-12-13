import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import type { OpenShiftApplicationStatus, StaffOpenShift } from '../../api/types';
import { ACCOUNT_ID, BRANCH_ID, signedInRoutes, staffAccess } from '../../test/fakeApi';
import { renderApp } from '../../test/render';
import { openShiftSummary, summaryText, whenText } from './openShiftInsights';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const at = (days: number, hour: number) => {
  const d = new Date();
  d.setDate(d.getDate() + days);
  d.setHours(hour, 0, 0, 0);
  return d.toISOString();
};
const app = (status: OpenShiftApplicationStatus) => ({ id: 'a', status, note: null, createdAt: at(-5, 8), decidedAt: null });

function o(id: string, over: Partial<StaffOpenShift> = {}): StaffOpenShift {
  return {
    id, branchId: BRANCH_ID, branchName: 'Kadıköy', businessName: 'Yılmaz Kafe', startsAt: at(3, 18), endsAt: at(3, 23), note: null,
    status: 'OPEN', state: 'OPEN', filledShiftId: null, filledAt: null, cancelledAt: null, createdAt: at(0, 8),
    filledByMe: false, myApplication: null, canApply: true, conflict: null, availability: { status: 'OK', message: null }, ...over,
  };
}

const list = [
  o('a1'),
  o('a2', { startsAt: at(4, 9), endsAt: at(4, 17) }),
  o('w', { myApplication: app('APPLIED') }),
  o('won', { startsAt: at(-2, 9), endsAt: at(-2, 17), status: 'FILLED', state: 'FILLED', filledByMe: true, myApplication: app('SELECTED') }),
  o('lost', { startsAt: at(-3, 9), endsAt: at(-3, 17), status: 'FILLED', state: 'FILLED', myApplication: app('NOT_SELECTED') }),
];

describe('personel açık vardiyalar derinliği', () => {
  it('özet ve süre metinleri', () => {
    const s = openShiftSummary(list);
    expect(s).toEqual({ applicable: 2, waiting: 1, won: 1, decided: 2 });
    expect(summaryText(s)).toBe("2 vardiyaya başvurabilirsiniz · 1 başvurunuz sonuç bekliyor · son 30 günde 2 başvurunuzun 1 tanesi size verildi");
    expect(summaryText({ applicable: 0, waiting: 0, won: 0, decided: 0 })).toBeNull();
    const now = new Date('2026-12-10T10:00:00');
    expect(whenText({ startsAt: '2026-12-12T18:00:00', endsAt: '2026-12-12T23:30:00' }, now)).toBe('5,5 sa · 2 gün 8 sa sonra');
    expect(whenText({ startsAt: '2026-12-09T09:00:00', endsAt: '2026-12-09T17:00:00' }, now)).toBe('8 sa');
  });

  it('ekranda özet satırı ve kartta süre görünür', async () => {
    renderApp('/m/acik-vardiyalar', { ...signedIn, routes: { ...signedInRoutes(staffAccess()), 'GET /open-shifts/available': list } });
    expect(await screen.findByLabelText('Açık vardiya özeti')).toHaveTextContent('2 vardiyaya başvurabilirsiniz · 1 başvurunuz sonuç bekliyor');
    const cards = screen.getAllByRole('region', { name: /açık vardiya$/ });
    expect(within(cards[1]).getByText(/^8 sa · \d+ gün/)).toBeInTheDocument();
  });
});
