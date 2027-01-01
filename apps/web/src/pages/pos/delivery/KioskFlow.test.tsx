/** Öneri, kiosk ayarları ve satış sayacının misafir ekranı (docs/sozlesme/oneri-ve-kiosk.md, satis-sayaci.md). */
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { fmtMoney } from '../../../lib/format';
import { ApiError } from '../../../api/client';
import { GuestMenu, type Menu } from './MobileMenu';
import { SalesKiosk } from './SalesKiosk';

const item = (id: string, name: string, over = {}) => ({ id, name, groups: [], slots: [], price: 1000, discount: 0, soldOut: false, categoryPath: ['İçecekler'], ...over });
const secim = [{ id: 'g', name: 'Boy', minSelect: 1, maxSelect: 1, options: [{ id: 'o', name: 'Büyük', active: true, priceDelta: 0, isDefault: false }] }];
const menuOf = (over = {}) => ({
  ticketToken: 'kod', name: 'Örnek', table: 'M1', open: true, style: { orders: true },
  items: [item('burger', 'Burger', { categoryPath: ['Yemekler'], suggestions: ['kola', 'patates'] }), item('kola', 'Kola'), item('patates', 'Patates', { categoryPath: ['Yemekler', 'Yan'], groups: secim })], ...over,
}) as unknown as Menu;
const kioskOf = (kioskSettings: object, over = {}) => menuOf({ table: undefined, session: 'bir', style: { orders: true, direct: true }, kioskSettings, ...over });

function guest(quote: object | (() => object) = {}, order?: () => unknown) {
  const post = vi.fn(async (path: string, _body?: unknown): Promise<unknown> => {
    if (path === '/quote') return { total: 1800, discount: 0, amounts: [900, 900, 900], ...(typeof quote === 'function' ? quote() : quote) };
    if (path === '/order') return order ? order() : { id: 'sipariş', status: 'APPROVED', number: '71' };
    return { status: 'READY', number: '71' };
  });
  return { api: { post, get: vi.fn() } as never, post, bodies: (path: string) => post.mock.calls.filter((c) => c[0] === path).map((c) => c[1] as Record<string, unknown>) };
}
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const offers = () => screen.queryByRole('region', { name: 'Yanına ister misiniz?' });
const showing = (name: string) => !!screen.queryByRole('heading', { name, level: 3 });
afterEach(() => vi.useRealTimers());

it('sepete eklenen ürünün önerisi çıkar; seçimsiz ürün tek dokunuşla eklenir', async () => {
  const { api, bodies } = guest(() => ({ suggestions: ['kola'] }));
  render(<GuestMenu menu={menuOf()} api={api} />);
  expect(offers()).toBeNull();
  click('Burger · Sepete ekle');
  // Hesap gelmeden menüdeki liste gösterilir.
  expect(within(offers()!).getAllByRole('button').map((b) => b.textContent)).toEqual([expect.stringContaining('Kola'), expect.stringContaining('Patates')]);
  await waitFor(() => expect(within(offers()!).getAllByRole('button')).toHaveLength(1));
  fireEvent.click(within(offers()!).getByRole('button', { name: /Kola/ }));
  await waitFor(() => expect(bodies('/quote').at(-1)).toMatchObject({ lines: [{ menuItemId: 'burger', quantity: 1 }, { menuItemId: 'kola', quantity: 1 }] }));
});

