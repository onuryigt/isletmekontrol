import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { Tracking } from './GuestActions';

afterEach(() => vi.useRealTimers());

it.each([
  ['CLOSED', 'Sipariş kapandı.', true],
  ['CLOSED', 'Sipariş kapandı.', false],
  ['REJECTED', 'Sipariş kabul edilmedi.', false],
] as const)('kioskta son durum %s olursa önceki ödeme yönlendirmesi kalkar (%s, ödendi %s)', async (status, text, paid) => {
  vi.useFakeTimers();
  const post = vi.fn().mockResolvedValue({ number: '71', status });
  const reset = vi.fn();
  render(<Tracking api={{ post, get: vi.fn() }} session="s" reset={reset}
    receipt={{ id: 'r', status: 'APPROVED', number: '71', loyalty: { amount: 2000, points: 20, remaining: paid ? 0 : 3000, paid } }} />);
  expect(screen.getByText(paid ? /Ödemeniz tamamlandı/ : /Kasada ödenecek/)).toBeVisible();
  await act(() => vi.advanceTimersByTimeAsync(3000));
  expect(screen.getByText(text)).toBeVisible();
  expect(screen.getByText('Sipariş no · 71')).toBeVisible();
  expect(screen.queryByText(/Kasada ödenecek|Ödemeniz tamamlandı|Puanla ödenen|Ödemeyi kasada|Numaranızı ekrandan/)).toBeNull();
  await act(() => vi.advanceTimersByTimeAsync(5000));
  expect(post).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button', { name: 'Yeni sipariş' }));
  expect(reset).toHaveBeenCalledTimes(1);
});

const receipt = { id: 'r', status: 'APPROVED', number: '71', loyalty: { amount: 2000, points: 20, remaining: 3000, paid: false } };

it('mutfak aşaması aynı kalırken kasa ödemesi ve puan iptali güncel tutarı değiştirir', async () => {
  vi.useFakeTimers();
  const post = vi.fn()
    .mockResolvedValueOnce({ status: 'APPROVED', number: '71', payment: { amount: 0, points: 0, remaining: 5000, paid: false, refunded: 0 } })
    .mockResolvedValueOnce({ status: 'APPROVED', number: '71', payment: { amount: 0, points: 0, remaining: 0, paid: true, refunded: 0 } });
  render(<Tracking api={{ post, get: vi.fn() }} session="s" reset={vi.fn()} receipt={receipt} />);
  expect(screen.getByText(/Kasada ödenecek/)).toHaveTextContent('30,00');
  await act(() => vi.advanceTimersByTimeAsync(3000));
  expect(screen.queryByText(/Puanla ödenen/)).toBeNull();
  expect(screen.getByText(/Kasada ödenecek/)).toHaveTextContent('50,00');
  await act(() => vi.advanceTimersByTimeAsync(4000));
  expect(screen.getByText(/Ödemeniz tamamlandı/)).toBeVisible();
  expect(screen.queryByText(/Kasada ödenecek/)).toBeNull();
});

it.each([{}, { payment: null }])('takipte ödeme bilgisi yoksa önceki rakam silinir (%j)', async fields => {
  vi.useFakeTimers();
  const post = vi.fn().mockResolvedValue({ status: 'READY', number: '71', ...fields });
  render(<Tracking api={{ post, get: vi.fn() }} session="s" reset={vi.fn()} receipt={receipt} />);
  await act(() => vi.advanceTimersByTimeAsync(3000));
  expect(screen.getByText('Hazır')).toBeVisible();
  expect(screen.queryAllByText(/Puanla ödenen|Kasada ödenecek|Ödemeniz tamamlandı|Ödemeyi kasada/)).toHaveLength(0);
});

it('bağlantı kesilince eski ödeme yönlendirmesi kalkar, yeni yanıtla geri gelir', async () => {
  vi.useFakeTimers();
  const post = vi.fn().mockRejectedValueOnce(new Error()).mockResolvedValueOnce({
    status: 'SERVED', number: '71', payment: { ...receipt.loyalty, remaining: 1000, refunded: 0 },
  });
  render(<Tracking api={{ post, get: vi.fn() }} session="s" reset={vi.fn()} receipt={receipt} />);
  await act(() => vi.advanceTimersByTimeAsync(3000));
  expect(screen.queryByText(/Kasada ödenecek/)).toBeNull();
  await act(() => vi.advanceTimersByTimeAsync(4000));
  expect(screen.getByText(/Kasada ödenecek/)).toHaveTextContent('10,00');
  expect(screen.getByText('Teslim edildi')).toBeVisible();
});

