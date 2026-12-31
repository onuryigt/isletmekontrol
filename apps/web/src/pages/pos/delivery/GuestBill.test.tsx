import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../../api/client';
import { LanguageScope } from '../terminalLanguage';
import { CallBadge, TableCalls } from './CallBadge';
import { GuestMenu, type Menu } from './MobileMenu';

const menu = {
  ticketToken: 'belge', table: 'Masa 1', session: 'oturum', name: 'Örnek', open: true, currency: 'TRY',
  style: { orders: true, calls: true, showBill: true },
  items: [{ id: 'cay', name: 'Çay', names: { en: 'Tea' }, groups: [], slots: [], price: 1000, discount: 0, soldOut: false }],
} as unknown as Menu;
const bill = { currency: 'TRY', lines: [{ name: 'Çay', quantity: 3, unit: null, total: 3000 }, { name: 'Peynir', quantity: 0.25, unit: 'kg', total: 7000 }], discountTotal: 1000, treatTotal: 0, serviceCharge: 0, total: 9000, paidTotal: 2000, remaining: 7000 };
let reply: () => unknown = () => bill;
const post = vi.fn(async (path: string, _body?: unknown): Promise<unknown> => (path === '/bill' ? reply() : { id: 'c' }));
const api = { get: vi.fn(), post } as never;
beforeEach(() => { post.mockClear(); reply = () => bill; });
afterEach(cleanup);
const open = async (m = menu, lang = 'tr') => {
  render(<GuestMenu menu={m} api={api} initialLanguage={lang} />);
  fireEvent.click(screen.getByRole('button', { name: lang === 'tr' ? 'Hesabım' : 'My bill' }));
  return screen.findByRole('region', { name: lang === 'tr' ? 'Hesabım' : 'My bill' });
};
const calls = () => post.mock.calls.filter(([path]) => path === '/call').map(([, body]) => body);

it('misafir hesabını, ödeneni ve kalanı görür; kişi sayısına bölüp kartla ödeyeceğini söyler', async () => {
  const box = await open();
  await waitFor(() => expect(box).toHaveTextContent('3 × Çay'));
  expect(post).toHaveBeenCalledWith('/bill', { session: 'oturum', ticketToken: 'belge' });
  expect(box).toHaveTextContent(/0,250 kg Peynir/);
  expect(box).toHaveTextContent(/kg Peynir₺70,00.*[^t] ?Toplam₺90,00/);
  expect(box).toHaveTextContent(/İndirim.*10,00/);
  expect(box).toHaveTextContent(/Ödenen.*20,00/);
  expect(box).toHaveTextContent(/Kalan.*70,00/);
  const more = within(box).getByRole('button', { name: 'Kişi sayısını artır' });
  fireEvent.click(more); fireEvent.click(more);
  // Üç kişi: yukarı yuvarlanır, toplanan para hesabın altında kalmaz.
  expect(box).toHaveTextContent(/Kişi başı.*23,34/);
  fireEvent.click(within(box).getByRole('button', { name: 'Kartla ödeyeceğim' }));
  await waitFor(() => expect(calls()).toEqual([{ session: 'oturum', kind: 'BILL', payBy: 'CARD', people: 3 }]));
  expect(await within(box).findByText('Hesap istendi. Garson masanıza gelecek.')).toBeVisible();
});

it('tek kişide kişi sayısı gönderilmez; ürün adları misafirin dilinde yazar', async () => {
  const box = await open(menu, 'en');
  await waitFor(() => expect(box).toHaveTextContent('3 × Tea'));
  fireEvent.click(within(box).getByRole('button', { name: "I'll pay cash" }));
  await waitFor(() => expect(calls()).toEqual([{ session: 'oturum', kind: 'BILL', payBy: 'CASH' }]));
});

it('ödenmiş hesapta yeniden hesap istenmez; çağrı kapalıysa yalnız hesap görünür', async () => {
  reply = () => ({ ...bill, paidTotal: 9000, remaining: 0 });
  let box = await open();
  expect(await within(box).findByText('Hesap ödendi. Teşekkür ederiz.')).toBeVisible();
  expect(within(box).queryByRole('button', { name: /ödeyeceğim/ })).toBeNull();
  cleanup(); reply = () => bill;
  box = await open({ ...menu, style: { ...menu.style, calls: false } });
  await waitFor(() => expect(box).toHaveTextContent('Kalan'));
  expect(within(box).queryByRole('button', { name: /ödeyeceğim/ })).toBeNull();
});

