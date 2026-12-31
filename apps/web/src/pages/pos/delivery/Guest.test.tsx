import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { PosApi } from '../posApi';
import { AddressBook } from './AddressBook';
import { Reports } from './DeliveryPanel';
import { POS_SESSION_KEY, POS_TERMINAL_KEY } from '../../../lib/posTerminal';
import { fakeApi } from '../../../test/fakeApi';
import { PosScreen } from '../PosScreenPage';
import { Tracking } from './GuestActions';
import { DeliveryScreen, ServiceNotices } from './DeliveryScreen';
import { BranchChoices, GuestMenu, type Menu } from './MobileMenu';
import { SalesKiosk } from './SalesKiosk';
import { MenuSettings } from './Settings';
import type { Panel } from './types';

const item = { id: 'a', name: 'Çay', groups: [], slots: [], price: 1000, discount: 0, soldOut: false };
const menu = {
  ticketToken: 'kod', name: 'Örnek', table: 'M1', open: true,
  style: { orders: true, theme: 'SEA', instagram: 'https://i.invalid', facebook: 'https://f.invalid', website: 'https://w.invalid' },
  items: [{ ...item, tag: 'Yeni' }, { ...item, id: 'b', name: 'Su' }],
} as unknown as Menu;
const click = (label: string) => fireEvent.click(screen.getByText(label));
function guest() {
  const post = vi.fn().mockImplementation(async (path: string) => path === '/quote' ? { total: 1800, discount: 200, amounts: [900, 900] } :
    path === '/order' ? { id: 'sipariş', status: 'PENDING', number: '71' } : { status: 'READY', number: '71' });
  const api = { post, get: vi.fn() };
  return { api, post };
}

it('E·P-10/15,18,22 · tek dokunuşla farklı ürünler, promosyon ve tek istek', async () => {
  const { api, post } = guest();
  render(<GuestMenu menu={menu} api={api} />);
  expect(screen.getByText('Yeni')).toBeVisible();
  expect(screen.getByRole('main')).toHaveClass('sea');
  click('Çay · Sepete ekle'); click('Su · Sepete ekle');
  fireEvent.click(screen.getByLabelText('Su artır'));
  fireEvent.click(screen.getByLabelText('Su azalt'));
  expect(await screen.findByText(/Promosyon/)).toHaveTextContent('2,00');
  expect(screen.getByText(/Sepet toplamı/)).toHaveTextContent('18,00');
  click('Garson onayına gönder');
  expect(await screen.findByText(/garson onayı bekliyor/)).toBeVisible();
  expect(post).toHaveBeenCalledWith('/order', expect.objectContaining({ lines: [{ menuItemId: 'a', quantity: 1 }, { menuItemId: 'b', quantity: 1 }] }));
  expect(screen.queryByText(/Sepet toplamı/)).toBeNull();
});

it('ziyaret hangi menüden geldiğini söyler; menüyü bildirmeyen eski sunucuya alan gitmez', () => {
  for (const [menuId, body] of [['ogle', { menuId: 'ogle' }], [null, { menuId: null }], [undefined, {}]] as const) {
    const { api, post } = guest();
    const view = render(<GuestMenu menu={{ ...menu, menuId }} api={api} />);
    click('Çay · Ayrıntılar');
    const seen = post.mock.calls.filter(c => c[0] === '/visit').map(c => (c as unknown[])[1]);
    expect(seen).toEqual([{ session: expect.any(String), ...body }, { session: expect.any(String), itemId: 'a', ...body }]);
    view.unmount();
  }
});

it('görüş menünün açıldığı hesabı söyler; alanı bilmeyen eski sunucuya gitmez', async () => {
  for (const [feedbackTicket, extra] of [[true, { ticketToken: 'kod' }], [undefined, {}]] as const) {
    const { api, post } = guest();
    const view = render(<GuestMenu menu={{ ...menu, feedbackTicket }} api={api} />);
    click('Geri bildirim ver'); fireEvent.click(screen.getByLabelText('1 yıldız')); click('Görüşümü gönder');
    expect(await screen.findByText(/teşekkür/)).toBeVisible();
    const sent = post.mock.calls.find(c => c[0] === '/feedback') as unknown as [string, Record<string, unknown>];
    expect('ticketToken' in sent[1] ? { ticketToken: sent[1].ticketToken } : {}).toEqual(extra);
    view.unmount();
  }
});

