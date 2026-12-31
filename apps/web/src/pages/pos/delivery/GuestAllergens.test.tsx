import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { GuestMenu, type Menu } from './MobileMenu';

const base = { groups: [], slots: [], price: 1000, discount: 0, soldOut: false };
const items = [
  { ...base, id: 'sutlac', name: 'Sütlaç', allergenCodes: ['MILK'], suggestions: ['kadayif'] },
  { ...base, id: 'kadayif', name: 'Kadayıf', allergenCodes: ['GLUTEN', 'NUTS'] },
  { ...base, id: 'cay', name: 'Çay' },
  { ...base, id: 'ayran', name: 'Ayran', allergens: 'süt ürünü' },
  { ...base, id: 'menu', name: 'Tatlı menüsü', allergenCodes: ['EGGS'], slots: [{ id: 's', name: 'Tatlı', components: [{ menuItemId: 'sutlac', name: 'Sütlaç', groups: [], isDefault: true }] }] },
];
const menu = { ticketToken: 'b', table: 'Masa 1', session: 's', name: 'Örnek', open: true, currency: 'TRY', style: { orders: true }, items } as unknown as Menu;
const post = vi.fn(async (_path: string, _body?: unknown) => ({}));
const show = (m = menu, lang = 'tr') => render(<GuestMenu menu={m} api={{ get: vi.fn(), post } as never} initialLanguage={lang} />);
const names = () => screen.getAllByRole('heading', { level: 2 }).map(h => h.textContent).filter(n => items.some(i => i.name === n));
const pick = (name: string) => { fireEvent.click(screen.getByText(/^Alerjim var/)); fireEvent.click(screen.getByRole('checkbox', { name })); };
afterEach(() => { cleanup(); post.mockClear(); });

it('seçilen alerjeni içeren ürün menüden kalkar; bilgisi olmayan ürün güvenli sayılmaz, uyarıyla kalır', () => {
  show();
  fireEvent.click(screen.getByText('Alerjim var'));
  expect(within(screen.getByRole('group', { name: 'Alerjim var' })).getAllByRole('checkbox')).toHaveLength(14);
  // Menüde kodu geçmeyen alerjen de sorulur: bilgisi olmayan ürün onu içerebilir.
  fireEvent.click(screen.getByRole('checkbox', { name: 'Yer fıstığı' }));
  expect(screen.getByText(/0 ürün gizlendi/)).toBeInTheDocument();
  expect(screen.getAllByText('Alerjen bilgisi girilmemiş. Personele sorun.')).toHaveLength(2);
  fireEvent.click(screen.getByRole('checkbox', { name: 'Yer fıstığı' }));
  fireEvent.click(screen.getByRole('checkbox', { name: 'Süt (laktoz dahil)' }));
  expect(names()).toEqual(['Kadayıf', 'Çay', 'Ayran', 'Tatlı menüsü']);
  expect(screen.getByText(/1 ürün gizlendi/)).toHaveTextContent('siparişten önce personele sorun');
  const card = (name: string) => screen.getByRole('heading', { name }).closest('article')!;
  for (const name of ['Çay', 'Ayran']) expect(card(name)).toHaveTextContent('Alerjen bilgisi girilmemiş. Personele sorun.');
  expect(card('Kadayıf')).not.toHaveTextContent('Personele sorun');
  // İçindeki seçenek alerjeni taşıyan menü gizlenmez, seçimde uyarılır.
  expect(card('Tatlı menüsü')).toHaveTextContent('Seçtiklerinizde alerjen olabilir. Personele sorun.');
  fireEvent.click(screen.getByRole('checkbox', { name: 'Süt (laktoz dahil)' }));
  expect(names()).toHaveLength(5);
});

it('sepetteki ürün seçilen alerjeni içeriyorsa söylenir; öneride çıkmaz; seçim sunucuya gitmez', async () => {
  show();
  fireEvent.click(screen.getByRole('button', { name: 'Sütlaç · Sepete ekle' }));
  expect(await screen.findByRole('region', { name: /Yanına/ })).toHaveTextContent('Kadayıf');
  pick('Sert kabuklu yemişler');
  expect(screen.queryByRole('region', { name: /Yanına/ })).toBeNull();
  expect(screen.queryByRole('alert')).toBeNull();
  fireEvent.click(screen.getByRole('checkbox', { name: 'Süt (laktoz dahil)' }));
  expect(screen.getByRole('alert')).toHaveTextContent('Sepetinizde seçtiğiniz alerjeni içeren ürün var: Sütlaç');
  expect(JSON.stringify(post.mock.calls)).not.toMatch(/MILK|NUTS/);
});

it('bilgisi olmayan ya da seçenekli ürün sepete girince de uyarılır; önerilmez', async () => {
  show({ ...menu, items: [{ ...items[1], suggestions: ['cay'] }, ...items.slice(2)] } as unknown as Menu);
  fireEvent.click(screen.getByRole('button', { name: 'Kadayıf · Sepete ekle' }));
  expect(await screen.findByRole('region', { name: /Yanına/ })).toHaveTextContent('Çay');
  pick('Süt (laktoz dahil)');
  expect(screen.queryByRole('region', { name: /Yanına/ })).toBeNull();
  expect(screen.queryByRole('alert')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Çay · Sepete ekle' }));
  expect(screen.getByRole('alert')).toHaveTextContent('Sepetinizde alerjen bilgisi eksik ürün var, personele sorun: Çay');
});

it('hiçbir üründe alerjen kodu yoksa sorulmaz; misafirin dilinde yazar', () => {
  show({ ...menu, items: [items[2], items[3]] } as unknown as Menu);
  expect(screen.queryByText('Alerjim var')).toBeNull();
  cleanup(); show(menu, 'en');
  expect(screen.getByText('I have an allergy')).toBeInTheDocument();
});
