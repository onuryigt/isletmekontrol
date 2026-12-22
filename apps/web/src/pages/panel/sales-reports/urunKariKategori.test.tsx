/** Kategori satırından ürünlere inince maliyet ve kâr seçimi korunur. */
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';

import { ACCOUNT_ID, ownerAccess, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';

it('kategoriden ürünlere inince maliyet ve kâr açık kalır', async () => {
  const entry = { slug: 'sell-counts', title: 'Satış sayıları', group: 'Ürün', description: '', filters: ['cost'] };
  renderApp('/panel/satis-raporlari/sell-counts?groupBy=category&cost=yes', {
    token: 'oturum', accountId: ACCOUNT_ID,
    routes: {
      ...signedInRoutes(ownerAccess()), 'GET /sales-reports': [entry],
      'GET /sales-reports/sell-counts': { ...entry, columns: [{ key: 'label', label: 'Kategori', kind: 'text' }], rows: [{ label: 'Tatlı', _link: { slug: 'sell-counts', params: { groupBy: 'product', category: 'Tatlı' } } }] },
    },
  });
  await userEvent.click(await screen.findByRole('cell', { name: 'Tatlı' }, { timeout: 25_000 }));
  await waitFor(() => expect(screen.getByTestId('location').dataset.search).toContain('groupBy=product'));
  expect(screen.getByTestId('location').dataset.search).toContain('cost=yes');
});