it('E·P-11/10–12,17–20 · bağlantılar, yıldız, ifade, olumsuz yanıt ve metin rapora taşınır', async () => {
  const { api, post } = guest();
  const view = render(<GuestMenu menu={menu} api={api} />);
  for (const [name, href] of [['Instagram', 'https://i.invalid'], ['Facebook', 'https://f.invalid'], ['Web sitesi', 'https://w.invalid']]) {
    expect(screen.getByRole('link', { name })).toHaveAttribute('href', href);
  }
  click('Geri bildirim ver'); fireEvent.click(screen.getByLabelText('4 yıldız')); click('😐 Orta'); click('Hayır');
  fireEvent.change(screen.getByLabelText('Görüşünüz'), { target: { value: 'Daha sıcak olabilir' } });
  click('Görüşümü gönder');
  expect(await screen.findByText(/teşekkür/)).toBeVisible();
  const entry = { stars: 4, mood: 'OK', recommend: false, comment: 'Daha sıcak olabilir' };
  expect(post).toHaveBeenCalledWith('/feedback', expect.objectContaining(entry));
  view.unmount();
  api.get.mockResolvedValue({ timezone: 'UTC', feedback: [{ ...entry, createdAt: '2026-01-01T10:00:00Z' }], products: [], hours: [] });
  render(<Reports api={api} />);
  expect(await screen.findByText(/Tavsiye etmiyor/)).toHaveTextContent('4 / 5');
  expect(screen.getByText('Daha sıcak olabilir')).toBeVisible();
});

it('C·P3-18/05, E·S-14/02–05 · kiosk slayt, sepet, numara ve temiz oturum', async () => {
  const { api, post } = guest();
  api.get.mockResolvedValue({ ...menu, table: null, session: 'bir', style: { orders: true, direct: true, slides: ['/a', '/b'] } });
  render(<SalesKiosk api={api} />);
  await screen.findByText('Siparişe başla');
  expect(screen.getByRole('presentation').getAttribute('src')).toMatch(/\/a$/);
  click('Siparişe başla'); click('Su · Sepete ekle');
  fireEvent.click(await screen.findByText('Siparişi gönder'));
  expect(await screen.findByText('Sipariş no · 71')).toBeVisible();
  expect(post).toHaveBeenCalledWith('/order', expect.objectContaining({ session: 'bir', lines: [{ menuItemId: 'b', quantity: 1 }] }));
  expect(post).not.toHaveBeenCalledWith('/visit', expect.anything());
  click('Yeni sipariş');
  fireEvent.click(await screen.findByText('Siparişe başla'));
  expect(screen.queryByText(/Sipariş no/)).toBeNull();
  expect(screen.queryByText('Temizle')).toBeNull();
});

it('kiosk slaytı ilerler, hareketsiz misafirin sepeti silinir', async () => {
  vi.useFakeTimers();
  try {
    const { api } = guest();
    api.get.mockResolvedValue({ ...menu, style: { orders: true, slides: ['/a', '/b'] } });
    await act(async () => { render(<SalesKiosk api={api} />); });
    await act(() => vi.advanceTimersByTimeAsync(6000));
    expect(screen.getByRole('presentation').getAttribute('src')).toMatch(/\/b$/);
    click('Siparişe başla'); click('Çay · Sepete ekle');
    await act(() => vi.advanceTimersByTimeAsync(90000));
    expect(screen.getByText('Siparişe başla')).toBeVisible();
    expect(screen.queryByText('Temizle')).toBeNull();
  } finally { vi.useRealTimers(); }
});

