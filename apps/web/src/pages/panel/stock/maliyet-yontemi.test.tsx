/** Kâr hesabında maliyet yöntemi, Birim maliyetler sayfasında şube süzgeci ve ürün kartında ağırlıklı ortalama. */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { BRANCH_ID, BUSINESS_ID } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';
import { baseRoutes, product, signedIn, stockAccess, warehouses } from './fixtures';

const settings = { saleDeduction: true, allowNegative: true, restockReturns: false, deductSince: '2026-12-01', costMethod: 'LAST', costByBranch: false, updatedByName: null, updatedAt: null, canManage: true };
const syncs = { from: '2026-12-07', to: '2026-12-13', page: 1, pageSize: 100, count: 0, items: [], total: { byStatus: {}, receipts: 0 }, missing: [], canBackfill: true };

describe('kâr hesabında maliyet yöntemi', () => {
  it('ağırlıklı ortalama ve şube fiyatı onayla kaydedilir; düşüm ayarı aynı kalır', async () => {
    const user = userEvent.setup({ delay: null });
    let current = settings;
    const { api } = renderApp(`/panel/stok/satis-dusumu?sube=${BRANCH_ID}`, { ...signedIn, routes: {
      ...baseRoutes(stockAccess()),
      'GET /stock/sale-deduction/settings': () => current,
      'PUT /stock/sale-deduction/settings': (r: { body: object }) => (current = { ...current, ...r.body }),
      'GET /stock/sale-deduction': syncs,
    } });
    const group = await screen.findByRole('radiogroup', { name: 'Kâr hesabında maliyet yöntemi' });
    const save = screen.getByRole('button', { name: 'Yöntemi kaydet' });
    expect(within(group).getByRole('radio', { name: 'Son alış fiyatı' })).toBeChecked();
    expect(save).toBeDisabled();
    await user.click(within(group).getByRole('radio', { name: 'Ağırlıklı ortalama' }));
    await user.click(screen.getByRole('checkbox', { name: 'Her şube kendi alış fiyatını kullansın' }));
    await user.click(save);
    const confirm = await screen.findByRole('dialog', { name: 'Maliyet yöntemi değişsin mi?' });
    expect(api.find('PUT', '/stock/sale-deduction/settings')).toHaveLength(0);
    await user.click(within(confirm).getByRole('button', { name: 'Değiştir' }));
    await waitFor(() => expect(api.find('PUT', '/stock/sale-deduction/settings')).toHaveLength(1));
    expect(api.find('PUT', '/stock/sale-deduction/settings')[0].body).toEqual({ businessId: BUSINESS_ID, saleDeduction: true, allowNegative: true, restockReturns: false, deductSince: '2026-12-01', costMethod: 'AVERAGE', costByBranch: true });
    await waitFor(() => expect(save).toBeDisabled());
  });

  it('ayarı değiştiremeyen kişi yöntemi görür, değiştiremez', async () => {
    renderApp(`/panel/stok/satis-dusumu?sube=${BRANCH_ID}`, { ...signedIn, routes: {
      ...baseRoutes(stockAccess()),
      'GET /stock/sale-deduction/settings': { ...settings, costMethod: 'AVERAGE', canManage: false },
      'GET /stock/sale-deduction': syncs,
    } });
    const average = await screen.findByRole('radio', { name: 'Ağırlıklı ortalama' });
    expect(average).toBeChecked();
    expect(average).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Yöntemi kaydet' })).toBeNull();
  });
});

