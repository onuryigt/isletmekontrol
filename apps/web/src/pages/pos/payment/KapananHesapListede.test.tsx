/**
 * Hesabı başka kasa çevrimiçi kapattı, hemen ardından internet gitti. Açık hesap listesi canlı bildirimle
 * tazelenmezse bu kasa kapanmış hesabı eski listeden açıp yeniden tahsil eder.
 */
import { act, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';

import { ITEM_CAY, offlineServer, renderPos } from '../offlineTestKit';

afterEach(() => {
  sessionStorage.clear();
  localStorage.clear();
});

it('başka kasanın kapattığı hesap canlı bildirimle listeden düşer, kesintide yeniden açılamaz', async () => {
  const srv = offlineServer({ replay: true });
  const sunucu = srv.fetchImpl;
  const id = crypto.randomUUID();
  await srv.fetchImpl('/api/pos/tickets', { method: 'POST', body: JSON.stringify({ id, clientOpId: crypto.randomUUID() }) });
  srv.otherDevice(id, { type: 'ADD_ITEM', menuItemId: ITEM_CAY, quantity: 1 });
  let akis!: ReadableStreamDefaultController<Uint8Array>;
  const olay = (type: string, data: unknown) => akis.enqueue(new TextEncoder().encode(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`));
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (!String(input).endsWith('/pos/stream') || srv.net.down) return sunucu(input, init);
    return new Response(new ReadableStream<Uint8Array>({ start: (c) => { akis = c; } }), { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
  }) as typeof fetch;
  renderPos(Object.assign(srv, { fetchImpl }), { signedIn: true });
  await screen.findByRole('button', { name: 'Bekleyenler (1)' }, { timeout: 20_000 });
  await waitFor(() => expect(akis).toBeTruthy());

  const t = srv.tickets.get(id)!;
  srv.tickets.set(id, { ...t, status: 'PAID', version: t.version + 1 });
  act(() => olay('ticket', { ticketId: id, version: t.version + 1 }));
  await screen.findByRole('button', { name: 'Bekleyenler (0)' }, { timeout: 5_000 });
  srv.net.down = true;
  await screen.findByRole('button', { name: /^Bağlantı: Çevrimdışı/ }, { timeout: 20_000 });
  expect(screen.getByRole('button', { name: 'Bekleyenler (0)' })).toBeInTheDocument();
}, 60_000);