it('X-08/10, E·P-08/08, E·P-10/08,09,11,15,16,23 ve E·P-11/16 · görsel, tema, aktarım, doğrudan gönderim ve tek kod', async () => {
  const save = vi.fn(), download = vi.fn();
  const p = { items: [item], receivers: [], links: [{ id: 'm', name: 'Masa', url: '#masa' }],
    qr: { products: [], start: '00:00', end: '00:00', theme: 'LIGHT', logo: '', cover: '' } } as unknown as Panel;
  render(<MenuSettings p={p} save={save} download={download} upload={async file => '/' + file.name} />);
  expect(within(screen.getByLabelText('Tema')).getAllByRole('option')).toHaveLength(5);
  fireEvent.change(screen.getByLabelText('Tema'), { target: { value: 'SPICE' } });
  click('Kiosk siparişlerini aç'); click('Masadan doğrudan mutfağa gönder');
  click('Satış kataloğundan içe aktar');
  expect(screen.getByText(/1 ürün eklendi/)).toBeVisible();
  fireEvent.change(screen.getByLabelText('Ürün etiketi'), { target: { value: 'Taze' } });
  for (const label of ['Logo', 'Kapak', 'Slayt']) {
    fireEvent.change(screen.getByLabelText(label + ' yükle'), { target: { files: [new File([''], label)] } });
    await waitFor(() => expect(screen.getByText('Menüyü kaydet')).toBeEnabled());
  }
  click('Menüyü kaydet');
  expect(save).toHaveBeenCalledWith('/menu', expect.objectContaining({ kiosk: true, direct: true, slides: ['/Slayt'], theme: 'SPICE',
    logo: '/Logo', cover: '/Kapak', products: [expect.objectContaining({ tag: 'Taze' })] }));
  click('Masa QR indir');
  expect(download).toHaveBeenCalledWith('m');
});

it('E·P-09/20–22 · altıncı karakterde arar, adrese özel adı ve telefonu açar', async () => {
  const post = vi.fn().mockResolvedValue([{ id: 'k', name: 'Deneme', kind: 'Örnek', phone: '05000000000',
    addresses: [{ id: 'ad', label: 'İş', address: 'Deneme sokak', contact: '905000000001' }] }]);
  render(<AddressBook api={{ post, get: vi.fn() }} />);
  fireEvent.change(screen.getByLabelText('Müşteri ara'), { target: { value: 'Deneme' } });
  fireEvent.click(await screen.findByText('Düzenle'));
  expect(post).toHaveBeenCalledWith('/customers', { query: 'Deneme' });
  expect(screen.getByLabelText('Adres adı')).toHaveValue('İş');
  expect(screen.getByLabelText('İrtibat telefonu')).toHaveValue('905000000001');
});

it('X-13/07–11 ve E·S-03/33–36 · şeritler, yükü görünen kurye ve teslim kısayolları', async () => {
  const o = { number: 1, id: 'p', status: 'READY', channel: 'DELIVERY', courier: 'OWN', lines: [], total: 100, timeline: [], nextActions: ['call'] };
  const b = { orders: [{ ...o, scheduled: true }, { ...o, number: 2, id: 'i', group: 'CANCELLED', status: 'REJECTED' }],
    labels: { DELIVERY: 'Paket' }, branch: { phone: true }, counts: { ALL: 2 }, platforms: [], urgent: [],
    staff: [{ membershipId:'k', name:'Kurye' }], couriers: [{ id: 'v', membershipId:'k', name: 'Kurye', active: 2, daily: 7 }] };
  const post = vi.fn().mockResolvedValue([]);
  const api = { delivery: { get: async (path: string) => path === '/inbox' ? { calls: [], requests: [], tables: [] } : b,
    post, menu: async () => ({ items: [], optionGroups: [] }) } } as unknown as PosApi;
  render(<DeliveryScreen api={api} membershipId="m" courier={false} onFatal={() => false} onLock={vi.fn()} />);
  expect(await screen.findByText('İptal · Reddedildi')).toHaveClass('cancelled');
  click('İleri tarihli');
  expect(screen.getByText('Kurye · 2 aktif · Bugün 7')).toHaveAttribute('aria-pressed', 'true'); click('Kurye çağır · Kurye');
  expect(post).toHaveBeenCalledWith('/orders/p', expect.objectContaining({ shiftId: 'v', action: 'call' }));
  await act(async () => { click('Telefon siparişi'); });
  for (const t of ['Kapı no', 'Zili çalma', 'Çatal-kaşık istemiyor', 'Kapıya as']) click(t);
  expect(screen.getByLabelText('Teslim notu')).toHaveValue('Kapı no · Zili çalma · Çatal-kaşık istemiyor · Kapıya as');
});

