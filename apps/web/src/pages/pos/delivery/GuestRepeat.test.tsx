import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { GuestMenu, type Menu } from './MobileMenu';

const base = { groups: [], slots: [], price: 1000, discount: 0, soldOut: false };
const size = { id: 'g', name: 'Boy', minSelect: 0, maxSelect: 1, options: [{ id: 'buyuk', name: 'Büyük', active: true, priceDelta: 500 }] };
const menu = {
  ticketToken: 'belge', table: 'Masa 1', session: 'oturum', name: 'Örnek', open: true, style: { orders: true, direct: true },
  items: [{ ...base, id: 'cay', name: 'Çay', names: { en: 'Tea' }, groups: [size] }, { ...base, id: 'su', name: 'Su', names: { en: 'Water' } }],
} as unknown as Menu;
const post = vi.fn(async (path: string, _body?: unknown): Promise<unknown> =>
  path === '/quote' ? { total: 2500, discount: 0, service: 0 } : path === '/order' ? { id: 'ilk', status: 'QUEUED', number: '71' } : { status: 'QUEUED', number: '71' });
const api = { get: vi.fn(), post } as never;
const orders = () => post.mock.calls.filter(([path]) => path === '/order').map(([, body]) => body as { lines: unknown[] });
beforeEach(() => { post.mockClear(); });
afterEach(cleanup);

async function firstRound(m = menu, reset?: () => void) {
  const view = render(<GuestMenu menu={m} api={api} reset={reset} />);
  fireEvent.click(screen.getByRole('button', { name: 'Çay · Ayrıntılar' }));
  fireEvent.click(screen.getByLabelText(/Büyük/));
  fireEvent.click(screen.getByRole('button', { name: /^Sepete ekle/ }));
  fireEvent.click(screen.getByRole('button', { name: /^Su · .*ekle/i }));
  const send = await screen.findByRole('button', { name: 'Siparişi gönder' });
  await waitFor(() => expect(send).toBeEnabled());
  fireEvent.click(send);
  await waitFor(() => expect(orders()).toHaveLength(1));
  return view;
}

it('verilen siparişte ne istendiği yazar; aynısı seçimleriyle tek dokunuşla sepete gelir ve onaysız gitmez', async () => {
  await firstRound();
  const card = (await screen.findByText(/71/)).closest('section')!;
  expect(card).toHaveTextContent('1 × Çay');
  expect(card).toHaveTextContent('Büyük');
  expect(card).toHaveTextContent('1 × Su');
  fireEvent.click(within(card).getByRole('button', { name: 'Aynısını sepete ekle' }));
  expect(orders()).toHaveLength(1);
  const send = await screen.findByRole('button', { name: 'Siparişi gönder' });
  await waitFor(() => expect(send).toBeEnabled());
  fireEvent.click(send);
  await waitFor(() => expect(orders()).toHaveLength(2));
  expect(orders()[1].lines).toEqual(orders()[0].lines);
});

it('sepette ürün varken yinelenen sipariş sepetin üstüne eklenir', async () => {
  await firstRound();
  fireEvent.click(screen.getByRole('button', { name: /^Su · .*ekle/i }));
  fireEvent.click(await screen.findByRole('button', { name: 'Aynısını sepete ekle' }));
  expect(screen.getByRole('heading', { name: /3 ürün/ })).toBeVisible();
});

it('düğmeye hızlı çift dokunmak siparişi bir kez ekler; sonradan yine eklenebilir', async () => {
  await firstRound();
  const again = await screen.findByRole('button', { name: 'Aynısını sepete ekle' });
  const clock = vi.spyOn(performance, 'now');
  try {
    clock.mockReturnValue(10_000);
    fireEvent.click(again);
    clock.mockReturnValue(10_300);
    fireEvent.click(again);
    expect(screen.getByRole('heading', { name: /2 ürün/ })).toBeVisible();
    clock.mockReturnValue(12_000);
    fireEvent.click(again);
    expect(screen.getByRole('heading', { name: /4 ürün/ })).toBeVisible();
  } finally { clock.mockRestore(); }
});

it('biten ürün eklenmez ve söylenir; hiçbiri kalmadıysa düğme çıkmaz', async () => {
  const view = await firstRound();
  await screen.findByRole('button', { name: 'Aynısını sepete ekle' });
  const without = (...gone: string[]) => ({ ...menu, items: menu.items.map(i => gone.includes(i.id) ? { ...i, soldOut: true } : i) }) as Menu;
  view.rerender(<GuestMenu menu={without('su')} api={api} />);
  fireEvent.click(screen.getByRole('button', { name: 'Aynısını sepete ekle' }));
  expect(screen.getByRole('heading', { name: /1 ürün/ })).toBeVisible();
  expect(screen.getByText('Şu an verilemeyen ürünler eklenmedi: Su')).toBeVisible();
  view.rerender(<GuestMenu menu={without('su', 'cay')} api={api} />);
  expect(screen.queryByRole('button', { name: 'Aynısını sepete ekle' })).toBeNull();
});

it('seçeneği kaldırılan ürün eksik seçimle eklenmez', async () => {
  const view = await firstRound();
  await screen.findByRole('button', { name: 'Aynısını sepete ekle' });
  view.rerender(<GuestMenu menu={{ ...menu, items: [{ ...menu.items[0], groups: [{ ...size, options: [{ ...size.options[0], active: false }] }] }, menu.items[1]] } as unknown as Menu} api={api} />);
  fireEvent.click(screen.getByRole('button', { name: 'Aynısını sepete ekle' }));
  expect(screen.getByText('Şu an verilemeyen ürünler eklenmedi: Çay')).toBeVisible();
  expect(screen.getByRole('heading', { name: /1 ürün/ })).toBeVisible();
});

it('misafirin dilinde yazar; kioskta sonraki kişiye önceki sipariş gösterilmez', async () => {
  await firstRound();
  fireEvent.change(screen.getByLabelText('Menü dili'), { target: { value: 'en' } });
  expect(await screen.findByRole('button', { name: 'Add the same again' })).toBeVisible();
  expect(screen.getByText(/71/).closest('section')).toHaveTextContent('1 × Tea');
  cleanup(); post.mockClear();
  await firstRound({ ...menu, table: undefined } as Menu, vi.fn());
  await screen.findByText(/71/);
  expect(screen.queryByRole('button', { name: 'Aynısını sepete ekle' })).toBeNull();
});
