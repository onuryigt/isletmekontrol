import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { GuestMenu, type Menu } from './MobileMenu';

const menu = { ticketToken: null, table: 'Masa 1', session: 's', name: 'Örnek', open: true, style: { orders: false, calls: true }, items: [] } as unknown as Menu;
let answer: () => unknown;
let watch: boolean | undefined;
const post = vi.fn(async (path: string, _body?: unknown) => (path === '/call' ? { id: 'c1', watch } : path === '/call-state' ? answer() : {}));
const asked = () => post.mock.calls.filter(([p]) => p === '/call-state').length;
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
beforeEach(() => { vi.useFakeTimers(); post.mockClear(); watch = true; answer = () => ({ seen: false }); });
afterEach(() => { cleanup(); vi.useRealTimers(); });
const call = async (lang = 'tr') => {
  render(<GuestMenu menu={menu} api={{ get: vi.fn(), post } as never} initialLanguage={lang} />);
  fireEvent.click(screen.getByRole('button', { name: lang === 'tr' ? 'Garson çağır' : 'Call waiter' }));
  await wait(0);
};

it('garson çağrıyı görünce misafire yazar ve sormayı bırakır', async () => {
  await call();
  expect(screen.getByText('İsteğiniz iletildi.')).toBeInTheDocument();
  await wait(8000);
  expect(asked()).toBe(1);
  answer = () => { throw new Error('bağlantı'); };
  await wait(8000);
  answer = () => ({ seen: true });
  await wait(8000);
  expect(screen.getByText('Çağrınız görüldü. Garson masanıza geliyor.')).toBeInTheDocument();
  await wait(60_000);
  expect(asked()).toBe(3);
});

it('yarım saat sonra sormayı bırakır; eski sunucuda hiç sormaz', async () => {
  await call();
  await wait(40 * 60_000);
  const n = asked();
  expect(n).toBeLessThan(240);
  await wait(60_000);
  expect(asked()).toBe(n);
  cleanup(); post.mockClear(); watch = undefined;
  await call();
  await wait(60_000);
  expect(asked()).toBe(0);
});
