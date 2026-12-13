import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { BonusMemberResult, BonusPlan, BonusResults } from '../../api/types';
import { addDays, dayKey } from '../../lib/format';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, ownerAccess, signedInRoutes } from '../../test/fakeApi';
import { renderApp } from '../../test/render';
import { arrangeMembers, bonusShareOfSales, evaluateTiersTl, nearNextTier, nearReward, periodElapsed, projectMember, tierDistribution } from './bonusInsights';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const tiers = [
  { min: 10000, max: 20000, rate: 1, fixed: 0 },
  { min: 20000, max: null, rate: 2, fixed: 250 },
];

const plan: BonusPlan = {
  id: 'p1',
  businessId: BUSINESS_ID,
  businessName: 'Yılmaz Kafe',
  branchId: BRANCH_ID,
  branchName: 'Kadıköy',
  name: 'Aylık ciro primi',
  kind: 'TARGET',
  kindLabel: 'Kademeli hedef primi',
  period: 'MONTHLY',
  periodLabel: 'Aylık',
  metric: 'REVENUE',
  metricLabel: 'Ciro (TL)',
  attribution: 'SHIFT',
  attributionLabel: '',
  productMatch: [],
  roleIds: [],
  roleNames: [],
  memberIds: [],
  tiers,
  pointsPerTask: 0,
  productPoints: [],
  rewards: [],
  createdAt: '',
  updatedAt: '',
};

const member = (id: string, name: string, value: number, over: Partial<BonusMemberResult> = {}): BonusMemberResult => {
  const e = evaluateTiersTl('REVENUE', tiers, value);
  const nt = tiers[e.tierIndex + 1];
  return {
    membershipId: id,
    name,
    roleName: 'Garson',
    value,
    tierIndex: e.tierIndex,
    amount: e.amount,
    next: nt ? { index: e.tierIndex + 1, min: nt.min, remaining: nt.min - value } : null,
    payouts: [],
    ...over,
  };
};

describe('prim yardımcıları (derinlik)', () => {
  it('kademe hesabı sunucuyla aynı', () => {
    expect(evaluateTiersTl('REVENUE', tiers, 9000)).toEqual({ tierIndex: -1, amount: 0 });
    expect(evaluateTiersTl('REVENUE', tiers, 15000)).toEqual({ tierIndex: 0, amount: 150 });
    expect(evaluateTiersTl('REVENUE', tiers, 25000)).toEqual({ tierIndex: 1, amount: 750 });
    expect(evaluateTiersTl('QUANTITY', [{ min: 10, max: 20, rate: 5, fixed: 0 }], 30)).toEqual({ tierIndex: 0, amount: 100 });
  });

  it('dönem ilerlemesi ve tahmin', () => {
    expect(periodElapsed({ start: '2026-12-01', end: '2026-12-10', ended: false }, '2026-12-05')).toBe(0.5);
    expect(periodElapsed({ start: '2026-12-01', end: '2026-12-10', ended: true }, '2026-12-05')).toBe(1);
    expect(projectMember({ value: 9000 }, 'REVENUE', tiers, 0.5)).toEqual({ value: 18000, tierIndex: 0, amount: 180 });
    expect(projectMember({ value: 9000 }, 'REVENUE', tiers, 0.1)).toBeNull();
    expect(projectMember({ value: 9000 }, 'REVENUE', tiers, 1)).toBeNull();
  });

  it('yakın olanlar, dağılım, sıralama, ciroya oran', () => {
    const ms = [member('a', 'Ayşe', 19000), member('b', 'Burak', 9500), member('c', 'Can', 4000), member('d', 'Deniz', 26000)];
    expect(nearNextTier(ms).map((m) => m.name)).toEqual(['Ayşe', 'Burak']);
    expect(tierDistribution(ms, tiers)).toEqual([
      { label: 'Kademe yok', count: 2 },
      { label: '1. kademe', count: 1 },
      { label: '2. kademe', count: 1 },
    ]);
    expect(arrangeMembers(ms, '', 'amount', 'TARGET').map((m) => m.name)).toEqual(['Deniz', 'Ayşe', 'Burak', 'Can']);
    expect(arrangeMembers(ms, 'bur', 'name', 'TARGET').map((m) => m.name)).toEqual(['Burak']);
    const totals = { people: 4, amount: ms.reduce((a, m) => a + (m.amount ?? 0), 0) };
    expect(bonusShareOfSales({ plan, members: ms, totals })).toBe(1.6);
    expect(bonusShareOfSales({ plan: { ...plan, attribution: 'BRANCH' }, members: ms, totals })).toBeNull();
    const pts = [
      member('a', 'Ayşe', 90, { nextReward: { points: 100, label: 'Tatlı', remaining: 10 } }),
      member('b', 'Burak', 40, { nextReward: { points: 100, label: 'Tatlı', remaining: 60 } }),
    ];
    expect(nearReward(pts).map((m) => m.name)).toEqual(['Ayşe']);
  });
});

describe('prim ekranı (derinlik)', () => {
  const today = new Date();
  const start = dayKey(addDays(today, -9));
  const end = dayKey(addDays(today, 10));
  const results: BonusResults = {
    plan,
    period: { start, end, label: 'Bu dönem', ended: false, current: true },
    previous: dayKey(addDays(today, -40)),
    next: null,
    salesUnavailable: null,
    salesUnavailableText: null,
    unattributed: 0,
    totals: { people: 3, amount: 190, paid: 0, unpaid: 190 },
    members: [member('m1', 'Ayşe Demir', 19000), member('m2', 'Burak Kaya', 4000), member('m3', 'Can Ak', 9500)],
  };

  it('kartlar, üst kademeye yakın, tahmin sütunu, arama ve kişi kartı', async () => {
    renderApp('/panel/prim?plan=p1', {
      ...signedIn,
      routes: { ...signedInRoutes(ownerAccess()), 'GET /bonus/plans': [plan], 'GET /bonus/plans/p1/results': results },
    });
    const table = await screen.findByRole('table', { name: 'Prim sonuçları' });
    expect(screen.getByRole('region', { name: 'Kişi' })).toHaveTextContent('1 kişi bir kademeye ulaştı');
    expect(screen.getByRole('region', { name: 'Toplam prim' })).toHaveTextContent(/bu hızla dönem sonunda/);
    expect(screen.getByRole('progressbar', { name: "Dönemin %50'i geçti" })).toBeInTheDocument();

    const near = screen.getByRole('list', { name: 'Üst kademeye yakın' });
    expect(within(near).getByText('Ayşe Demir')).toBeInTheDocument();
    expect(within(near).getByText('Can Ak')).toBeInTheDocument();
    expect(within(near).queryByText('Burak Kaya')).not.toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'Kademe dağılımı' })).toHaveTextContent('Kademe yok: 2 kişi');

    expect(within(table).getByRole('columnheader', { name: 'Bu hızla dönem sonunda' })).toBeInTheDocument();
    const rows = within(table).getAllByRole('row');
    expect(rows[1]).toHaveTextContent('Ayşe Demir');
    // Ayşe 10 günde 19.000 → 20 günde 38.000: 2. kademe, %2 + 250 = 1.010 TL.
    expect(rows[1]).toHaveTextContent('1.010,00 TL');

    await userEvent.type(screen.getByLabelText('Kişi ya da rol ara'), 'burak');
    expect(within(table).queryByText('Ayşe Demir')).not.toBeInTheDocument();
    await userEvent.click(within(table).getByRole('button', { name: 'Burak Kaya' }));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/panel/kisiler/m2'));
  });
});
