import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { SessionProvider } from '../../lib/session';
import { fakeApi, reply } from '../../test/fakeApi';
import { OrderSection, type Extras } from './MemberAppExtras';

afterEach(() => vi.unstubAllGlobals());

const branch = (id: string, name: string, over: object = {}) => ({ id, name, address: null, latitude: null, longitude: null, phone: null, note: null, hours: [], state: { known: false, open: true, closesInMin: null, opensAt: null }, directionsUrl: null, pickup: true, ...over });
const menu = { table: 'Eve servis', ticketToken: 'belge', minimum: 5000, name: 'Kafe', style: { orders: true, direct: true, showRequestPrice: true }, items: [{ id: 'a', name: 'Çay', price: 10000, groups: [], slots: [], discount: 0, soldOut: false }], open: true };
const form = { phone: null, zonesActive: true, everywhere: false, neighborhoods: ['Caferağa', 'Osmanağa'], addresses: [] as object[] };
const ADDRESS = '/mobile-app/pickup/b2/delivery';

function open(over: Record<string, unknown> = {}, extras: object = {}) {
  const api = fakeApi({
    'GET /mobile-app/branches': { items: [branch('b1', 'Moda', { delivery: false }), branch('b2', 'Kadıköy', { delivery: true, pickup: false })] },
    [`GET ${ADDRESS}`]: form, [`POST ${ADDRESS}`]: { fee: 2500, minimum: 15000 }, 'GET /mobile-app/pickup/b2': menu,
    'POST /mobile-app/pickup/b2/quote': { subtotal: 10000, discount: 0, service: 0, deliveryFee: 2500, total: 12500, amounts: [10000] },
    'POST /mobile-app/pickup/b2/order': { id: 'o1', status: 'PENDING', number: '7' },
    'POST /mobile-app/pickup/track': { id: 'o1', status: 'ON_WAY', number: '7', delivery: true }, ...over,
  } as never);
  vi.stubGlobal('fetch', api.fetchImpl);
  render(<QueryClientProvider client={new QueryClient()}><SessionProvider fetchImpl={api.fetchImpl}>
    <OrderSection session="uye" appToken="uyg" extras={{ orders: [], ratings: [], rateParts: false, ...extras } as unknown as Extras} fakePay={false} />
  </SessionProvider></QueryClientProvider>);
  return api;
}
async function pick(label: string, option: string) {
  await waitFor(() => expect(screen.getByRole('combobox', { name: label })).not.toHaveAttribute('aria-disabled'));
  fireEvent.mouseDown(screen.getByRole('combobox', { name: label }));
  fireEvent.click(await screen.findByRole('option', { name: option }));
}
const home = async () => { fireEvent.click(await screen.findByRole('button', { name: 'Eve servis' })); };

it('eve servis almayan işletmede (ve eski sunucuda) seçim görünmez, gel-al bugünkü gibidir', async () => {
  open({ 'GET /mobile-app/branches': { items: [branch('b1', 'Moda')] } });
  await pick('Şube', 'Moda');
  expect(screen.getByRole('heading', { name: 'Gel-al siparişi' })).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Eve servis' })).toBeNull();
});

