import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { GuestMenu, type Menu } from './MobileMenu';

const menu = { ticketToken: 'b', table: 'Gel-al', session: 's', name: 'Örnek', open: true, currency: 'TRY', style: { orders: true, direct: true, showRequestPrice: true },
  items: [{ id: 'cay', name: 'Çay', groups: [], slots: [], price: 1000, discount: 0, soldOut: false }] } as unknown as Menu;
const show = async (earn: object | undefined, lang = 'tr') => {
  render(<GuestMenu menu={menu} initialLanguage={lang} api={{ get: vi.fn(), post: vi.fn(async (p: string) => (p === '/quote' ? { subtotal: 1000, discount: 0, service: 0, total: 1000, amounts: [1000], earn } : {})) } as never} />);
  fireEvent.click(screen.getByRole('button', { name: /^Çay · (Sepete ekle|Add)/ }));
  await screen.findByText((_, el) => el?.tagName === 'STRONG' && /· ₺10/.test(el.textContent ?? ''));
};
afterEach(cleanup);

it.each([
  [{ type: 'POINTS', points: 500 }, 'Bu siparişle ₺5,00 puan kazanırsınız.'],
  [{ type: 'STAMP', points: 1, left: 2 }, 'Bu siparişle damga kazanırsınız, ödüle 2 damga kalır.'],
  [{ type: 'STAMP', points: 1, left: 0 }, 'Bu siparişle ödülünüzü kazanırsınız.'],
  [{ type: 'STAMP', points: 0, missing: 5000 }, 'Damga kazanmak için ₺50,00 daha ekleyin.'],
  [{ type: 'POINTS', points: 0, missing: 5000 }, 'Puan kazanmak için ₺50,00 daha ekleyin.'],
])('%o: sepette kazanımı yazar', async (earn, text) => {
  await show(earn);
  expect(screen.getByText(text)).toBeInTheDocument();
});

it('kazanım yoksa ya da sunucu eskiyse satır çıkmaz; misafirin dilinde yazar', async () => {
  await show(undefined);
  expect(screen.queryByText(/kazan/)).toBeNull();
  cleanup();
  await show({ type: 'POINTS', points: 500 }, 'en');
  expect(screen.getByText('You will earn ₺5,00 in points with this order.')).toBeInTheDocument();
});
