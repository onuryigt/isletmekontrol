import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { SessionProvider } from '../../lib/session';
import { fakeApi } from '../../test/fakeApi';
import { GuestMenu, type Menu } from './delivery/MobileMenu';
import { OrderSection, type Extras } from './MemberAppExtras';

afterEach(() => vi.unstubAllGlobals());

const branch = { id: 'b1', name: 'Moda', address: null, latitude: null, longitude: null, phone: null, note: null, hours: [], state: { known: false, open: true, closesInMin: null, opensAt: null }, directionsUrl: null, pickup: true };
const menu = { table: 'M1', ticketToken: 'belge', name: 'Kafe', style: { orders: true, direct: true, showRequestPrice: true }, items: [{ id: 'a', name: 'Çay', price: 10000, groups: [], slots: [], discount: 0, soldOut: false }], open: true };
const appTips = { kind: 'PERCENT', options: [{ value: 5, amount: 500 }, { value: 10, amount: 1000 }], default: 10 };
const quote = (n = 1) => ({ subtotal: 10000 * n, discount: 0, service: 0, total: 10000 * n, amounts: [10000 * n], acceptsSeenTotal: true, appTips: { ...appTips, options: appTips.options.map((o) => ({ ...o, amount: o.amount * n })) } });

function open(over: Record<string, unknown> = {}) {
  const api = fakeApi({
    'GET /mobile-app/branches': { items: [branch] }, 'GET /mobile-app/pickup/b1': menu, 'POST /mobile-app/pickup/b1/quote': quote(),
    'POST /mobile-app/pickup/b1/order': { id: 'o1', status: 'PENDING', number: '7' }, 'POST /mobile-app/pickup/track': { id: 'o1', status: 'PENDING', number: '7' },
    'GET /pos/qr': menu, 'POST /pos/qr/visit': {}, 'POST /pos/qr/quote': quote(), 'POST /pos/qr/order': { id: 'q1', status: 'PENDING', number: '7' }, 'POST /pos/qr/track': { id: 'q1', status: 'PENDING', number: '7' },
    'POST /mobile-app/orders': { cardLinked: true }, ...over,
  } as never);
  vi.stubGlobal('fetch', api.fetchImpl);
  render(<QueryClientProvider client={new QueryClient()}><SessionProvider fetchImpl={api.fetchImpl}>
    <OrderSection session="uye" appToken="uyg" extras={{ orders: [], ratings: [], rateParts: false } as unknown as Extras} fakePay />
  </SessionProvider></QueryClientProvider>);
  return api;
}
const press = (name: string | RegExp, i = 0) => fireEvent.click(screen.getAllByRole('button', { name })[i]!);
async function pickup(pay: string) {
  await waitFor(() => expect(screen.getByRole('combobox', { name: 'Şube' })).not.toHaveAttribute('aria-disabled'));
  fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Şube' }));
  fireEvent.click(await screen.findByRole('option', { name: 'Moda' }));
  press(pay, screen.getAllByRole('button', { name: pay }).length - 1);
  press('Menüyü aç', 1);
  fireEvent.click(await screen.findByRole('button', { name: 'Çay · Sepete ekle' }));
}
const tipBox = () => screen.findByRole('group', { name: 'Bahşiş eklemek ister misiniz?' });

it('gel-al: seçilen bahşiş karttan çekilecek tutara eklenir ve siparişle gider; hiçbiri seçili gelmez', async () => {
  const api = open();
  await pickup('Uygulamadan öde');
  const box = within(await tipBox());
  expect(box.getByRole('button', { name: 'Bahşiş yok' })).toHaveAttribute('aria-pressed', 'true');
  expect(box.getByRole('button', { name: /%10/ })).toHaveTextContent('Önerilen');
  expect(screen.getByText(/Karttan çekilecek/)).toHaveTextContent('100,00');
  fireEvent.click(box.getByRole('button', { name: /%10/ }));
  expect(screen.getByText(/Karttan çekilecek/)).toHaveTextContent('110,00');
  expect(screen.getByText(/Sepet toplamı/)).toHaveTextContent('100,00');
  press('Siparişi gönder');
  await waitFor(() => expect(api.find('POST', '/mobile-app/pickup/b1/order')).toHaveLength(1));
  expect(api.find('POST', '/mobile-app/pickup/b1/order')[0]!.body).toMatchObject({ payMode: 'APP', tip: 1000, seenTotal: 10000 });
});

