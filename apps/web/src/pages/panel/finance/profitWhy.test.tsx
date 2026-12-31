/** Kâr neden değişti. docs/sozlesme/kar-neden-degisti.md */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';

import type { MyAccess } from '../../../api/types';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, type FakeRequest, ownerAccess, reply, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';

const hints = { staff: 'OK', pendingFixedCosts: 0, noExpenses: { before: false, after: false }, noRevenue: { before: false, after: false } };
const why = (result: object | null, head: object = {}) => ({
  from: '2026-12-01', to: '2026-12-31', previous: { from: '2026-11-01', to: '2026-11-30' }, compare: 'previous', currency: 'TRY', running: true, comparable: true,
  result: result && {
    before: { profit: 640_000 }, after: { profit: 430_000 }, diff: -210_000,
    effects: [
      { key: 'expenses', before: 250_000, after: 370_000, effect: -120_000 }, { key: 'revenue', before: 1_000_000, after: 950_000, effect: -50_000 },
      { key: 'fixedCosts', before: 110_000, after: 150_000, effect: -40_000 },
    ],
    categories: { items: [{ key: 'c1', name: 'Et', before: 200_000, after: 330_000, diff: 130_000 }], rest: { count: 2, diff: -10_000 } },
    fixedCosts: { items: [{ key: 'r1', name: 'Dükkân kirası', before: 110_000, after: 150_000, diff: 40_000 }], rest: { count: 0, diff: 0 } },
    hints, ...result,
  }, ...head,
});
const total = { revenue: 950_000, expenses: 370_000, fixedCosts: 150_000, staffCost: 0, otherPayments: 0, otherCollections: 0, profit: 430_000, marginPct: 45.3 };

const zero = { otherPayments: 0, otherCollections: 0, fixedCosts: 0, hasManualRevenue: false };
const BRANCH_ROWS = [
  { ...zero, key: BRANCH_ID, label: 'Kadıköy', revenue: 900_000, expenses: 370_000, staffCost: 0, profit: 530_000, marginPct: 58.9, hasRevenue: true, staffStatus: 'OK', previousProfit: 640_000 },
  { ...zero, key: 'b1', label: 'Moda', revenue: 50_000, expenses: 0, staffCost: null, profit: 50_000, marginPct: null, hasRevenue: true, staffStatus: 'EXCLUDED', previousProfit: null },
  { ...zero, key: 'b2', label: 'Bostancı', revenue: 0, expenses: 150_000, staffCost: 0, profit: -150_000, marginPct: null, hasRevenue: false, staffStatus: 'OK', previousProfit: -200_000 },
];

