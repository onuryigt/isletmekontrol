import { screen, waitFor } from '@testing-library/react';
import { expect, it } from 'vitest';

import { renderApp } from '../../../test/render';
import { baseRoutes, signedIn, stockAccess, warehouses } from './fixtures';

function openRecipe(business: string) {
  const query = new URLSearchParams({ isletme: business, ara: 'Çay & Bal' });
  return renderApp('/panel/stok/receteler?' + query, {
    ...signedIn,
    routes: {
      ...baseRoutes(stockAccess()),
      'GET /stock/warehouses': {
        ...warehouses, branches: [...warehouses.branches, {
          ...warehouses.branches[0], id: 'ikinci-sube', businessId: 'ikinci', businessName: 'İkinci Kafe',
        }],
      },
      'GET /stock/recipes': {
        items: [], total: { count: 0, withRecipe: 0, missing: 0, ignored: 0 }, canManage: false,
      },
    },
  });
}

it('rapordan reçeteye geçişte yalnızca belirtilen işletme ve ürün sorgulanır', async () => {
  const { api } = openRecipe('ikinci');
  const requests = () => api.find('GET', '/stock/recipes');
  await waitFor(() => expect(requests().length).toBeGreaterThan(0));
  for (const { query } of requests()) {
    expect(query.get('businessId')).toBe('ikinci');
    expect(query.get('q')).toBe('Çay & Bal');
  }
});

it('rapordaki işletmeye erişim kalkınca başka işletmeden reçete getirilmez', async () => {
  const { api } = openRecipe('yetkisiz');
  expect(await screen.findByText('Rapordaki işletme reçete listesinde bulunamadı.')).toBeVisible();
  expect(api.find('GET', '/stock/recipes')).toHaveLength(0);
});
