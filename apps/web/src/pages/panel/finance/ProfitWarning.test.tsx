import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { MyAccess } from '../../../api/types';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, ownerAccess, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';

const ORAN = /68[.,]3/;
const line = { revenue: 300000, expenses: 45000, fixedCosts: 50000, staffCost: 1000 as number | null, otherPayments: 0, otherCollections: 0, profit: 204000, marginPct: 68.3 as number | null };

/** Sunucu oranı bilerek dolu gönderir: gizleme ekranda da çalışmalı. */
function report(over: Record<string, unknown>, staffCost: number | null = 1000) {
  const row = { ...line, staffCost };
  return {
    from: '2026-12-01', to: '2026-12-13', today: '2026-12-13', groupBy: 'day', spread: false,
    rows: [{ key: '2026-12-12', label: '12 Ara', hasManualRevenue: false, ...row }], total: row,
    staffCostStatus: 'OK', staffMissingRates: 0, pendingFixedCosts: 0, disclaimer: 'Muhasebe kaydı değildir.', ...over,
  };
}

async function open(profit: unknown) {
  const user = userEvent.setup();
  const a = ownerAccess();
  const access = { ...a, permissions: { ...a.permissions, FINANCE_VIEW: 'ACCOUNT' }, modules: { FINANCE: true } } as MyAccess;
  const { api } = renderApp('/panel/finans/raporlar', {
    token: 'tok', accountId: ACCOUNT_ID,
    routes: {
      ...signedInRoutes(access),
      'GET /finance/branch-settings': { items: [{ branchId: BRANCH_ID, branchName: 'Kadıköy', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe', canManage: true, closingRequired: true, reminderHour: 10, staleAfterHours: 6, closingTolerance: 100, dailyEmailEnabled: false }] },
      'GET /finance/reports/daily': { from: '2026-12-01', to: '2026-12-13', branches: [], days: [], byBranch: [], total: { revenue: 0, expenses: 0, net: 0, expenseRatioPct: null, diff: 0 }, sourceLabels: {}, wasteIncluded: false },
      'GET /finance/reports/profit': profit,
    },
  });
  await user.click(await screen.findByRole('tab', { name: 'Tahmini kâr' }));
  const table = await screen.findByRole('table', { name: 'Tahmini kâr' });
  return { user, api, table };
}

describe('tahmini kârda eksik personel maliyeti', () => {
  it('maliyet tamsa oran özet ve satırda görünür, uyarı çıkmaz', async () => {
    const { table } = await open(report({}));
    expect(screen.getByText(/^Marj .*68[.,]3/)).toBeInTheDocument();
    expect(within(table).getByText(ORAN)).toBeInTheDocument();
    expect(screen.queryByText(/Personel maliyeti eksik|doğrulanamadı|ücreti girilmedi/)).not.toBeInTheDocument();
  });

  it('ücreti eksik kişi sayısını söyler, oranı özet ve satırda göstermez', async () => {
    await open(report({ staffMissingRates: 2 }));
    expect(screen.getByText('Bu dönemde 2 çalışanın ücreti girilmedi. Gerçek kâr daha düşük olabilir.')).toBeInTheDocument();
    expect(screen.getByText('Personel maliyeti eksik')).toBeInTheDocument();
    expect(screen.queryByText(ORAN)).not.toBeInTheDocument();
    expect(screen.getAllByText(/2\.040,00/).length).toBeGreaterThan(0);
  });

  it.each([
    ['PARTIAL', 1000, /yalnızca görebildiğiniz kişileri kapsıyor/],
    ['NO_PERMISSION', null, /görme yetkiniz olmadığı için/],
    ['UNAVAILABLE', null, /Personel maliyeti hesaplanamadı/],
  ] as const)('%s: nedenini yazar; kişi sayısı ve oran sızmaz', async (staffCostStatus, cost, reason) => {
    await open(report({ staffCostStatus, staffMissingRates: 7 }, cost));
    expect(screen.getByText(reason)).toBeInTheDocument();
    expect(screen.queryByText(/7 çalışan/)).not.toBeInTheDocument();
    expect(screen.queryByText(ORAN)).not.toBeInTheDocument();
  });

  it.each([
    ['kişi sayısını göndermeyen eski sunucu', { staffMissingRates: undefined }, 1000],
    ['bozuk kişi sayısı', { staffMissingRates: -1 }, 1000],
    ['maliyeti boş yanıt', {}, null],
  ])('%s: oran gösterilmez, doğrulanamadığı yazılır', async (_ad, over, cost) => {
    await open(report(over, cost));
    expect(screen.getByText('Personel maliyetinin tam olduğu doğrulanamadığı için kâr marjı gösterilmiyor.')).toBeInTheDocument();
    expect(screen.getByText('Personel maliyeti doğrulanamadı')).toBeInTheDocument();
    expect(screen.queryByText(ORAN)).not.toBeInTheDocument();
  });

  it('şube süzgeci bütün şubelerin seçili olduğunu yazar; tek şube istekle gider, geri dönünce kalkar', async () => {
    const { user, api } = await open(report({}));
    const branch = screen.getByRole('combobox', { name: /Şube/ });
    expect(branch).toHaveTextContent(/Bütün şubeler/);
    await user.click(branch);
    await user.click(await screen.findByRole('option', { name: /Kadıköy/ }));
    await waitFor(() => expect(api.find('GET', '/finance/reports/profit').at(-1)!.query.get('branchId')).toBe(BRANCH_ID));
    expect(branch).toHaveTextContent('Kadıköy');
    await user.click(screen.getByRole('combobox', { name: /Şube/ }));
    await user.click(await screen.findByRole('option', { name: /Bütün şubeler/ }));
    await waitFor(() => expect(screen.getByRole('combobox', { name: /Şube/ })).toHaveTextContent(/Bütün şubeler/));
  });
});
