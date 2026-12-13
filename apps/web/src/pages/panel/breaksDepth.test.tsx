import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { AttendanceRecord, BreakListRow } from '../../api/types';
import { ACCOUNT_ID, BRANCH_ID, ownerAccess, signedInRoutes } from '../../test/fakeApi';
import { renderApp } from '../../test/render';
import { breakStats, byHour, byType, hourRange, overLimit } from './breakInsights';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const at = (h: number, m = 0) => {
  const d = new Date();
  d.setHours(h, m, 0, 0);
  return d.toISOString();
};

let n = 0;
function row(over: Partial<BreakListRow> = {}): BreakListRow {
  return {
    id: `b${++n}`, attendanceRecordId: 'a1', membershipId: 'm-1', breakTypeId: 'ty1', typeName: 'Yemek', paid: false,
    startedAt: at(13), endedAt: at(13, 30), open: false, minutes: 30, limitMinutes: 45, long: false, source: 'SELF', edited: false,
    personName: 'Ayşe Yılmaz', branchId: BRANCH_ID, branchName: 'Kadıköy', ...over,
  };
}

const record: AttendanceRecord = {
  id: 'a1', branchId: BRANCH_ID, branchName: 'Kadıköy', membershipId: 'm-1', personName: 'Ayşe Yılmaz', clockInAt: at(9), clockOutAt: at(17),
  clockInDistanceM: null, clockOutDistanceM: null, source: 'SELF', clockInMethod: 'APP', clockOutMethod: 'APP', note: null, edited: false,
  grossMinutes: 480, breakMinutes: 40, unpaidBreakMinutes: 30, netMinutes: 450, breaks: [], openBreak: null, longBreaks: 0,
};

const rows = [
  row(),
  row({ membershipId: 'm-2', personName: 'Can Demir', startedAt: at(13, 20), minutes: 60, long: true }),
  row({ typeName: 'Çay', paid: true, limitMinutes: 15, startedAt: at(16), minutes: 10 }),
];

describe('mola yardımcıları', () => {
  it('oranlar, türler, saatler ve aşım', () => {
    expect(breakStats(rows)).toEqual({ count: 3, people: 2, avgMinutes: 33, longCount: 1, longPct: 33, unpaidMinutes: 90 });
    expect(byType(rows)).toEqual([
      { name: 'Yemek', paid: false, count: 2, avgMinutes: 45, limitMinutes: 45, longCount: 1 },
      { name: 'Çay', paid: true, count: 1, avgMinutes: 10, limitMinutes: 15, longCount: 0 },
    ]);
    expect(byHour(rows)).toEqual([{ hour: 13, count: 2 }, { hour: 16, count: 1 }]);
    expect(hourRange(23)).toBe('23:00–00:00');
    expect(overLimit(rows[1])).toBe(15);
  });
});

describe('giriş-çıkış ekranında molalar (derinlik)', () => {
  it('özet kartlar, türler, saatler ve kişi kartı bağlantısı', async () => {
    renderApp('/panel/giris-cikis', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /attendance': [record],
        'GET /attendance/breaks': {
          rows,
          people: [
            { membershipId: 'm-1', personName: 'Ayşe Yılmaz', count: 2, minutes: 40, unpaidMinutes: 30, longCount: 0, onBreak: false },
            { membershipId: 'm-2', personName: 'Can Demir', count: 1, minutes: 60, unpaidMinutes: 60, longCount: 1, onBreak: false },
          ],
        },
      },
    });
    expect(await screen.findByRole('region', { name: 'Sınırı aşan' })).toHaveTextContent('%33');
    expect(screen.getByRole('region', { name: 'Ortalama mola' })).toHaveTextContent('33 dk');
    expect(screen.getByRole('region', { name: 'Çalışmadan düşen' })).toHaveTextContent('1 sa 30 dk');
    const types = screen.getByRole('table', { name: 'Mola türlerine göre' });
    expect(within(types).getByText('Çay (ücretli)')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Molalar hangi saatte' })).toHaveTextContent('En çok 13:00–14:00 arası (2 mola).');
    expect(within(screen.getByRole('table', { name: 'Uzun molalar' })).getByText(/\+15 dk/)).toBeInTheDocument();
    const people = screen.getByRole('table', { name: 'Kişi bazında molalar' });
    await userEvent.click(within(people).getByRole('button', { name: 'Can Demir' }));
    expect(screen.getByTestId('location')).toHaveTextContent('/panel/kisiler/m-2');
  });
});
