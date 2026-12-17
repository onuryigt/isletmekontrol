import { act, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { OrderTrackingPage } from './OrderTrackingPage';

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
const token = 'a'.repeat(112);
const open = (value = token) => render(<MemoryRouter initialEntries={['/siparis-takip#' + value]}><OrderTrackingPage /></MemoryRouter>);

it('kişisel bilgiler olmadan izler, tamamlanınca sorguları keser', async () => {
  vi.useFakeTimers();
  const fetch = vi.fn().mockResolvedValueOnce(Response.json({ status: 'PREPARING', name: 'Özel bilgi' }))
    .mockResolvedValueOnce(Response.json({ status: 'COMPLETED' }));
  vi.stubGlobal('fetch', fetch);
  open();
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
  expect(fetch).toHaveBeenCalledWith('/api/pos/qr/receipt-status', expect.objectContaining({ method: 'POST', credentials: 'omit', body: JSON.stringify({ token }) }));
  expect(screen.getByText('Siparişiniz hazırlanıyor')).toBeVisible();
  expect(screen.queryByText('Özel bilgi')).toBeNull();
  await act(async () => { await vi.advanceTimersByTimeAsync(60000); });
  expect(screen.getByText('Siparişiniz tamamlandı')).toBeVisible();
  expect(fetch).toHaveBeenCalledTimes(2);
});

it('bozuk bağlantıda sunucuya istek göndermez', () => {
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  open('bozuk');
  expect(screen.getByRole('alert')).toHaveTextContent('geçersiz');
  expect(fetch).not.toHaveBeenCalled();
});

it('süresi dolan bağlantıda yalnız genel bir uyarı gösterir', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('', { status: 404 })));
  open();
  expect(await screen.findByRole('alert')).toHaveTextContent('süresi dolmuş');
});