it('siparişle gösterilen ve alınan öneri gider; hesap gelmeden görünen liste ve eski sunucu sayılmaz', async () => {
  for (const offerStats of [true, undefined]) {
    const { api, bodies } = guest(() => ({ suggestions: ['kola'] }));
    const view = render(<GuestMenu menu={{ ...kioskOf({}), offerStats }} api={api} reset={vi.fn()} />);
    click('Burger · Sepete ekle');
    await waitFor(() => expect(within(offers()!).getAllByRole('button')).toHaveLength(1));
    fireEvent.click(within(offers()!).getByRole('button', { name: /Kola/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Siparişi gönder' }));
    await waitFor(() => expect(bodies('/order')).toHaveLength(1));
    if (offerStats) expect(bodies('/order')[0].offers).toEqual({ shown: ['kola'], taken: ['kola'] });
    else expect(bodies('/order')[0]).not.toHaveProperty('offers');
    view.unmount();
  }
});

it('zorunlu seçimi olan öneri sepete girmez, ürün penceresi açılır', async () => {
  const { api } = guest({ suggestions: ['patates'] });
  render(<GuestMenu menu={menuOf()} api={api} />);
  fireEvent.change(screen.getByLabelText('Menüde ara'), { target: { value: 'burger' } });
  click('Burger · Sepete ekle');
  fireEvent.click(within(offers()!).getByRole('button', { name: /Patates/ }));
  expect(screen.getByRole('group', { name: /Boy/ })).toBeVisible();
  expect(screen.getByText('Sepet · 1 ürün')).toBeVisible();
});

it('sunucu öneri vermezse ya da hesap alt sınırda kalırsa: önce hiç, sonra menüdeki liste', async () => {
  const first = guest();
  const view = render(<GuestMenu menu={menuOf()} api={first.api} />);
  click('Burger · Sepete ekle');
  await waitFor(() => expect(offers()).toBeNull());
  view.unmount();
  const second = guest(() => { throw new ApiError(400, 'En az sepet tutarı 50 TL.', 'QR_MINIMUM'); });
  render(<GuestMenu menu={menuOf()} api={second.api} />);
  click('Burger · Sepete ekle');
  expect(await screen.findByText(/En az sepet tutarı 50 TL/)).toBeVisible();
  expect(within(offers()!).getAllByRole('button')).toHaveLength(2);
});

it('sepet doluyken yer değiştirildiğinde yeni tutar gelmeden sipariş verilemez', async () => {
  const { api, bodies } = guest();
  render(<GuestMenu menu={kioskOf({ askPlace: true })} api={api} reset={vi.fn()} />);
  click('Burada yiyeceğim');
  click('Kola · Sepete ekle');
  await screen.findByRole('button', { name: 'Siparişi gönder' });
  click('Burada yenecek · Değiştir');
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 300)); });
  click('Paket alacağım');
  expect(screen.getByRole('button', { name: 'Hesaplanıyor…' })).toBeDisabled();
  expect(bodies('/order')).toHaveLength(0);
  await screen.findByRole('button', { name: 'Siparişi gönder' });
  expect(bodies('/quote').map(body => body.place)).toEqual(['HERE', 'TAKEAWAY']);
});

it('gönderirken yer sorusu kapanırsa eski fiyatla tekrar gönderilemez', async () => {
  const { api, bodies } = guest({}, () => { throw new ApiError(400, 'Yer seçimi kapalı.', 'POS_KIOSK_PLACE_OFF'); });
  render(<GuestMenu menu={kioskOf({ askPlace: true })} api={api} reset={vi.fn()} />);
  click('Paket alacağım');
  click('Kola · Sepete ekle');
  fireEvent.click(await screen.findByRole('button', { name: 'Siparişi gönder' }));
  await screen.findByText('Yer seçimi kapalı.');
  expect(screen.getByRole('button', { name: 'Hesaplanıyor…' })).toBeDisabled();
  await screen.findByRole('button', { name: 'Siparişi gönder' });
  expect(bodies('/quote').at(-1)).not.toHaveProperty('place');
  expect(bodies('/order')).toHaveLength(1);
});

it('burada mı paket mi menüden önce sorulur, hesaba ve siparişe yazılır, değiştirilebilir', async () => {
  const { api, bodies } = guest();
  render(<GuestMenu menu={kioskOf({ askPlace: true })} api={api} reset={vi.fn()} />);
  expect(screen.queryByLabelText('Menüde ara')).toBeNull();
  click('Burada yiyeceğim');
  click('Burada yenecek · Değiştir');
  click('Paket alacağım');
  click('Kola · Sepete ekle');
  const send = await screen.findByRole('button', { name: 'Siparişi gönder' });
  expect(bodies('/quote').at(-1)).toMatchObject({ place: 'TAKEAWAY' });
  fireEvent.click(send);
  await screen.findByText('Sipariş no · 71');
  expect(bodies('/order')[0]).toMatchObject({ place: 'TAKEAWAY' });
  expect(bodies('/order')[0]).not.toHaveProperty('callNumber');
});

