import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { GuestMenu, menuSections, type Menu } from './MobileMenu';

const base = { groups: [], slots: [], price: 1000, discount: 0, soldOut: false };
const menu = {
  ticketToken: null, name: 'Örnek', open: true, style: { orders: false },
  items: [
    { ...base, id: 'latte', name: 'Latte', categoryPath: ['İçecekler', 'Sıcak', 'Kahve'], description: 'Şube metni', allergens: 'süt' },
    { ...base, id: 'cay', name: 'Çay', names: { en: 'Tea' }, categoryPath: ['İçecekler', 'Sıcak', 'Çay'], description: 'Katalog metni', descriptions: { en: 'Black tea' }, allergenCodes: ['GLUTEN', 'MILK'], calories: 5 },
    { ...base, id: 'v60', name: 'V60', categoryPath: ['İçecekler', 'Sıcak', 'Kahve'] },
  ],
} as unknown as Menu;

it('M11 · derin kategoriler yol başlığıyla gruplanır, arama yolu da tarar', () => {
  render(<GuestMenu menu={menu} api={{ get: vi.fn(), post: vi.fn().mockResolvedValue({}) }} />);
  const coffee = screen.getByRole('region', { name: 'İçecekler › Sıcak › Kahve' });
  expect(within(coffee).getByRole('heading', { level: 2 })).toHaveTextContent('İçecekler › Sıcak › Kahve');
  expect(within(coffee).getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(['Latte', 'V60']);
  expect(screen.getByRole('region', { name: 'İçecekler › Sıcak › Çay' })).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Menüde ara'), { target: { value: 'kahve' } });
  expect(screen.queryByRole('region', { name: 'İçecekler › Sıcak › Çay' })).toBeNull();
  expect(screen.getByText('V60')).toBeInTheDocument();
});

it('M31 · şube metni öncelikli; yoksa katalog açıklaması (misafirin dili), alerjen adları ve kalori', () => {
  render(<GuestMenu menu={menu} api={{ get: vi.fn(), post: vi.fn().mockResolvedValue({}) }} />);
  expect(screen.getByText('Şube metni')).toBeInTheDocument();
  expect(screen.getByText('Alerjenler · süt')).toBeInTheDocument();
  expect(screen.getByText(/Katalog metni/)).toHaveTextContent('5 kcal');
  expect(screen.getByText('Alerjenler · Gluten içeren tahıllar, Süt (laktoz dahil)')).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Menü dili'), { target: { value: 'en' } });
  expect(screen.getByText(/Black tea/)).toBeInTheDocument();
});

it('dil adları kendi dilinde yazar; Arapça ad o dille işaretlenir, çevirisi olmayan Türkçe kalır', () => {
  const items = [{ ...menu.items[0], names: { de: 'Milchkaffee', ar: 'لاتيه' } }, ...menu.items.slice(1)];
  render(<GuestMenu menu={{ ...menu, items } as Menu} api={{ get: vi.fn(), post: vi.fn().mockResolvedValue({}) }} />);
  const select = screen.getByLabelText('Menü dili');
  const names = within(select).getAllByRole('option').map((o) => o.textContent);
  expect(names).toContain('Türkçe');
  expect(names).toContain('Deutsch');
  expect(names).toContain('العربية');
  fireEvent.change(select, { target: { value: 'ar' } });
  expect(screen.getByText('لاتيه')).toHaveAttribute('lang', 'ar');
  expect(screen.getByText('V60')).toBeInTheDocument();
});

it('paketin yanında içindekilerin tek tek alınsa tutarı üstü çizili ve misafirin dilinde yazar', () => {
  const items = [{ ...menu.items[0], id: 'pk', name: 'On kahve', names: { en: 'Ten coffees' }, price: 12_000, separately: 18_000 }];
  render(<GuestMenu menu={{ ...menu, items } as Menu} api={{ get: vi.fn(), post: vi.fn().mockResolvedValue({}) }} />);
  const card = screen.getByRole('heading', { name: 'On kahve' }).closest('article')!;
  expect(card).toHaveTextContent('Tek tek alınsa');
  expect(card.querySelector('s')).toHaveTextContent('180,00');
  fireEvent.change(screen.getByLabelText('Menü dili'), { target: { value: 'en' } });
  expect(card).toHaveTextContent('Bought separately');
});

it('arama açıklamaya da bakar; yazım hatasında benzerini, hiç yoksa bulunamadığını misafirin dilinde söyler', () => {
  const items = [{ ...menu.items[0], id: 'sote', name: 'Et Sote', names: { en: 'Beef sauté' }, description: 'Mantar ve biber' }, { ...menu.items[0], id: 'kunefe', name: 'Künefe', description: '' }];
  render(<GuestMenu menu={{ ...menu, items } as Menu} api={{ get: vi.fn(), post: vi.fn().mockResolvedValue({}) }} />);
  const type = (value: string) => fireEvent.change(screen.getByRole('searchbox'), { target: { value } });
  const shown = () => ['Et Sote', 'Künefe'].filter((name) => screen.queryByRole('heading', { name }));
  type('mantar');
  expect(shown()).toEqual(['Et Sote']);
  expect(screen.queryByText('Tam eşleşme yok, benzerleri gösteriliyor.')).toBeNull();
  type('kunfe');
  expect(shown()).toEqual(['Künefe']);
  expect(screen.getByText('Tam eşleşme yok, benzerleri gösteriliyor.')).toHaveAttribute('role', 'status');
  type('hamburger');
  expect(shown()).toEqual([]);
  expect(screen.getByText('Aradığınız ürün menüde bulunamadı.')).toHaveAttribute('role', 'status');
  fireEvent.change(screen.getByLabelText('Menü dili'), { target: { value: 'en' } });
  expect(screen.getByText('We could not find that on the menu.')).toBeInTheDocument();
});

it('kategori yolu yoksa eski düz liste', () => {
  const sections = menuSections([{ category: 'A' }, { category: 'B' }]);
  expect(sections).toEqual([{ path: '', items: [{ category: 'A' }, { category: 'B' }] }]);
});

it('seçeneğin görseli adının yanında durur; görseli olmayan yalnız adıyla', () => {
  const options = [{ id: 'buz', name: 'Buz', active: true, isDefault: false, priceDelta: 0, imageUrl: '/pos/images/a/buz.webp' }, { id: 'limon', name: 'Limon', active: true, isDefault: false, priceDelta: 0 }];
  const groups = [{ id: 'g', name: 'Yanında', kind: 'OPTION', minSelect: 0, maxSelect: null, allowRepeat: false, options }];
  const m = { ...menu, ticketToken: 't', table: 'M1', style: { orders: true }, items: [{ ...menu.items[0], groups }] } as unknown as Menu;
  const { container } = render(<GuestMenu menu={m} api={{ get: vi.fn(), post: vi.fn().mockResolvedValue({}) }} />);
  fireEvent.click(within(container).getByRole('button', { name: /^Latte/ }));
  const label = (name: string) => within(container).getByRole('checkbox', { name, hidden: true }).closest('label')!;
  expect(label('Buz').querySelector('img')).toHaveAttribute('src', expect.stringContaining('/pos/images/a/buz.webp'));
  expect(label('Limon').querySelector('img')).toBeNull();
});

describe('ürün etiketleri (docs/sozlesme/urun-etiketleri.md)', () => {
  const tagged = {
    ...menu,
    tags: [
      { id: 'v', name: 'Vegan', names: { en: 'Plant-based' }, quick: true },
      { id: 'g', name: 'Glutensiz', quick: false, group: 'Beslenme', groupNames: { en: 'Dietary' } },
    ],
    items: [
      { ...base, id: 'latte', name: 'Latte', names: { en: 'Latte' }, tagIds: ['v'] },
      { ...base, id: 'cay', name: 'Çay', names: { en: 'Tea' }, tagIds: ['v', 'g'] },
      { ...base, id: 'kek', name: 'Kek', names: { en: 'Cake' } },
    ],
  } as unknown as Menu;
  const show = (m: Menu = tagged) => render(<GuestMenu menu={m} api={{ get: vi.fn(), post: vi.fn().mockResolvedValue({}) }} />);
  const names = () => screen.queryAllByRole('article').map((a) => within(a).getByRole('heading').textContent);

  it('hızlı süzgeç düğmesi ürünleri süzer; iki etikette ikisini de taşıyan kalır', () => {
    show();
    const quick = screen.getByRole('button', { name: 'Vegan' });
    expect(quick).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(quick);
    expect(quick).toHaveAttribute('aria-pressed', 'true');
    expect(names()).toEqual(['Latte', 'Çay']);
    fireEvent.click(within(screen.getByRole('group', { name: 'Beslenme' })).getByRole('checkbox', { name: 'Glutensiz' }));
    expect(names()).toEqual(['Çay']);
    fireEvent.click(screen.getByRole('button', { name: 'Süzgeci temizle' }));
    expect(names()).toEqual(['Latte', 'Çay', 'Kek']);
  });

  it('etiketler misafirin dilinde görünür ve aramada iki dilde bulunur', () => {
    show();
    fireEvent.change(screen.getByLabelText('Menü dili'), { target: { value: 'en' } });
    expect(screen.getByRole('button', { name: 'Plant-based' })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Dietary' })).toBeInTheDocument();
    for (const q of ['plant', 'vegan']) {
      fireEvent.change(screen.getByLabelText('Search menu'), { target: { value: q } });
      expect(names()).toEqual(['Latte', 'Tea']);
    }
  });

  it('menü yenilenince kalkan etiket süzmeye devam etmez', () => {
    const { rerender } = show();
    fireEvent.click(screen.getByRole('button', { name: 'Vegan' }));
    expect(names()).toEqual(['Latte', 'Çay']);
    const kalkan = { ...tagged, tags: tagged.tags!.filter((x) => x.id !== 'v'), items: tagged.items.map((i) => ({ ...i, tagIds: i.tagIds?.filter((x) => x !== 'v') })) } as Menu;
    rerender(<GuestMenu menu={kalkan} api={{ get: vi.fn(), post: vi.fn().mockResolvedValue({}) }} />);
    expect(names()).toEqual(['Latte', 'Çay', 'Kek']);
    expect(screen.queryByRole('button', { name: 'Süzgeci temizle' })).toBeNull();
  });

  it('süzgece uyan ürün kalmazsa söylenir; etiketsiz menüde süzgeç çıkmaz', () => {
    const { unmount } = show({ ...tagged, items: tagged.items.filter((i) => i.id !== 'cay') } as Menu);
    fireEvent.click(screen.getByRole('button', { name: 'Vegan' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Glutensiz' }));
    expect(screen.getByText('Bu seçime uyan ürün yok.')).toBeInTheDocument();
    unmount();
    show(menu);
    expect(screen.queryByRole('group', { name: 'Süzgeç' })).toBeNull();
  });
});
