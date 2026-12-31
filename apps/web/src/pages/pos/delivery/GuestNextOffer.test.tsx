import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { GuestMenu, type Menu } from './MobileMenu';

const menu = {
  ticketToken: 'belge', table: 'Masa 1', session: 'oturum', name: 'Örnek', open: true, currency: 'TRY', style: { orders: true, direct: true, showRequestPrice: true },
  items: [{ groups: [], slots: [], price: 10000, discount: 0, soldOut: false, id: 'su', name: 'Su', names: { en: 'Water' } }],
} as unknown as Menu;
const open = (nextOffer: unknown, m = menu) => {
  const api = { get: vi.fn(), post: vi.fn(async (_p: string, body: { lines: { quantity: number }[] }) => ({ subtotal: 10000, total: 10000, discount: 0, service: 0, ...(body.lines[0]!.quantity === 1 && nextOffer ? { nextOffer } : {}) })) };
  render(<GuestMenu menu={m} api={api as never} />);
  fireEvent.click(screen.getByRole('button', { name: /^Su · .*ekle|^Water · .*add/i }));
};
afterEach(cleanup);

it('eksik tutar ve kazanç yazar; sınır geçilince cümle kalkar', async () => {
  open({ missing: 5000, gain: 1000 });
  expect(await screen.findByText('₺50,00 daha ekleyin, en az ₺10,00 indirim kazanın')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Su artır' }));
  await waitFor(() => expect(screen.queryByText(/daha ekleyin/)).toBeNull());
});
it('kazanç kesin değilse tutar vermez; teklif yoksa ve eski sunucuda hiç çıkmaz', async () => {
  open({ missing: 5000 });
  expect(await screen.findByText('₺50,00 daha ekleyin, indirim başlasın')).toBeVisible();
  cleanup();
  open(undefined);
  await waitFor(() => expect(screen.getByRole('button', { name: 'Siparişi gönder' })).toBeEnabled());
  expect(screen.queryByText(/daha ekleyin/)).toBeNull();
});
