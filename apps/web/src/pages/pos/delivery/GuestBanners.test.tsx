/** QR menünün üstündeki afişler (docs/sozlesme/qr-menu-afisi.md). */
import { fireEvent, render, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import { GuestMenu, type Menu } from './MobileMenu';

const item = (id: string, name: string, over = {}) => ({ id, name, groups: [], slots: [], price: 9500, discount: 0, soldOut: false, categoryPath: ['İçecekler'], ...over });
const menu = (banners?: object[]) => ({ ticketToken: 'kod', name: 'Örnek', table: 'M1', open: true, currency: 'TRY', style: { orders: true }, items: [item('latte', 'Latte', { names: { en: 'Milk coffee' } }), item('cay', 'Çay')], banners }) as unknown as Menu;
const api = { post: vi.fn(async () => ({})), get: vi.fn() } as never;
const strip = () => screen.queryByRole('region', { name: 'Kampanyalar' });

it('afişler menünün üstündedir; ürün afişine dokununca ürün açılır, menüde olmayan ürünün afişi çizilmez', () => {
  render(<GuestMenu menu={menu([{ id: 'a', title: 'Yaz indirimi', url: '/pos/slides/files/a.png' }, { id: 'b', title: 'Bugün', itemId: 'latte' }, { id: 'c', title: 'Yok', itemId: 'silinmis' }])} api={api} />);
  const box = within(strip()!);
  expect(box.getByRole('img', { name: 'Yaz indirimi' })).toHaveAttribute('src', expect.stringContaining('/pos/slides/files/a.png'));
  expect(box.queryByText('Yok')).toBeNull();
  const card = box.getByRole('button', { name: /Bugün.*Latte.*95/ });
  fireEvent.click(card);
  expect(document.getElementById('guest-item-latte')).toBeInTheDocument();
});

it('arama yaparken afiş araya girmez; afiş yoksa bölüm çizilmez', () => {
  const view = render(<GuestMenu menu={menu([{ id: 'a', title: null, url: '/x.png' }])} api={api} />);
  expect(strip()).toBeVisible();
  fireEvent.change(screen.getByLabelText('Menüde ara'), { target: { value: 'çay' } });
  expect(strip()).toBeNull();
  view.unmount();
  render(<GuestMenu menu={menu()} api={api} />);
  expect(strip()).toBeNull();
});