it('personel siparişi yalnız sunucu açınca seçilir; bu arada kapanırsa yer yeniden sorulur, seçenek kalkar', async () => {
  let off = false;
  const { api, bodies } = guest(() => { if (off) throw new ApiError(400, 'Bu kioskta personel siparişi kapalı. Menüyü yenileyin.', 'POS_KIOSK_STAFF_OFF'); return {}; });
  const first = render(<GuestMenu menu={kioskOf({ askPlace: true })} api={api} reset={vi.fn()} />);
  expect(screen.queryByRole('button', { name: 'Personel siparişi' })).toBeNull();
  first.unmount();
  render(<GuestMenu menu={kioskOf({ askPlace: true, staffOrder: true })} api={api} reset={vi.fn()} />);
  click('Personel siparişi');
  expect(screen.getByRole('button', { name: 'Personel siparişi · Değiştir' })).toBeVisible();
  click('Kola · Sepete ekle');
  await waitFor(() => expect(bodies('/quote').at(-1)).toMatchObject({ place: 'STAFF' }));
  off = true;
  click('Burger · Sepete ekle');
  await screen.findByRole('button', { name: 'Paket alacağım' });
  expect(screen.queryByRole('button', { name: 'Personel siparişi' })).toBeNull();
});

it('zorunlu işaretçi numarası olmadan sipariş gitmez; dolu numarada yeniden sorulur', async () => {
  let n = 0;
  const { api, bodies } = guest({}, () => {
    if (!n++) throw new ApiError(409, 'Bu numara şu an başka bir siparişte.', 'POS_CALL_NUMBER_TAKEN');
    return { id: 's', status: 'APPROVED', number: '18', orderNumber: '245' };
  });
  render(<GuestMenu menu={kioskOf({ callNumber: { required: true, kind: 'MARKER', maxLength: 12 } })} api={api} reset={vi.fn()} />);
  click('Kola · Sepete ekle');
  const send = await screen.findByRole('button', { name: 'Siparişi gönder' });
  expect(send).toBeDisabled();
  const field = screen.getByRole('textbox', { name: /İşaretçi numarası/ });
  fireEvent.change(field, { target: { value: '1 7!' } });
  expect(field).toHaveValue('17');
  fireEvent.click(send);
  expect(await screen.findByText('Bu numara şu an başka bir siparişte.')).toBeVisible();
  expect(screen.getByRole('textbox', { name: /İşaretçi numarası/ })).toHaveAttribute('aria-invalid', 'true');
  fireEvent.change(screen.getByRole('textbox', { name: /İşaretçi numarası/ }), { target: { value: '18' } });
  fireEvent.click(screen.getByRole('button', { name: 'Siparişi gönder' }));
  expect(await screen.findByText('Sipariş no · 18')).toBeVisible();
  expect(screen.getByText(/245/)).toBeVisible();
  expect(bodies('/order').map((b) => b.callNumber)).toEqual(['17', '18']);
});

it('salon planında masaya dokununca o masa yazılır, yeniden dokununca kalkar; bölüm değişir, yazılan numara planda işaretlenir', async () => {
  const { api, bodies } = guest();
  const plan = [
    { name: 'Salon', cols: 4, rows: 2, places: [{ kind: 'CASHIER', x: 0, y: 0, w: 1, h: 1 }], tables: [{ name: 'M1', x: 1, y: 0, w: 1, h: 1 }] },
    { name: 'Bahçe', cols: 4, rows: 2, places: [], tables: [{ name: 'Köşe masa', x: 0, y: 1, w: 2, h: 1, round: true }] },
  ];
  render(<GuestMenu menu={kioskOf({ callNumber: { required: true, kind: 'TABLE', maxLength: 12, plan } })} api={api} reset={vi.fn()} />);
  click('Kola · Sepete ekle');
  const map = within(await screen.findByRole('group', { name: 'Masanıza dokunun' }));
  expect(map.getByText('Kasa')).toBeVisible();
  fireEvent.change(screen.getByRole('textbox', { name: /Masa numarası/ }), { target: { value: 'm1' } });
  expect(map.getByRole('button', { name: 'M1' })).toHaveAttribute('aria-pressed', 'true');
  fireEvent.click(map.getByRole('button', { name: 'M1' }));
  expect(screen.getByRole('textbox', { name: /Masa numarası/ })).toHaveValue('');
  expect(await screen.findByRole('button', { name: 'Siparişi gönder' })).toBeDisabled();
  fireEvent.click(map.getByRole('button', { name: 'Bahçe' }));
  expect(map.queryByRole('button', { name: 'M1' })).toBeNull();
  fireEvent.click(map.getByRole('button', { name: 'Köşe masa' }));
  expect(screen.getByRole('textbox', { name: /Masa numarası/ })).toHaveValue('Köşe masa');
  click('Siparişi gönder');
  await screen.findByText('Sipariş no · 71');
  expect(bodies('/order')[0]).toMatchObject({ callNumber: 'Köşe masa' });
});

