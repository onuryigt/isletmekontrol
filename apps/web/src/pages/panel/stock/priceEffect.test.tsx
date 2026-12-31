/** Alış kaydedilmeden önce fiyatın kâra etkisi (docs/sozlesme/alis-fiyati-etkisi.md). */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';

import { BRANCH_ID, BUSINESS_ID, reply, type Route } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';
import { baseRoutes, branchManagerAccess, lookup, signedIn } from './fixtures';
import type { PriceEffectResult } from './PriceEffect';

const ASK = 'Bu fiyatlar kârı nasıl değiştirir?';
const item = (over: Partial<PriceEffectResult['items'][number]> = {}) => ({ recipeId: 'r-1', name: 'Simit', costBefore: 800, costNow: 1200, price: 1100, marginBefore: 20, marginNow: -20, diff: -400, sold: 30, monthly: -12_000, loss: true, ...over });
const effect = (over: Partial<PriceEffectResult> = {}): PriceEffectResult => ({
  soldDays: 30, count: 2, monthly: -12_000, losing: 1, unknown: 1,
  materials: [{ productId: 'p-un', name: 'Un', unit: 'kg', before: 2500, after: 6000, pct: 140, products: 2, older: false, agreed: 5500, cheaper: { supplierName: 'Metro', price: 4500 } }],
  items: [item(), item({ recipeId: 'r-2', name: 'Poğaça', diff: 50, sold: 0, monthly: 0, loss: false })],
  ...over,
});
const entries = { from: '2026-12-01', to: '2026-12-13', page: 1, pageSize: 100, count: 0, items: [], total: { lineCount: 0, entryCount: 0, amount: 0 }, suppliers: [], canCreate: true };

async function fill(answer: Route, price: string, create: Route = { id: 'e-9' }, products: unknown = lookup) {
  const user = userEvent.setup();
  const { api } = renderApp(`/panel/stok/giris?sube=${BRANCH_ID}`, {
    ...signedIn,
    routes: { ...baseRoutes(branchManagerAccess()), 'GET /stock/entries': entries, 'GET /stock/products/lookup': products as never, 'POST /stock/entries': create, 'POST /stock/costs/price-effect': answer },
  });
  await user.click((await screen.findAllByRole('button', { name: 'Stok girişi yap' }))[0]);
  const dialog = within(await screen.findByRole('dialog', { name: 'Stok girişi' }));
  const first = await dialog.findByLabelText('1. ürün');
  await user.click(first);
  await user.paste('stk-0001');
  await user.keyboard('{Enter}');
  await waitFor(() => expect(first).toHaveValue('Un'));
  await user.type(dialog.getByLabelText('1. satır miktar'), '2');
  await user.type(dialog.getByLabelText('1. satır birim fiyat'), price);
  return { user, api, dialog };
}
const asked = (api: Awaited<ReturnType<typeof fill>>['api']) => api.find('POST', '/stock/costs/price-effect');

it('mal kabulde düğmeye basınca etkisini yazar; fiyat değişince yeniden sorar', async () => {
  const { user, api, dialog } = await fill(effect(), '60');
  expect(asked(api)).toHaveLength(0);
  await user.type(dialog.getByRole('combobox', { name: 'Tedarikçi' }), 'Bereket');
  await user.click(dialog.getByRole('button', { name: ASK }));
  const box = within(await dialog.findByRole('region', { name: 'Fiyatın kâra etkisi' }));
  expect(await box.findByRole('status')).toHaveTextContent('2 ürünün kârı değişir. Son 30 günün satışıyla ayda yaklaşık ₺120,00 az kazanırsınız.');
  expect(box.getByText('1 ürün bu fiyatla zararına satılır.')).toBeInTheDocument();
  expect(box.getByText('Un: bu tedarikçinin fiyat listesinde ₺55,00/kg yazıyor.')).toBeInTheDocument();
  expect(box.getByText('Un: Metro listesinde ₺45,00/kg yazıyor.')).toBeInTheDocument();
  expect(box.getByText(/Simit: maliyeti ₺8,00 yerine ₺12,00\. Adette ₺4,00 az kâr, marj %20 yerine %-20\. 30 günde 30 adet satıldı\./)).toBeInTheDocument();
  expect(box.getByText(/Poğaça: .*fazla kâr.* Son 30 günde satılmadı\./)).toBeInTheDocument();
  expect(box.getByText('1 ürünün maliyeti, satış fiyatı ya da KDV oranı eksik, hesaplanamadı.')).toBeInTheDocument();
  expect(asked(api).at(-1)!.body).toMatchObject({ businessId: BUSINESS_ID, supplierName: 'Bereket', lines: [{ productId: 'p-un', unitId: 'u-kg', unitPrice: 6000 }] });
  const n = asked(api).length;
  await user.type(dialog.getByLabelText('1. satır birim fiyat'), '0');
  await waitFor(() => expect(asked(api).length).toBe(n + 1));
  expect(asked(api).at(-1)!.body).toMatchObject({ lines: [{ unitPrice: 60_000 }] });
  expect(api.find('POST', '/stock/entries')).toHaveLength(0);
});

