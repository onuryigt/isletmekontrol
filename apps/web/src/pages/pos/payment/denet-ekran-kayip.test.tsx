import { waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { ITEM_TOST } from '../offlineTestKit';
import { bekle, bekleyeniAc, nakitAl, type Sahne, sahne } from '../twoTillTestKit';

vi.setConfig({ testTimeout: 180_000 });
let s: Sahne;
afterEach(() => s?.bitir());

it.each(['VOIDED', 'PENDING_DEVICE_VOID'])('yanıtı kaybolan kısmi nakit sonradan %s ise "alındı" denmez', async durum => {
  s = await sahne({});
  const id = crypto.randomUUID();
  await s.srv.fetchImpl('/api/pos/tickets', { method: 'POST', body: JSON.stringify({ id, clientOpId: crypto.randomUUID() }) });
  s.srv.otherDevice(id, { type: 'ADD_ITEM', menuItemId: ITEM_TOST, quantity: 1 });
  await bekleyeniAc(s.ana, '₺60,00');
  const asil = s.srv.fetchImpl;
  let op = '', sorgu = 0;
  s.srv.fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    if (String(input).endsWith('/commands') && body.type === 'PAY') {
      op = body.clientOpId;
      await asil(input, init);
      const t = s.srv.tickets.get(id)!;
      s.srv.tickets.set(id, { ...t, version: t.version + 1, paidTotal: 0, remaining: 6000, payments: t.payments.map(p => ({ ...p, status: durum })) } as never);
      throw new TypeError('Failed to fetch');
    }
    const r = await asil(input, init);
    if (op && String(input).includes('/ops/' + op)) {
      sorgu++;
      const j = await r.json();
      return new Response(JSON.stringify({ ...j, payment: { ...j.payment, status: durum } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return r;
  }) as typeof fetch;
  await nakitAl(s.ana, '20');
  await waitFor(() => expect(sorgu).toBeGreaterThan(0), { timeout: 30_000 });
  await bekle(1500);
  const yazi = [...document.querySelectorAll('[role=alert],[role=status],[role=dialog]')].map(e => e.textContent);
  console.log('KAYIP', durum, sorgu, yazi);
  expect(yazi.join(' ')).not.toMatch(/₺20,00 alındı/);
});