it('seçilen masa bu arada silindiyse uyarı gönder düğmesinin yanında çıkar, masa plandan kalkar', async () => {
  const { api, bodies } = guest({}, () => {
    if (bodies('/order').length < 2) throw new ApiError(400, 'Bu masa artık yok. Masanızı yeniden seçin.', 'POS_CALL_NUMBER_INVALID');
    return { id: 's', status: 'APPROVED', number: 'Masa 3' };
  });
  const plan = [{ name: 'Salon', cols: 4, rows: 2, places: [], tables: [{ name: 'Köşe masa', x: 0, y: 0, w: 2, h: 1 }, { name: 'Masa 3', x: 2, y: 0, w: 1, h: 1 }] }];
  render(<GuestMenu menu={kioskOf({ callNumber: { required: true, kind: 'TABLE', maxLength: 12, plan } })} api={api} reset={vi.fn()} />);
  click('Kola · Sepete ekle');
  fireEvent.click(await screen.findByRole('button', { name: 'Köşe masa' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Siparişi gönder' }));
  const alert = await screen.findByRole('alert');
  expect(alert).toHaveTextContent('Bu masa artık yok');
  expect(alert.nextElementSibling).toBe(screen.getByRole('button', { name: 'Siparişi gönder' }));
  expect(screen.queryByRole('button', { name: 'Köşe masa' })).toBeNull();
  const field = screen.getByRole('textbox', { name: /Masa numarası/ });
  expect(field).toHaveValue('');
  // Boşluklu ad yazılabilir; boşluksuz yazılan da planda işaretlenir.
  for (const typed of ['masa 3', 'masa3']) {
    fireEvent.change(field, { target: { value: typed } });
    expect(field).toHaveValue(typed);
    expect(screen.getByRole('button', { name: 'Masa 3' })).toHaveAttribute('aria-pressed', 'true');
  }
  expect(screen.queryByRole('alert')).toBeNull();
  click('Siparişi gönder');
  expect(await screen.findByText('Sipariş no · Masa 3')).toBeVisible();
});

it('ayar menü açıkken değişirse sepet kaybolmaz: eksik soru açılır, kapanan alan kalkar', async () => {
  const errors = [new ApiError(400, 'Numaranızı girin.', 'POS_KIOSK_CALL_NUMBER_REQUIRED'), new ApiError(400, 'Bu kioskta numara alınmıyor.', 'POS_KIOSK_CALL_NUMBER_OFF')];
  const { api, bodies } = guest({}, () => {
    const e = errors.shift();
    if (e) throw e;
    return { id: 's', status: 'APPROVED', number: '9' };
  });
  render(<GuestMenu menu={kioskOf({})} api={api} reset={vi.fn()} />);
  click('Kola · Sepete ekle');
  fireEvent.click(await screen.findByRole('button', { name: 'Siparişi gönder' }));
  fireEvent.change(await screen.findByRole('textbox', { name: /numarası/ }), { target: { value: '5' } });
  click('Siparişi gönder');
  await waitFor(() => expect(screen.queryByRole('textbox', { name: /numarası/ })).toBeNull());
  expect(screen.getByText('Sepet · 1 ürün')).toBeVisible();
  click('Siparişi gönder');
  expect(await screen.findByText('Sipariş no · 9')).toBeVisible();
  expect(bodies('/order')[2]).not.toHaveProperty('callNumber');
});

it('ana sayfa: kategoriye basınca yalnız o dal, ürüne basınca ürün açılır', () => {
  const { api } = guest();
  render(<GuestMenu menu={kioskOf({ home: [{ kind: 'CATEGORY', id: 'c', name: 'Yemekler', names: { en: 'Food' }, path: ['Yemekler'], imageUrl: null }, { kind: 'ITEM', id: 'kola' }] })} api={api} reset={vi.fn()} />);
  expect(showing('Burger')).toBe(false);
  click('Yemekler');
  expect([showing('Burger'), showing('Patates'), showing('Kola')]).toEqual([true, true, false]);
  click('Ana sayfa');
  fireEvent.click(screen.getByRole('button', { name: /^Kola/ }));
  expect(showing('Kola')).toBe(true);
  expect(screen.getByLabelText('Adet')).toBeVisible();
  click('Ana sayfa');
  click('Bütün menü');
  expect([showing('Burger'), showing('Kola')]).toEqual([true, true]);
  click('Ana sayfa');
  fireEvent.change(screen.getByLabelText('Menüde ara'), { target: { value: 'kola' } });
  expect([showing('Burger'), showing('Kola')]).toEqual([false, true]);
});

it('hizmet dışı kiosk bunu yazar; dakikada bir yenilenir ve açılınca başlatır', async () => {
  vi.useFakeTimers();
  const get = vi.fn().mockResolvedValueOnce(kioskOf({ outOfService: true }, { open: false })).mockResolvedValue(kioskOf({}));
  render(<SalesKiosk api={{ get, post: vi.fn() } as never} />);
  await act(() => vi.advanceTimersByTimeAsync(10));
  expect(screen.getByText(/Hizmet dışı/)).toBeVisible();
  expect(screen.queryByText(/Mutfak/)).toBeNull();
  await act(() => vi.advanceTimersByTimeAsync(60_010));
  expect(screen.getByRole('button', { name: 'Siparişe başla' })).toBeVisible();
});

it('önceki misafirin geç dönen hizmet dışı yanıtı yeni sepeti silmez', async () => {
  vi.useFakeTimers();
  let fail!: (error: Error) => void;
  const pending = new Promise<never>((_, reject) => { fail = reject; });
  const { api, bodies } = guest({}, () => pending);
  const get = vi.fn().mockResolvedValueOnce(kioskOf({ idleSeconds: 15 }))
    .mockResolvedValue(kioskOf({ idleSeconds: 15 }, { session: 'iki' }));
  render(<SalesKiosk api={{ ...(api as object), get } as never} />);
  await act(() => vi.advanceTimersByTimeAsync(10));
  click('Siparişe başla');
  click('Kola · Sepete ekle');
  await act(() => vi.advanceTimersByTimeAsync(200));
  click('Siparişi gönder');
  expect(bodies('/order')[0]).toMatchObject({ session: 'bir' });
  await act(() => vi.advanceTimersByTimeAsync(15_000));
  click('Siparişe başla');
  click('Burger · Sepete ekle');
  await act(() => vi.advanceTimersByTimeAsync(200));
  expect(bodies('/quote').at(-1)).toMatchObject({ session: 'iki' });
  await act(async () => { fail(new ApiError(403, 'Hizmet dışı.', 'POS_KIOSK_OUT_OF_SERVICE')); });
  expect(get).toHaveBeenCalledTimes(2);
  expect(screen.getByText('Sepet · 1 ürün')).toBeVisible();
  expect(bodies('/order')).toHaveLength(1);
  click('Vazgeç ve başa dön');
  await act(() => vi.advanceTimersByTimeAsync(10));
  expect(screen.getByText('Siparişe başla')).toBeVisible();
});

it('boşta süresi panelden gelir', async () => {
  vi.useFakeTimers();
  const { api } = guest();
  render(<SalesKiosk api={{ ...(api as object), get: vi.fn().mockResolvedValue(kioskOf({ idleSeconds: 200 })) } as never} />);
  await act(() => vi.advanceTimersByTimeAsync(10));
  click('Siparişe başla');
  click('Alçak ekran');
  click('Büyük yazı');
  await act(() => vi.advanceTimersByTimeAsync(150_000));
  expect(screen.getByLabelText('Menüde ara')).toBeVisible();
  await act(() => vi.advanceTimersByTimeAsync(51_000));
  expect(screen.getByRole('button', { name: 'Alçak ekran', pressed: false })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Büyük yazı', pressed: false })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Siparişe başla' })).toBeVisible();
});

it('sipariş sırasında hizmet dışına alınan kiosk başa döner', async () => {
  const reset = vi.fn();
  const { api } = guest({}, () => { throw new ApiError(403, 'Kiosk şu an hizmet dışı.', 'POS_KIOSK_OUT_OF_SERVICE'); });
  render(<GuestMenu menu={kioskOf({})} api={api} reset={reset} />);
  click('Kola · Sepete ekle');
  fireEvent.click(await screen.findByRole('button', { name: 'Siparişi gönder' }));
  await waitFor(() => expect(reset).toHaveBeenCalled());
});

it('hesap sırasında hizmet dışına alınan kiosk başa döner; yer sorusu kapandıysa hesap onsuz yinelenir', async () => {
  const reset = vi.fn();
  const first = guest(() => { throw new ApiError(403, 'Kiosk şu an hizmet dışı.', 'POS_KIOSK_OUT_OF_SERVICE'); });
  const view = render(<GuestMenu menu={kioskOf({})} api={first.api} reset={reset} />);
  click('Kola · Sepete ekle');
  await waitFor(() => expect(reset).toHaveBeenCalled());
  view.unmount();
  let n = 0;
  const second = guest(() => { if (!n++) throw new ApiError(400, 'Bu kioskta yer seçimi kapalı.', 'POS_KIOSK_PLACE_OFF'); return {}; });
  render(<GuestMenu menu={kioskOf({ askPlace: true })} api={second.api} reset={vi.fn()} />);
  click('Paket alacağım');
  click('Kola · Sepete ekle');
  await waitFor(() => expect(screen.getByRole('button', { name: 'Siparişi gönder' })).toBeEnabled());
  expect(second.bodies('/quote').at(-1)).not.toHaveProperty('place');
});

it('yer sorusu da kioskun temasıyla gelir', () => {
  render(<GuestMenu menu={kioskOf({ askPlace: true }, { style: { orders: true, direct: true, theme: 'SEA' } })} api={guest().api} reset={vi.fn()} />);
  expect(screen.getByRole('main')).toHaveClass('sea');
});

it('bugün satılan sayısı yalnız sunucu verince yazılır', () => {
  const { api } = guest();
  render(<GuestMenu menu={menuOf({ items: [item('a', 'Çay', { soldToday: 37 }), item('b', 'Su')] })} api={api} />);
  expect(screen.getAllByText(/^Bugün/).map((e) => e.textContent)).toEqual(['Bugün 37 adet satıldı']);
});

it('alçak ekran ve büyük yazı siparişi korur, sonraki misafire taşınmaz', async () => {
  const { api, post } = guest();
  const get = vi.fn().mockResolvedValue(kioskOf({}));
  render(<SalesKiosk api={{ ...(api as object), get } as never} />);
  await screen.findByText('Siparişe başla');
  const low = screen.getByRole('button', { name: 'Alçak ekran' });
  const large = screen.getByRole('button', { name: 'Büyük yazı' });
  expect(low).toHaveAttribute('aria-pressed', 'false');
  fireEvent.click(low);
  click('Siparişe başla');
  expect(low).toHaveAttribute('aria-pressed', 'true');
  click('Kola · Sepete ekle');
  await screen.findByText('Siparişi gönder');
  fireEvent.click(large);
  fireEvent.click(low);
  expect(large).toHaveAttribute('aria-pressed', 'true');
  expect(low).toHaveAttribute('aria-pressed', 'false');
  expect(screen.getByText('Temizle')).toBeVisible();
  expect(get).toHaveBeenCalledTimes(1);
  expect(post).not.toHaveBeenCalledWith('/order', expect.anything());
  fireEvent.click(low);
  click('Vazgeç ve başa dön');
  await screen.findByText('Siparişe başla');
  for (const name of ['Alçak ekran', 'Büyük yazı']) {
    expect(screen.getByRole('button', { name })).toHaveAttribute('aria-pressed', 'false');
  }
});

it('kioskta sepete dönüş adet ve tutarı günceller, sepeti odaklar ve sipariş göndermez', async () => {
  const { api, bodies } = guest(() => ({ total: 1800, amounts: [1800] }));
  render(<SalesKiosk api={{ ...(api as object), get: vi.fn().mockResolvedValue(kioskOf({})) } as never} />);
  await screen.findByText('Siparişe başla');
  click('Alçak ekran');
  click('Büyük yazı');
  click('Siparişe başla');
  click('Kola · Sepete ekle');
  const back = await screen.findByRole('button', { name: /Sepeti gör · 1 ürün · ₺18,00/ });
  fireEvent.click(back);
  expect(screen.getByRole('heading', { name: 'Sepet · 1 ürün' })).toHaveFocus();
  click('Kola artır');
  expect(await screen.findByRole('button', { name: /Sepeti gör · 2 ürün · ₺18,00/ })).toBeVisible();
  click('Temizle');
  expect(screen.queryByRole('button', { name: /Sepeti gör/ })).toBeNull();
  expect(bodies('/order')).toHaveLength(0);
});

it('sepet başlığı kesilince altta sipariş düğmesi görünse de ürün adedi kısayolda güncellenir', async () => {
  let visibility!: (ratio: number) => void;
  const disconnect = vi.fn();
  vi.stubGlobal('IntersectionObserver', class {
    constructor(private callback: IntersectionObserverCallback) {}
    observe(target: Element) {
      if (target.closest('.basket')) visibility = ratio =>
        this.callback([{ target, isIntersecting: true, intersectionRatio: target.matches('.basket h2') ? ratio : 0.25 } as IntersectionObserverEntry], this as unknown as IntersectionObserver);
    }
    disconnect = disconnect;
  });
  try {
    const { api, bodies } = guest(() => ({ total: 1800, amounts: [1800] }));
    render(<SalesKiosk api={{ ...(api as object), get: vi.fn().mockResolvedValue(kioskOf({}, { items: [item("kola", "Kola"), item("tost", "Tost")] })) } as never} />);
    await screen.findByText('Siparişe başla');
    click('Alçak ekran');
    click('Büyük yazı');
    click('Siparişe başla');
    click('Kola · Sepete ekle');
    await screen.findByRole('button', { name: /Sepeti gör.*₺18,00/ });
    act(() => visibility(1));
    expect(screen.queryByRole('button', { name: /Sepeti gör/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'Siparişi gönder' })).toBeEnabled();
    act(() => visibility(0.3));
    expect(screen.getByRole('button', { name: /Sepeti gör · 1 ürün/ })).toBeVisible();
    act(() => visibility(0));
    click('Tost · Sepete ekle');
    expect(await screen.findByRole('button', { name: /Sepeti gör · 2 ürün/ })).toBeVisible();
    act(() => visibility(1));
    expect(screen.queryByRole('button', { name: /Sepeti gör/ })).toBeNull();
    click('Temizle');
    expect(disconnect).toHaveBeenCalled();
    expect(bodies('/order')).toHaveLength(0);
  } finally { vi.unstubAllGlobals(); }
});

it('QR menü döviz tutarlarını ürün, öneri, alt sınır ve sepette aynı birimle gösterir', async () => {
  const { api } = guest({ total: 1300, amounts: [1100], service: 250, discount: 50, suggestions: ['kola'] });
  render(<GuestMenu menu={menuOf({ currency: 'EUR', minimum: 650, style: { orders: true, showRequestPrice: true } })} api={api} />);
  click('Burger · Sepete ekle');
  await waitFor(() => expect(document.body).toHaveTextContent(fmtMoney(1300, 'EUR')));
  for (const amount of [650, 1000, 1100, 250, 50]) expect(document.body).toHaveTextContent(fmtMoney(amount, 'EUR'));
  expect(offers()).toHaveTextContent(fmtMoney(1000, 'EUR'));
  expect(document.body).not.toHaveTextContent('₺');
});

it('kiosk döviz birimini vitrin ve sipariş sonucuna taşır', async () => {
  const { api } = guest({}, () => ({ id: 'sipariş', status: 'APPROVED', number: '71', loyalty: { amount: 500, remaining: 1300, paid: false } }));
  const get = vi.fn().mockResolvedValue(kioskOf({}, { currency: 'USD', kioskSlides: [
    { kind: 'PRODUCT', id: 'p', product: { id: 'burger', name: 'Burger', price: 1000, imageUrl: null }, durationSec: 10, title: null, url: null },
  ] }));
  render(<SalesKiosk api={{ ...(api as object), get } as never} />);
  const start = await screen.findByRole('button', { name: 'Siparişe başla' });
  expect(document.body).toHaveTextContent(fmtMoney(1000, 'USD'));
  fireEvent.click(start);
  click('Burger · Sepete ekle');
  fireEvent.click(await screen.findByRole('button', { name: 'Siparişi gönder' }));
  await waitFor(() => expect(document.body).toHaveTextContent(fmtMoney(1300, 'USD')));
  expect(document.body).toHaveTextContent(fmtMoney(500, 'USD'));
  expect(document.body).not.toHaveTextContent('₺');
});
