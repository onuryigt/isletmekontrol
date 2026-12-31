/** Zamdan etkilenen ürünler. docs/sozlesme/zamdan-etkilenenler.md */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';

import type { AttentionItem } from '../../../api/types';
import { attentionText } from '../../../lib/attention';
import { reply } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';
import { baseRoutes, signedIn, stockAccess, warehouses } from './fixtures';

const row = (over: object = {}) => ({
  recipeId: 'r1', name: 'Köfte', category: 'Izgara', itemId: 'i1', branchPrices: 0, costBefore: 4200, costNow: 6200, priceBefore: 11_000, priceNow: 11_000, marginBefore: 58, marginNow: 38, drop: 2000, sold: 20, loss: 40_000,
  causes: [{ productId: 'p-et', name: 'Kıyma', unit: 'kg', before: 20_000, after: 30_000, effect: 2000 }], suggestedPrice: 13_200, marginPrice: 16_300, ...over,
});
const list = (over: object = {}) => ({
  from: '2026-11-13', soldDays: 30, loss: 40_000, covered: 1, unknown: 0, canDraft: true, materials: [{ productId: 'p-et', name: 'Kıyma', unit: 'kg', before: 20_000, after: 30_000, pct: 50, products: 3 }],
  items: [row(), row({ recipeId: 'r2', name: 'Börek', itemId: 'i2', loss: 0, sold: 0, suggestedPrice: 6000, priceNow: 5500 }), row({ recipeId: 'r3', name: 'Dürüm', itemId: null })], ...over,
});
const open = (body: unknown, routes: object = {}, url = '/panel/stok/maliyet?gorunum=zam') => renderApp(url, { ...signedIn, routes: { ...baseRoutes(stockAccess()), 'GET /stock/costs/price-rises': body as never, ...routes } });

it('kaybı, nedeni ve önerilen fiyatı yazar; seçilenleri taslağa yazıp taslağı açar', async () => {
  const user = userEvent.setup({ delay: null });
  let fail = true;
  const { api } = open(list(), {
    'POST /pos/price-versions': { id: 'v1', created: true },
    'PUT /pos/price-versions/v1/items': () => (fail ? reply(400, { message: 'Yayın sürüyor' }) : { removed: false }),
  });
  expect(await screen.findByRole('heading', { name: '3 ürünün kârı düştü' })).toBeVisible();
  expect(screen.getByText(/ayda yaklaşık ₺400,00 az kazanırsınız/)).toBeVisible();
  const items = within(screen.getByRole('list', { name: 'Kârı düşen ürünler' })).getAllByRole('listitem');
  expect(items[0]).toHaveTextContent('Kıyma: ₺200,00/kg idi, ₺300,00/kg oldu');
  expect(items[0]).toHaveTextContent('Adette ₺20,00 az kâr, marj %58 idi, %38 oldu');
  expect(items[0]).toHaveTextContent('Kaybı kapatan fiyat ₺132,00');
  expect(items[0]).toHaveTextContent('Eski marj için ₺163,00');
  expect(items[1]).toHaveTextContent('Son 30 günde satılmadı');
  expect(within(items[2]).getByRole('checkbox')).toBeDisabled(); // kasa menüsünde yok
  await user.click(within(items[1]).getByRole('checkbox', { name: 'Börek: taslağa ekle' }));
  await user.click(screen.getByRole('button', { name: '1 fiyatı taslağa yaz' }));
  expect(await screen.findByText('Yayın sürüyor')).toBeVisible();
  fail = false;
  await user.click(screen.getByRole('button', { name: '1 fiyatı taslağa yaz' }));
  await waitFor(() => expect(screen.queryByRole('heading', { name: '3 ürünün kârı düştü' })).toBeNull());
  expect(api.find('PUT', '/pos/price-versions/v1/items').map((c) => c.body)).toEqual([{ itemId: 'i1', price: 13_200 }, { itemId: 'i1', price: 13_200 }]);
});

it('taslakta başka fiyat yazıyorsa seçili gelmez, yazan fiyatı söyler; ucuz birimde dört hane gösterir', async () => {
  const user = userEvent.setup({ delay: null });
  open(list({ items: [row({ draftPrice: 13_500, causes: [{ productId: 'p-sut', name: 'Süt', unit: 'ml', before: 2.9, after: 3.2, effect: 60 }] })] }));
  const box = await screen.findByRole('checkbox', { name: 'Köfte: taslağa ekle' });
  expect(box).not.toBeChecked();
  expect(screen.getByText('Taslakta ₺135,00 yazıyor. Seçerseniz üzerine yazılır.')).toBeVisible();
  expect(screen.getByText('Süt: ₺0,029/ml idi, ₺0,032/ml oldu')).toBeVisible();
  expect(screen.getByRole('button', { name: '0 fiyatı taslağa yaz' })).toBeDisabled();
  await user.click(box);
  expect(box).toBeChecked();
  expect(screen.getByRole('button', { name: '1 fiyatı taslağa yaz' })).toBeEnabled();
});

it('ana sayfadaki uyarı hangi işletmeninse onu açar', async () => {
  const other = { id: 'b-2', name: 'Moda', businessId: 'biz-2', businessName: 'İkinci', canManage: true };
  const { api } = open(list(), { 'GET /stock/warehouses': { ...warehouses, branches: [...warehouses.branches, other] } }, '/panel/stok/maliyet?gorunum=zam&isletme=biz-2');
  await screen.findByRole('heading', { name: '3 ürünün kârı düştü' });
  expect(api.find('GET', '/stock/costs/price-rises').at(-1)!.query.get('businessId')).toBe('biz-2');
});

it('dönem ve yuvarlama sorguya gider; izni olmayan yalnız görür', async () => {
  const user = userEvent.setup({ delay: null });
  const { api } = open(list({ canDraft: false }));
  await screen.findByText('Fiyatı, menüyü yönetme izni olan kişi değiştirir.');
  expect(screen.queryByRole('checkbox')).toBeNull();
  await user.click(screen.getByRole('combobox', { name: 'Karşılaştırma' }));
  await user.click(await screen.findByRole('option', { name: '90 gün önceye göre' }));
  await waitFor(() => expect(Object.fromEntries(api.find('GET', '/stock/costs/price-rises').at(-1)!.query)).toMatchObject({ days: '90', roundTo: '100' }));
});

it('kâr düşmediyse nedenini söyler; sekmeyle bütün ürünlere dönülür', async () => {
  const user = userEvent.setup({ delay: null });
  open(list({ items: [], loss: 0, covered: 2 }), { 'GET /stock/costs': { items: [], total: { count: 0, averageMargin: null, lowMargin: 0, incomplete: 0 }, canManage: false } });
  expect(await screen.findByText('Zam gelen ürünlerin fiyatı güncel')).toBeVisible();
  await user.click(screen.getByRole('tab', { name: 'Bütün ürünler' }));
  expect(await screen.findByText('Maliyeti hesaplanacak reçete yok')).toBeVisible();
});

it('ana sayfa satırı malzemeyi, ürün sayısını ve kaybı yazar', () => {
  const item = { kind: 'COST_RISE', data: { count: 4, loss: 340_000, material: 'Kıyma' } } as unknown as AttentionItem;
  expect(attentionText(item)).toEqual({ text: 'Kıyma zamlandı: 4 ürünün kârı düştü, ayda yaklaşık ₺3.400,00', action: 'Önerilen fiyatlara bak' });
});
