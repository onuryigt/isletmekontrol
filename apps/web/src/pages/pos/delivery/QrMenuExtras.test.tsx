import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { GuestMenu, type Menu } from './MobileMenu';
import { MenuSettings } from './Settings';
import type { Panel } from './types';
import { ProductHours } from './ProductHours';
import { QrMenuTools, slugProblem, toSlug, type QrMenuOverview } from './QrMenuTools';

vi.mock('../../panel/pos/ProductImportStep', () => ({ ProductImportStep: ({ businessId }: { businessId: string }) => <p>İçe aktarma {businessId}</p> }));

const overview: QrMenuOverview = {
  baseUrl: 'https://ornek.invalid/menu/', suggestion: 'ornek-kafe', branchUrl: 'https://ornek.invalid/menu#kod',
  slugs: [{ slug: 'eski-ad', viewId: null, url: '', active: false, redirectUntil: '2027-03-01T00:00:00Z' }],
  categories: [{ id: 'c1', name: 'İçecekler', parentId: null }], areas: [{ id: 'a1', name: 'Bahçe' }],
  tables: [{ id: 't1', name: 'M1', areaId: 'a1' }], items: [{ id: 'i1', name: 'Çay', categoryId: 'c1' }],
  views: [{ id: 'v1', name: 'Kahvaltı', active: true, categoryIds: ['c1'], itemIds: [], areaIds: ['a1'], tableIds: [], startTime: '08:00', endTime: '12:00',
    days: [], sortOrder: 0, updatedAt: '2026-12-20T10:00:00Z', updatedByName: 'Örnek Yönetici', hours: '08:00–12:00', slug: null, itemCount: 4, categoryCount: 1 }],
};
function tools(data = overview) {
  const get = vi.fn().mockResolvedValue(data);
  const post = vi.fn().mockResolvedValue({});
  const download = vi.fn().mockResolvedValue({ blob: new Blob(['%PDF']), filename: 'menu.pdf' });
  render(<QrMenuTools api={{ get, post }} businessId="b1" download={download} />);
  return { get, post, download };
}

it('menü adresi kuralları ve Türkçe harf dönüşümü', () => {
  expect(toSlug('Çiğ Köfte Şöleni')).toBe('cig-kofte-soleni');
  expect(slugProblem('ornek-kafe')).toBe('');
  expect(slugProblem('a--b')).not.toBe('');
  expect(slugProblem('panel')).toMatch(/ayrılmış/);
});

it('özel adres önerisi, geçersiz adres uyarısı ve kaydetme', async () => {
  const { post } = tools();
  const input = await screen.findByLabelText('Menü adresi');
  expect(input).toHaveValue('ornek-kafe');
  fireEvent.change(input, { target: { value: 'Panel' } });
  expect(input).toHaveValue('panel');
  expect(screen.getByRole('alert')).toHaveTextContent('ayrılmış');
  expect(screen.getAllByText('Adresi kaydet')[0]).toBeDisabled();
  fireEvent.change(input, { target: { value: 'Örnek Kafe' } });
  fireEvent.click(screen.getAllByText('Adresi kaydet')[0]);
  await waitFor(() => expect(post).toHaveBeenCalledWith('/qr-menu/slug', { viewId: null, slug: 'ornek-kafe' }));
  expect(await screen.findByText(/90 gün/)).toBeVisible();
  expect(screen.getByText(/Yönlendiren eski adresler · 1/)).toBeInTheDocument();
});

