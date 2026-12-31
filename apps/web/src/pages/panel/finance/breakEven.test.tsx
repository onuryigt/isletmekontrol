/** Başabaş ciro. docs/sozlesme/basabas-ciro.md */
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';

import type { MyAccess } from '../../../api/types';
import { ACCOUNT_ID, ownerAccess, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';

const total = { revenue: 950_000, expenses: 370_000, fixedCosts: 150_000, staffCost: 0, otherPayments: 0, otherCollections: 0, profit: 430_000, marginPct: 45.3 };
const result = { variablePct: 60, breakEven: 750_000, daysLeft: 15, perDay: 30_000, pace: 46_400, day: '2026-06-24', reached: false, projected: { revenue: 1_050_000, profit: 120_000 } };
const report = (over: object = {}) => ({
  currency: 'TRY', month: { from: '2026-06-01', to: '2026-06-30' }, today: '2026-06-16', status: 'OK', revenue: 400_000, result, staffStatus: 'OK',
  basis: { partial: false, months: [{ key: '2026-04', label: 'Nisan 2026' }, { key: '2026-05', label: 'Mayıs 2026' }], revenue: 2_000_000, variable: 1_200_000 },
  fixed: { recurring: 250_000, expenses: 50_000, staff: 0, total: 300_000, pending: 40_000 },
  categories: [
    { id: 'et', name: 'Et', businessName: null, behavior: 'VARIABLE', canManage: true, monthly: 400_000, current: 0 },
    { id: 'dolap', name: 'Yeni dolap', businessName: null, behavior: 'VARIABLE', canManage: true, monthly: 200_000, current: 0 },
    { id: 'su', name: 'Su', businessName: null, behavior: 'FIXED', canManage: false, monthly: 0, current: 5_000 },
  ], ...over,
});

const start = async (body: unknown, url = '/panel/finans/raporlar') => {
  const user = userEvent.setup({ delay: null });
  const a = ownerAccess();
  const access = { ...a, permissions: { ...a.permissions, FINANCE_VIEW: 'ACCOUNT' }, modules: { FINANCE: true } } as MyAccess;
  const { api } = renderApp(url, {
    token: 'tok', accountId: ACCOUNT_ID,
    routes: {
      ...signedInRoutes(access),
      'GET /finance/branch-settings': { items: [] },
      'GET /finance/reports/daily': { from: '2026-06-01', to: '2026-06-16', branches: [], days: [], byBranch: [], total: { revenue: 0, expenses: 0, net: 0, expenseRatioPct: null, diff: 0 }, sourceLabels: {} },
      'GET /finance/reports/profit': { from: '2026-06-01', to: '2026-06-16', today: '2026-06-16', groupBy: 'day', spread: false, total, currency: 'TRY', rows: [], staffCostStatus: 'OK', staffMissingRates: 0, pendingFixedCosts: 0, disclaimer: 'x' },
      'GET /finance/reports/break-even': body,
      'PATCH /finance/categories/dolap': {},
    },
  });
  if (!url.includes('?')) await user.click(await screen.findByRole('tab', { name: 'Tahmini kâr' }));
  return { user, api, card: within(await screen.findByRole('region', { name: 'Başabaş ciro' })) };
};

it('gereken ciroyu, yapılanı, günlük ihtiyacı ve masrafın çıkacağı günü söyler', async () => {
  const { card } = await start(report());
  expect(card.getByText(/7\.500,00.*ciro gerekiyor/)).toBeInTheDocument();
  expect(card.getByText(/4\.000,00.*%53,3/)).toBeInTheDocument();
  expect(card.getByRole('progressbar', { name: 'Gereken cironun yapılan kısmı' })).toHaveAttribute('aria-valuenow', '53');
  expect(card.getByText(/Bu gidişle masraf .*24.* günü çıkar/)).toBeInTheDocument();
  expect(card.getByText(/15 gün kaldı: günde .*300,00.* gerekiyor.*464,00/)).toBeInTheDocument();
  expect(card.queryByRole('alert')).toBeNull();
});

it('dökümde sabit yük ve oran görünür; bir kerelik gider çıkarılınca kaydedilip yeniden hesaplanır', async () => {
  const { user, api, card } = await start(report());
  await user.click(card.getByRole('button', { name: 'Nasıl hesaplandı?' }));
  const box = within(await screen.findByRole('dialog', { name: 'Başabaş ciro nasıl hesaplandı?' }));
  expect(box.getByText('Nisan 2026, Mayıs 2026')).toBeInTheDocument();
  expect(box.getByText(/Cironun %60 kadarı/)).toBeInTheDocument();
  expect(box.queryByRole('combobox', { name: /^Su/ })).toBeNull();
  const before = api.find('GET', '/finance/reports/break-even').length;
  await user.click(box.getByRole('combobox', { name: 'Yeni dolap: Ciroyla artar' }));
  await user.click(await screen.findByRole('option', { name: 'Hesaba girmesin' }));
  await expect.poll(() => api.find('PATCH', '/finance/categories/dolap').map((r) => r.body)).toEqual([{ costBehavior: 'IGNORE' }]);
  await expect.poll(() => api.find('GET', '/finance/reports/break-even').length).toBeGreaterThan(before);
});

it('masraf çıktıysa kalan cironun kâra kalan payını, çıkmıyorsa bunu söyler', async () => {
  const { card } = await start(report({ revenue: 900_000, result: { ...result, day: '2026-06-12', reached: true, perDay: 0 } }));
  expect(card.getByText(/Masraf .*12.* günü çıktı.*%40/)).toBeInTheDocument();
  expect(card.queryByText(/gün kaldı/)).toBeNull();
});

it('bu ay çıkmıyorsa ve personel maliyeti yoksa açıkça söyler', async () => {
  const { card } = await start(report({ result: { ...result, day: null }, staffStatus: 'EXCLUDED' }));
  expect(card.getByText('Bu gidişle masraf bu ay çıkmıyor.')).toBeInTheDocument();
  expect(card.queryByText(/yalnız bu ayın/)).toBeNull();
  expect(card.getByRole('alert')).toHaveTextContent('Personel maliyeti bu hesapta yok');
});

it('tam ay yoksa hesabın bu aya dayandığını söyler', async () => {
  const { card } = await start(report({ basis: { partial: true, months: [{ key: '2026-06', label: 'Haziran 2026' }], revenue: 400_000, variable: 240_000 } }));
  expect(card.getByText(/yalnız bu ayın geçen günlerine dayanır/)).toBeInTheDocument();
});

it('satış geçen ayın ortasında başladıysa sayı uydurmaz', async () => {
  const { card } = await start(report({ status: 'NO_FULL_MONTH', result: null, categories: [] }));
  expect(card.getByText(/örnek alınacak tam ay henüz yok/)).toBeInTheDocument();
  expect(card.queryByRole('progressbar')).toBeNull();
});

it('sabit maliyete geçen eski gideri dökümde, girilmemiş personel maliyetini kartta söyler', async () => {
  const { user, card } = await start(report({ staffStatus: 'NONE', fixed: { ...report().fixed, moved: 6_000_000 } }));
  expect(card.getByRole('alert')).toHaveTextContent('Personel maliyeti girilmemiş');
  await user.click(card.getByRole('button', { name: 'Nasıl hesaplandı?' }));
  expect(within(await screen.findByRole('dialog')).getByText(/60\.000,00.*iki kez sayılmasın/)).toBeInTheDocument();
});

it('veri yetmiyorsa sayı yerine neyin eksik olduğunu söyler', async () => {
  const { card } = await start(report({ status: 'NO_EXPENSES', result: null, categories: [] }));
  expect(card.getByText(/ciroyla artan bir gider girilmemiş/)).toBeInTheDocument();
  expect(card.getByRole('link', { name: 'Gider gir' })).toHaveAttribute('href', '/panel/finans/giderler');
  expect(card.queryByRole('progressbar')).toBeNull();
});

it('ana sayfadan gelen bağlantı kâr sekmesini açar', async () => {
  await start(report(), '/panel/finans/raporlar?sekme=kar');
  expect(screen.getByRole('tab', { name: 'Tahmini kâr' })).toHaveAttribute('aria-selected', 'true');
});

it('masraf artarsa gereken ciroyu ve günlük farkı hesaplar; hiçbir şey kaydedilmez', async () => {
  const { user, api, card } = await start(report());
  await user.click(card.getByRole('button', { name: 'Masrafım değişirse?' }));
  const box = within(card.getByRole('region', { name: 'Masrafım değişirse' }));
  expect(box.getByRole('status')).toBeEmptyDOMElement();
  // Yük 3.000 + 600; cironun 40'ı kalır: 9.000. Bugünkünden 1.500 fazla, 30 günde günde 50. Hız günde 464, ayda 13.920.
  await user.type(box.getByLabelText('Aylık tutar'), '600');
  expect(box.getByText(/9\.000,00.*ciro gerekir/)).toBeInTheDocument();
  expect(box.getByText(/1\.500,00.*50,00.*daha çok satış/)).toBeInTheDocument();
  expect(box.getByText(/13\.920,00.*masraf çıkar/)).toBeInTheDocument();
  await user.click(box.getByRole('button', { name: 'Azalırsa' }));
  expect(box.getByText(/6\.000,00.*ciro gerekir/)).toBeInTheDocument();
  expect(box.getByText(/daha az satış yeter/)).toBeInTheDocument();
  const pct = box.getByLabelText('Malzeme gibi ciroyla artan gider (%)');
  await user.clear(pct);
  await user.type(pct, '85');
  expect(box.getByText(/16\.000,00.*ciro gerekir/)).toBeInTheDocument();
  expect(box.getByText(/2\.080,00.*eksik kalır/)).toBeInTheDocument();
  await user.clear(pct);
  await user.type(pct, '100');
  expect(box.getByText('Bu oranla masraf hiçbir ciroda çıkmaz.')).toBeInTheDocument();
  await user.type(pct, '0');
  expect(box.getByText('0 ile 100 arasında bir sayı girin.')).toBeInTheDocument();
  expect(box.getByRole('status')).toBeEmptyDOMElement();
  expect(api.find('PATCH', '/finance/categories')).toHaveLength(0);
});

it('sonuç yokken deneme düğmesi çıkmaz', async () => {
  const { card } = await start(report({ status: 'NO_FIXED', result: null }));
  expect(card.queryByRole('button', { name: 'Masrafım değişirse?' })).toBeNull();
});
