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
