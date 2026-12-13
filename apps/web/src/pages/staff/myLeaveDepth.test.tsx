import { fireEvent, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import type { Leave } from '../../api/types';
import { addDays, dayKey } from '../../lib/format';
import { ACCOUNT_ID, signedInRoutes, staffAccess } from '../../test/fakeApi';
import { renderApp } from '../../test/render';
import { myLeaveSummary, overlapping, rangeDays } from './myLeaveInsights';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };

let n = 0;
function leave(start: string, end: string, over: Partial<Leave> = {}): Leave {
  return {
    id: `l${++n}`, membershipId: 'm-staff', personName: 'Ayşe', type: 'ANNUAL', startDate: start, endDate: end, days: rangeDays(start, end), note: null,
    status: 'APPROVED', decidedAt: null, decisionNote: null, createdAt: '2026-01-01T00:00:00Z', ...over,
  };
}

describe('personel izin özeti', () => {
  it('gün sayısı, bu yılki kullanım, bekleyenler, sıradaki izin ve çakışma', () => {
    expect(rangeDays('2026-12-30', '2027-01-02')).toBe(4);
    expect(rangeDays('2026-12-05', '2026-12-04')).toBe(0);
    const list = [
      leave('2026-03-02', '2026-03-06'),
      leave('2026-05-11', '2026-05-11', { type: 'EXCUSE' }),
      leave('2026-12-21', '2026-12-23'),
      leave('2026-12-28', '2026-12-29', { status: 'PENDING' }),
      leave('2026-02-01', '2026-02-03', { status: 'REJECTED' }),
      leave('2025-08-01', '2025-08-10'),
    ];
    const s = myLeaveSummary(list, '2026-12-13');
    expect(s.usedByType).toEqual([{ type: 'ANNUAL', days: 8 }, { type: 'EXCUSE', days: 1 }]);
    expect(s.usedDays).toBe(9);
    expect([s.pendingCount, s.pendingDays]).toEqual([1, 2]);
    expect(s.next?.daysUntil).toBe(8);
    expect(overlapping(list, '2026-12-22', '2026-12-28').map((l) => l.startDate)).toEqual(['2026-12-21', '2026-12-28']);
  });

  it('ekranda özet, seçilen gün sayısı ve çakışma uyarısı', async () => {
    const today = new Date();
    const d = (k: number) => dayKey(addDays(today, k));
    renderApp('/m/izin', {
      ...signedIn,
      routes: { ...signedInRoutes(staffAccess()), 'GET /leaves/mine': [leave(d(5), d(7)), leave(d(20), d(21), { status: 'PENDING', type: 'EXCUSE' })] },
    });
    const summary = await screen.findByRole('region', { name: 'İzin özeti' });
    expect(summary).toHaveTextContent('Sıradaki izniniz 5 gün sonra: Yıllık izin');
    expect(summary).toHaveTextContent('Onay bekleyen: 1 talep, 2 gün');
    fireEvent.change(screen.getByLabelText('Başlangıç'), { target: { value: d(6) } });
    fireEvent.change(screen.getByLabelText('Bitiş'), { target: { value: d(9) } });
    expect(screen.getByText('Seçilen aralık 4 gün.')).toBeInTheDocument();
    expect(screen.getByText(/Bu tarihlerde zaten onaylı yıllık izin/)).toBeInTheDocument();
  });
});