it('C·P3-18/05 · kiosk açılınca eski personel oturumu kapanır, yalnız cihazla giriş yapılır', async () => {
  const server = fakeApi({
    'GET /pos/terminal': { terminal: { id: 't' }, staff: [], settings: { role: 'KIOSK' } },
    'GET /pos/qr/kiosk': menu,
    'DELETE /pos/session': { ok: true, ended: true },
  });
  localStorage.setItem(POS_TERMINAL_KEY, 'ipt_deneme');
  sessionStorage.setItem(POS_SESSION_KEY, JSON.stringify({ sessionToken: 'pss_deneme', staff: { membershipId: 'm' } }));
  try {
    render(<PosScreen fetchImpl={server.fetchImpl} idbFactory={null} />);
    expect(await screen.findByText('Siparişe başla')).toBeVisible();
    expect(sessionStorage.getItem(POS_SESSION_KEY)).toBeNull();
    expect(server.find('DELETE', '/pos/session')).toHaveLength(1);
    const headers = server.find('GET', '/pos/qr/kiosk')[0].headers;
    expect(headers.Authorization).toBe('Bearer ipt_deneme');
    expect(headers).not.toHaveProperty('X-Pos-Session');
    expect(headers).not.toHaveProperty('X-Account-Id');
  } finally {
    localStorage.removeItem(POS_TERMINAL_KEY);
    sessionStorage.removeItem(POS_SESSION_KEY);
  }
});

it('E·P-10/22 · garson bütün kalemleri görür ve birlikte onaylar', async () => {
  const lines = [{ quantity: 1, name: 'Su' }, { quantity: 2, name: 'Çay', note: 'Açık' },
    { quantity: 0.5, name: 'Baklava', saleUnit: 'KG' }, { quantity: 1, name: 'Menü', componentText: '2 × Süt' }];
  const post = vi.fn().mockResolvedValue({});
  const delivery = { post, get: async () => ({ calls: [], requests: [{ lines, table: 'M1', number: 8, id: 'r' }] }) };
  render(<ServiceNotices api={{ delivery } as unknown as PosApi} onFatal={() => false} />);
  expect(await screen.findByText('1 × Su')).toBeVisible();
  expect(screen.getByText('2 × Çay Açık')).toBeVisible();
  expect(screen.getByText('0,500 kg × Baklava')).toBeVisible();
  expect(screen.getByText(/2 × Süt/)).toBeVisible();
  await act(async () => { click('Onayla ve gönder'); });
  expect(post).toHaveBeenCalledWith('/qr/r', { approve: true });
});

it('E·S-14/04 · hazır numarası aynı oturuma gelir, yirmi saniyede ekran temizlenir', async () => {
  vi.useFakeTimers();
  try {
    const { api, post } = guest();
    const reset = vi.fn();
    render(<Tracking api={api} session="oturum" receipt={{ id: 'r', status: 'QUEUED', number: '71' }} reset={reset} />);
    expect(screen.getByText('Sırada')).toBeVisible();
    await act(() => vi.advanceTimersByTimeAsync(3000));
    expect(post).toHaveBeenCalledWith('/track', { session: 'oturum', id: 'r' });
    expect(screen.getByText('Hazır')).toBeVisible();
    expect(screen.getByText('Sipariş no · 71')).toBeVisible();
    await act(() => vi.advanceTimersByTimeAsync(17000));
    expect(reset).toHaveBeenCalledTimes(1);
  } finally { vi.useRealTimers(); }
});