it('ilk kez alınan malzemede "aynı" demez', async () => {
  const { user, dialog } = await fill(effect({ materials: [], items: [], count: 0, monthly: 0, losing: 0, unknown: 0, first: ['Un'] }), '60');
  await user.click(dialog.getByRole('button', { name: ASK }));
  expect(await dialog.findByText('Kıyaslanacak eski alış fiyatı yok; ilk fiyat bu girişle yazılır.')).toBeInTheDocument();
});

it('fiyat son alışla aynıysa ya da maliyet görünmüyorsa düğme çıkmaz', async () => {
  // Son alış gramı 2,5 kuruş: kilosu 25 lira.
  const { user, dialog } = await fill(effect(), '25');
  expect(dialog.queryByRole('button', { name: ASK })).toBeNull();
  await user.type(dialog.getByLabelText('1. satır birim fiyat'), '0');
  expect(dialog.getByRole('button', { name: ASK })).toBeInTheDocument();
});

it('son alış gizliyse düğme çıkmaz', async () => {
  const { dialog } = await fill(effect(), '60', undefined, { ...lookup, items: lookup.items.map((p) => ({ ...p, lastCost: null })) });
  expect(dialog.queryByRole('button', { name: ASK })).toBeNull();
});

it('sunucu fiyatı sorduğunda etki kendiliğinden görünür; yetki yoksa hiç çizilmez ve kaydetmeyi durdurmaz', async () => {
  const create: Route = ({ body }: { body?: unknown }) => ((body as { confirmPriceDeviation?: boolean }).confirmPriceDeviation ? { id: 'e-9' } : reply(409, { code: 'PRICE_DEVIATION', message: 'Fiyat sapıyor.', deviations: [] }));
  let allowed = true;
  const { user, api, dialog } = await fill(() => (allowed ? effect({ monthly: 0, losing: 0, unknown: 0 }) : reply(403, { message: 'Yetkiniz yok.' })), '60', create);
  await user.click(dialog.getByRole('button', { name: 'Girişi kaydet' }));
  let ask = within(await screen.findByRole('dialog', { name: 'Fiyat son alıştan sapıyor' }));
  expect(await ask.findByText('2 ürünün kârı değişir. Bu ürünler son 30 günde satılmadı.')).toBeInTheDocument();
  allowed = false;
  await user.click(ask.getByRole('button', { name: 'Fiyatı düzelt' }));
  await user.click(await dialog.findByRole('button', { name: 'Girişi kaydet' }));
  ask = within(await screen.findByRole('dialog', { name: 'Fiyat son alıştan sapıyor' }));
  await waitFor(() => expect(asked(api)).toHaveLength(2));
  await waitFor(() => expect(ask.queryByRole('region', { name: 'Fiyatın kâra etkisi' })).toBeNull());
  expect(ask.queryByText('Yetkiniz yok.')).toBeNull();
  await user.click(ask.getByRole('button', { name: 'Doğru, kaydet' }));
  await waitFor(() => expect(api.find('POST', '/stock/entries').at(-1)!.body).toMatchObject({ confirmPriceDeviation: true }));
});