it('adres yazılır, ücret menüden önce söylenir; hesap ve sipariş aynı adresle gider', async () => {
  const api = open();
  await home();
  // Gel-al alan ama eve servis almayan şube bu listede yoktur.
  fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Şube' }));
  expect((await screen.findAllByRole('option')).map((o) => o.textContent)).toEqual(['Kadıköy']);
  fireEvent.click(screen.getByRole('option', { name: 'Kadıköy' }));
  const go = () => screen.getAllByRole('button', { name: 'Menüyü aç' }).at(-1)!;
  fireEvent.change(await screen.findByLabelText(/Açık adres/), { target: { value: ' Moda Cad. 5 ' } });
  fireEvent.change(screen.getByLabelText(/Cep telefonu/), { target: { value: '05321112233' } });
  expect(go()).toBeDisabled();
  await pick('Mahalle', 'Caferağa');
  fireEvent.click(go());
  expect(await screen.findByText(/Caferağa, Moda Cad\. 5 · Teslimat ücreti ₺25,00 · En az sepet ₺150,00/)).toBeVisible();
  const delivery = { address: 'Moda Cad. 5', neighborhood: 'Caferağa', phone: '05321112233', note: '' };
  expect(api.find('POST', ADDRESS)[0]!.body).toEqual({ delivery });
  // Menüde bölgenin en az tutarı yazar.
  expect(await screen.findByText(/En az sepet tutarı · ₺150,00/)).toBeVisible();
  fireEvent.click((await screen.findAllByRole('button', { name: /Çay/ })).at(-1)!);
  const add = screen.queryByRole('button', { name: /Sepete ekle/ });
  if (add) fireEvent.click(add);
  expect(await screen.findByText(/Teslimat ücreti ₺25,00$/)).toBeVisible();
  expect(api.find('POST', '/mobile-app/pickup/b2/quote').at(-1)!.body).toMatchObject({ delivery });
  await waitFor(() => expect(screen.getByRole('button', { name: /^(Siparişi )?gönder/i })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: /^(Siparişi )?gönder/i }));
  await waitFor(() => expect(api.find('POST', '/mobile-app/pickup/b2/order')).toHaveLength(1));
  expect(api.find('POST', '/mobile-app/pickup/b2/order')[0]!.body).toMatchObject({ delivery, payMode: 'CASHIER' });
  expect(await screen.findByText(/Siparişiniz yolda/)).toBeVisible();
  // Adresi değiştirmek isteyen baştan yazmaz.
  fireEvent.click(screen.getByRole('button', { name: 'Adresi değiştir' }));
  expect(await screen.findByLabelText(/Açık adres/)).toHaveValue('Moda Cad. 5');
  expect(screen.getByRole('combobox', { name: 'Mahalle' })).toHaveValue('Caferağa');
  expect(screen.getByLabelText(/Cep telefonu/)).toHaveValue('05321112233');
});

it('bölge dışı adreste menü açılmaz, yazılan adres durur', async () => {
  open({ [`POST ${ADDRESS}`]: reply(400, { message: 'Adres teslimat bölgesinin dışında.' }), [`GET ${ADDRESS}`]: { ...form, zonesActive: false, neighborhoods: [], phone: '05320000000' } });
  await home();
  await pick('Şube', 'Kadıköy');
  fireEvent.change(await screen.findByLabelText(/Açık adres/), { target: { value: 'Uzak sokak' } });
  expect(screen.getByLabelText(/Cep telefonu/)).toHaveValue('05320000000');
  fireEvent.click(screen.getAllByRole('button', { name: 'Menüyü aç' }).at(-1)!);
  expect(await screen.findByText('Adres teslimat bölgesinin dışında.')).toBeVisible();
  expect(screen.getByLabelText(/Açık adres/)).toHaveValue('Uzak sokak');
});

it('kayıtlı adres seçili gelir; telefon ve adres yeniden sorulmaz', async () => {
  const api = open({ [`GET ${ADDRESS}`]: { ...form, addresses: [{ id: 'x1', address: 'Moda Cad. 5', neighborhood: 'Caferağa', note: 'Zil bozuk' }] }, [`POST ${ADDRESS}`]: { fee: 0, minimum: 0 } });
  await home();
  await pick('Şube', 'Kadıköy');
  const list = await screen.findByRole('radiogroup', { name: 'Teslimat adresi' });
  expect(within(list).getByRole('radio', { name: 'Caferağa, Moda Cad. 5' })).toBeChecked();
  expect(screen.queryByLabelText(/Açık adres/)).toBeNull();
  expect(screen.getByLabelText('Kuryeye not')).toHaveValue('Zil bozuk');
  fireEvent.click(screen.getAllByRole('button', { name: 'Menüyü aç' }).at(-1)!);
  expect(await screen.findByText('Caferağa, Moda Cad. 5 · Teslimat ücretsiz')).toBeVisible();
  expect(api.find('POST', ADDRESS)[0]!.body).toEqual({ delivery: { addressId: 'x1', note: 'Zil bozuk' } });
});

it('sipariş listesinde eve servis ve yolda olduğu yazar', async () => {
  open({}, { orders: [{ id: 'o9', branchName: 'Kadıköy', number: '9', ticketStatus: 'OPEN', requestStatus: null, kind: 'PICKUP', delivery: true, pickupStage: 'ON_WAY', total: 12500, payMode: 'CASHIER', cardLinked: true, rated: false, createdAt: '2026-12-31T10:00:00Z' }] });
  expect(await screen.findByText(/Kadıköy · Eve servis · Yolda · Kapıda ödenecek/)).toBeVisible();
});
