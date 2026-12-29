import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { CourierReport } from './CourierReport';

const sums = { delivered: 2, total: 33000, cash: 11500, card: 21500, online: 0, deliveryFee: 3000, returnedTotal: 0 };
const ali = { key: 'm1', kind: 'MEMBER', name: 'Ali', ...sums, averageMinutes: 24 };
const none = { key: 'UNASSIGNED', kind: 'UNASSIGNED', name: 'Kurye seçilmemiş', ...sums, delivered: 1, total: 5000, cash: 5000, card: 0, deliveryFee: 0, averageMinutes: null };
const row = { id: 'd1', ticketId: 't1', number: 12, courierKey: 'm1', courierName: 'Ali', channel: 'DELIVERY', paymentChannel: 'CARD', zoneName: 'Yakın', total: 21500,
  deliveryFee: 1500, refundedTotal: 0, createdAt: '2027-03-01T09:00:00Z', completedAt: '2027-03-01T09:24:00Z', closedAt: '2027-03-01T09:24:00Z', minutes: 24 };
const report = { from: '2027-03-01', to: '2027-03-01', timezone: 'Europe/Istanbul', currency: 'TRY', labels: { DELIVERY: 'Telefon' }, courier: null, couriers: [ali, none],
  totals: { ...sums, delivered: 3, total: 38000 }, page: 0, pageSize: 50, count: 3, rows: [row] };

function show(get = vi.fn(async (_path: string): Promise<unknown> => report)) {
  render(<CourierReport api={{ get, post: vi.fn() } as never} />);
  return get;
}

it('ilk açılışta günü sunucu belirler; kurye toplamları ve paketler görünür', async () => {
  const get = show();
  const couriers = await screen.findByRole('table', { name: 'Kurye toplamları' });
  expect(get).toHaveBeenCalledWith('/courier-deliveries?page=0');
  expect(within(couriers).getByRole('row', { name: /Ali/ })).toHaveTextContent('330,00');
  expect(within(couriers).getByRole('row', { name: /Kurye seçilmemiş/ })).toBeVisible();
  const rows = screen.getByRole('table', { name: 'Teslim edilen paketler' });
  expect(within(rows).getByRole('row', { name: /#12/ })).toHaveTextContent('Yakın');
  expect(screen.getByLabelText('Başlangıç')).toHaveValue('2027-03-01');
});

it('kurye ve gün seçilince yalnız o aralık istenir, seçim listesi yerinde kalır', async () => {
  const get = show();
  await screen.findByRole('table', { name: 'Kurye toplamları' });
  fireEvent.change(screen.getByLabelText('Kurye'), { target: { value: 'm1' } });
  await waitFor(() => expect(get).toHaveBeenLastCalledWith('/courier-deliveries?courier=m1&from=2027-03-01&to=2027-03-01&page=0'));
  fireEvent.change(screen.getByLabelText('Başlangıç'), { target: { value: '2027-02-20' } });
  await waitFor(() => expect(get).toHaveBeenLastCalledWith('/courier-deliveries?courier=m1&from=2027-02-20&to=2027-03-01&page=0'));
  expect(screen.getByRole('option', { name: 'Kurye seçilmemiş' })).toBeInTheDocument();
});

it('93 günlük ya da ters aralık istenmez', async () => {
  const get = show();
  await screen.findByRole('table', { name: 'Kurye toplamları' });
  const calls = get.mock.calls.length;
  fireEvent.change(screen.getByLabelText('Başlangıç'), { target: { value: '2026-11-01' } });
  expect(await screen.findByRole('alert')).toHaveTextContent('en fazla 92 gün');
  expect(get).toHaveBeenCalledTimes(calls);
});

it('para birimleri karışıksa tutar yerine çizgi ve açıklama gelir, adet kalır', async () => {
  const empty = { total: null, cash: null, card: null, online: null, deliveryFee: null, returnedTotal: null };
  show(vi.fn(async () => ({ ...report, currency: null, couriers: [{ ...ali, ...empty }], totals: { ...report.totals, ...empty } })));
  expect(await screen.findByText(/birden çok para birimi/)).toBeVisible();
  expect(screen.getByRole('table', { name: 'Kurye toplamları' })).toHaveTextContent('Ali2');
});

it('sonraki sayfa istenir; yeni süzgeç ilk sayfaya döner', async () => {
  const get = show(vi.fn(async () => ({ ...report, count: 60 })));
  fireEvent.click(await screen.findByRole('button', { name: 'Sonraki' }));
  await waitFor(() => expect(get).toHaveBeenLastCalledWith('/courier-deliveries?from=2027-03-01&to=2027-03-01&page=1'));
  fireEvent.change(await screen.findByLabelText('Kurye'), { target: { value: 'm1' } });
  await waitFor(() => expect(get).toHaveBeenLastCalledWith('/courier-deliveries?courier=m1&from=2027-03-01&to=2027-03-01&page=0'));
});

it('teslimat yoksa bunu söyler', async () => {
  show(vi.fn(async () => ({ ...report, couriers: [], rows: [], count: 0, totals: { ...sums, delivered: 0, total: 0 } })));
  expect(await screen.findByText('Bu aralıkta teslim edilen paket yok.')).toBeVisible();
});