it('X-08/12 · sunucunun bahşiş önerisi sepet toplamını değiştirmez, kapalıyken görünmez', async () => {
  const { api, post } = guest();
  post.mockImplementation(async (path: string, body: { lines?: unknown[] }) => path !== '/quote' ? {} :
    body.lines?.length === 1 ? { total: 1000, amounts: [1000], tips: [{ percent: 10, amount: 100 }] }
      : { total: 1800, discount: 200, amounts: [900, 900] });
  render(<GuestMenu menu={menu} api={api} />);
  click('Çay · Sepete ekle');
  fireEvent.click(await screen.findByText('Bahşiş seçenekleri'));
  expect(screen.getByText(/%10/)).toHaveTextContent('1,00');
  expect(screen.getByText(/Sepet toplamı/)).toHaveTextContent('10,00');
  click('Su · Sepete ekle');
  expect(await screen.findByText(/Promosyon/)).toBeVisible();
  expect(screen.queryByText('Bahşiş seçenekleri')).toBeNull();
});

it('tutar biçimindeki bahşiş önerisi ve hazırlama süresi görünür, sepet toplamı değişmez', async () => {
  const { api, post } = guest();
  post.mockImplementation(async (path: string) => path !== '/quote' ? {} :
    { total: 1000, amounts: [1000], tipOptions: { kind: 'AMOUNT', options: [{ value: 2000, amount: 2000 }, { value: 5000, amount: 5000 }], default: 5000 } });
  render(<GuestMenu menu={{ ...menu, items: menu.items.map((i, n) => n ? i : { ...i, prepMinutes: 12 }) }} api={api} />);
  expect(screen.getAllByText('Yaklaşık 12 dakikada hazır')).toHaveLength(1);
  click('Çay · Sepete ekle');
  fireEvent.click(await screen.findByText('Bahşiş seçenekleri'));
  expect(screen.getByText(/20,00/)).not.toHaveTextContent('%');
  expect(screen.getByText(/50,00/)).toHaveTextContent('Önerilen');
  expect(screen.getByText(/Sepet toplamı/)).toHaveTextContent('10,00');
});

it('geniş görsel varsa kartın üstünde tek başına görünür, yoksa kare görsel kalır', () => {
  const items = [{ ...item, imageUrl: '/pos/images/kare.png', wideImageUrl: '/pos/images/genis.png' }, { ...item, id: 'kare', name: 'Kare', imageUrl: '/pos/images/yalniz.png' }];
  const { container } = render(<GuestMenu menu={{ ...menu, items }} api={guest().api} />);
  expect([...container.querySelectorAll('article img')].map(i => [i.className, i.getAttribute('src')])).toEqual([
    ['wide-photo', expect.stringContaining('/pos/images/genis.png')], ['photo', expect.stringContaining('/pos/images/yalniz.png')]]);
});
it('X-23/01 · işletme menüsünde şube seçilir, masa siparişi sunulmaz', () => {
  render(<BranchChoices menu={{ name: 'Örnek işletme', branches: [{ name: 'Deneme şubesi', token: 'kod' }] }} />);
  expect(screen.getByRole('link', { name: 'Deneme şubesi' })).toHaveAttribute('href', '#kod');
  expect(screen.getByText(/masadaki kodu/)).toBeVisible();
  expect(screen.queryByText('Sepete ekle')).toBeNull();
});

it('X-08/15 · fiyatlar gösterilirken şubenin asgari sipariş tutarı görünür', () => {
  render(<GuestMenu menu={{ ...menu, minimum: 10000, style: { ...menu.style, showRequestPrice: true } }}
    api={{ get: vi.fn(), post: vi.fn().mockResolvedValue({}) }} />);
  expect(screen.getByText(/En az sepet tutarı/)).toHaveTextContent('100,00');
});

