/** Hedef marjdan fiyat önerisi ve elle maliyetin iptali. docs/sozlesme/fiyat-onerisi-ve-maliyet-duzeltme.md */
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';

import { renderApp } from '../../../test/render';
import { baseRoutes, product, signedIn, stockAccess } from './fixtures';

const row = { id: 'r', kind: 'MENU', name: 'Dana ızgara', category: 'Izgara', cost: 2500, costMin: 2500, costMax: 3000, unitCost: 2500, yieldQuantity: 1, yieldUnit: null, taxRateBp: 1000, netPrice: 10_000, grossProfit: 7500, margin: 75, markup: 300, salePrice: 11_000, salePriceSource: 'POS', incomplete: false, missing: [] };
const semi = { ...row, id: 's', kind: 'SEMI', name: 'Hamur', salePrice: null, netPrice: null, grossProfit: null, margin: null, yieldUnit: 'kg', taxRateBp: null };
const total = { count: 2, averageMargin: 75, lowMargin: 0, incomplete: 0 };
const costs = (extra: object, over: object = {}) => ({ items: [{ ...row, ...over }, semi], total, canManage: false, ...extra });
const NEW = { priceSuggestion: true, profitBase: 'NET' };

it('hedef marj yazılınca önerilen fiyat ve farkı gelir; ayrıntıda da aynı hedef kullanılır', async () => {
  const user = userEvent.setup();
  const s = { suggestedPrice: 13_800, suggestedDifference: 2800, suggestionBlocked: null };
  const { api } = renderApp('/panel/stok/maliyet', { ...signedIn, routes: {
    ...baseRoutes(stockAccess()),
    'GET /stock/costs': (r: { query: URLSearchParams }) => costs(NEW, r.query.get('targetMargin') ? s : {}),
    'GET /stock/costs/r': { ...row, ...s, lines: [], groups: [], history: [] },
  } });
  const goal = await screen.findByRole('textbox', { name: 'Hedef marj (%)' });
  expect(screen.getByText('Kâr ve marj, KDV hariç satış fiyatından hesaplanır.')).toBeInTheDocument();
  fireEvent.change(goal, { target: { value: '96' } });
  expect(await screen.findByText('1 ile 95 arasında yazın.')).toBeInTheDocument();
  fireEvent.change(goal, { target: { value: '79,5' } });
  const table = await screen.findByRole('table', { name: 'Birim maliyetler' });
  await waitFor(() => expect(within(table).getByRole('row', { name: /Dana ızgara/ })).toHaveTextContent('₺138,00₺28,00 artmalı'));
  const asked = api.find('GET', '/stock/costs').map((c) => c.query.get('targetMargin')).filter(Boolean);
  expect(new Set(asked)).toEqual(new Set(['79.5']));
  expect(api.find('GET', '/stock/costs').at(-1)!.query.get('roundTo')).toBe('100');
  await user.click(within(table).getByText('Dana ızgara'));
  const box = await screen.findByRole('dialog', { name: 'Maliyet: Dana ızgara' });
  expect(await within(box).findByText('%79,5 marj için fiyat')).toBeInTheDocument();
  expect(within(box).getByText(/KDV hariç ₺100,00/)).toBeInTheDocument();
  expect(api.find('GET', '/stock/costs/r')[0].query.get('targetMargin')).toBe('79.5');
});

it.each([['COST', 'Maliyeti eksik'], ['TAX', 'KDV oranı bilinmiyor']])('öneri yapılamıyorsa nedeni yazılır (%s)', async (suggestionBlocked, text) => {
  renderApp('/panel/stok/maliyet?hedef=70', { ...signedIn, routes: { ...baseRoutes(stockAccess()), 'GET /stock/costs': costs(NEW, { suggestedPrice: null, suggestedDifference: null, suggestionBlocked }) } });
  const table = await screen.findByRole('table', { name: 'Birim maliyetler' });
  expect(await within(table).findByText(text)).toBeInTheDocument();
});

it('eski sunucuda hedef marj görünmez ve adresten gelse de gönderilmez', async () => {
  const { api } = renderApp('/panel/stok/maliyet?hedef=70', { ...signedIn, routes: { ...baseRoutes(stockAccess()), 'GET /stock/costs': costs({}) } });
  await screen.findByRole('table', { name: 'Birim maliyetler' });
  expect(screen.queryByRole('textbox', { name: 'Hedef marj (%)' })).toBeNull();
  expect(api.find('GET', '/stock/costs').some((c) => c.query.has('targetMargin'))).toBe(false);
});

