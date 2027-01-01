/** Aynı yöne giden paketleri tek adımda aynı kuryeye verme (docs/sozlesme/teslimat-bolgesi.md). */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { ApiError } from '../../../api/client';
import type { PosApi } from '../posApi';
import { DeliveryScreen } from './DeliveryScreen';
import type { Together } from './types';

const near: Together = { by: 'PLACE', name: 'Caferağa', orders: [{ id: 'e', number: 43 }, { id: 'f', number: 44 }], soon: [{ number: 45, minutes: 4 }, { number: 46, minutes: 0 }], couriers: [{ shiftId: 's1', numbers: [40, 41] }] };
const shifts = ['Ece', 'Can'].map((name, i) => ({ id: 's' + i, membershipId: 'm' + i, name, active: 1, daily: 1 }));
function open(together: Together | null | undefined, status = 'READY', nextActions = ['call', 'cancel']) {
  let gone = false;
  let order: object = { id: 'd', number: 42, channel: 'DELIVERY', total: 12000, status, age: 11, urgent: true, lines: [], paymentChannel: 'CARD', timeline: [], courier: 'OWN', nextActions, reasons: ['Vazgeçti'], together };
  const board = () => ({ orders: gone ? [] : [order], counts: { ALL: 1 }, labels: { DELIVERY: 'Paket' }, platforms: [], acceptsZones: true, staff: shifts, couriers: shifts, urgent: [], branch: { phone: true, assign: true }, timezone: 'Europe/Istanbul', canManage: true });
  const post = vi.fn().mockResolvedValue({});
  const get = vi.fn().mockImplementation(async (path: string) => path === '/inbox' ? { calls: [], requests: [], tables: [] } : board());
  render(<DeliveryScreen api={{ delivery: { get, post, menu: vi.fn().mockResolvedValue({ items: [], optionGroups: [] }) } } as unknown as PosApi} onFatal={() => false} onLock={vi.fn()} membershipId="m" courier={false} />);
  return { post, leave: () => { gone = true; }, change: (value: Together | null, more: object = {}) => { order = { ...order, together: value, ...more }; } };
}
const start = async () => fireEvent.click(await screen.findByText(/Acil · 11 dk/));
const sent = (post: ReturnType<typeof vi.fn>) => post.mock.calls.filter(([path]) => path === '/orders/d').map(([, body]) => body);

