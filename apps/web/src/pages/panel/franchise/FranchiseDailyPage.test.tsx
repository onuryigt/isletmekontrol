import { screen, within } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';

import type { DailyCurrencyTotal, DailyReport } from '../../../lib/franchiseOffice';
import { ACCOUNT_ID, ownerAccess, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';

const matchMedia = window.matchMedia;
afterEach(() => { window.matchMedia = matchMedia; });

function part(currency: string, net: number): DailyCurrencyTotal {
  return { currency, net, receipts: 1, avgBasket: net, discount: 100, treat: 200,
    cancelledCount: 0, cancelledTotal: 0, returnCount: 0, returnTotal: 0, prevNet: null, change: null };
}

function report(parts: DailyCurrencyTotal[]) {
  const mixed = parts.length > 1;
  const money = mixed ? { ...parts[0], currency: null, receipts: 2, net: null, avgBasket: null,
    discount: null, treat: null, cancelledTotal: null, returnTotal: null } : parts[0];
  const units = { currency: money.currency, currencies: parts.map(p => p.currency), currencyTotals: mixed ? parts : [] };
  const data: DailyReport = {
    ...units, day: '2026-12-22', compareDay: '2026-12-15', totals: money, alertCount: mixed ? 1 : 0, silentCount: 0,
    rows: [{ ...money, ...units, branchId: '1', branch: 'Kordon', business: 'Kafe', rank: 1, share: 0, alerts: mixed ? ['Yüksek iptal oranı'] : [], prevReceipts: 1 }],
  };
  const access = ownerAccess();
  access.account.businessModel = 'FRANCHISE';
  renderApp('/panel/raporlar/franchise-gunluk?gun=2026-12-22', {
    token: 'tok', accountId: ACCOUNT_ID, routes: { ...signedInRoutes(access), 'GET /franchise-daily': data },
  });
}

it.each([false, true])('şube ve ağ tutarlarını ayrı gösterir, dar ekran %s', async narrow => {
  if (narrow) window.matchMedia = query => ({ ...matchMedia(query), matches: query.includes('max-width') });
  report([part('EUR', 12525), part('TRY', 5010)]);
  const euro = await screen.findByRole('region', { name: 'EUR' });
  expect(within(euro).getAllByText('€125,25')).toHaveLength(2);
  expect(screen.getByRole('region', { name: 'TRY' })).toHaveTextContent('₺50,10');
  expect(screen.getByText('Kordon · EUR')).toBeVisible();
  expect(screen.getByText('Kordon · TRY')).toBeVisible();
  expect(screen.getAllByText('Yüksek iptal oranı')).toHaveLength(1);
  expect(document.body).not.toHaveTextContent('₺0,00');
  expect(document.body).not.toHaveTextContent('₺175,35');
  expect(document.body).not.toHaveTextContent('%0');
  expect(document.body).not.toHaveTextContent('NaN');
});

it('gerçek sıfırı avro gösterir, kıyaslanamayan haftayı sıfır saymaz', async () => {
  report([part('EUR', 0)]);
  const row = (await screen.findByText('Kordon')).closest('tr')!;
  expect(within(row).getAllByText('€0,00')).toHaveLength(2);
  expect(row.cells[10]).toHaveTextContent('—');
  expect(document.body).not.toHaveTextContent('₺');
});