const start = async (body: unknown, branches = 1) => {
  const user = userEvent.setup({ delay: null });
  const a = ownerAccess();
  const access = { ...a, permissions: { ...a.permissions, FINANCE_VIEW: 'ACCOUNT' }, modules: { FINANCE: true } } as MyAccess;
  const { api } = renderApp('/panel/finans/raporlar', {
    token: 'tok', accountId: ACCOUNT_ID,
    routes: {
      ...signedInRoutes(access),
      'GET /finance/branch-settings': { items: ['Kadıköy', 'Moda', 'Bostancı'].slice(0, branches).map((branchName, i) => ({ branchId: i ? `b${i}` : BRANCH_ID, branchName, businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe', canManage: true, closingRequired: true, reminderHour: 10 })) },
      'GET /finance/reports/daily': { from: '2026-12-01', to: '2026-12-31', branches: [], days: [], byBranch: [], total: { revenue: 0, expenses: 0, net: 0, expenseRatioPct: null, diff: 0 }, sourceLabels: {} },
      'GET /finance/reports/profit': ({ query }: FakeRequest) => ({
        from: '2026-12-01', to: '2026-12-31', today: '2026-12-31', groupBy: query.get('groupBy'), spread: false, total, currency: 'TRY',
        rows: query.get('groupBy') === 'branch' ? BRANCH_ROWS : [{ key: '2026-12-12', label: '12 Ara', hasManualRevenue: false, ...total }],
        ...(query.get('groupBy') === 'branch' ? { previous: { from: '2026-11-01', to: '2026-11-30' } } : {}),
        staffCostStatus: 'OK', staffMissingRates: 0, pendingFixedCosts: 0, disclaimer: 'Muhasebe kaydı değildir.',
      }),
      'GET /finance/reports/profit-why': body,
    },
  });
  await user.click(await screen.findByRole('tab', { name: 'Tahmini kâr' }));
  return { user, api };
};
async function open(body: unknown) {
  const { user, api } = await start(body);
  await user.click(await screen.findByRole('checkbox', { name: /günlere yay/ }));
  await user.click(await screen.findByRole('button', { name: 'Kâr neden değişti?' }));
  return { user, api, box: within(await screen.findByRole('dialog', { name: 'Kâr neden değişti?' })) };
}

it('farkı kâra etkisiyle yazar; artan gider eksidir, sabit maliyet kaydına gider', async () => {
  const { user, api, box } = await open(why({ hints: { ...hints, staff: 'INCOMPLETE', pendingFixedCosts: 150_000 } }));
  expect(await box.findByText('₺2.100,00 az')).toBeVisible();
  expect(box.getByText('Tahmini kâr ₺6.400,00 idi, ₺4.300,00 oldu.')).toBeVisible();
  const split = box.getByRole('region', { name: 'Fark nereden geldi' });
  expect(split).toHaveTextContent('Giderler₺2.500,00 idi, ₺3.700,00 oldu-₺1.200,00');
  expect(split).toHaveTextContent('Kâra toplam etkisi-₺2.100,00');
  expect(box.getByRole('region', { name: 'Gider türleri' })).toHaveTextContent('Et₺2.000,00 idi, ₺3.300,00 oldu-₺1.300,00Diğer 2+₺100,00');
  expect(box.getByRole('link', { name: 'Dükkân kirası' })).toHaveAttribute('href', '/panel/finans/sabit-maliyetler/r1');
  expect(within(box.getByRole('region', { name: 'Bunları da dikkate alın' })).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
    'Bugün henüz bitmedi; bugünün cirosu ve giderleri eksik olabilir.', 'Sabit maliyetlerin ₺1.500,00 kadarı henüz ödenmedi; beklenen tutarla hesaplandı.', 'Personel maliyeti eksik olduğu için fark kesin değil.',
  ]);
  await user.click(box.getByRole('combobox', { name: 'Neyle kıyaslansın' }));
  await user.click(await screen.findByRole('option', { name: 'Geçen yıl aynı günler' }));
  await waitFor(() => expect(api.find('GET', '/finance/reports/profit-why').map((c) => [c.query.get('compare'), c.query.get('spread')])).toEqual([['previous', 'true'], ['lastYear', 'true']]));
});

it('hatayı, farklı para birimini ve tek yana düşen kirayı söyler', async () => {
  const bodies = [reply(500, { message: 'Olmadı' }), why(null, { comparable: false }), why({}, { from: '2026-12-15', to: '2026-12-28', running: false, spread: false })];
  const { user, box } = await open(() => bodies.shift());
  await user.click(await box.findByRole('button', { name: 'Tekrar dene' }));
  expect(await box.findByText(/Para birimleri farklı olduğu için/)).toBeVisible();
  await user.click(box.getByRole('combobox', { name: 'Neyle kıyaslansın' }));
  await user.click(await screen.findByRole('option', { name: 'Geçen yıl aynı günler' }));
  // Ay ortasından başlayan dönemde kira tek yana düşebilir.
  expect(await box.findByText(/^Kira gibi aylık maliyetler dönemlerden yalnız birine düşmüş olabilir/)).toBeVisible();
});

it('iki dönem de boşsa söyler', async () => {
  const { box } = await open(why({ effects: [] }));
  expect(await box.findByText('İki dönemde de ciro ya da gider kaydı yok.')).toBeVisible();
});

it('şube şube kâr: zarar eden ve eksiği olan şube yazılır, farktan o şubenin nedeni açılır', async () => {
  const { user, api } = await start(why({}), 3);
  await user.click(await screen.findByRole('button', { name: 'Şube' }));
  const table = await screen.findByRole('table', { name: 'Şube şube tahmini kâr' });
  expect(api.find('GET', '/finance/reports/profit').at(-1)!.query.get('groupBy')).toBe('branch');
  const [, kadikoy, moda, bostanci] = within(table).getAllByRole('row');
  expect(kadikoy).toHaveTextContent('Kadıköy₺9.000,00₺3.700,00₺0,00₺0,00₺0,00₺5.300,00%58,9-₺1.100,00');
  expect(moda).toHaveTextContent('Gider girilmemiş · Personel maliyeti eksik');
  expect(within(moda).queryByRole('button')).toBeNull();
  expect(bostanci).toHaveTextContent('Ciro kaydı yok');
  expect(within(bostanci).getByRole('button')).toHaveTextContent('+₺500,00');
  expect(screen.getByText('Zarar eden şubeler: Bostancı')).toBeVisible();
  expect(screen.queryByText(/günlere yayma seçeneğini/)).toBeNull();
  await user.click(within(kadikoy).getByRole('button', { name: 'Kadıköy: -₺1.100,00, kâr neden değişti?' }));
  expect(await screen.findByRole('dialog', { name: 'Kadıköy: kâr neden değişti?' })).toBeVisible();
  expect(api.find('GET', '/finance/reports/profit-why').at(-1)!.query.get('branchId')).toBe(BRANCH_ID);
});

it('kira yalnız bir döneme düştüyse şube tablosu bunu söyler', async () => {
  Object.assign(BRANCH_ROWS[0], { unevenFixedCosts: true });
  const { user } = await start(why({}), 3);
  await user.click(await screen.findByRole('button', { name: 'Şube' }));
  const [, kadikoy, moda] = within(await screen.findByRole('table', { name: 'Şube şube tahmini kâr' })).getAllByRole('row');
  expect(screen.getByText(/günlere yayma seçeneğini açıp yeniden bakın/)).toBeVisible();
  expect(kadikoy).toHaveTextContent('Fark sabit maliyetten olabilir');
  expect(moda).not.toHaveTextContent('Fark sabit maliyetten olabilir');
});

it('tek şubede şube dökümü çıkmaz', async () => {
  await start(why({}));
  expect(await screen.findByRole('button', { name: 'Kâr neden değişti?' })).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Şube' })).toBeNull();
});