it('menü görünümü kartı sayıları gösterir; yeni görünüm saat kuralını denetler', async () => {
  const { post } = tools();
  const card = await screen.findByRole('article', { name: 'Kahvaltı' });
  expect(card).toHaveTextContent('4 ürün · 1 kategori · 08:00–12:00');
  expect(card).toHaveTextContent('Bağlı: Bahçe');
  fireEvent.click(screen.getByText('+ Yeni menü görünümü'));
  const form = screen.getByRole('form', { name: 'Yeni menü görünümü' });
  fireEvent.change(within(form).getByLabelText('Görünüm adı'), { target: { value: 'Bar' } });
  fireEvent.change(within(form).getByLabelText('Başlangıç'), { target: { value: '18:00' } });
  fireEvent.click(within(form).getByText('Görünümü ekle'));
  expect(await within(form).findByRole('alert')).toHaveTextContent('birlikte');
  fireEvent.change(within(form).getByLabelText('Bitiş'), { target: { value: '02:00' } });
  fireEvent.click(within(form).getByLabelText('İçecekler'));
  fireEvent.click(within(form).getByText('Görünümü ekle'));
  await waitFor(() => expect(post).toHaveBeenCalledWith('/qr-menu/views', expect.objectContaining({ name: 'Bar', startTime: '18:00', endTime: '02:00', categoryIds: ['c1'] })));
});

it('PDF seçenekleri sorguya geçer; içe aktarma işletmeyle açılır', async () => {
  const { download } = tools();
  const languages = await screen.findByLabelText<HTMLSelectElement>('Dil');
  expect([...languages.options].map((o) => o.value)).toEqual(['tr', 'en', 'ru', 'uz', 'pl', 'ro', 'sr', 'nl', 'de', 'fr', 'ar', 'es']);
  fireEvent.change(languages, { target: { value: 'en' } });
  fireEvent.click(screen.getByLabelText('Kalori'));
  fireEvent.click(screen.getByText('Menü PDF indir'));
  await waitFor(() => expect(download).toHaveBeenCalledWith(expect.stringContaining('lang=en')));
  expect(download.mock.calls[0][0]).toContain('calories=1');
  expect(download.mock.calls[0][0]).toContain('qr=1');
  expect(screen.getByText('İçe aktarma b1')).toBeInTheDocument();
});

it('yükleme hatası yeniden denenebilir', async () => {
  const get = vi.fn().mockRejectedValueOnce(new Error('Bağlantı yok')).mockResolvedValue(overview);
  render(<QrMenuTools api={{ get, post: vi.fn() }} businessId="b1" download={vi.fn()} />);
  fireEvent.click(await screen.findByText('Yenile'));
  expect(await screen.findByText('Özel menü adresi')).toBeVisible();
});

it('ürün saat aralığı ve günler satıra yazılır', () => {
  const update = vi.fn();
  render(<ProductHours row={{ itemId: 'i1', hidden: false, rank: 0, description: '', allergens: '' }} update={update} name="Çay" />);
  fireEvent.change(screen.getByLabelText('Çay başlangıç saati'), { target: { value: '08:00' } });
  expect(update).toHaveBeenLastCalledWith({ itemId: 'i1', hidden: false, rank: 0, description: '', allergens: '', from: '08:00' });
  fireEvent.click(screen.getByLabelText('Cmt'));
  expect(update).toHaveBeenLastCalledWith({ itemId: 'i1', hidden: false, rank: 0, description: '', allergens: '', days: [6] });
});

const guestMenu = {
  ticketToken: 'kod', name: 'Örnek', table: 'M1', open: true, style: { orders: true, requireName: true },
  items: [
    { id: 'a', name: 'Çay', names: { en: 'Tea' }, category: 'İçecek', categoryNames: { en: 'Drinks' }, price: 1000, discount: 0, soldOut: false, slots: [],
      groups: [{ id: 'g', name: 'Şeker', prompt: 'Şeker ister misiniz?', nameI18n: { en: 'Sugar' }, promptI18n: { en: 'Sugar?' }, minSelect: 0, maxSelect: 1,
        options: [{ id: 'o', name: 'Şekerli', names: { en: 'With sugar' }, active: true, priceDelta: 0, isDefault: false }] }] },
    { id: 'b', name: 'Omlet', price: 2000, discount: 0, soldOut: false, slots: [], groups: [], availableAt: '08:00–12:00' },
  ],
} as unknown as Menu;