it('elle girilen maliyet nedeniyle iptal edilir; belgeden gelen kayıtta düğme yoktur', async () => {
  const user = userEvent.setup();
  const rec = (id: string, over: object) => ({ id, effectiveDate: '2026-12-10', unitCost: 3000, previousCost: null, source: 'ENTRY', sourceLabel: 'Stok girişi', sourceId: 'e', status: 'ACTIVE', note: null, createdByName: 'Ayşe', createdAt: '2026-12-10T09:00:00.000Z', cancellable: false, cancelReason: null, ...over });
  let cancelled = false;
  const { api } = renderApp('/panel/stok/urunler/p-un?sekme=maliyet', { ...signedIn, routes: {
    ...baseRoutes(stockAccess()),
    'GET /stock/products/p-un': { product: product(), levels: [], recent: [] },
    'GET /stock/products/p-un/costs': () => ({ unit: 'kg', canManage: true, manualCancel: true, lastCost: 3000, lastCostAt: null, items: [rec('m', { source: 'MANUAL', sourceLabel: 'Elle maliyet', effectiveDate: '2026-12-12', unitCost: 30_000, ...(cancelled ? { status: 'CANCELLED', cancelReason: 'Yanlış girildi', cancelledByName: 'Onur' } : { cancellable: true }) }), rec('e', {})] }), // i18n-ignore: test verisi
    'GET /stock/products/p-un/insights': { unit: 'kg', lastCost: 3000, lastCostAt: null, averageCost90: null, purchaseQuantity90: 0, movingAverageCost: null, costMethod: 'LAST', recipeCost: null, semiRecipeId: null, usedIn: [] },
    'POST /stock/cost-records/m/cancel': () => {
      cancelled = true;
      return { id: 'm', status: 'CANCELLED', alreadyCancelled: false, reverted: true, lastCost: 3000, lastCostAt: '2026-12-10' };
    },
  } });
  expect(await screen.findAllByRole('button', { name: /tarihli maliyeti iptal et/ })).toHaveLength(1);
  await user.click(screen.getByRole('button', { name: /tarihli maliyeti iptal et/ }));
  const box = await screen.findByRole('dialog', { name: 'Maliyet kaydı iptal edilsin mi?' });
  await user.type(within(box).getByRole('textbox', { name: /Gerekçe/ }), 'Yanl');
  expect(within(box).getByRole('button', { name: 'Maliyeti iptal et' })).toBeDisabled();
  await user.type(within(box).getByRole('textbox', { name: /Gerekçe/ }), 'ış girildi'); // i18n-ignore: test verisi
  await user.click(within(box).getByRole('button', { name: 'Maliyeti iptal et' }));
  expect(await screen.findByText(/Kartın maliyeti ₺30,00 \/ kg oldu/)).toBeInTheDocument();
  expect(api.find('POST', '/stock/cost-records/m/cancel')[0].body).toEqual({ reason: 'Yanlış girildi' });
  expect(await screen.findByText(/İptal nedeni: Yanlış girildi · Onur/)).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /tarihli maliyeti iptal et/ })).toBeNull();
});

it('maliyet geçmişinde işaretlenen iki kaydın farkı eskiden yeniye yazılır; üçüncü seçim ilkini bırakır', async () => {
  const user = userEvent.setup();
  const rec = (id: string, effectiveDate: string, unitCost: number) => ({ id, effectiveDate, unitCost, previousCost: null, source: 'ENTRY', sourceLabel: 'Stok girişi', sourceId: 'e', status: 'ACTIVE', note: null, createdByName: 'Ayşe', createdAt: `${effectiveDate}T09:00:00.000Z` });
  renderApp('/panel/stok/urunler/p-un?sekme=maliyet', { ...signedIn, routes: {
    ...baseRoutes(stockAccess()),
    'GET /stock/products/p-un': { product: product(), levels: [], recent: [] },
    'GET /stock/products/p-un/costs': { unit: 'kg', canManage: true, lastCost: 3300, lastCostAt: null, items: [rec('c', '2026-12-12', 3300), rec('b', '2026-12-10', 2400), rec('a', '2026-12-08', 3000)] },
    'GET /stock/products/p-un/insights': { unit: 'kg', lastCost: 3300, lastCostAt: null, averageCost90: null, purchaseQuantity90: 0, movingAverageCost: null, costMethod: 'LAST', recipeCost: null, semiRecipeId: null, usedIn: [] },
  } });
  const [c, b, a] = await screen.findAllByRole('checkbox', { name: /kaydını karşılaştır/ });
  expect(screen.getByText('Farkı görmek için iki kayıt işaretleyin.')).toBeInTheDocument();
  await user.click(c);
  expect(screen.getByText('Farkı görmek için bir kayıt daha işaretleyin.')).toBeInTheDocument();
  await user.click(a);
  expect(screen.getByText(/Fark:/)).toHaveTextContent('Fark: +₺3,00 / kg (+%10)');
  await user.click(b);
  expect(c).not.toBeChecked();
  expect(screen.getByText(/Fark:/)).toHaveTextContent('Fark: -₺6,00 / kg (-%20)');
  await user.click(screen.getByRole('button', { name: 'Seçimi temizle' }));
  expect(a).not.toBeChecked();
});
