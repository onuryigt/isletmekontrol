import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { priceLevels, suggestFor } from './GuestSuggest';
import { GuestMenu, type Item, type Menu } from './MobileMenu';

const base = { groups: [], slots: [], discount: 0, soldOut: false };
const item = (id: string, name: string, price: number | null, extra: object = {}) => ({ ...base, id, name, price, ...extra }) as unknown as Item;
const items = [
  item('cay', 'Çay', 3_000, { category: 'İçecek', soldToday: 90 }),
  item('ayran', 'Ayran', 5_000, { category: 'İçecek', soldToday: 40, allergenCodes: ['MILK'] }),
  item('kebap', 'Kebap', 40_000, { category: 'Izgara', soldToday: 20, suggestions: ['ayran'], prepMinutes: 25, allergenCodes: ['GLUTEN'] }),
  item('kofte', 'Köfte', 30_000, { category: 'Izgara', soldToday: 25, suggestions: ['ayran', 'cay'], prepMinutes: 12, allergenCodes: ['GLUTEN'] }),
  item('salata', 'Salata', 18_000, { category: 'Salata', soldToday: 5, suggestions: ['ayran'], prepMinutes: 5, allergenCodes: ['NUTS'] }),
  item('corba', 'Çorba', 12_000, { category: 'Çorba', soldToday: 9, suggestions: ['cay'], prepMinutes: 5, allergenCodes: ['CELERY'] }),
  item('biten', 'Biten', 10_000, { category: 'Çorba', soldToday: 99, suggestions: ['cay'], soldOut: true }),
  item('aksam', 'Akşam tabağı', 10_000, { category: 'Çorba', soldToday: 99, suggestions: ['cay'], availableAt: '18:00-22:00' }),
];
const ids = (o: Parameters<typeof suggestFor>[1] = {}) => suggestFor(items, o).map(s => s.item.id + (s.side ? '+' + s.side.id : ''));

it('satılabilen ana ürünler önce, farklı kategorilerden ve bugün çok satandan başlar; yan ürün tek başına önerilmez', () => {
  expect(ids()).toEqual(['kofte+ayran', 'corba+cay', 'salata+ayran', 'kebap+ayran', 'cay', 'ayran']);
});

it('üst sınır ana ürünü de yanındakiyle toplamı da bağlar', () => {
  expect(ids({ max: 20_000 })).toEqual(['corba+cay', 'salata', 'cay', 'ayran']);
  expect(ids({ max: 34_000 })[0]).toBe('kofte+cay');
});

it('zorunlu ücretli seçim üst sınıra katılır', () => {
  const portion = item('pide', 'Pide', 10_000, { groups: [{ id: 'g', name: 'Boy', kind: 'PORTION', minSelect: 1, maxSelect: 1, options: [{ id: 'a', active: true, name: 'Orta', priceDelta: 5_000 }, { id: 'b', active: true, name: 'Büyük', priceDelta: 9_000 }, { id: 'c', active: false, name: 'Mini', priceDelta: 0 }] }] });
  expect(suggestFor([portion], { max: 14_000 })).toEqual([]);
  expect(suggestFor([portion], { max: 15_000 })[0]).toMatchObject({ total: 15_000, from: true });
});

it('acelesi olana yalnız hazırlama süresi yazılı ve kısa olan ürün önerilir', () => {
  expect(ids({ fast: true })).toEqual(['kofte+ayran', 'corba+cay', 'salata+ayran']);
});

it('fiyat basamakları menünün kendisinden çıkar; menünün tamamını kapsayan basamak yazılmaz', () => {
  expect(priceLevels(items)).toEqual([15_000, 30_000]);
  expect(priceLevels([item('a', 'A', 5_000), item('b', 'B', 5_000)])).toEqual([]);
  expect(priceLevels(items.map(i => ({ ...i, price: null })))).toEqual([]);
});