it('misafir: seçilen dilde grup sorusu ve seçenek, saat dışı ürün siparişe kapalı', () => {
  render(<GuestMenu menu={guestMenu} api={{ get: vi.fn(), post: vi.fn().mockResolvedValue({}) }} />);
  expect(screen.getByText('Şu saatlerde: 08:00–12:00')).toBeVisible();
  expect(screen.queryByText('Omlet · Sepete ekle')).toBeNull();
  fireEvent.change(screen.getByLabelText('Menü dili'), { target: { value: 'en' } });
  expect(screen.getByText('Drinks')).toBeVisible();
  fireEvent.click(screen.getByText('Tea · Ayrıntılar'));
  expect(screen.getByText(/Sugar ·/)).toBeVisible();
  expect(screen.getByText('Sugar?')).toBeVisible();
  expect(screen.getByText(/With sugar/)).toBeVisible();
});

it('misafir: ad zorunluysa ad yazılmadan gönderilmez, ad siparişe eklenir', async () => {
  const post = vi.fn().mockImplementation(async (path: string) => path === '/quote' ? { total: 1000, discount: 0, service: 0, subtotal: 1000, amounts: [1000] } : { id: 's', status: 'PENDING', number: '1' });
  const plain = { ...guestMenu, items: [{ ...guestMenu.items[0], groups: [] }] } as Menu;
  render(<GuestMenu menu={plain} api={{ get: vi.fn(), post }} />);
  fireEvent.click(screen.getByText('Çay · Sepete ekle'));
  const send = await screen.findByText('Garson onayına gönder');
  expect(send).toBeDisabled();
  fireEvent.change(screen.getByLabelText(/Adınız/), { target: { value: 'Ayşe 05' } });
  expect(screen.getByLabelText(/Adınız/)).toHaveValue('Ayşe ');
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  fireEvent.click(send);
  await waitFor(() => expect(post).toHaveBeenCalledWith('/order', expect.objectContaining({ guestName: 'Ayşe' })));
});

it('vurgu rengi ve Google yorum bağlantısı ayarda seçilir, misafir menüsünde görünür', () => {
  const save = vi.fn();
  const p = { items: [], receivers: [], links: [], qr: { products: [], start: '00:00', end: '00:00', theme: 'LIGHT', color: '#167461', reviews: '', logo: '', cover: '' } } as unknown as Panel;
  const settings = render(<MenuSettings p={p} save={save} download={vi.fn()} upload={vi.fn()} />);
  expect(screen.getByLabelText('Vurgu rengi')).toHaveValue('#167461');
  fireEvent.change(screen.getByLabelText('Vurgu rengi'), { target: { value: '#c2410c' } });
  fireEvent.change(screen.getByLabelText('Google yorum bağlantısı'), { target: { value: 'https://g.page/r/ornek/review' } });
  fireEvent.click(screen.getByText('Menüyü kaydet'));
  expect(save).toHaveBeenCalledWith('/menu', expect.objectContaining({ color: '#c2410c', reviews: 'https://g.page/r/ornek/review' }));
  const saved = save.mock.calls[0][1];
  settings.unmount();
  // Kaydedilen değerlerle açılan misafir menüsü.
  const view = render(<GuestMenu menu={{ ...guestMenu, style: saved } as Menu} api={{ get: vi.fn(), post: vi.fn().mockResolvedValue({}) }} />);
  expect(screen.getByRole('main')).toHaveStyle({ borderTopColor: 'rgb(194, 65, 12)' });
  expect(screen.getByRole('link', { name: "Google'da yorum yap" })).toHaveAttribute('href', 'https://g.page/r/ornek/review');
  view.unmount();
  render(<GuestMenu menu={{ ...guestMenu, style: { ...saved, reviews: '' } } as Menu} api={{ get: vi.fn(), post: vi.fn().mockResolvedValue({}) }} />);
  expect(screen.queryByRole('link', { name: "Google'da yorum yap" })).toBeNull();
});

