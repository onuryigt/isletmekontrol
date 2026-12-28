import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { BRANCH_ID, BUSINESS_ID, reply } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';
import { baseRoutes, branchManagerAccess, G, KG, levels, lookup, signedIn, stockAccess, WH_MAIN } from './fixtures';
import type { StockMatrix } from './levels2';

const MODA = 'b-moda';

describe('girişte fiyat sapması onayı', () => {
  const entries = { from: '2026-12-01', to: '2026-12-13', page: 1, pageSize: 100, count: 0, items: [], total: { lineCount: 0, entryCount: 0, amount: 0 }, suppliers: [], canCreate: true };

  it('sunucu sapma uyarısı verince satırlar gösterilir; onaylanırsa aynı giriş onayla yeniden gönderilir', async () => {
    const user = userEvent.setup();
    let calls = 0;
    const { api } = renderApp(`/panel/stok/giris?sube=${BRANCH_ID}`, {
      ...signedIn,
      routes: {
        ...baseRoutes(branchManagerAccess()),
        'GET /stock/entries': entries,
        'GET /stock/products/lookup': lookup,
        'POST /stock/entries': () =>
          ++calls === 1
            ? reply(409, {
                statusCode: 409,
                code: 'PRICE_DEVIATION',
                message: '1 satırda fiyat son alış fiyatından %20 ya da daha fazla sapıyor; kontrol edip onaylayın.',
                threshold: 20,
                deviations: [{ line: 1, productId: 'p-un', name: 'Un', unit: 'g', lastCost: 2.5, newCost: 6, pct: 140 }],
              })
            : { id: 'e-9' },
      },
    });
    expect(await screen.findByText('Bu aralıkta stok girişi yok')).toBeInTheDocument();
    await user.click(screen.getAllByRole('button', { name: 'Stok girişi yap' })[0]);
    const dialog = await screen.findByRole('dialog', { name: 'Stok girişi' });
    const first = await within(dialog).findByLabelText('1. ürün');
    await user.click(first);
    await user.paste('stk-0001');
    await user.keyboard('{Enter}');
    await waitFor(() => expect(first).toHaveValue('Un'));
    await user.type(within(dialog).getByLabelText('1. satır miktar'), '2');
    await user.type(within(dialog).getByLabelText('1. satır birim fiyat'), '60');
    await user.click(within(dialog).getByRole('button', { name: 'Girişi kaydet' }));

    const warn = await screen.findByRole('dialog', { name: 'Fiyat son alıştan sapıyor' });
    expect(within(warn).getByText(/%20 ya da daha fazla sapıyor/)).toBeInTheDocument();
    expect(within(warn).getByRole('list', { name: 'Sapan satırlar' })).toHaveTextContent(/Un.*\+%140/);
    expect(api.find('POST', '/stock/entries')).toHaveLength(1);
    expect(api.find('POST', '/stock/entries')[0].body).not.toHaveProperty('confirmPriceDeviation');

    await user.click(within(warn).getByRole('button', { name: 'Doğru, kaydet' }));
    await waitFor(() => expect(api.find('POST', '/stock/entries')).toHaveLength(2));
    const second = api.find('POST', '/stock/entries')[1].body as Record<string, unknown>;
    expect(second.clientRequestId).toEqual(expect.any(String));
    expect(api.find('POST', '/stock/entries')[0].body).toMatchObject({ clientRequestId: second.clientRequestId });
    expect(second).toMatchObject({ warehouseId: WH_MAIN, confirmPriceDeviation: true, lines: [expect.objectContaining({ productId: 'p-un', quantity: 2 })] });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
});

describe('şube matrisinde kritik hücreden sevk talebi', () => {
  const matrix = (): StockMatrix => ({
    businessId: BUSINESS_ID,
    businesses: [{ id: BUSINESS_ID, name: 'Yılmaz Kafe' }],
    branches: [
      { id: BRANCH_ID, name: 'Kadıköy' },
      { id: MODA, name: 'Moda' },
    ],
    categories: [],
    items: [
      {
        productId: 'p-un', name: 'Un', code: 'STK-0001', category: { id: 'c-kuru', name: 'Kuru gıda' }, unit: G, displayUnit: KG, total: 12000, criticalCount: 1,
        cells: [
          { branchId: BRANCH_ID, quantity: 3000, criticalLevel: 5000, maxLevel: 20000, overridden: false, status: 'CRITICAL' },
          { branchId: MODA, quantity: 9000, criticalLevel: 2000, maxLevel: null, overridden: false, status: 'OK' },
        ],
      },
    ],
    truncated: false,
    total: { count: 1, criticalCells: 1, criticalProducts: 1 },
  });
  const options = {
    product: { id: 'p-un', name: 'Un', code: 'STK-0001', requestable: true, unit: { id: 'u-g', abbreviation: 'g' } },
    branch: { id: BRANCH_ID, name: 'Kadıköy' },
    quantity: 3000,
    criticalLevel: 5000,
    maxLevel: 20000,
    critical: true,
    suggested: 17000,
    warehouses: [{ id: WH_MAIN, name: 'Ana depo', isSales: true }],
    sources: [{ warehouseId: 'w-moda', warehouseName: 'Moda depo', branchId: MODA, branchName: 'Moda', quantity: 9000, branchQuantity: 9000, branchCritical: 2000, available: 7000 }],
  };

  it('yalnız kritik hücrede açılır; verebilecek miktarı aşan talep gönderilmez; talep açılır', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/stok/durum?gorunum=matris', {
      ...signedIn,
      routes: {
        ...baseRoutes(stockAccess()),
        'GET /stock/levels': levels(),
        'GET /stock/levels/matrix': matrix(),
        'GET /stock/levels/matrix/transfer-options': options,
        'POST /stock/levels/matrix/transfer-request': { id: 'r-1' },
      },
    });
    const table = await screen.findByRole('table', { name: 'Şube stok matrisi' });
    const buttons = within(table).getAllByRole('button', { name: /sevk talebi aç/ });
    expect(buttons).toHaveLength(1);
    await user.click(buttons[0]);
    const dialog = await screen.findByRole('dialog', { name: /Sevk talebi: Un · Kadıköy/ });
    const q = api.find('GET', '/stock/levels/matrix/transfer-options')[0].query;
    expect([q.get('productId'), q.get('branchId')]).toEqual(['p-un', BRANCH_ID]);
    // Önerilen miktar verebileceği miktarla sınırlanır.
    const qty = within(dialog).getByLabelText('Miktar');
    expect(qty).toHaveValue('7000');
    await user.clear(qty);
    await user.type(qty, '8000');
    expect(within(dialog).getByText('Bu depo en çok 7.000 g verebilir.')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Talep aç' })).toBeDisabled();
    await user.clear(qty);
    await user.type(qty, '5000');
    await user.click(within(dialog).getByRole('button', { name: 'Talep aç' }));
    await waitFor(() => expect(api.find('POST', '/stock/levels/matrix/transfer-request')).toHaveLength(1));
    expect(api.find('POST', '/stock/levels/matrix/transfer-request')[0].body).toEqual({ productId: 'p-un', branchId: BRANCH_ID, warehouseId: WH_MAIN, supplyWarehouseId: 'w-moda', quantity: 5000 });
    expect(await within(dialog).findByText(/Talep açıldı/)).toBeInTheDocument();
  });
});