const menu = { ticketToken: 'b', table: 'Masa 1', session: 's', name: 'Örnek', open: true, currency: 'TRY', style: { orders: true, suggest: true }, items } as unknown as Menu;
const post = vi.fn(async (_path: string, _body?: unknown) => ({}));
const show = (m = menu, lang = 'tr') => render(<GuestMenu menu={m} api={{ get: vi.fn(), post } as never} initialLanguage={lang} />);
const box = () => within(screen.getByText('Karar veremedim, bana öner').closest('details')!);
afterEach(() => { cleanup(); post.mockClear(); });

it('misafir sınırını seçer, öneriyi yanındakiyle tek dokunuşta sepete ekler, başka öneri ister', () => {
  show();
  expect(box().getAllByRole('listitem')).toHaveLength(3);
  expect(box().getAllByRole('listitem')[0]).toHaveTextContent(/Köfte.*Yanında Ayran.*₺350,00.*Bugün 25 adet satıldı.*Yaklaşık 12 dakikada hazır/);
  fireEvent.click(box().getByRole('button', { name: 'Başka öner' }));
  expect(box().getAllByRole('listitem')[0]).toHaveTextContent('Kebap');
  fireEvent.click(box().getByRole('button', { name: 'En çok ₺150,00' }));
  expect(box().getAllByRole('listitem')[0]).toHaveTextContent(/Çorba.*Yanında Çay/);
  fireEvent.click(box().getByRole('button', { name: 'Çorba + Çay · Sepete ekle' }));
  const cart = screen.getByRole('heading', { name: /Sepet/ }).closest('section')!;
  expect(cart).toHaveTextContent('Çorba');
  expect(cart).toHaveTextContent('Çay');
  expect(post.mock.calls.filter(c => c[0] === '/visit').map(c => (c[1] as { itemId?: string }).itemId)).toEqual([undefined, 'corba', 'cay']);
});

it('seçimi olan ürün açılır, sepete kendiliğinden girmez', () => {
  show({ ...menu, items: items.map(i => i.id === 'kofte' ? { ...i, groups: [{ id: 'g', name: 'Pişme', minSelect: 0, maxSelect: 1, options: [{ id: 'o', active: true, name: 'Az', priceDelta: 0 }] }] } : i) } as unknown as Menu);
  fireEvent.click(box().getByRole('button', { name: 'Köfte · Ayrıntılar' }));
  expect(screen.getByText(/Pişme/)).toBeInTheDocument();
  expect(screen.queryByRole('heading', { name: /Sepet/ })).toBeNull();
});

it('seçilen alerjeni içeren ya da bilgisi eksik ürün ne ana ürün ne yanındaki olarak önerilir', () => {
  show();
  fireEvent.click(screen.getByText(/^Alerjim var/));
  fireEvent.click(screen.getByRole('checkbox', { name: 'Süt (laktoz dahil)' }));
  const text = box().getByRole('list').textContent!;
  expect(text).toContain('Köfte');
  expect(text).not.toMatch(/Ayran|Çay/);
});

it('işletme önerileri kapattıysa ve kioskta çıkmaz', () => {
  show({ ...menu, style: { orders: true } } as unknown as Menu);
  expect(screen.queryByText('Karar veremedim, bana öner')).toBeNull();
  cleanup();
  render(<GuestMenu menu={menu} api={{ get: vi.fn(), post } as never} initialLanguage="tr" reset={vi.fn()} />);
  expect(screen.queryByText('Karar veremedim, bana öner')).toBeNull();
});

it('küçük menüde çıkmaz; menü yalnız görüntülenirken sepete eklemez; misafirin dilinde yazar', () => {
  show({ ...menu, items: items.slice(0, 3) } as unknown as Menu);
  expect(screen.queryByText('Karar veremedim, bana öner')).toBeNull();
  cleanup();
  show({ ...menu, ticketToken: null } as unknown as Menu);
  expect(box().queryByRole('button', { name: /Sepete ekle/ })).toBeNull();
  cleanup();
  show(menu, 'en');
  expect(screen.getByText("I can't decide, suggest something")).toBeInTheDocument();
});
