/** Ana sayfada bu ayın masrafı. docs/sozlesme/basabas-ciro.md */
import { screen, within } from '@testing-library/react';
import { expect, it } from 'vitest';

import type { MyAccess } from '../../api/types';
import { ACCOUNT_ID, ownerAccess, signedInRoutes } from '../../test/fakeApi';
import { renderApp } from '../../test/render';

const report = (result: object | null, over: object = {}) => ({
  currency: 'TRY', month: { from: '2026-06-01', to: '2026-06-30' }, today: '2026-06-16', status: result ? 'OK' : 'NO_EXPENSES', revenue: 400_000, staffStatus: 'OK',
  result: result && { variablePct: 60, breakEven: 750_000, daysLeft: 15, perDay: 30_000, pace: 46_400, day: '2026-06-24', reached: false, projected: { revenue: 1_050_000, profit: 120_000 }, ...result },
  basis: { partial: false, months: [], revenue: 0, variable: 0 }, fixed: { recurring: 0, expenses: 0, staff: 0, total: 0, pending: 0 }, categories: [], ...over,
});
const start = async (body: unknown, finance = true) => {
  const a = ownerAccess();
  const { FINANCE_VIEW: _, ...rest } = a.permissions as Record<string, string>;
  const access = { ...a, permissions: finance ? { ...rest, FINANCE_VIEW: 'ACCOUNT' } : rest, modules: { FINANCE: finance } } as MyAccess;
  const { api } = renderApp('/panel', {
    token: 'tok', accountId: ACCOUNT_ID,
    routes: {
      ...signedInRoutes(access),
      'GET /overview/daily': { day: '2026-06-16', previousDay: '2026-06-15', lastWeekDay: '2026-06-09', timeZone: 'Europe/Istanbul', isToday: true, asOf: '2026-06-16T12:00:00Z', sales: null, labor: null },
      'GET /finance/reports/break-even': body,
    },
  });
  await screen.findByRole('heading', { name: 'Bugün' });
  return api;
};
const card = async () => within(await screen.findByRole('region', { name: 'Bu ayın masrafı' }));

it('masrafın çıkacağı günü ve günlük ihtiyacı yazar, ayrıntıya götürür', async () => {
  await start(report({}));
  const c = await card();
  expect(c.getByText(/Bu gidişle .*24.* günü çıkar/)).toBeInTheDocument();
  expect(c.getByText(/Günde .*300.* gerekiyor.*464/)).toBeInTheDocument();
  expect(c.getByText('%53')).toBeInTheDocument();
  expect(c.getByRole('link', { name: 'Ayrıntı' })).toHaveAttribute('href', '/panel/finans/raporlar?sekme=kar');
});

it('çıkmayacaksa ve çıktıysa bunu söyler', async () => {
  await start(report({ day: null }, { staffStatus: 'EXCLUDED' }));
  const c = await card();
  expect(c.getByText('Bu gidişle bu ay çıkmıyor')).toBeInTheDocument();
  expect(c.getByText(/Personel maliyeti eksik/)).toBeInTheDocument();
});

it('çıktıysa günlük ihtiyaç yazılmaz', async () => {
  await start(report({ day: '2026-06-12', reached: true, perDay: 0 }, { revenue: 900_000 }));
  const c = await card();
  expect(c.getByText(/12.* günü çıktı/)).toBeInTheDocument();
  expect(c.queryByText(/Günde/)).toBeNull();
});

it('hesap yoksa yer tutmaz; finans yetkisi yoksa istenmez', async () => {
  const api = await start(report(null));
  await expect.poll(() => api.find('GET', '/finance/reports/break-even').length).toBe(1);
  expect(screen.queryByRole('region', { name: 'Bu ayın masrafı' })).toBeNull();
});

it('finans yetkisi olmayan için istek gitmez', async () => {
  const api = await start(report({}), false);
  expect(api.find('GET', '/finance/reports/break-even')).toHaveLength(0);
});
