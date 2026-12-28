import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createRef, useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { SaleCategory, SaleItem } from '../../lib/pos';
import { ALL, CatalogPane, catalogNav, CategoryRail, FAVORITES, filterItems, navDescendants } from './CatalogPane';
import { TicketPanel } from './TicketPanel';
import type { TicketView, ViewLine } from './ticketModel';

const cat = (id: string, name: string, parentId: string | null, sortOrder = 0, extra: Partial<SaleCategory> = {}) =>
  ({ id, name, parentId, sortOrder, color: null, ...extra }) as SaleCategory;
const item = (id: string, name: string, categoryId: string | null, extra: Partial<SaleItem> = {}) =>
  ({ id, name, categoryId, price: 1000, code: null, barcode: null, taxRateBp: 1000, color: null, sortOrder: 0, kind: 'ITEM', groupIds: [], slots: [], ...extra }) as SaleItem;

// İçecekler › Sıcak › Kahve › Espresso bazlı (4 seviye) ve iki seviyeli Tatlılar.
const categories = [
  cat('drinks', 'İçecekler', null, 0),
  cat('hot', 'Sıcak', 'drinks', 0),
  cat('cold', 'Soğuk', 'drinks', 1),
  cat('coffee', 'Kahve', 'hot', 0),
  cat('tea', 'Çay', 'hot', 1),
  cat('espresso', 'Espresso bazlı', 'coffee', 0),
  cat('filter', 'Filtre', 'coffee', 1),
  cat('desserts', 'Tatlılar', null, 1),
  cat('milky', 'Sütlü', 'desserts', 0),
  cat('secret', 'Gizli', 'coffee', 2, { showOnPos: false }),
  cat('secret2', 'Gizli alt', 'secret', 0),
];
const items = [
  item('latte', 'Latte', 'espresso', { favorite: true }),
  item('v60', 'V60', 'filter'),
  item('black', 'Siyah çay', 'tea'),
  item('lemonade', 'Limonata', 'cold'),
  item('sutlac', 'Sütlaç', 'milky'),
  item('hidden', 'Gizli kahve', 'secret2'),
  item('room', 'Deniz manzaralı oda', null, { saleUnit: 'LODGING', price: 250000 }),
];

/** Satış ekranındaki gezinme mantığının aynısı (SaleScreen `visible`). */
function Harness({ list = items }: { list?: SaleItem[] }) {
  const nav = catalogNav(categories);
  const [category, setCategory] = useState(ALL);
  const [sub, setSub] = useState<string | null>(null);
  const direct = filterItems(list, category, '', { sub, hidden: nav.hidden });
  const children = new Set(category === ALL || category === FAVORITES ? [] : navDescendants(nav, sub ?? category));
  const visible = direct.length || !children.size ? direct : list.filter((i) => i.categoryId && children.has(i.categoryId));
  return (
    <>
      <CategoryRail categories={nav.roots} favorites={list.some((i) => i.favorite)} colors={nav.colors} value={category} onChange={(id) => { setCategory(id); setSub(null); }} />
      <CatalogPane timezone="Europe/Istanbul"
        items={visible} allItems={list} colors={nav.colors} categoryNames={new Map()} query="" onQuery={vi.fn()} onAdd={vi.fn()} onSearchEnter={vi.fn()}
        searchRef={createRef<HTMLInputElement>()} inTicket={new Map()} loading={false} error={null} showImages={false}
        nav={nav} category={category} sub={sub} onSub={setSub}
      />
    </>
  );
}

const products = () => within(screen.getByRole('list', { name: 'Ürünler' })).getAllByRole('listitem').map((li) => li.textContent ?? '');

it('şube saatinde ürün dokunmadan açılır ve süre dolduğunda tekrar kapanır', () => {
  vi.useFakeTimers();
  try {
    vi.setSystemTime(new Date('2026-12-28T05:59:59.500Z'));
    const ui = render(<Harness list={[item('hours', 'Kahvaltı', null, { saleWindow: { from: '09:00', to: '09:01' } })]} />);
    const card = () => screen.getByRole('button', { name: /^Kahvaltı,/ });
    expect(card()).toBeDisabled();
    act(() => { vi.advanceTimersByTime(500); });
    expect(card()).toBeEnabled();
    act(() => { vi.advanceTimersByTime(60000); });
    expect(card()).toBeDisabled();
    expect(card()).toHaveAccessibleName(/Satış saati dışında · 09:00–09:01/);
    ui.unmount();
  } finally { vi.useRealTimers(); }
});

