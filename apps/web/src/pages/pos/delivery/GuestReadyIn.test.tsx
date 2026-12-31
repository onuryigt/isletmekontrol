import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { OrderProgress } from '../OrderTrackingPage';
import { Tracking } from './GuestActions';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { cleanup(); vi.useRealTimers(); });
const show = async (reply: object, lang = 'tr') => {
  render(<Tracking lang={lang} receipt={{ id: 'r', status: 'APPROVED' } as never} session="s" api={{ get: vi.fn(), post: vi.fn(async () => reply) } as never} />);
  await act(() => vi.advanceTimersByTimeAsync(3100));
};

it('kalan süreyi durumun altında yazar; süre gelmezse yazmaz', async () => {
  await show({ status: 'QUEUED', number: '4', readyIn: 12 });
  expect(screen.getByText('Yaklaşık 12 dakikaya hazır olur.')).toBeInTheDocument();
  cleanup();
  await show({ status: 'QUEUED', number: '4' });
  expect(screen.queryByText(/hazır olur/)).toBeNull();
  cleanup();
  await show({ status: 'PREPARING', number: '4', readyIn: 3 }, 'en');
  expect(screen.getByText('Ready in about 3 min.')).toBeInTheDocument();
});

it('fişin takip sayfası da süreyi yazar', () => {
  render(<OrderProgress status="PREPARING" readyIn={8} />);
  expect(screen.getByText('Yaklaşık 8 dakikaya hazır olur.')).toBeInTheDocument();
});
