/** Çevrimdışı satışı kapalı işletme, çalışan bağlantı, saatli kampanya. Yanıt beklenirken tutar kaybolmamalı. */
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';

import { autoPromo, autoPromotions, terminalOps } from './offline/hub/fiyatOrnekleri';
import { offlineServer, renderPos } from './offlineTestKit';

const slow = { timeout: 20_000 };

it('bağlantı varken saatli kampanyalı işletmede eklenen ürünün yanıtı beklenirken "Hesap tutarı doğrulanamadı" yazmaz', async () => {
  const at = new Date().toISOString();
  const srv = offlineServer({ allowCash: false, ops: terminalOps({ autoPromotions: autoPromotions(autoPromo({ endsAt: new Date(Date.now() + 3_600_000).toISOString(), itemIds: ['yok'] })) }) });
  const hold = { on: false };
  const inner = srv.fetchImpl;
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const res = await inner(input, init);
    const url = String(input);
    if (url.endsWith('/commands') && hold.on) await new Promise((r) => setTimeout(r, 3_000));
    if (res.status !== 200) return res;
    const body = await res.json();
    if (url.endsWith('/pos/terminal')) body.settings.offline.enabled = false;
    // Güncel sunucu kalemin ve son hesabın anını verir.
    const t = body.ticket;
    if (t) Object.assign(t, { promotionsAt: at, lines: t.lines.map((l: object) => ({ ...l, createdAt: at, orderedAt: at })) });
    return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;
  renderPos({ ...srv, fetchImpl } as unknown as typeof srv, { signedIn: true });
  await userEvent.click(await screen.findByRole('button', { name: /^Tost, ₺/ }, slow));
  await waitFor(() => expect(srv.applied).toHaveLength(1), slow);
  await waitFor(() => expect(screen.getByLabelText('Toplam')).toHaveTextContent('₺60,00'), slow);
  expect(screen.queryByText(/Hesap tutarı doğrulanamadı/)).not.toBeInTheDocument();
  hold.on = true;
  await userEvent.click(screen.getByRole('button', { name: /^Çay, ₺/ }));
  await waitFor(() => expect(srv.applied).toHaveLength(2), slow);
  expect(screen.queryByText(/Hesap tutarı doğrulanamadı/)).not.toBeInTheDocument();
  expect(screen.getByLabelText('Toplam')).toHaveTextContent('₺75,00');
});
