import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { writeTerminalToken } from '../../../lib/posTerminal';
import { device } from '../deviceScreen';
import { KdsPage } from './KdsPage';

afterEach(() => {
  writeTerminalToken(null);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('mutfakta sipariş ve kalem notlarını ayrı gösterir, görünüm düğmesinin durumunu bildirir', async () => {
  writeTerminalToken('deneme');
  vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})));
  vi.spyOn(device, 'get').mockResolvedValue({
    screens: [], stations: [], heldCourses: [], notifications: [], cursor: 1, counters: { active: 1, done: 0 },
    orders: [{ id: 'order', number: '15', ageSec: 10, ticketNote: 'Masaya birlikte çıkarın', items: [
      { id: 'soup', name: 'Çorba', quantity: 1, version: 1, status: 'SENT', detail: [{ name: 'Acısız' }], note: 'Soğan eklemeyin' },
    ] }],
  });
  render(<KdsPage />);
  await screen.findByRole('heading', { name: '#15' });

  expect(screen.getByRole('heading', { name: '#15' })).toBeVisible();
  expect(screen.getByText('Sipariş notu').parentElement).toHaveTextContent('Masaya birlikte çıkarın');
  expect(screen.getByText('Kalem notu').parentElement).toHaveTextContent('Soğan eklemeyin');
  expect(screen.getByRole('listitem')).toHaveTextContent('Acısız');
  expect(screen.getByRole('button', { name: 'Aktif (1)' })).toHaveAttribute('aria-pressed', 'true');
  const notifications = screen.getByRole('button', { name: 'Bildirimler (0)' });
  expect(notifications).toHaveAttribute('aria-expanded', 'false');
  fireEvent.click(notifications);
  expect(notifications).toHaveAttribute('aria-expanded', 'true');
  expect(screen.getByRole('button', { name: 'Kapat' })).toBeVisible();
});
