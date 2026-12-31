/** Ciro neden değişti. docs/sozlesme/ciro-neden-degisti.md */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';

import type { RevenueWhy } from '../../lib/revenueWhy';
import { ACCOUNT_ID, BRANCH_ID, ownerAccess, reply, signedInRoutes } from '../../test/fakeApi';
import { renderApp } from '../../test/render';

const side = (o: object) => ({ net: 0, gross: 0, returns: 0, receipts: 0, avgBasket: 0, discount: 0, cancelled: 0, days: 1, itemsPerReceipt: 0, ...o });
const dim = (items: object[] = [], rest = { count: 0, diff: 0 }) => ({ items, rest });
const why = (over: object = {}, head: object = {}) => ({
  period: { from: '2026-12-29', to: '2026-12-29' }, previous: { from: '2026-12-28', to: '2026-12-28' }, compare: 'previous', currency: 'TRY', comparable: true,
  result: {
    before: side({ net: 90_000, gross: 90_000, receipts: 5, avgBasket: 18_000, itemsPerReceipt: 1.8 }), after: side({ net: 42_000, gross: 50_000, returns: 8_000, receipts: 2, avgBasket: 25_000, cancelled: 12_000, discount: 1_000, itemsPerReceipt: 2 }),
    diff: -48_000, split: { receipts: -64_500, basket: 24_500, returns: -8_000 },
    branches: dim([{ key: BRANCH_ID, name: 'Kadıköy', before: 80_000, after: 42_000, diff: -38_000 }, { key: 'b2', name: 'İkinci', before: 10_000, after: 0, diff: -10_000 }]),
    channels: dim([{ key: 'DELIVERY', name: null, before: 1, after: 0, diff: -1 }]), hours: dim([{ key: '23', name: null, before: 90_000, after: 42_000, diff: -48_000 }]),
    products: dim([{ key: 'p1', name: 'Tost', before: 48_000, after: 0, diff: -48_000, beforeQty: 4, afterQty: 0 }], { count: 3, diff: 1_000 }),
    hints: { laterSales: 7_500, fewerDays: [{ branchId: 'b2', name: 'İkinci', before: 1, after: 0 }] }, ...over,
  }, ...head,
}) as unknown as RevenueWhy;
const totals = (net: number) => ({ gross: net, returns: 0, net, receipts: 5, avgBasket: 1, discount: 0, cancelledCount: 0, cancelledTotal: 0, returnCount: 0 });
const summary = (change: number | null) => ({
  period: { from: '2026-12-01', to: '2026-12-30', timeZone: 'Europe/Istanbul' }, currency: 'TRY', totals: totals(42_000), compare: { kind: 'previous', from: '2026-11-01', to: '2026-11-30', totals: totals(90_000), change: { net: change, gross: change, receipts: 0, avgBasket: 0 } },
  branches: [], businesses: [], days: [], hours: [], payments: [], products: [], categories: [],
});
const open = (body: unknown, change: number | null = -53) => renderApp('/panel/satislar', { token: 'tok', accountId: ACCOUNT_ID, routes: { ...signedInRoutes(ownerAccess()), 'GET /sales/summary': summary(change), 'GET /sales/why': body as never } });

it('farkı parçalarına ayırır, dikkat edilecekleri yazar, kıyas değişince yeniden sorar', async () => {
  const user = userEvent.setup({ delay: null });
  const { api } = open(why());
  await user.click(await screen.findByRole('button', { name: 'Ciro neden değişti?' }));
  const box = within(await screen.findByRole('dialog', { name: 'Ciro neden değişti?' }));
  expect(await box.findByText('₺480,00 az')).toBeVisible();
  expect(box.getByText('Net ciro ₺900,00 idi, ₺420,00 oldu.')).toBeVisible();
  const split = box.getByRole('region', { name: 'Fark nereden geldi' });
  expect(split).toHaveTextContent('Fiş sayısı5 idi, 2 oldu-₺645,00');
  expect(split).toHaveTextContent('₺180,00 idi, ₺250,00 oldu · fişte 1,8 ürün yerine 2+₺245,00');
  expect(split).toHaveTextContent('Toplam fark-₺480,00');
  const notes = within(box.getByRole('region', { name: 'Bunları da dikkate alın' })).getAllByRole('listitem').map((li) => li.textContent);
  expect(notes).toEqual([
    'Gün henüz bitmedi. Kıyaslanan dönemde bu saatten sonra ₺75,00 satılmıştı.', expect.stringMatching(/^İki dönemde haftanın günleri aynı değil/), 'İkinci: 0 gün satış var, öncekinde 1 gün vardı.',
    'İndirim ₺10,00 arttı.', 'İptal edilen fişler ₺120,00 arttı. İptal ciroya girmez.',
  ]);
  expect(box.getByRole('region', { name: 'Ürünler' })).toHaveTextContent('Tost4 adetten 0 adede-₺480,00Diğer 3+₺10,00');
  expect(box.getByRole('region', { name: 'Saatler' })).toHaveTextContent('23:00–00:00');
  expect(box.queryByRole('region', { name: 'Satış kanalı' })).toBeNull(); // tek kanal bir şey anlatmaz
  await user.click(box.getByRole('combobox', { name: 'Neyle kıyaslansın' }));
  await user.click(await screen.findByRole('option', { name: 'Haftanın aynı günleri' }));
  await waitFor(() => expect(api.find('GET', '/sales/why').map((c) => c.query.get('compare'))).toEqual(['previous', 'week']));
});

it('sunucu hatasını, farklı para birimini ve boş dönemi söyler', async () => {
  const user = userEvent.setup({ delay: null });
  const bodies = [reply(500, { message: 'Olmadı' }), why({}, { comparable: false, result: null }), why({ before: side({}), after: side({}), diff: 0 })];
  open(() => bodies.shift());
  await user.click(await screen.findByRole('button', { name: 'Ciro neden değişti?' }));
  const box = within(await screen.findByRole('dialog'));
  await user.click(await box.findByRole('button', { name: 'Tekrar dene' }));
  expect(await box.findByText(/Para birimleri farklı/)).toBeVisible();
  await user.click(box.getByRole('combobox'));
  await user.click(await screen.findByRole('option', { name: 'Geçen yıl aynı günler' }));
  expect(await box.findByText('İki dönemde de satış yok.')).toBeVisible();
});

it('fark yoksa düğme çıkmaz', async () => {
  open(why(), 0);
  await screen.findByText('Net ciro');
  expect(screen.queryByRole('button', { name: 'Ciro neden değişti?' })).toBeNull();
});
