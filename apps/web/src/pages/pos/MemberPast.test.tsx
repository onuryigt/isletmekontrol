import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { SessionProvider } from '../../lib/session';
import { fakeApi, reply } from '../../test/fakeApi';
import { OrderSection, type Extras } from './MemberAppExtras';

afterEach(() => vi.unstubAllGlobals());

const branch = { id: 'b1', name: 'Moda', address: null, latitude: null, longitude: null, phone: null, note: null, hours: [], state: { known: false, open: true, closesInMin: null, opensAt: null }, directionsUrl: null, pickup: true };
const item = (id: string, name: string, extra: object = {}) => ({ id, name, price: 10000, groups: [], slots: [], discount: 0, soldOut: false, ...extra });
const milk = { id: 'g1', name: 'Süt', kind: 'OPTION', minSelect: 0, maxSelect: 1, options: [{ id: 'yulaf', name: 'Yulaf sütü', active: true, priceDelta: 0, isDefault: false }] };
const menu = { table: 'Gel-al', ticketToken: 'belge', name: 'Kafe', style: { orders: true, direct: true, showRequestPrice: true }, items: [item('latte', 'Latte', { groups: [milk] }), item('kek', 'Kek', { soldOut: true })], open: true };
const past = { items: [
  { at: '2026-12-30T09:00:00Z', times: 3, lines: [{ menuItemId: 'latte', quantity: 2, options: [{ optionId: 'yulaf' }], note: 'Az köpük' }, { menuItemId: 'kek', quantity: 1 }] },
  { at: '2026-12-29T09:00:00Z', times: 1, lines: [{ menuItemId: 'kek', quantity: 1 }] },
  { at: '2026-12-28T09:00:00Z', times: 1, lines: [{ menuItemId: 'latte', quantity: 1, options: [{ optionId: 'badem' }] }] },
] };

async function open(over: Record<string, unknown> = {}, shown: object = menu) {
  const api = fakeApi({
    'GET /mobile-app/branches': { items: [branch] }, 'GET /mobile-app/pickup/b1': shown, 'GET /mobile-app/orders/again': past,
    'POST /mobile-app/pickup/b1/quote': { subtotal: 20000, discount: 0, service: 0, total: 20000, amounts: [20000], acceptsSeenTotal: true },
    'POST /mobile-app/pickup/b1/order': { id: 'o1', status: 'PENDING', number: '7' }, 'POST /mobile-app/pickup/track': { id: 'o1', status: 'PENDING', number: '7' }, ...over,
  } as never);
  vi.stubGlobal('fetch', api.fetchImpl);
  render(<QueryClientProvider client={new QueryClient()}><SessionProvider fetchImpl={api.fetchImpl}>
    <OrderSection session="uye" appToken="uyg" extras={{ orders: [], ratings: [], rateParts: false } as unknown as Extras} fakePay={false} />
  </SessionProvider></QueryClientProvider>);
  await waitFor(() => expect(screen.getByRole('combobox', { name: 'Şube' })).not.toHaveAttribute('aria-disabled'));
  fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Şube' }));
  fireEvent.click(await screen.findByRole('option', { name: 'Moda' }));
  fireEvent.click(screen.getAllByRole('button', { name: 'Menüyü aç' })[1]!);
  await screen.findByRole('searchbox');
  return api;
}
const box = () => screen.queryByRole('region', { name: 'Geçen siparişleriniz' });

it('eski sepet seçimi ve notuyla tek dokunuşta sepete girer; verilemeyen ürün söylenir, göndermeden sipariş olmaz', async () => {
  const api = await open();
  const list = within(await screen.findByRole('region', { name: 'Geçen siparişleriniz' }));
  // Bugün hiçbir ürünü ya da seçimi kalmamış sepetler çıkmaz.
  expect(list.getAllByRole('button')).toHaveLength(1);
  expect(list.getByText(/2 × Latte · Yulaf sütü · Az köpük/)).toHaveTextContent('3 kez');
  fireEvent.click(list.getByRole('button'));
  expect(screen.getByRole('status')).toHaveTextContent('Şu an verilemeyen ürünler eklenmedi: Kek');
  expect(box()).toBeNull();
  expect(api.find('POST', '/mobile-app/pickup/b1/order')).toHaveLength(0);
  await waitFor(() => expect(api.find('POST', '/mobile-app/pickup/b1/quote')).toHaveLength(1));
  fireEvent.click(await screen.findByRole('button', { name: 'Siparişi gönder' }));
  await waitFor(() => expect(api.find('POST', '/mobile-app/pickup/b1/order')[0]?.body).toMatchObject({ lines: [{ menuItemId: 'latte', quantity: 2, options: [{ optionId: 'yulaf' }], note: 'Az köpük' }] }));
});

it('mutfak kapalıyken ve eski sunucuda bölüm çıkmaz, menü açılır', async () => {
  const api = await open({}, { ...menu, open: false });
  await waitFor(() => expect(api.find('GET', '/mobile-app/orders/again')).toHaveLength(1));
  expect(box()).toBeNull();
});
it('ucu bilmeyen sunucuda menü önerisiz açılır', async () => {
  const api = await open({ 'GET /mobile-app/orders/again': () => reply(404, { statusCode: 404, message: 'Cannot GET' }) });
  await waitFor(() => expect(api.find('GET', '/mobile-app/orders/again')).toHaveLength(1));
  expect(box()).toBeNull();
  expect(screen.queryByRole('alert')).toBeNull();
});
it('çift dokunuş sepeti boşaltmaz ve göndermez; kısa süre sonra düğmeler çalışır', async () => {
  await open();
  const list = within(await screen.findByRole('region', { name: 'Geçen siparişleriniz' }));
  const clock = vi.spyOn(performance, 'now');
  try {
    clock.mockReturnValue(10_000);
    fireEvent.click(list.getByRole('button'), { detail: 1 });
    clock.mockReturnValue(10_250);
    fireEvent.click(screen.getByRole('button', { name: 'Temizle' }), { detail: 2 });
    expect(screen.getByRole('heading', { name: /2 ürün/ })).toBeVisible();
    clock.mockReturnValue(11_000);
    fireEvent.click(screen.getByRole('button', { name: 'Temizle' }), { detail: 1 });
    expect(screen.queryByRole('heading', { name: /2 ürün/ })).toBeNull();
  } finally { clock.mockRestore(); }
});
it('satıştan kalkan ürün sunucunun verdiği adla yazılır ve eklenmediği söylenir; ad yoksa genel uyarı çıkar', async () => {
  const lines = [{ menuItemId: 'latte', quantity: 1 }, { menuItemId: 'tost', quantity: 1 }];
  await open({ 'GET /mobile-app/orders/again': { items: [{ at: '2026-12-30T09:00:00Z', times: 1, names: { tost: 'Tost' }, lines }] } });
  fireEvent.click(await screen.findByRole('button', { name: 'Sepete ekle: 1 × Latte, 1 × Tost' }));
  expect(screen.getByText('Şu an verilemeyen ürünler eklenmedi: Tost')).toBeVisible();
});
it('adı bilinmeyen ürün de habersiz düşmez', async () => {
  await open({ 'GET /mobile-app/orders/again': { items: [{ at: '2026-12-30T09:00:00Z', times: 1, lines: [{ menuItemId: 'latte', quantity: 1 }, { menuItemId: 'tost', quantity: 1 }] }] } });
  fireEvent.click(await screen.findByRole('button', { name: /Latte, 1 × Artık satılmayan ürün/ }));
  expect(screen.getByText('Bazı ürünler şu an verilemiyor, sepete eklenmedi.')).toBeVisible();
});