it('tekrarlı menü bileşeni için iki aynı içeceği tek seçimde fiyatlar ve siparişe taşır', async () => {
  const { api, post } = guest();
  const set = { ...item, name: 'Çift menü', slots: [{ id: 's', name: 'İçecek', minSelect: 2, maxSelect: 2, allowRepeat: true,
    components: [{ menuItemId: 'c', name: 'Çay', isDefault: false, priceDelta: 0, groups: [] }] }] };
  render(<GuestMenu menu={{ ...menu, items: [set] }} api={api} />);
  click('Çift menü · Ayrıntılar');
  fireEvent.click(screen.getByLabelText('Çay'));
  click('Sepete ekle');
  expect(screen.getByRole('alert')).toHaveTextContent('en az 2');
  fireEvent.click(screen.getByLabelText('Çay artır'));
  expect(screen.getByLabelText('Çay artır')).toBeDisabled();
  click('Sepete ekle');
  expect(screen.getByText('2 × Çay')).toBeVisible();
  const body = expect.objectContaining({ lines: [expect.objectContaining({
    components: [{ slotId: 's', menuItemId: 'c', quantity: 2, options: [] }],
  })] });
  await waitFor(() => expect(post).toHaveBeenCalledWith('/quote', body));
  click('Garson onayına gönder');
  await waitFor(() => expect(post).toHaveBeenCalledWith('/order', body));
});

it('kilogramda adedi varsaymaz, virgüllü miktarı aynı değerle fiyatlar ve gönderir', async () => {
  const { api, post } = guest();
  render(<GuestMenu menu={{ ...menu, items: [{ ...item, name: 'Baklava', saleUnit: 'KG' }] }} api={api} />);
  expect(screen.queryByText('Baklava · Sepete ekle')).toBeNull();
  click('Baklava · Miktar gir');
  const field = screen.getByLabelText('Miktar (kg)');
  fireEvent.change(field, { target: { value: '1.500' } });
  expect(screen.getByText('Sepete ekle')).toBeDisabled();
  expect(screen.queryByText('1500 kg')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '1,500 kg' }));
  expect(field).toHaveValue('1,500');
  fireEvent.change(field, { target: { value: '0,1234' } });
  expect(screen.getByText('Sepete ekle')).toBeDisabled();
  fireEvent.change(field, { target: { value: '0,500' } });
  click('Sepete ekle');
  expect(screen.getByText('0,500 kg')).toBeVisible();
  expect(screen.queryByLabelText('Baklava azalt')).toBeNull();
  const body = expect.objectContaining({ lines: [expect.objectContaining({ menuItemId: 'a', quantity: 0.5 })] });
  await waitFor(() => expect(post).toHaveBeenCalledWith('/quote', body));
  click('Garson onayına gönder');
  await waitFor(() => expect(post).toHaveBeenCalledWith('/order', body));
});

it.each([true, false])('QR tekrarlı seçeneklerde grup sınırı, menü bileşeni %s', async child => {
  const { api, post } = guest();
  const groups = [{ id: 'sos', name: 'Sos', kind: 'OPTION' as const, minSelect: 2, maxSelect: 2, prompt: null, allowRepeat: true,
    options: ['Acı', 'Tatlı'].map(name => ({ id: name, name, isDefault: false, active: true, priceDelta: 0 })) }];
  const product = { ...item, name: 'Dürüm', groups: child ? [] : groups, slots: !child ? [] : [{
    id: 's', name: 'Ana', components: [{ menuItemId: 'c', name: 'Tavuk', isDefault: true, priceDelta: 0, groups }],
  }] };
  render(<GuestMenu menu={{ ...menu, items: [product] }} api={api} />);
  click('Dürüm · Ayrıntılar');
  fireEvent.click(screen.getByLabelText('Acı'));
  click('Sepete ekle');
  expect(screen.getByRole('alert')).toHaveTextContent('Sos: en az 2');
  fireEvent.click(screen.getByLabelText('Acı artır'));
  fireEvent.click(screen.getByLabelText('Tatlı'));
  click('Garson onayına gönder');
  expect(screen.getByRole('alert')).toHaveTextContent('Sos: en fazla 2');
  expect(post.mock.calls.some(([path]) => path === '/order' || path === '/quote')).toBe(false);
  fireEvent.click(screen.getByLabelText('Tatlı'));
  click('Sepete ekle');
  const options = [{ optionId: 'Acı', quantity: 2 }];
  await waitFor(() => expect(post).toHaveBeenCalledWith('/quote', expect.objectContaining({
    lines: [expect.objectContaining(child ? { components: [expect.objectContaining({ options })] } : { options })],
  })));
});

