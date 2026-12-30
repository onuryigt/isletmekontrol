/** Kesintide ana kasada açılan masa: ikinci kasa masa planından açabilmeli. */
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it } from 'vitest';

import { offlineServer, renderPos } from './offlineTestKit';

const HUB = '00000000-0000-4000-8000-0000000000aa';
let timer: ReturnType<typeof setInterval>;

function shell(owner: string | null) {
  const at = Date.now();
  const put = (key: string, value: unknown) => localStorage.setItem(key, JSON.stringify(value));
  put('ik.pos.till', { at });
  put('ik.pos.hub.shell', { v: 1, role: 'client', listening: false, port: null, linked: true, code: null, message: null, at });
  put('ik.pos.relay.link', { at, ok: true, latencyMs: 5, hubTerminalId: HUB });
  put('ik.pos.relay.state', { v: 1, app: 't', boot: 'b', version: 1, full: true, removed: [], hub: { terminalId: HUB, cloud: 'offline', pending: 0, conflicts: 0 }, tickets: [{
    id: '00000000-0000-4000-8000-0000000000b1', tableId: 'tb-3', label: 'Masa 3', version: 1, tempNumber: 1, openedAt: new Date(at - 120_000).toISOString(),
    ownerMembershipId: owner, lockedBy: null, total: 7000, net: 7000, paid: 0, remaining: 7000, subtotal: 7000, itemCount: 2,
    lines: [{ id: 'tmp-00000000-0000-4000-8000-0000000000c1', name: 'Çay', quantity: 2, note: null, total: 7000, net: 7000, unitPrice: 3500, taxRateBp: 1000 }],
  }] });
  window.dispatchEvent(new Event('ik-hub'));
}

beforeEach(() => { localStorage.clear(); sessionStorage.clear(); });
afterEach(() => { clearInterval(timer); localStorage.clear(); sessionStorage.clear(); });

async function openPlan(owner: string | null) {
  const srv = offlineServer({ replay: true, tables: true });
  const answer = srv.fetchImpl;
  srv.fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (!srv.net.down && url.endsWith('/pos/hub')) {
      return new Response(JSON.stringify({ hub: { role: 'client', terminalId: HUB, name: 'Kasa', epoch: 1, addresses: [], port: 47820 } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return answer(input, init);
  }) as typeof fetch;
  shell(owner);
  timer = setInterval(() => shell(owner), 100);
  renderPos(srv, { signedIn: true });
  await screen.findByRole('button', { name: /^Çay, ₺/ });
  await waitFor(() => expect(localStorage.getItem('ik.pos.hub')).toContain('client'));
  await userEvent.click(screen.getAllByRole('button', { name: /^Masalar/ })[0]);
  await screen.findByRole('button', { name: /^Masa 3, Açık/ });
  srv.net.down = true;
  await screen.findByRole('button', { name: /^Bağlantı: Çevrimdışı/ });
}

it('ana kasada açılan masa ikinci kasada planından açılır, tutarı ve süresi doğru', async () => {
  await openPlan(null);
  const table = await screen.findByRole('button', { name: /^Masa 3, Açık, ₺70,00, 2 dk açık/ }, { timeout: 6000 });
  await userEvent.click(table);
  await waitFor(() => expect(screen.getByLabelText('Toplam')).toHaveTextContent('₺70,00'), { timeout: 4000 });
  expect(screen.queryByText(/son hali cihazda yok/)).toBeNull();
});
