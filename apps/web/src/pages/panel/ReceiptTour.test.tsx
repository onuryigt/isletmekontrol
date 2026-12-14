import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ReceiptTour } from './ReceiptsPage';

afterEach(() => vi.useRealTimers());
it('D·S1/19 · duraklatılan süre dışında tur iki dakikada tamamlanır', () => {
  vi.useFakeTimers();
  render(<ReceiptTour />);
  fireEvent.click(screen.getByText('2 dakikalık tur'));
  fireEvent.click(screen.getByText('Duraklat'));
  act(() => vi.advanceTimersByTime(60000));
  expect(screen.getByText(/1\/4 · Fişi/)).toBeVisible();
  fireEvent.click(screen.getByText('Devam et'));
  for (let i = 0; i < 119; i++) act(() => vi.advanceTimersByTime(1000));
  expect(screen.getByText(/4\/4 · Listeyi/)).toBeVisible();
  act(() => vi.advanceTimersByTime(1000));
  expect(screen.getByText('Tur tamamlandı')).toBeVisible();
});