it('çağrı alıcısı yoksa QR menüden aynı işletmenin bildirim ayarına yönlendirir', () => {
  const save = vi.fn();
  const p = { items: [], receivers: [], links: [], qr: { calls: false, products: [], start: '00:00', end: '00:00', theme: 'LIGHT', logo: '', cover: '' } } as unknown as Panel;
  const props = { businessId: 'b&1', save, download: vi.fn(), upload: vi.fn() };
  const view = render(<MenuSettings p={p} {...props} />);
  expect(screen.queryByRole('alert')).toBeNull();
  click('Garson çağırma');
  const warning = screen.getByRole('alert');
  expect(warning).toHaveTextContent('Bildirim alan terminaller · Henüz yok');
  const link = within(warning).getByRole('link', { name: /İşletme geneli.*Garson çağrısı bildirimi alır/ });
  expect(link).toHaveAttribute('href', '/panel/satis-ekrani/ayarlar?ayar=waiterCalls&isletme=b%261');
  expect(link).toHaveAttribute('target', '_blank');
  expect(save).not.toHaveBeenCalled();
  click('Garson çağırma');
  expect(screen.queryByRole('alert')).toBeNull();
  click('Garson çağırma');
  view.rerender(<MenuSettings p={{ ...p, fallbackReceivers: ['Ön kasa'] }} {...props} />);
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.getByText(/Ön kasa/)).toBeVisible();
  view.rerender(<MenuSettings p={{ ...p, receivers: ['Mutfak'], fallbackReceivers: ['Ön kasa'] }} {...props} />);
  expect(screen.getByText(/Ön kasa/)).toBeVisible();
  expect(screen.getByText(/Mutfak.*Ön kasa/)).toBeVisible();
  view.rerender(<MenuSettings p={{ ...p, receivers: ['Ana kasa'] }} {...props} />);
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.getByText(/Ana kasa/)).toBeVisible();
  click('Menüyü kaydet');
  expect(save).toHaveBeenCalledWith('/menu', expect.objectContaining({ calls: true }));
});

it.each(['/order', '/call'])('konum beklerken masa değişince eski menüden %s gönderilmez', async path => {
  const { api, post } = guest();
  const locate = vi.fn<(success: PositionCallback) => void>();
  const original = Object.getOwnPropertyDescriptor(navigator, 'geolocation');
  Object.defineProperty(navigator, 'geolocation', { configurable: true, value: { getCurrentPosition: locate } });
  try {
    const gpsMenu = { ...menu, style: { ...menu.style, gps: true, calls: true } };
    const view = render(<GuestMenu key="M1" menu={gpsMenu} api={api} />);
    const submit = () => {
      if (path === '/order') click('Çay · Ayrıntılar');
      click(path === '/order' ? 'Garson onayına gönder' : 'Garson çağır');
    };
    const resolveLocation = (i: number) => act(async () => {
      locate.mock.calls[i][0]({ coords: { latitude: 38, longitude: 27 } } as GeolocationPosition);
    });
    submit();
    expect(locate).toHaveBeenCalledTimes(1);
    view.rerender(<GuestMenu key="M2" menu={{ ...gpsMenu, table: 'M2', ticketToken: 'yeni' }} api={api} />);
    await resolveLocation(0);
    expect(post.mock.calls.filter(([url]) => url === path)).toHaveLength(0);
    submit();
    await resolveLocation(1);
    expect(post.mock.calls.filter(([url]) => url === path)).toEqual([[path, expect.objectContaining({ latitude: 38, longitude: 27 })]]);
  } finally {
    if (original) Object.defineProperty(navigator, 'geolocation', original);
    else Reflect.deleteProperty(navigator, 'geolocation');
  }
});
