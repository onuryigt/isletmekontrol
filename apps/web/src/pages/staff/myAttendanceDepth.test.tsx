import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import type { AttendanceRecord } from '../../api/types';
import { addDays, startOfWeek } from '../../lib/format';
import { ACCOUNT_ID, BRANCH_ID, signedInRoutes, staffAccess } from '../../test/fakeApi';
import { renderApp } from '../../test/render';
import { myAttendanceStats } from './myAttendanceInsights';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };

function rec(day: Date, hours: number, over: Partial<AttendanceRecord> = {}): AttendanceRecord {
  const inAt = new Date(day);
  inAt.setHours(9, 0, 0, 0);
  const out = new Date(inAt.getTime() + hours * 3_600_000);
  return {
    id: `r-${inAt.getTime()}`, branchId: BRANCH_ID, branchName: 'Kadıköy', membershipId: 'm-staff', personName: 'Ayşe', clockInAt: inAt.toISOString(), clockOutAt: out.toISOString(),
    clockInDistanceM: null, clockOutDistanceM: null, source: 'SELF', clockInMethod: 'APP', clockOutMethod: 'APP', note: null, edited: false,
    grossMinutes: hours * 60, breakMinutes: 30, unpaidBreakMinutes: 30, netMinutes: hours * 60 - 30, breaks: [], openBreak: null, longBreaks: 0, ...over,
  };
}

describe('personel giriş-çıkış özeti', () => {
  it('gün, net süre, hafta karşılaştırması, eksik çıkış ve düzeltme', () => {
    const now = new Date('2026-12-10T12:00:00');
    const mon = startOfWeek(now);
    const list = [
      rec(mon, 8),
      rec(addDays(mon, 1), 8.5),
      rec(addDays(mon, -3), 8, { edited: true }),
      { ...rec(addDays(mon, -4), 8), clockOutAt: null, missingClockOut: true },
    ];
    expect(myAttendanceStats(list, now)).toEqual({
      days: 3, netMinutes: 450 + 480 + 450, avgMinutes: 460, breakMinutes: 90, thisWeekMinutes: 930, lastWeekMinutes: 450, missing: 1, edited: 1,
    });
  });

  it('ekranda son 14 gün özeti görünür', async () => {
    const yesterday = addDays(new Date(), -1);
    renderApp('/m/giris-cikis', {
      ...signedIn,
      routes: {
        ...signedInRoutes(staffAccess()),
        'GET /attendance/me': {
          open: null, breakTypes: [], upcomingShifts: [],
          branches: [{ id: BRANCH_ID, businessId: 'b1', name: 'Kadıköy', businessName: 'Yılmaz Kafe', requiresLocation: false, radiusM: null }],
          recent: [rec(yesterday, 8, { edited: true })],
        },
      },
    });
    const summary = await screen.findByRole('region', { name: 'Son 14 gün özeti' });
    expect(summary).toHaveTextContent('Çalışılan gün1');
    expect(summary).toHaveTextContent('7 sa 30 dk');
    expect(summary).toHaveTextContent('1 kaydı yönetici düzeltti.');
  });
});