it('yüzde sepetle birlikte değişir; "Bahşiş yok" seçilince istekte bahşiş yoktur', async () => {
  let n = 1;
  const api = open({ 'POST /mobile-app/pickup/b1/quote': () => quote(n) });
  await pickup('Uygulamadan öde');
  fireEvent.click(within(await tipBox()).getByRole('button', { name: /%5/ }));
  n = 2;
  press('Çay artır');
  await waitFor(() => expect(screen.getByText(/Karttan çekilecek/)).toHaveTextContent('210,00'));
  fireEvent.click(within(await tipBox()).getByRole('button', { name: 'Bahşiş yok' }));
  press('Siparişi gönder');
  await waitFor(() => expect(api.find('POST', '/mobile-app/pickup/b1/order')).toHaveLength(1));
  expect(api.find('POST', '/mobile-app/pickup/b1/order')[0]!.body).not.toHaveProperty('tip');
});

it('teslimde ödeyen üyeye ve uygulama dışındaki misafire karttan bahşiş sorulmaz', async () => {
  open();
  await pickup('Teslimde öde');
  expect(await screen.findByText(/Sepet toplamı/)).toBeVisible();
  expect(screen.queryByRole('group', { name: 'Bahşiş eklemek ister misiniz?' })).toBeNull();
  document.body.innerHTML = '';
  render(<GuestMenu menu={menu as unknown as Menu} api={{ get: vi.fn(), post: vi.fn(async (p: string) => (p === '/quote' ? quote() : {})) as never }} />);
  fireEvent.click(screen.getByRole('button', { name: 'Çay · Sepete ekle' }));
  expect(await screen.findByText(/Sepet toplamı/)).toBeVisible();
  expect(screen.queryByRole('group', { name: 'Bahşiş eklemek ister misiniz?' })).toBeNull();
});

it('masada bahşiş misafir siparişine değil, üyenin ödemesine yazılır', async () => {
  const api = open();
  fireEvent.change(screen.getByLabelText('Masa bağlantısı'), { target: { value: 'masa1' } });
  press('Uygulamadan öde');
  press('Menüyü aç');
  fireEvent.click(await screen.findByRole('button', { name: 'Çay · Sepete ekle' }));
  fireEvent.click(within(await tipBox()).getByRole('button', { name: /%5/ }));
  // Masanın kalanı sepetten farklı olabilir: çekilecek toplam yazılmaz.
  expect(screen.queryByText(/Karttan çekilecek/)).toBeNull();
  expect(screen.getByText('Bahşiş, hesabınızla birlikte karttan çekilir.')).toBeVisible();
  press('Siparişi gönder');
  await waitFor(() => expect(api.find('POST', '/mobile-app/orders')).toHaveLength(1));
  expect(api.find('POST', '/pos/qr/order')[0]!.body).not.toHaveProperty('tip');
  expect(api.find('POST', '/mobile-app/orders')[0]!.body).toMatchObject({ payMode: 'APP', tip: 500 });
});

it('siparişi garson onaylayan masada uygulamadan ödeme ve bahşiş sorulmaz, hesap kasada ödenir', async () => {
  const api = open({ 'GET /pos/qr': { ...menu, style: { ...menu.style, direct: false } } });
  fireEvent.change(screen.getByLabelText('Masa bağlantısı'), { target: { value: 'masa1' } });
  press('Uygulamadan öde');
  press('Menüyü aç');
  expect(await screen.findByText('Bu masada siparişi garson onaylar. Hesabı kasada ödersiniz.')).toBeVisible();
  fireEvent.click(await screen.findByRole('button', { name: 'Çay · Sepete ekle' }));
  expect(await screen.findByText(/Sepet toplamı/)).toBeVisible();
  expect(screen.queryByRole('group', { name: 'Bahşiş eklemek ister misiniz?' })).toBeNull();
  press('Garson onayına gönder');
  await waitFor(() => expect(api.find('POST', '/mobile-app/orders')).toHaveLength(1));
  expect(api.find('POST', '/mobile-app/orders')[0]!.body).toMatchObject({ payMode: 'CASHIER' });
});
