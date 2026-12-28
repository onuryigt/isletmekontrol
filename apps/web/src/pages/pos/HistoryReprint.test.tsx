import { act, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { defaultFilter, type ReceiptDetail, type ReceiptPage } from '../../lib/posD1a';
import { printRequest } from './printRequest';
import type { PosApi } from './posApi';
import { HistoryScreen } from './HistoryScreen';

vi.mock('./FiscalTools', () => ({ FiscalTools: () => null }));
vi.mock('./kds/TerminalKitchen', () => ({
  useStationEvents: () => ({ status: { printers: [{ kind: 'PRINTER' }] }, refresh: vi.fn() }),
}));

function setup(onReprint: (id: string) => Promise<string>) {
  const loadDetail = async (id: string) => ({
    id, number: 12, status: 'PAID', ticket: { lines: [], payments: [] },
    priceChanges: [], removedLines: [], events: [], can: { reprint: true },
    paymentDiff: 0, total: 120, productTotal: 120, paymentTotal: 120,
  } as unknown as ReceiptDetail);
  const history = (id: string | null) => <HistoryScreen open filter={defaultFilter(new Date())} detailId={id}
    options={{ tables: [], staff: [], methods: [] }} onFilter={vi.fn()} onDetail={vi.fn()} onClose={vi.fn()}
    load={async () => ({ rows: [], total: 0, summary: { paidCount: 0, total: 0 } } as unknown as ReceiptPage)}
    loadDetail={loadDetail} onReprint={onReprint} />;
  const view = render(history('fis'));
  return (id: string | null) => view.rerender(history(id));
}

it('hızlı yanıttan 200 ms sonra ikinci baskı istemez, başka fişi engellemez', async () => {
  const onReprint = vi.fn(async () => 'Fiş sıraya alındı.');
  const show = setup(onReprint);
  const button = await screen.findByText('Tekrar yazdır');
  await act(async () => { button.click(); });
  expect(screen.getByText('Fiş sıraya alındı.')).toBeVisible();
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 200)); });
  await act(async () => { button.click(); });
  expect(onReprint).toHaveBeenCalledTimes(1);
  expect(button).toBeDisabled();
  show('diger');
  const other = await screen.findByText('Tekrar yazdır');
  await act(async () => { other.click(); });
  expect(onReprint).toHaveBeenNthCalledWith(2, 'diger');
  show('fis');
  expect(await screen.findByText('Tekrar yazdır')).toBeDisabled();
});

it('geçmiş fişinde bekleyen baskı bitip çift dokunuş süresi geçince yeniden açar', async () => {
  let finish!: (s: string) => void;
  const pending = new Promise<string>(resolve => { finish = resolve; });
  const onReprint = vi.fn(() => pending);
  const show = setup(onReprint);
  const button = await screen.findByText('Tekrar yazdır');
  act(() => { button.click(); button.click(); });
  expect(onReprint).toHaveBeenCalledTimes(1);
  expect(button).toBeDisabled();
  show(null);
  show('diger');
  await screen.findByText('Tekrar yazdır');
  act(() => { screen.getByText('Tekrar yazdır').click(); });
  expect(onReprint).toHaveBeenNthCalledWith(2, 'diger');
  show('fis');
  const again = await screen.findByText('Tekrar yazdır');
  act(() => { again.click(); });
  expect(onReprint).toHaveBeenCalledTimes(2);
  vi.useFakeTimers();
  try {
    await act(async () => { finish('Fiş basıldı.'); });
    expect(again).toBeDisabled();
    act(() => { vi.advanceTimersByTime(2000); });
  } finally {
    vi.useRealTimers();
  }
  expect(again).toBeEnabled();
  expect(screen.getByText('Fiş basıldı.')).toBeVisible();
  await act(async () => { again.click(); });
  expect(onReprint).toHaveBeenNthCalledWith(3, 'fis');
});

it('reddedilen isteğin ardından tekrar denemeye izin verir', async () => {
  const onReprint = vi.fn(async () => 'Fiş sıraya alındı.').mockRejectedValueOnce(new Error('Yazıcı yok'));
  setup(onReprint);
  const button = await screen.findByText('Tekrar yazdır');
  vi.useFakeTimers();
  try {
    await act(async () => { button.click(); });
    expect(button).toBeDisabled();
    act(() => { vi.advanceTimersByTime(2000); });
  } finally {
    vi.useRealTimers();
  }
  expect(button).toBeEnabled();
  await act(async () => { button.click(); });
  expect(onReprint).toHaveBeenCalledTimes(2);
  expect(screen.getByText('Fiş sıraya alındı.')).toBeVisible();
});

it('köprü yok uyarısında da 200 ms sonra kuyrukta ikinci fiş oluşturmaz', async () => {
  const kitchenPost = vi.fn().mockResolvedValue({ status: 'PENDING', noBridge: true });
  setup(ticketId => printRequest({ kitchenPost } as unknown as PosApi,
    { kind: 'REPRINT_BILL', ticketId, clientRequestId: 'kopya' }, tr => tr, 'Sırada'));
  const button = await screen.findByText('Tekrar yazdır');
  vi.useFakeTimers();
  try {
    await act(async () => { button.click(); });
    expect(screen.getByText(/Fiş sırada bekliyor/)).toBeVisible();
    act(() => { vi.advanceTimersByTime(200); });
    await act(async () => { button.click(); });
    expect(kitchenPost).toHaveBeenCalledOnce();
    expect(button).toBeDisabled();
    act(() => { vi.advanceTimersByTime(1800); });
    expect(button).toBeEnabled();
  } finally {
    vi.useRealTimers();
  }
});
