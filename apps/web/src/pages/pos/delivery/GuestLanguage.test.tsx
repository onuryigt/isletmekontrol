import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { GuestMenu, type Menu } from './MobileMenu';

it.each([true, false])('dil seçimi ürün, arama, ayrıntı ve dolu sepeti birlikte günceller (kiosk %s)', async kiosk => {
  const menu = { name: 'Cafe', table: kiosk ? undefined : 'M1', ticketToken: 'test', open: true, style: { orders: true, direct: true },
    items: [{ id: '1', name: 'Çay', names: { de: 'Tee', ar: 'شاي' }, price: 1200, slots: [], groups: [] }] } as unknown as Menu;
  const post = vi.fn().mockResolvedValue({ total: 1200, amounts: [1200] });
  render(<GuestMenu menu={menu} api={{ post, get: vi.fn() }} reset={kiosk ? vi.fn() : undefined} />);
  const select = screen.getByLabelText('Menü dili');
  fireEvent.change(select, { target: { value: 'de' } });
  expect(screen.getByRole('searchbox', { name: 'Im Menü suchen' })).toHaveAttribute('placeholder', 'Produkt oder Kategorie suchen');
  if (kiosk) expect(screen.getByText('Abbrechen und neu starten')).toBeVisible();
  fireEvent.click(screen.getByText('Tee · Details'));
  fireEvent.click(screen.getByText('In den Warenkorb'));
  expect(await screen.findByText('Bestellung senden')).toBeEnabled();
  fireEvent.change(select, { target: { value: 'ar' } });
  expect(screen.getByRole('main')).toHaveAttribute('dir', 'rtl');
  expect(screen.getByText('شاي · التفاصيل')).toBeVisible();
  expect(screen.getByText('شاي · أضف إلى السلة')).toBeVisible();
  expect(screen.getByText('إرسال الطلب')).toBeEnabled();
  if (kiosk) expect(screen.getByText('إلغاء والعودة للبداية')).toBeVisible();
  fireEvent.change(select, { target: { value: 'tr' } });
  expect(screen.getByRole('main')).toHaveAttribute('dir', 'ltr');
  expect(screen.getByText('Sepet · 1 ürün')).toBeVisible();
  expect(post.mock.calls.filter(([path]) => path === '/quote')).toHaveLength(1);
});