it('hiçbiri kendiliğinden seçilmez; seçilenler aynı kuryeye tek istekle verilir', async () => {
  const { post } = open(near);
  await start();
  expect(screen.getByText('Aynı mahalleye giden: Caferağa')).toBeVisible();
  expect(screen.getByText('#45 yaklaşık 4 dk sonra hazır · #46 hazır olmak üzere')).toBeVisible();
  expect(screen.getByRole('button', { name: '#43' })).toHaveAttribute('aria-pressed', 'false');
  fireEvent.click(screen.getByRole('button', { name: /^Can ·.*#40, #41 ile aynı yöne çıkacak/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Hepsini ekle' }));
  fireEvent.click(screen.getByRole('button', { name: '#44' }));
  fireEvent.click(screen.getByRole('button', { name: 'Kurye çağır · Can · 2 paket' }));
  await waitFor(() => expect(sent(post)).toEqual([expect.objectContaining({ action: 'call', shiftId: 's1', together: ['e'] })]));
});

it('seçim yoksa istek bugünkü gibi gider', async () => {
  const { post } = open(near);
  await start();
  fireEvent.click(screen.getByRole('button', { name: /^Ece ·/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Kurye çağır · Ece' }));
  await waitFor(() => expect(sent(post)).toHaveLength(1));
  expect(sent(post)[0]).not.toHaveProperty('together');
});

it('seçilen paket bu arada gittiyse ileti kalır, seçim ve öneri yenilenir', async () => {
  const { post, change } = open(near);
  await start();
  fireEvent.click(screen.getByRole('button', { name: /^Ece ·/ }));
  fireEvent.click(screen.getByRole('button', { name: '#43' }));
  post.mockImplementationOnce(async () => { change({ ...near, orders: [near.orders[1]] }); throw new ApiError(409, '#43 artık birlikte gönderilemez.', 'DELIVERY_TOGETHER_CHANGED'); });
  fireEvent.click(screen.getByRole('button', { name: 'Kurye çağır · Ece · 2 paket' }));
  expect(await screen.findByText('#43 artık birlikte gönderilemez.')).toBeVisible();
  await waitFor(() => expect(screen.queryByRole('button', { name: '#43' })).toBeNull());
  expect(screen.getByRole('button', { name: 'Kurye çağır · Ece' })).toBeEnabled();
});

it('aynı kuryedeki paketler birlikte yola çıkar; iptal yalnız açık siparişe gider', async () => {
  const { post } = open({ by: 'COURIER', name: null, orders: [{ id: 'e', number: 43 }], soon: [], couriers: [] }, 'CALLED', ['handover', 'cancel']);
  await start();
  fireEvent.click(screen.getByRole('button', { name: '#43' }));
  fireEvent.change(screen.getByRole('combobox', { name: /sebebi/ }), { target: { value: 'Vazgeçti' } });
  fireEvent.click(screen.getByRole('button', { name: 'İptal et' }));
  await waitFor(() => expect(sent(post)).toHaveLength(1));
  expect(sent(post)[0]).not.toHaveProperty('together');
  fireEvent.click(await screen.findByRole('button', { name: '#43' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Kuryeye teslim et · 2 paket' }));
  await waitFor(() => expect(sent(post)[1]).toMatchObject({ action: 'handover', together: ['e'] }));
});

it('öneri yoksa ya da eski sunucuda bölüm görünmez', async () => {
  open(undefined);
  await start();
  expect(screen.queryByText(/Aynı mahalleye|Aynı bölgeye|Bu kuryedeki/)).toBeNull();
});

it('açık siparişi öteki kasa ilerlettiyse ret nedeni yeni adımda da görünür, sonraki işlemde kalkar', async () => {
  const { post, change } = open(near);
  await start();
  fireEvent.click(screen.getByRole('button', { name: /^Ece ·/ }));
  fireEvent.click(screen.getByRole('button', { name: '#43' }));
  post.mockImplementationOnce(async () => { change(null, { status: 'CALLED', shiftId: 's1', nextActions: ['handover', 'cancel'] }); throw new ApiError(409, '#42 artık birlikte gönderilemez.', 'DELIVERY_TOGETHER_CHANGED'); });
  fireEvent.click(screen.getByRole('button', { name: 'Kurye çağır · Ece · 2 paket' }));
  const handover = await screen.findByRole('button', { name: 'Kuryeye teslim et' });
  expect(screen.getByRole('alert')).toHaveTextContent('#42 artık birlikte gönderilemez.');
  fireEvent.click(handover);
  await waitFor(() => expect(screen.queryByText('#42 artık birlikte gönderilemez.')).toBeNull());
});

it('sipariş seçili sekmeden çıkınca ret nedeni listenin üstünde kalır', async () => {
  const { post, leave } = open({ by: 'COURIER', name: null, orders: [{ id: 'e', number: 43, address: 'Moda Cad. 1' }], soon: [], couriers: [] }, 'CALLED', ['handover']);
  await start();
  fireEvent.click(screen.getByRole('button', { name: /^#43.*Moda Cad. 1/ }));
  post.mockImplementationOnce(async () => { leave(); throw new ApiError(409, '#42 artık birlikte gönderilemez.', 'DELIVERY_TOGETHER_CHANGED'); });
  fireEvent.click(screen.getByRole('button', { name: 'Kuryeye teslim et · 2 paket' }));
  expect(await screen.findByText('Sipariş seçin')).toBeVisible();
  expect(screen.getByRole('alert')).toHaveTextContent('#42 artık birlikte gönderilemez.');
  fireEvent.click(screen.getByRole('button', { name: 'Tamam' }));
  expect(screen.queryByRole('alert')).toBeNull();
});
