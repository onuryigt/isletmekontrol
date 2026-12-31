import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { SessionProvider } from '../../lib/session';
import { fakeApi } from '../../test/fakeApi';
import { OrderSection, type Extras } from './MemberAppExtras';

afterEach(() => vi.unstubAllGlobals());
const branch = (id: string, name: string, extra: object = {}) => ({ id, name, address: null, latitude: null, longitude: null, phone: null, note: null, hours: [], state: { known: true, open: true, closesInMin: null, opensAt: null }, directionsUrl: null, pickup: true, delivery: true, ...extra });
const order = (branchId: string | undefined, extra: object = {}) => ({ id: 'o-' + branchId, branchId, branchName: 'x', number: '1', ticketStatus: null, requestStatus: null, kind: 'PICKUP', pickupStage: 'DONE', delivery: false, total: 100, createdAt: '2026-12-30T09:00:00Z', ...extra });
async function open(branches: object[], orders: object[]) {
  const api = fakeApi({ 'GET /mobile-app/branches': { items: branches }, 'GET /mobile-app/pickup/b2/delivery': { addresses: [], neighborhoods: [], zonesActive: false, everywhere: true, currency: 'TRY' } } as never);
  vi.stubGlobal('fetch', api.fetchImpl);
  render(<QueryClientProvider client={new QueryClient()}><SessionProvider fetchImpl={api.fetchImpl}>
    <OrderSection session="uye" appToken="uyg" extras={{ orders, ratings: [], rateParts: false } as unknown as Extras} fakePay={false} />
  </SessionProvider></QueryClientProvider>);
  await waitFor(() => expect(api.find('GET', '/mobile-app/branches')).toHaveLength(1));
  await screen.findByRole('group', { name: 'Sipariş türü' });
}
const two = [branch('b1', 'Moda'), branch('b2', 'Bornova')];
const box = () => screen.getByRole('combobox', { name: /Şube/ });
const openMenu = () => screen.getAllByRole('button', { name: 'Menüyü aç' })[1]!;

it('son gel-al siparişinin şubesi seçili gelir, üye değiştirebilir', async () => {
  await open(two, [order('b1', { kind: 'TABLE' }), order('b2'), order('b1')]);
  expect(box()).toHaveTextContent('Bornova');
  expect(screen.getByText('Son sipariş verdiğiniz şube')).toBeVisible();
  expect(openMenu()).toBeEnabled();
  fireEvent.mouseDown(box());
  fireEvent.click(await screen.findByRole('option', { name: 'Moda' }));
  expect(box()).toHaveTextContent('Moda');
  expect(screen.queryByText('Son sipariş verdiğiniz şube')).toBeNull();
});
it('son sipariş eve servisse eve servis seçili gelir', async () => {
  await open(two, [order('b2', { delivery: true })]);
  expect(screen.getByRole('button', { name: 'Eve servis' })).toHaveAttribute('aria-pressed', 'true');
  expect(box()).toHaveTextContent('Bornova');
  fireEvent.click(screen.getByRole('button', { name: 'Gel-al' }));
  expect(screen.getByRole('button', { name: 'Gel-al' })).toHaveAttribute('aria-pressed', 'true');
});
it('tek şube kendiliğinden seçilir', async () => {
  await open([two[0]!], []);
  expect(box()).toHaveTextContent('Moda');
  expect(screen.queryByText('Son sipariş verdiğiniz şube')).toBeNull();
});
it('şube kapalıysa, artık sipariş almıyorsa ya da eski sunucu şubeyi söylemiyorsa üye kendi seçer', async () => {
  await open([two[0]!, branch('b2', 'Bornova', { state: { known: true, open: false, closesInMin: null, opensAt: null } }), branch('b3', 'Kordon', { pickup: false, delivery: false })], [order('b2'), order('b3'), order(undefined)]);
  expect(box()).not.toHaveTextContent(/Moda|Bornova|Kordon/);
  expect(openMenu()).toBeDisabled();
});