it('hesap okunamazsa nedeni yazar ve yeniden denenir; ayar kapalıyken düğme yok', async () => {
  reply = () => { throw new Error('bağlantı'); };
  const box = await open();
  expect(await within(box).findByRole('alert')).toBeVisible();
  reply = () => bill;
  fireEvent.click(within(box).getByRole('button', { name: 'Yeniden dene' }));
  await waitFor(() => expect(box).toHaveTextContent('Kalan'));
  cleanup();
  render(<GuestMenu menu={{ ...menu, style: { ...menu.style, showBill: undefined } }} api={api} />);
  expect(screen.queryByRole('button', { name: 'Hesabım' })).toBeNull();
});

it('masada adisyon yokken hesap istenmez, misafire söylenir', async () => {
  const box = await open({ ...menu, ticketToken: null });
  expect(box).toHaveTextContent('Masada açık adisyon yok.');
  expect(post.mock.calls.some(([path]) => path === '/bill')).toBe(false);
});

it('masada birden çok hesap varsa başkasının hesabı gösterilmez; hesap yine istenir', async () => {
  const box = await open({ ...menu, style: { ...menu.style, billShared: true } } as Menu);
  expect(box).toHaveTextContent('Masada birden çok hesap var. Hesabınızı garson getirsin.');
  expect(post.mock.calls.some(([path]) => path === '/bill')).toBe(false);
  expect(within(box).queryByRole('button', { name: /Yenile|Kişi/ })).toBeNull();
  fireEvent.click(within(box).getByRole('button', { name: 'Kartla ödeyeceğim' }));
  await waitFor(() => expect(calls()).toEqual([{ session: 'oturum', kind: 'BILL', payBy: 'CARD' }]));
  expect(await within(box).findByText('Hesap istendi. Garson masanıza gelecek.')).toBeVisible();
});

it('sayfa açıkken ödenip kapanan hesapta yalnız ödendiği yazar; başka oturumda eski tutar ve düğme kalmaz', async () => {
  const box = await open();
  await waitFor(() => expect(box).toHaveTextContent('Kalan'));
  reply = () => ({ settled: true });
  fireEvent.click(within(box).getByRole('button', { name: 'Yenile' }));
  expect(await within(box).findByText('Hesap ödendi. Teşekkür ederiz.')).toBeVisible();
  expect(box).not.toHaveTextContent(/Kalan|Çay/);
  expect(within(box).queryByRole('button', { name: /ödeyeceğim/ })).toBeNull();
  cleanup(); reply = () => bill;
  const other = await open();
  await waitFor(() => expect(other).toHaveTextContent('Kalan'));
  reply = () => { throw new ApiError(403, 'Oturum değişti. Menüyü yenileyin.'); };
  fireEvent.click(within(other).getByRole('button', { name: 'Yenile' }));
  expect(await within(other).findByRole('alert')).toHaveTextContent('Oturum değişti');
  expect(other).not.toHaveTextContent('Kalan');
  expect(within(other).queryByRole('button', { name: /ödeyeceğim/ })).toBeNull();
});