it.each(['CLOSED', 'SERVED'])('son takip yanıtında iade var (%s), ödeme tamamlandı mesajı kalmaz', async status => {
  vi.useFakeTimers();
  const post = vi.fn().mockResolvedValue({ number: '71', status,
    payment: { amount: 0, points: 0, remaining: 0, paid: true, refunded: 1234 },
  });
  render(<Tracking api={{ post, get: vi.fn() }} session="s" reset={vi.fn()} receipt={receipt} />);
  await act(() => vi.advanceTimersByTimeAsync(3000));
  expect(screen.getByText(/İade edilen/)).toHaveTextContent('12,34');
  expect(screen.queryAllByText(/Kasada ödenecek|Ödemeniz tamamlandı|Puanla ödenen/)).toHaveLength(0);
  await act(() => vi.advanceTimersByTimeAsync(5000));
  expect(post).toHaveBeenCalledTimes(status === 'CLOSED' ? 1 : 2);
  expect(screen.getByText(/İade edilen/)).toHaveTextContent('12,34');
});

it('üyesiz siparişte tutar içermeyen kasa yönlendirmesi ilk sorgudan sonra kalır, kapanınca kalkar', async () => {
  vi.useFakeTimers();
  const post = vi.fn()
    .mockResolvedValueOnce({ number: '71', status: 'PREPARING' })
    .mockResolvedValueOnce({ number: '71', status: 'CLOSED' });
  render(<Tracking api={{ post, get: vi.fn() }} session="s" reset={vi.fn()}
    receipt={{ id: 'r', number: '71', status: 'APPROVED' }} />);
  expect(screen.getByText(/Ödemeyi kasada yapabilirsiniz/)).toBeVisible();
  await act(() => vi.advanceTimersByTimeAsync(3000));
  expect(screen.getByText('Hazırlanıyor')).toBeVisible();
  expect(screen.getByText(/Ödemeyi kasada yapabilirsiniz/)).toBeVisible();
  expect(screen.queryByText(/Kasada ödenecek/)).toBeNull();
  await act(() => vi.advanceTimersByTimeAsync(3000));
  expect(screen.getByText('Sipariş kapandı.')).toBeVisible();
  expect(screen.queryByText(/Ödemeyi kasada yapabilirsiniz/)).toBeNull();
});

it('teslimden sonra kasada alınan ödemeyi kiosk görür, aynı tutarı tekrar istemez', async () => {
  vi.useFakeTimers();
  const served = { number: '71', status: 'SERVED' };
  const post = vi.fn()
    .mockResolvedValueOnce({ ...served, payment: { ...receipt.loyalty, paid: false, remaining: 1000, refunded: 0 } })
    .mockResolvedValueOnce({ ...served, payment: { ...receipt.loyalty, paid: true, remaining: 0, refunded: 0 } });
  render(<Tracking api={{ post, get: vi.fn() }} session="s" reset={vi.fn()} receipt={receipt} />);
  await act(() => vi.advanceTimersByTimeAsync(3000));
  expect(screen.getByText(/Kasada ödenecek/)).toHaveTextContent('10,00');
  await act(() => vi.advanceTimersByTimeAsync(4000));
  expect(screen.queryByText(/Kasada ödenecek/)).toBeNull();
  expect(screen.getByText(/Ödemeniz tamamlandı/)).toBeVisible();
});

it('kişisel QR menüsünde teslim sonrası sorgu sürmez', async () => {
  vi.useFakeTimers();
  const post = vi.fn().mockResolvedValue({ number: '71', status: 'SERVED' });
  render(<Tracking api={{ post, get: vi.fn() }} session="s" receipt={receipt} />);
  await act(() => vi.advanceTimersByTimeAsync(3000));
  await act(() => vi.advanceTimersByTimeAsync(8000));
  expect(post).toHaveBeenCalledTimes(1);
});
