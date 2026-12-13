import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import type { MyBonusPlan } from '../../api/types';
import { addDays, dayKey } from '../../lib/format';
import { ACCOUNT_ID, signedInRoutes, staffAccess } from '../../test/fakeApi';
import { renderApp } from '../../test/render';
import { historySummary, paceLines, periodDays } from './myBonusInsights';

const target = (start: string, end: string): MyBonusPlan => ({
  id: 'p1', name: 'Aylık ciro primi', kind: 'TARGET', kindLabel: 'Kademeli hedef primi', period: 'MONTHLY', periodLabel: 'Aylık',
  metric: 'REVENUE', metricLabel: 'Ciro (TL)', attribution: 'SHIFT', attributionLabel: 'Satış anında mesaide olanlara bölünür',
  businessName: 'Yılmaz Kafe', branchName: null, productMatch: [], pointsPerTask: 0, productPoints: [], rewards: [],
  tiers: [{ min: 0, max: 20000, rate: 1, fixed: 0 }, { min: 20000, max: null, rate: 2, fixed: 0 }],
  current: { periodStart: start, periodEnd: end, label: 'Bu ay', ended: false, salesUnavailable: null, value: 10000, tierIndex: 0, amount: 100, next: { index: 1, min: 20000, remaining: 10000 }, status: 'UNPAID', paidAmount: null, paidAt: null },
  history: [
    { periodStart: '2026-11-01', periodEnd: '2026-11-30', label: 'Kasım', ended: true, salesUnavailable: null, value: 21000, tierIndex: 1, amount: 420, status: 'PAID', paidAmount: 420 },
    { periodStart: '2026-10-01', periodEnd: '2026-10-31', label: 'Ekim', ended: true, salesUnavailable: null, value: 15000, tierIndex: 0, amount: 150, status: 'UNPAID' },
    { periodStart: '2026-09-01', periodEnd: '2026-09-30', label: 'Eylül', ended: true, salesUnavailable: null, value: 0, tierIndex: -1, amount: 0, status: 'NONE' },
  ],
});

describe('primim derinliği', () => {
  it('kalan gün, bu hızla tahmin, günlük gereken ve geçmiş toplamı', () => {
    const p = target('2026-12-01', '2026-12-30');
    expect(periodDays(p.current, '2026-12-10')).toEqual({ total: 30, elapsed: 10, left: 20 });
    expect(paceLines(p, '2026-12-10')).toEqual([
      'Dönemin bitmesine 20 gün var.',
      'Bu hızla dönem sonunda yaklaşık 30.000,00 TL, yani 2. kademe.',
      '2. kademe için kalan günlerde günde ortalama 500,00 TL gerekiyor.',
    ]);
    expect(paceLines(p, '2026-12-30')).toEqual(['Dönemin son günü.']);
    expect(paceLines({ ...p, current: { ...p.current, ended: true } }, '2026-12-10')).toBeNull();
    expect(historySummary(p)).toBe('Son 3 dönemin 2 tanesinde prim kazandınız; toplam 420,00 TL ödendi; 150,00 TL ödenmeyi bekliyor.');
  });

  it('ekranda gidişat kutusu ve geçmiş özeti görünür', async () => {
    const a = staffAccess();
    a.permissions.BONUS_SELF = 'OWN';
    const today = new Date();
    const plan = target(dayKey(addDays(today, -9)), dayKey(addDays(today, 20)));
    renderApp('/m/prim', { token: 'tok', accountId: ACCOUNT_ID, routes: { ...signedInRoutes(a), 'GET /bonus/my': { plans: [plan] } } });
    const pace = await screen.findByRole('region', { name: 'Aylık ciro primi gidişat' });
    expect(within(pace).getByText('Dönemin bitmesine 20 gün var.')).toBeInTheDocument();
    expect(within(pace).getByText(/günde ortalama 500,00 TL/)).toBeInTheDocument();
    expect(screen.getByText(/Son 3 dönemin 2 tanesinde prim kazandınız/)).toBeInTheDocument();
  });
});
