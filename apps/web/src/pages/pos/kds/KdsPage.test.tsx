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

it('istasyon hedefine göre gecikenleri süzer ve yalnız sıradaki kalemleri başlatır', async () => {
  writeTerminalToken('deneme');
  vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})));
  const item = { id: 'a', name: 'Çay', quantity: 1, version: 3, status: 'SENT', detail: [] };
  vi.spyOn(device, 'get').mockResolvedValue({
    screens: [], stations: [{ id: 'bar', targetMinutes: 2, warnMinutes: 1 }], heldCourses: [], notifications: [], cursor: 1,
    counters: { active: 2, done: 0 }, orders: [
      { id: 'one', number: '1', stationId: 'bar', ageSec: 120, channel: 'DELIVERY', items: [item, { ...item, id: 'b', status: 'PREPARING' }] },
      { id: 'two', number: '2', stationId: 'bar', ageSec: 60, channel: 'DINE_IN', items: [{ ...item, id: 'c' }] },
    ],
  });
  const post = vi.spyOn(device, 'post').mockResolvedValue({ item });
  render(<KdsPage />);
  expect(await screen.findByText('Hedef yaklaşıyor')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Gecikenler (1)' }));
  expect(screen.queryByText('#2')).toBeNull();
  expect(screen.getByText('Gecikti')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Hazırlamaya başla' }));
  expect(post).toHaveBeenCalledWith('/pos/kds/items/a/status', { status: 'PREPARING', version: 3 });
  fireEvent.click(screen.getByText('Filtreleri temizle'));
  expect(await screen.findByText('#2')).toBeVisible();
});
