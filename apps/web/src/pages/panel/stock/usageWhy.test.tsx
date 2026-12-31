import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { UsageWhy } from '../../../lib/stock2';
import { renderApp } from '../../../test/render';
import { baseRoutes, signedIn, stockAccess } from './fixtures';
import { perItemQty } from './UsageWhyDialog';

const usage = {
  from: '2026-12-01', to: '2026-12-13', period: 'day', threshold: null, periodExport: true, why: true,
  periods: [{ period: '2026-12-01', recipe: 0, waste: 0, count: 0, recipeValue: 10000, wasteValue: 0, countValue: 0, actual: 0, actualValue: 10000, deviation: 0 }],
  items: [{ productId: 'p-sut', productName: 'Süt', productCode: 'S', unit: 'lt', recipe: 10, waste: 0, count: 0, recipeValue: 10000, wasteValue: 0, countValue: 0, actual: 10, actualValue: 10000, deviation: 0, overThreshold: false }],
  total: { recipeValue: 10000, wasteValue: 0, countValue: 0, actualValue: 10000, deviation: 0 },
};
const why: UsageWhy = {
  product: { id: 'p-sut', name: 'Süt', unit: 'lt' }, from: '2026-12-01', to: '2026-12-13', previous: { from: '2026-11-18', to: '2026-11-30' }, seesCost: true,
  before: { recipe: 6, waste: 1, count: 0, actual: 7, value: 7_000 }, after: { recipe: 10, waste: 0.5, count: 0, actual: 10.5, value: 12_600 }, diff: 3.5,
  effects: { sold: 3, perItem: 1, unmatched: 0, waste: -0.5, count: 0 },
  items: [
    { key: 'latte', name: 'Latte', before: { soldQuantity: 30, quantity: 5.4 }, after: { soldQuantity: 50, quantity: 10 }, diff: 4.6, soldEffect: 3.6, perItemEffect: 1 },
    { key: 'mocha', name: 'Mocha', before: { soldQuantity: 4, quantity: 0.6 }, after: { soldQuantity: 0, quantity: 0 }, diff: -0.6, soldEffect: -0.6, perItemEffect: 0 },
  ],
  rest: { count: 0, diff: 0 }, deductSince: null,
};
const open = async (over: Partial<UsageWhy> = {}, extra: object = {}) => {
  const { api } = renderApp('/panel/stok/tuketim?gorunum=kullanim&bas=2026-12-01&bit=2026-12-13', {
    ...signedIn,
    routes: { ...baseRoutes(stockAccess()), 'GET /stock/categories': { items: [] }, 'GET /stock/sale-deduction/settings': { canManage: false, usageDeviationAlert: null }, 'GET /stock/usage': usage, 'GET /stock/products/p-sut/usage-why': { ...why, ...over }, ...extra },
  });
  await userEvent.click(await screen.findByRole('button', { name: 'Süt kullanımı neden değişti?' }));
  return { api, dialog: await screen.findByRole('dialog', { name: 'Süt kullanımı neden değişti?' }) };
};

describe('tüketim neden değişti', () => {
  it('bir adetteki miktarı okunur birimle yazar', () => {
    expect(perItemQty(0.18, 'lt')).toBe('180 ml');
    expect(perItemQty(0.0185, 'kg')).toBe('18,5 g');
    expect(perItemQty(1.5, 'kg')).toBe('1,5 kg');
    expect(perItemQty(0.5, 'adet')).toBe('0,5 adet');
  });

  it('farkı nedenlerine ve ürünlere ayırır, bağlantılar aynı dönemi açar', async () => {
    const { api, dialog } = await open();
    expect(within(dialog).getByText('3,5 lt fazla')).toBeInTheDocument();
    expect(within(dialog).getByText(/Gerçek kullanım 7 lt idi, 10,5 lt oldu\. Tutarı .*70.* idi, .*126.* oldu\./)).toBeInTheDocument();
    const parts = within(within(dialog).getByRole('region', { name: 'Fark nereden geldi' }));
    expect(parts.getByText('+3 lt')).toBeInTheDocument();
    expect(parts.getByText('+3,5 lt')).toBeInTheDocument();
    expect(parts.queryByText('Sayım farkı')).not.toBeInTheDocument();
    expect(parts.getByRole('link', { name: 'Bir adette kullanılan miktar' })).toHaveAttribute('href', '/panel/stok/receteler?malzeme=p-sut');
    expect(parts.getByRole('link', { name: 'Zayi' })).toHaveAttribute('href', '/panel/stok/zayi?ara=S%C3%BCt&bas=2026-12-01&bit=2026-12-13');
    expect(within(dialog).getByText('30 adet idi, 50 adet oldu · bir adette 180 ml yerine 200 ml')).toBeInTheDocument();
    expect(within(dialog).getByText('4 adet idi, bu dönem yok')).toBeInTheDocument();
    const q = api.find('GET', '/stock/products/p-sut/usage-why')[0].query;
    expect([q.get('from'), q.get('to')]).toEqual(['2026-12-01', '2026-12-13']);
  });

  it('düşüm yeni açıldıysa ya da önceki kayıt yoksa bunu söyler; tutar gizliyse yazmaz', async () => {
    const none = { recipe: 0, waste: 0, count: 0, actual: 0, value: null };
    const { dialog } = await open({ before: none, after: { ...why.after, value: null }, seesCost: false, deductSince: '2026-12-01' });
    expect(within(dialog).getByText(/Satıştan düşüm 1 Ara 2026 günü açıldı/)).toBeInTheDocument();
    expect(within(dialog).queryByText(/kullanım kaydı yok/)).not.toBeInTheDocument();
    expect(within(dialog).queryByText(/Tutarı/)).not.toBeInTheDocument();
  });

  it('eski sunucuda düğme çıkmaz', async () => {
    renderApp('/panel/stok/tuketim?gorunum=kullanim', { ...signedIn, routes: { ...baseRoutes(stockAccess()), 'GET /stock/categories': { items: [] }, 'GET /stock/sale-deduction/settings': { canManage: false, usageDeviationAlert: null }, 'GET /stock/usage': { ...usage, why: undefined } } });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Reçetelerde kullanım' })).toBeInTheDocument());
    expect(screen.queryByRole('button', { name: /neden değişti/ })).not.toBeInTheDocument();
  });
});