describe('kendi payım', () => {
  const pizza = { ...bill, lines: [
    { name: 'Çay', quantity: 3, unit: null, total: 3000, due: 2700 }, { name: 'Peynir', quantity: 0.25, unit: 'kg', total: 7000, due: 6300 },
    { name: 'Tatlı', quantity: 1, unit: null, total: 500, due: 0 }], paidTotal: 0, remaining: 9000 };
  const start = async (extra = {}) => {
    reply = () => ({ ...pizza, ...extra });
    const box = await open();
    fireEvent.click(await within(box).findByRole('button', { name: 'Payımı hesapla' }));
    return box;
  };
  const press = (box: HTMLElement, name: string) => fireEvent.click(within(box).getByRole('button', { name }));

  it('yediğini seçen misafir indirimli payını görür; ortak ürün paylaşanlara bölünür', async () => {
    const box = await start();
    expect(box).toHaveTextContent(/Payınız₺0,00/);
    press(box, 'Artır: Çay'); press(box, 'Artır: Çay');
    expect(within(box).getByText('2 / 3')).toHaveAttribute('dir', 'ltr');
    expect(box).toHaveTextContent(/Payınız₺18,00/);
    press(box, 'Ortak: Peynir');
    // Ortak ürün önce iki kişiye bölünür; paylaşan sayısı masadaki kişi sayısından ayrıdır.
    expect(box).toHaveTextContent(/Payınız₺49,50/);
    press(box, 'Peynir: Kişi sayısını artır');
    expect(box).toHaveTextContent(/÷ 3/);
    expect(box).toHaveTextContent(/Payınız₺39,00/);
    expect(box).not.toHaveTextContent('Kişi başı');
    press(box, 'Azalt: Çay');
    expect(box).toHaveTextContent(/Payınız₺30,00/);
    press(box, 'Ortak: Peynir');
    expect(box).toHaveTextContent(/Payınız₺9,00/);
  });

  it('pay kalan tutarı geçmez, adet hesaptakini aşmaz, ikram ürün seçilmez', async () => {
    const box = await start({ paidTotal: 7000, remaining: 2000 });
    for (let i = 0; i < 3; i++) press(box, 'Artır: Çay');
    expect(within(box).getByRole('button', { name: 'Artır: Çay' })).toBeDisabled();
    press(box, 'Artır: Peynir');
    expect(box).toHaveTextContent(/Payınız₺20,00/);
    expect(within(box).queryByRole('button', { name: 'Artır: Tatlı' })).toBeNull();
  });

  it('payını seçen misafir kasaya tutarıyla söyler; seçimi yoksa bütün hesap istenir', async () => {
    reply = () => pizza;
    const box = await open({ ...menu, style: { ...menu.style, billShares: true } } as Menu);
    fireEvent.click(await within(box).findByRole('button', { name: 'Payımı hesapla' }));
    press(box, 'Artır: Çay');
    press(box, 'Kartla ödeyeceğim · ₺9,00');
    await waitFor(() => expect(calls()).toEqual([{ session: 'oturum', kind: 'BILL', payBy: 'CARD', share: 900, guest: expect.any(String) }]));
    press(box, 'Azalt: Çay');
    press(box, 'Nakit ödeyeceğim');
    await waitFor(() => expect(calls().at(-1)).toEqual({ session: 'oturum', kind: 'BILL', payBy: 'CASH', guest: (calls()[0] as { guest: string }).guest }));
    // Sayfa yenilenince oturum değişir, misafir aynı kalır: kasada payı ikinci kez yazmaz.
    cleanup();
    const again = await open({ ...menu, session: 'yeni', style: { ...menu.style, billShares: true } } as Menu);
    fireEvent.click(await within(again).findByRole('button', { name: 'Nakit ödeyeceğim' }));
    await waitFor(() => expect(calls().at(-1)).toMatchObject({ session: 'yeni', guest: (calls()[0] as { guest: string }).guest }));
  });

  it('tutarı bilmeyen sunucuya pay gönderilmez', async () => {
    const box = await start();
    press(box, 'Artır: Çay'); press(box, 'Kartla ödeyeceğim');
    await waitFor(() => expect(calls()).toEqual([{ session: 'oturum', kind: 'BILL', payBy: 'CARD' }]));
  });

  it('eski sunucuda düğme çıkmaz', async () => {
    const box = await open();
    await waitFor(() => expect(box).toHaveTextContent('Kalan'));
    expect(within(box).queryByRole('button', { name: 'Payımı hesapla' })).toBeNull();
  });
});

it('kasadaki masa çağrısında nasıl ödeneceği ve kaç kişi olduğu terminalin dilinde yazar', () => {
  const list = [{ id: '1', kind: 'BILL', tableId: 'm', payBy: 'CARD', people: 3 }];
  const { rerender } = render(<TableCalls.Provider value={list}><CallBadge tableId="m" /></TableCalls.Provider>);
  expect(screen.getByText(/Çağrı/)).toHaveTextContent('Çağrı: Hesap (kart, 3 kişi)');
  rerender(<TableCalls.Provider value={[{ ...list[0], currency: 'TRY', shares: [{ payBy: 'CARD', amount: 18000 }, { payBy: 'CASH', amount: 9000 }] }]}><CallBadge tableId="m" /></TableCalls.Provider>);
  expect(screen.getByText(/Çağrı/)).toHaveTextContent('Çağrı: Hesap (kart ₺180,00, nakit ₺90,00)');
  localStorage.setItem('ik.pos.language', 'de');
  rerender(<LanguageScope.Provider key="de" value={{ id: '', languages: ['tr', 'de'] }}><TableCalls.Provider value={[{ ...list[0], payBy: 'CASH', people: null }]}><CallBadge tableId="m" /></TableCalls.Provider></LanguageScope.Provider>);
  expect(screen.getByText(/bar/)).toBeVisible();
  localStorage.clear();
  rerender(<TableCalls.Provider value={[{ ...list[0], currency: 'TRY', shares: [{ payBy: 'CARD', amount: 18000 }, { payBy: 'CASH' }, { payBy: 'CARD', people: 2 }] }]}><CallBadge tableId="m" /></TableCalls.Provider>);
  expect(screen.getByText(/^Hesap|^Bill/)).toHaveTextContent(/^(Hesap|Bill) \((kart|card) ₺180,00, (nakit|cash), (kart|card) (2 kişi|2 guests)\)$/);
});
