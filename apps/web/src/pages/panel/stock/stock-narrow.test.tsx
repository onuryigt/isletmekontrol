import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { renderApp } from '../../../test/render';
import { baseRoutes, levels, movement, productList, signedIn, stockAccess } from './fixtures';

// 360–390 px: MUI `sm` altı. useMediaQuery max-width sorgularına evet der.
const orig = window.matchMedia;
beforeEach(() => {
  window.matchMedia = ((query: string) => ({ ...orig(query), matches: query.includes('max-width'), media: query })) as typeof window.matchMedia;
});
afterEach(() => {
  window.matchMedia = orig;
});

describe('stok listeleri dar ekranda', { timeout: 30_000 }, () => {
  it('stok durumu kart listesi olur: miktar öne çıkar, depo kırılımı ve düzeltme kartta', async () => {
    const user = userEvent.setup();
    renderApp('/panel/stok/durum', { ...signedIn, routes: { ...baseRoutes(stockAccess()), 'GET /stock/levels': levels() } });
    const list = await screen.findByRole('list', { name: 'Stok durumu' });
    expect(screen.queryByRole('table', { name: 'Stok durumu' })).toBeNull();
    const un = within(list).getByRole('listitem', { name: 'Un' });
    expect(within(un).getByText('3 kg')).toBeInTheDocument();
    expect(within(un).getByText('Ana depo')).toBeInTheDocument();
    expect(within(un).getByText('2,5 kg')).toBeInTheDocument();
    expect(within(un).getByText('Kritik')).toBeInTheDocument();
    await user.click(within(un).getByRole('button', { name: 'Un: miktarı düzelt' }));
    expect(await screen.findByRole('dialog', { name: 'Stok düzeltmesi' })).toBeInTheDocument();
  });

  it('stok durumu dar ekranda da sıralanır ve sıra adrese yazılır', async () => {
    const user = userEvent.setup();
    renderApp('/panel/stok/durum', { ...signedIn, routes: { ...baseRoutes(stockAccess()), 'GET /stock/levels': levels() } });
    await screen.findByRole('list', { name: 'Stok durumu' });
    await user.click(screen.getByRole('button', { name: 'Sıralama yönü: artan. Değiştir' }));
    expect(screen.getByTestId('location').dataset.search).toContain('sirala=name%3Aazalan');
  });

  it('ürün kartları kart listesi olur; kart ürün ayrıntısına götürür, eylemlerin adı var', async () => {
    const user = userEvent.setup();
    renderApp('/panel/stok/urunler', { ...signedIn, routes: { ...baseRoutes(stockAccess()), 'GET /stock/products': productList() } });
    const list = await screen.findByRole('list', { name: 'Ürün kartları' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(2);
    expect(within(list).getByRole('button', { name: 'Süt: arşivle' })).toBeInTheDocument();
    await user.click(within(list).getByRole('button', { name: 'Un: ayrıntıyı aç' }));
    expect(screen.getByTestId('location')).toHaveTextContent('/panel/stok/urunler/p-un');
  });

  it('stok hareketleri kart listesi olur; işaretli miktar ve bakiye görünür', async () => {
    const list = {
      from: '2026-11-14', to: '2026-12-13', page: 1, pageSize: 100, count: 2,
      items: [movement(), movement({ id: 'm-2', type: 'ADJUSTMENT', typeLabel: 'Elle düzeltme', quantity: -500, balanceAfter: 27500, enteredQuantity: 500, enteredUnit: 'g', reasonCode: 'COUNT_DIFF', reasonLabel: 'Sayım farkı', note: 'Akşam sayımı', value: null })],
      byType: [
        { type: 'PURCHASE', label: 'Stok girişi', count: 1, quantity: 25000 },
        { type: 'ADJUSTMENT', label: 'Elle düzeltme', count: 1, quantity: -500 },
      ],
      types: [
        { type: 'PURCHASE', label: 'Stok girişi', reserved: false },
        { type: 'ADJUSTMENT', label: 'Elle düzeltme', reserved: false },
      ],
    };
    renderApp('/panel/stok/hareketler', { ...signedIn, routes: { ...baseRoutes(stockAccess()), 'GET /stock/movements': list } });
    const cards = await screen.findByRole('list', { name: 'Stok hareketleri' });
    expect(screen.queryByRole('table', { name: 'Stok hareketleri' })).toBeNull();
    expect(within(cards).getByText('-500 g')).toBeInTheDocument();
    expect(within(cards).getByText('27.500 g')).toBeInTheDocument();
    expect(within(cards).getByText('Sayım farkı · Akşam sayımı')).toBeInTheDocument();
  });
});
