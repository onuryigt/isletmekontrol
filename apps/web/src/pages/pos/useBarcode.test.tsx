import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { useBarcode } from './useBarcode';

afterEach(() => { cleanup(); vi.useRealTimers(); });
const CARD = 'M1DESMARAIS/LUC       EABC123 YULFRAAC 0834 326J001A0025 100';

function Till({ onScan, market = false }: { onScan(code: string): void; market?: boolean }) {
  useBarcode(onScan, true, market);
  return <button>Çay</button>;
}
/** Tuşu verilen anda basar; varsayılan davranışın sürüp sürmediğini döndürür. */
const press = (type: 'keydown' | 'keyup', key: string, at: number) => {
  const event = new KeyboardEvent(type, { key, bubbles: true, cancelable: true });
  Object.defineProperty(event, 'timeStamp', { value: at });
  return fireEvent(screen.getByRole('button'), event);
};

it('okunan koddaki boşluk odaktaki düğmeye basmaz; elle basılan boşluk basar', () => {
  const onScan = vi.fn();
  render(<Till onScan={onScan} />);
  [...CARD, 'Enter'].forEach((key, i) => {
    const went = press('keydown', key, 1000 + i * 5);
    if (key === ' ') expect([went, press('keyup', key, 1002 + i * 5)]).toEqual([false, false]);
  });
  expect(onScan).toHaveBeenCalledExactlyOnceWith(CARD);
  expect([press('keydown', ' ', 9000), press('keyup', ' ', 9050)]).toEqual([true, true]);
});

it('market modunda biniş kartı da okunur', () => {
  vi.useFakeTimers();
  const onScan = vi.fn();
  render(<Till market onScan={onScan} />);
  [...CARD, 'Enter'].forEach((key, i) => press('keydown', key, 1000 + i * 5));
  vi.advanceTimersByTime(200);
  expect(onScan).toHaveBeenCalledExactlyOnceWith(CARD);
});
