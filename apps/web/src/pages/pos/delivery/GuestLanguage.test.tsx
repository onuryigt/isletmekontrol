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

it.each([
  ['de', 'MARKER', 'Nummer des Aufstellers', 'Die Nummer auf dem Aufsteller von der Theke.'],
  ['ar', 'TABLE', 'رقم الطاولة', 'رقم الطاولة التي تجلس عليها.'],
])('zorunlu kiosk numarası ve ipucu seçilen dilde kalır (%s, %s)', async (lang, kind, label, hint) => {
  const menu = { name: 'Cafe', ticketToken: 'test', open: true, style: { orders: true, direct: true },
    kioskSettings: { callNumber: { kind, required: true, maxLength: 6 } },
    items: [{ id: '1', name: 'Çay', names: { de: 'Tee', ar: 'شاي' }, price: 1200, slots: [], groups: [] }] } as unknown as Menu;
  const post = vi.fn().mockResolvedValue({ total: 1200, amounts: [1200] });
  render(<GuestMenu menu={menu} api={{ post, get: vi.fn() }} reset={vi.fn()} />);
  const select = screen.getByLabelText('Menü dili');
  fireEvent.click(screen.getByText('Çay · Sepete ekle'));
  const send = await screen.findByText('Siparişi gönder');
  expect(send).toBeDisabled();
  fireEvent.change(select, { target: { value: lang } });
  const field = screen.getByLabelText(label);
  expect(field).toHaveAccessibleDescription(hint);
  fireEvent.change(field, { target: { value: '71' } });
  expect(send).toBeEnabled();
  fireEvent.change(select, { target: { value: 'tr' } });
  expect(screen.getByLabelText(kind === 'TABLE' ? 'Masa numarası' : 'İşaretçi numarası')).toHaveValue('71');
  expect(post).toHaveBeenCalledTimes(1);
});

it.each([true, false])('Arapça siparişten sonra takip dili ve yönü korunur (kiosk %s)', async kiosk => {
  const menu = { name: 'Cafe', table: kiosk ? undefined : 'M1', ticketToken: 'test', open: true, style: { orders: true, direct: true },
    items: [{ id: '1', name: 'Çay', names: { ar: 'شاي' }, price: 1200, slots: [], groups: [] }] } as unknown as Menu;
  const post = vi.fn().mockImplementation(async path => path === '/quote' ? { total: 1200, amounts: [1200] } :
    { id: 'r', number: '71', orderNumber: '102', status: 'READY', loyalty: { amount: 200, points: 2, remaining: 1000, paid: false } });
  render(<GuestMenu menu={menu} api={{ post, get: vi.fn() }} reset={kiosk ? vi.fn() : undefined} />);
  fireEvent.change(screen.getByLabelText('Menü dili'), { target: { value: 'ar' } });
  fireEvent.click(screen.getByText('شاي · أضف إلى السلة'));
  const send = await screen.findByText('إرسال الطلب');
  expect(send).toBeEnabled();
  fireEvent.click(send);
  const order = await screen.findByText('رقم الطلب · 71');
  expect(order.closest('[lang]')).toHaveAttribute('lang', 'ar');
  expect(order.closest('[dir]')).toHaveAttribute('dir', 'rtl');
  expect(screen.getByText('رقم الفاتورة · 102')).toBeVisible();
  expect(screen.getByText('جاهز')).toBeVisible();
  if (kiosk) {
    expect(screen.getByText(/المتبقي عند الصندوق/)).toHaveTextContent('10,00');
    expect(screen.getByText('طلب جديد')).toBeVisible();
  } else {
    expect(screen.queryByText(/المتبقي عند الصندوق/)).toBeNull();
    fireEvent.change(screen.getByLabelText('لغة القائمة'), { target: { value: 'tr' } });
    expect(screen.getByText('Sipariş no · 71')).toBeVisible();
  }
  expect(post.mock.calls.filter(([path]) => path === '/order')).toHaveLength(1);
});
