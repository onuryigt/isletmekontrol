/** Bulut okumaları yanıtlar, yazmalara 502 verir. Tek kasalı işletme satışa devam edebilmelidir. */
import { fireEvent, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { ANA, bekle, odemeler, onayla, ozet, type Sahne, sahne, uyarilar } from '../twoTillTestKit';

vi.setConfig({ testTimeout: 180_000 });
let s: Sahne;
afterEach(() => s?.bitir());

it('yalnız yazma istekleri 502 alırken tek kasa ₺60,00 nakdi kuyruğa alır', async () => {
  s = await sahne();
  fireEvent.click(s.ana.q.getByRole('button', { name: /^Tost, ₺/ }));
  await waitFor(() => expect([...s.srv.tickets.values()].some((t) => t.total === 6000 && t.lines.length === 1)).toBe(true), { timeout: 30_000 });
  await bekle(3_000);
  const iyi = s.srv.fetchImpl;
  s.srv.fetchImpl = (async (i: RequestInfo | URL, init?: RequestInit) =>
    (init?.method && init.method !== 'GET' ? new Response('<html>hata</html>', { status: 502 }) : iyi(i, init))) as typeof fetch;
  await bekle(500);
  for (let i = 0; i < 40 && !s.ana.q.queryByRole('dialog', { name: 'Nakit ile ödeme' }); i++) {
    const b = s.ana.q.queryByRole('button', { name: 'Nakit ile öde' }) as HTMLButtonElement | null;
    if (b && !b.disabled) fireEvent.click(b);
    await bekle(300);
  }
  onayla(s.ana.q.getByRole('dialog', { name: 'Nakit ile ödeme' }));
  await bekle(12_000);
  expect({ odeme: ozet(await odemeler(s.ana)), uyari: uyarilar(s.ana).filter((x) => /sonucu bilinmiyor/.test(x)) }).toEqual({ odeme: [[ANA, 6000]], uyari: [] });
});
