import { fireEvent, render, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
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

it('kategori yolu yoksa eski düz liste', () => {
  const sections = menuSections([{ category: 'A' }, { category: 'B' }], () => '', '');
  expect(sections).toEqual([{ path: '', items: [{ category: 'A' }, { category: 'B' }] }]);
});
