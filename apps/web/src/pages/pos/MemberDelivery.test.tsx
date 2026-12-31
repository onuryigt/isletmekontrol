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
    'POST /mobile-app/pickup/b2/quote': { subtotal: 10000, discount: 0, service: 0, deliveryFee: 2500, total: 12500, amounts: [10000], acceptsSeenTotal: true },
    'POST /mobile-app/pickup/b2/order': { id: 'o1', status: 'PENDING', number: '7', delivery: true },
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
  expect(api.find('POST', '/mobile-app/pickup/b2/order')[0]!.body).toMatchObject({ delivery, payMode: 'CASHIER', seenTotal: 12500 });
  // İzleme başlamadan da garsondan söz edilmez.
  expect(await screen.findByText('Siparişiniz restoranın onayını bekliyor.')).toBeVisible();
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

it('kayıtlı adres seçili gelir; telefon ve adres yeniden yazılmaz', async () => {
  const api = open({ [`GET ${ADDRESS}`]: { ...form, addresses: [{ id: 'x1', address: 'Moda Cad. 5', neighborhood: 'Caferağa', note: 'Zil bozuk', phone: '05301112233' }] }, [`POST ${ADDRESS}`]: { fee: 0, minimum: 0 } });
  await home();
  await pick('Şube', 'Kadıköy');
  const list = await screen.findByRole('radiogroup', { name: 'Teslimat adresi' });
  expect(within(list).getByRole('radio', { name: 'Caferağa, Moda Cad. 5' })).toBeChecked();
  expect(screen.queryByLabelText(/Açık adres/)).toBeNull();
  expect(screen.getByLabelText('Kuryeye not')).toHaveValue('Zil bozuk');
  // İlk siparişte yanlış yazılan numara burada görülür ve düzeltilir.
  expect(screen.getByLabelText(/Cep telefonu/)).toHaveValue('05301112233');
  fireEvent.click(screen.getAllByRole('button', { name: 'Menüyü aç' }).at(-1)!);
  expect(await screen.findByText('Caferağa, Moda Cad. 5 · Teslimat ücretsiz')).toBeVisible();
  expect(api.find('POST', ADDRESS)[0]!.body).toEqual({ delivery: { addressId: 'x1', note: 'Zil bozuk', phone: '05301112233' } });
});

it('sipariş listesinde eve servis ve yolda olduğu yazar', async () => {
  open({}, { orders: [{ id: 'o9', branchName: 'Kadıköy', number: '9', ticketStatus: 'OPEN', requestStatus: null, kind: 'PICKUP', delivery: true, pickupStage: 'ON_WAY', total: 12500, payMode: 'CASHIER', cardLinked: true, rated: false, createdAt: '2026-12-31T10:00:00Z' }] });
  expect(await screen.findByText(/Kadıköy · Eve servis · Yolda · Kapıda ödenecek/)).toBeVisible();
});

const saved = { ...form, currency: 'TRY', addresses: [{ id: 'x1', address: 'Moda Cad. 5', neighborhood: 'Caferağa', note: '', phone: '05301112233' }] };
const go = () => screen.getAllByRole('button', { name: 'Menüyü aç' }).at(-1)!;
async function basket() {
  await home();
  await pick('Şube', 'Kadıköy');
  await screen.findByRole('radiogroup', { name: 'Teslimat adresi' });
  fireEvent.click(go());
  fireEvent.click((await screen.findAllByRole('button', { name: /Çay/ })).at(-1)!);
  const add = screen.queryByRole('button', { name: /Sepete ekle/ });
  if (add) fireEvent.click(add);
  await waitFor(() => expect(screen.getByRole('button', { name: /^(Siparişi )?gönder/i })).toBeEnabled());
}