describe('M11 derin kategori gezinmesi', () => {
  it('alt kategoriye iner, kırıntı yolu ve Geri ile çıkar; gizli dal hiç görünmez', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(screen.getByRole('button', { name: 'İçecekler' }));
    // Kök: alt kategori çipleri; alt kategorisi olan çip "aç" diye okunur.
    const chips = () => screen.getByRole('navigation', { name: /alt kategorileri$/ });
    expect(within(chips()).getByRole('button', { name: 'Sıcak, alt kategorileri aç' })).toBeInTheDocument();
    expect(within(chips()).getByRole('button', { name: 'Soğuk' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.queryByRole('navigation', { name: 'Kategori yolu' })).toBeNull();
    // Klasör kategori: kendi ürünü yok, bütün alt ağacın ürünleri listelenir (gizli dal hariç).
    expect(products().join()).toContain('Latte');
    expect(products().join()).not.toContain('Gizli kahve');

    await user.click(within(chips()).getByRole('button', { name: 'Sıcak, alt kategorileri aç' }));
    await user.click(within(chips()).getByRole('button', { name: 'Kahve, alt kategorileri aç' }));
    const trail = screen.getByRole('navigation', { name: 'Kategori yolu' });
    expect(within(trail).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['İçecekler', 'Sıcak', 'Kahve']);
    expect(within(trail).getByText('Kahve')).toHaveAttribute('aria-current', 'location');
    expect(within(chips()).queryByRole('button', { name: /Gizli/ })).toBeNull();

    await user.click(within(chips()).getByRole('button', { name: 'Filtre' }));
    expect(within(chips()).getByRole('button', { name: 'Filtre' })).toHaveAttribute('aria-pressed', 'true');
    expect(products()).toHaveLength(1);
    expect(products()[0]).toContain('V60');

    // Kırıntıdan doğrudan bir üst seviyeye, sonra Geri ile köke.
    await user.click(within(trail).getByRole('button', { name: 'Sıcak' }));
    expect(within(screen.getByRole('navigation', { name: 'Kategori yolu' })).getAllByRole('listitem')).toHaveLength(2);
    await user.click(screen.getByRole('button', { name: 'Geri: üst kategori' }));
    expect(screen.queryByRole('navigation', { name: 'Kategori yolu' })).toBeNull();
    expect(within(chips()).getByRole('button', { name: 'İçecekler' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('iki seviyeli kategoride eski davranış: çip seçimi, kırıntı yolu yok', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(screen.getByRole('button', { name: 'Tatlılar' }));
    const chips = screen.getByRole('navigation', { name: 'Tatlılar alt kategorileri' });
    await user.click(within(chips).getByRole('button', { name: 'Sütlü' }));
    expect(within(chips).getByRole('button', { name: 'Sütlü' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByRole('navigation', { name: 'Kategori yolu' })).toBeNull();
    expect(products()[0]).toContain('Sütlaç');
  });

  it('üstü gizli kategorinin bütün alt ağacı gizlidir (sıralamadan bağımsız)', () => {
    const nav = catalogNav([...categories].reverse());
    expect([...nav.hidden].sort()).toEqual(['secret', 'secret2']);
    expect(navDescendants(nav, 'drinks')).toEqual(expect.arrayContaining(['hot', 'cold', 'coffee', 'tea', 'espresso', 'filter']));
    expect(navDescendants(nav, 'drinks')).not.toContain('secret2');
  });
});

describe('M33 Favoriler sekmesi', () => {
  it('favori ürün varsa sekmelerin başında görünür ve yalnız favorileri listeler', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const rail = screen.getByRole('navigation', { name: 'Kategoriler' });
    expect(within(rail).getAllByRole('button').map((b) => b.textContent).slice(0, 3)).toEqual(['Tümü', 'Favoriler', 'İçecekler']);
    await user.click(within(rail).getByRole('button', { name: 'Favoriler' }));
    expect(products()).toHaveLength(1);
    expect(products()[0]).toContain('Latte');
  });

  it('favori yoksa sekme gösterilmez', () => {
    render(<Harness list={items.map((i) => ({ ...i, favorite: false }))} />);
    expect(within(screen.getByRole('navigation', { name: 'Kategoriler' })).queryByRole('button', { name: 'Favoriler' })).toBeNull();
  });
});

describe('M26 konaklama (gece)', () => {
  it('ürün kutucuğunda gecelik fiyat', () => {
    render(<Harness />);
    const room = screen.getByRole('button', { name: /^Deniz manzaralı oda/ });
    expect(room).toHaveAccessibleName(expect.stringContaining('gecelik'));
    expect(room).toHaveTextContent('/gece');
  });

  it('adisyon satırında gece birimi', () => {
    const line = { id: 'oda', menuItemId: 'room', name: 'Deniz manzaralı oda', quantity: 3, unitPrice: 250000, total: 750000, sent: false } as ViewLine;
    const ticket = { id: 't', number: 1, status: 'OPEN', itemCount: 3, total: 750000, taxTotal: 0, lines: [line] } as TicketView;
    render(<TicketPanel ticket={ticket} methods={[]} selectedLineId={line.id} onSelectLine={vi.fn()} unitOf={() => 'LODGING'}
      onQuantity={vi.fn()} onRemove={vi.fn()} onPay={vi.fn()} onPayScreen={vi.fn()} onCustomer={vi.fn()} onSend={vi.fn()} onHold={vi.fn()} onClear={vi.fn()} busy={false} />);
    const row = within(screen.getByRole('listitem'));
    expect(row.getByRole('button', { name: 'Deniz manzaralı oda gece sayısını artır' })).toBeInTheDocument();
    expect(row.getAllByText(/3 gece/).length).toBeGreaterThan(0);
  });
});