it('misafir menüsü seçilen temayı, logoyu ve kapağı çizer', () => {
  for (const theme of ['LIGHT', 'DARK', 'OLIVE', 'SEA', 'SPICE']) {
    const style = { ...guestMenu.style, theme, logo: '/pos/images/a/logo.webp', cover: '/pos/images/a/kapak.webp' };
    const view = render(<GuestMenu menu={{ ...guestMenu, style } as Menu} api={{ get: vi.fn(), post: vi.fn().mockResolvedValue({}) }} />);
    expect(screen.getByRole('main')).toHaveClass(theme.toLowerCase());
    expect(view.container.querySelector('header img')).toHaveAttribute('src', expect.stringMatching(/\/pos\/images\/a\/logo\.webp$/));
    expect(view.container.querySelector('img.cover')).toHaveAttribute('src', expect.stringMatching(/\/pos\/images\/a\/kapak\.webp$/));
    view.unmount();
  }
});

it('konum sınırı açıkken misafirin konumu siparişle gider; izin verilmezse sipariş gönderilmez', async () => {
  const post = vi.fn().mockImplementation(async (path: string) => path === '/quote' ? { total: 1000, discount: 0, service: 0, subtotal: 1000, amounts: [1000] } : { id: 's', status: 'PENDING', number: '1' });
  let allowed = true;
  Object.defineProperty(navigator, 'geolocation', { configurable: true, value: { getCurrentPosition: (ok: (p: object) => void, no: () => void) => allowed ? ok({ coords: { latitude: 41, longitude: 29 } }) : no() } });
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  try {
    render(<GuestMenu menu={{ ...guestMenu, style: { orders: true, gps: true }, items: [{ ...guestMenu.items[0], groups: [] }] } as unknown as Menu} api={{ get: vi.fn(), post }} />);
    fireEvent.click(screen.getByText('Çay · Sepete ekle'));
    await waitFor(() => expect(screen.getByText('Garson onayına gönder')).toBeEnabled());
    allowed = false;
    fireEvent.click(screen.getByText('Garson onayına gönder'));
    expect(await screen.findByText('Sipariş ve çağrı için konum izni verin.')).toBeVisible();
    expect(post).not.toHaveBeenCalledWith('/order', expect.anything());
    allowed = true;
    fireEvent.click(screen.getByText('Garson onayına gönder'));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/order', expect.objectContaining({ latitude: 41, longitude: 29 })));
  } finally { Reflect.deleteProperty(navigator, 'geolocation'); }
});

it('konum izni vermeyen misafire ne yapacağı söylenir', async () => {
  const post = vi.fn().mockResolvedValue({});
  // İzin verilmemiş konum: tarayıcı hata geri çağrısını çalıştırır.
  Object.defineProperty(navigator, 'geolocation', { configurable: true, value: { getCurrentPosition: (_ok: unknown, no: () => void) => no() } });
  try {
    render(<GuestMenu menu={{ ...guestMenu, style: { orders: true, gps: true }, items: [{ ...guestMenu.items[0], groups: [] }] } as unknown as Menu} api={{ get: vi.fn(), post }} />);
    fireEvent.click(screen.getByText('Çay · Sepete ekle'));
    expect(await screen.findByText('Sipariş ve çağrı için konum izni verin.')).toBeVisible();
  } finally { Reflect.deleteProperty(navigator, 'geolocation'); }
});

it('izin varken konum bulunamazsa misafirden yeniden izin istenmez', async () => {
  Object.defineProperty(navigator, 'geolocation', { configurable: true, value: { getCurrentPosition: (_ok: unknown, no: (e: object) => void) => no({ code: 3, message: 'Timeout expired' }) } });
  try {
    render(<GuestMenu menu={{ ...guestMenu, style: { orders: true, gps: true }, items: [{ ...guestMenu.items[0], groups: [] }] } as unknown as Menu} api={{ get: vi.fn(), post: vi.fn().mockResolvedValue({}) }} />);
    fireEvent.click(screen.getByText('Çay · Sepete ekle'));
    expect(await screen.findByText('Cihaz konum bilgisi sağlayamıyor.')).toBeVisible();
    expect(screen.queryByText(/konum izni verin|Timeout/)).toBeNull();
  } finally { Reflect.deleteProperty(navigator, 'geolocation'); }
});