describe('birim maliyetlerde şube', () => {
  const row = { id: 'r', kind: 'MENU', name: 'Köfte ekmek', category: 'Izgara', cost: 15_000, costMin: 15_000, costMax: 15_000, unitCost: 15_000, yieldQuantity: 1, yieldUnit: null, grossProfit: 35_000, margin: 70, markup: 233, salePrice: 50_000, salePriceSource: 'POS', incomplete: false, missing: [] };
  const total = { count: 1, averageMargin: 70, lowMargin: 0, incomplete: 0 };

  it('şube seçilince kendi maliyeti, farkı ve kaç malzemede fiyatı olduğu görünür', async () => {
    const { api } = renderApp(`/panel/stok/maliyet?sube=${BRANCH_ID}`, { ...signedIn, routes: {
      ...baseRoutes(stockAccess()),
      'GET /stock/costs': { items: [{ ...row, branchCost: 10_000, branchDifference: -5_000, branchPricedIngredients: '2/3' }, { ...row, id: 'r2', name: 'Ayran', branchCost: null, branchDifference: null, branchPricedIngredients: '0/1' }], total: { ...total, count: 2 } },
    } });
    const table = await screen.findByRole('table', { name: 'Birim maliyetler' });
    expect(api.find('GET', '/stock/costs').at(-1)!.query.get('branchId')).toBe(BRANCH_ID);
    expect(within(table).getByRole('columnheader', { name: 'Şube maliyeti' })).toBeVisible();
    const cells = within(within(table).getByText('Köfte ekmek').closest('tr')!).getAllByRole('cell');
    expect(cells[1]).toHaveTextContent('₺150,00');
    expect(cells[2]).toHaveTextContent('₺100,00Fark -₺50,00Şube fiyatı 2/3 malzeme');
    expect(within(within(table).getByText('Ayran').closest('tr')!).getAllByRole('cell')[2]).toHaveTextContent(/^–$/);
  });

  it('ayrıntıda şubenin maliyeti ve satır satır fiyatı görünür; şubenin almadığı malzemede işletmenin fiyatı yazar', async () => {
    const line = { quantity: 1, unit: 'kg', baseQuantity: 1, baseUnit: 'kg', semi: false };
    const { api } = renderApp(`/panel/stok/maliyet?sube=${BRANCH_ID}`, { ...signedIn, routes: {
      ...baseRoutes(stockAccess()),
      'GET /stock/costs': { items: [{ ...row, branchCost: 10_000, branchDifference: -5_000, branchPricedIngredients: '1/2' }], total },
      'GET /stock/costs/r': { ...row, branchCost: 10_000, branchDifference: -5_000, branchPricedIngredients: '1/2', groups: [], history: [], lines: [
        { ...line, productId: 'p1', productName: 'Köfte', unitCost: 12_000, cost: 12_000, branchUnitCost: 7_000, branchCost: 7_000, branchPriced: true },
        { ...line, productId: 'p2', productName: 'Ekmek', unitCost: 3_000, cost: 3_000, branchUnitCost: 3_000, branchCost: 3_000, branchPriced: false },
      ] },
    } });
    const table = await screen.findByRole('table', { name: 'Birim maliyetler' });
    await userEvent.click(within(table).getByText('Köfte ekmek'));
    const lines = await screen.findByRole('table', { name: 'Ana malzemeler' });
    expect(api.find('GET', '/stock/costs/r')[0]!.query.get('branchId')).toBe(BRANCH_ID);
    expect(within(lines).getByRole('columnheader', { name: 'Şube tutarı' })).toBeVisible();
    expect(within(lines).getByText('Köfte').closest('tr')).toHaveTextContent('₺70,00₺70,00 / kg');
    expect(within(lines).getByText('Ekmek').closest('tr')).toHaveTextContent('₺30,00İşletmenin fiyatı');
    expect(screen.getByRole('dialog')).toHaveTextContent('Fark -₺50,00');
  });

  it('bütün şubelerde sütun yoktur', async () => {
    renderApp('/panel/stok/maliyet', { ...signedIn, routes: {
      ...baseRoutes(stockAccess()),
      'GET /stock/warehouses': { ...warehouses, branches: [...warehouses.branches, { ...warehouses.branches[0], id: 'b-2', name: 'Moda' }] },
      'GET /stock/costs': { items: [row], total },
    } });
    const table = await screen.findByRole('table', { name: 'Birim maliyetler' });
    expect(within(table).queryByRole('columnheader', { name: 'Şube maliyeti' })).toBeNull();
    expect(screen.getByRole('combobox', { name: 'Şube' })).toBeVisible();
  });
});

describe('ürün kartında ağırlıklı ortalama', () => {
  const insights = { unit: 'kg', lastCost: 20_000, lastCostAt: '2026-12-10', averageCost90: 16_000, purchaseQuantity90: 20, recipeCost: null, semiRecipeId: null, usedIn: [], costMethod: 'AVERAGE' };
  const open = (movingAverageCost: number | null) => renderApp('/panel/stok/urunler/p-un?sekme=maliyet', { ...signedIn, routes: {
    ...baseRoutes(stockAccess()),
    'GET /stock/products/p-un': { product: product(), levels: [], byBranch: [], summary: { quantity: 1, stockValue: null, critical: false, movementCount: 1, lastMovementAt: null, entryCount: 1, lastEntry: null, waste30: { count: 0, quantity: 0, cost: 0 } }, canManage: false },
    'GET /stock/products/p-un/insights': { ...insights, movingAverageCost },
    'GET /stock/products/p-un/costs': { unit: 'kg', items: [], canManage: false },
  } });

  it('ortalama ve kullanılan yöntem yazar; fiyatlı alış yoksa bunu söyler', async () => {
    const first = open(15_000);
    const tile = async () => (await screen.findByText('Ağırlıklı ortalama')).closest('section')!;
    expect(await tile()).toHaveTextContent('₺150,00 / kg');
    expect(await tile()).toHaveTextContent('Kâr hesabında kullanılıyor');
    first.unmount();
    open(null);
    await waitFor(async () => expect(await tile()).toHaveTextContent('Fiyatlı alış yok'));
  });
});