it('adres değişince sepet durur, hesap yeni adrese göre yeniden gelir; vazgeçilirse menüye dönülür', async () => {
  const api = open({ [`GET ${ADDRESS}`]: saved });
  await basket();
  const quotes = () => api.find('POST', '/mobile-app/pickup/b2/quote');
  const before = quotes().length;
  fireEvent.click(screen.getByRole('button', { name: 'Adresi değiştir' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Vazgeç' }));
  expect(screen.getByRole('button', { name: /^(Siparişi )?gönder/i })).toBeEnabled();
  expect(quotes()).toHaveLength(before);
  fireEvent.click(screen.getByRole('button', { name: 'Adresi değiştir' }));
  fireEvent.click(await screen.findByRole('radio', { name: 'Yeni adres' }));
  fireEvent.change(screen.getByLabelText(/Açık adres/), { target: { value: 'Bahariye 1' } });
  await pick('Mahalle', 'Osmanağa');
  fireEvent.click(go());
  await waitFor(() => expect(quotes().length).toBeGreaterThan(before));
  expect(quotes().at(-1)!.body).toMatchObject({ lines: (quotes()[before - 1]!.body as { lines: object[] }).lines, delivery: { address: 'Bahariye 1', neighborhood: 'Osmanağa' } });
});

it('tutar değiştiyse sipariş gitmez, yeni tutar gelir', async () => {
  let fee = 2500;
  const api = open({ [`GET ${ADDRESS}`]: saved, 'POST /mobile-app/pickup/b2/quote': () => ({ subtotal: 10000, discount: 0, service: 0, deliveryFee: fee, total: 10000 + fee, amounts: [10000], acceptsSeenTotal: true }), 'POST /mobile-app/pickup/b2/order': reply(409, { code: 'APP_TOTAL_CHANGED', total: 13000, message: 'Tutar değişti, siparişiniz gönderilmedi. Yeni tutarı görüp yeniden gönderin.' }) });
  await basket();
  const before = api.find('POST', '/mobile-app/pickup/b2/quote').length;
  fee = 4000;
  fireEvent.click(screen.getByRole('button', { name: /^(Siparişi )?gönder/i }));
  expect(await screen.findByText(/Tutar değişti, siparişiniz gönderilmedi/)).toBeVisible();
  await waitFor(() => expect(api.find('POST', '/mobile-app/pickup/b2/quote').length).toBeGreaterThan(before));
  // Özet satırındaki ücret hesaptakiyle aynıdır.
  expect(await screen.findByText(/Caferağa, Moda Cad\. 5 · Teslimat ücreti ₺40,00/)).toBeVisible();
});

it('sipariş gönderilirken adres ve şube değiştirilemez', async () => {
  open({ [`GET ${ADDRESS}`]: saved, 'POST /mobile-app/pickup/b2/order': () => new Promise(() => undefined) });
  await basket();
  fireEvent.click(screen.getByRole('button', { name: /^(Siparişi )?gönder/i }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Adresi değiştir' })).toBeDisabled());
  expect(screen.getByRole('button', { name: 'Başka şube' })).toBeDisabled();
});

it('listede olmayan mahalle yazılınca teslimat yok denir, yazı silinmez ve nedeni sunucudan gelir', async () => {
  open({ [`POST ${ADDRESS}`]: reply(400, { message: 'Adres teslimat bölgesinin dışında.' }) });
  await home();
  await pick('Şube', 'Kadıköy');
  fireEvent.change(await screen.findByLabelText(/Açık adres/), { target: { value: 'Uzak sokak' } });
  fireEvent.change(screen.getByLabelText(/Cep telefonu/), { target: { value: '05321112233' } });
  const area = screen.getByRole('combobox', { name: /Mahalle/ });
  fireEvent.change(area, { target: { value: 'Uzakköy' } });
  expect(await screen.findByText('Bu mahalleye teslimat yok')).toBeVisible();
  fireEvent.blur(area);
  expect(area).toHaveValue('Uzakköy');
  fireEvent.click(go());
  expect(await screen.findByText('Adres teslimat bölgesinin dışında.')).toBeVisible();
});

it('başka üye girince öncekinin adresi görünmez', async () => {
  const api = fakeApi({ 'GET /mobile-app/branches': { items: [branch('b2', 'Kadıköy', { delivery: true })] }, [`GET ${ADDRESS}`]: saved } as never);
  let held = false;
  const fetchImpl: typeof fetch = (url, init) => (held && String(url).includes('/delivery') ? new Promise(() => undefined) : api.fetchImpl(url, init));
  vi.stubGlobal('fetch', fetchImpl);
  const qc = new QueryClient();
  const page = (session: string) => <QueryClientProvider client={qc}><SessionProvider fetchImpl={fetchImpl}>
    <OrderSection key={session} session={session} appToken="uyg" extras={{ orders: [], ratings: [], rateParts: false } as unknown as Extras} fakePay={false} />
  </SessionProvider></QueryClientProvider>;
  const { rerender } = render(page('ilk'));
  await home();
  await pick('Şube', 'Kadıköy');
  expect(await screen.findByText('Caferağa, Moda Cad. 5')).toBeVisible();
  held = true;
  rerender(page('ikinci'));
  await home();
  await pick('Şube', 'Kadıköy');
  expect(screen.queryByText('Caferağa, Moda Cad. 5')).toBeNull();
});
