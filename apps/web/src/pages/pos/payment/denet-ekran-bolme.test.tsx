import { fireEvent, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { ITEM_TOST } from '../offlineTestKit';
import { anaKasayiKes, bekle, bekleyeniAc, type Sahne, sahne, uyarilar } from '../twoTillTestKit';

vi.setConfig({ testTimeout: 180_000 });
const UZUN = { timeout: 30_000 };
let s: Sahne;
afterEach(() => s?.bitir());

it.each([true, false])('ikinci kasada hesap iki karta bölünür · ana kasanın interneti kesik: %s', async kesik => {
  s = await sahne({ ikinci: true });
  const id = crypto.randomUUID();
  await s.srv.fetchImpl('/api/pos/tickets', { method: 'POST', body: JSON.stringify({ id, clientOpId: crypto.randomUUID() }) });
  s.srv.otherDevice(id, { type: 'ADD_ITEM', menuItemId: ITEM_TOST, quantity: 1 });
  await bekleyeniAc(s.ana, '₺60,00');
  await bekleyeniAc(s.ikinci!, '₺60,00');
  if (kesik) await anaKasayiKes(s);
  await bekle(4_000);
  const q = s.ikinci!.q;
  fireEvent.click(q.getByRole('button', { name: 'Ödeme ekranı' }));
  await q.findByRole('button', { name: 'Yarıya böl (1/2)' }, UZUN);
  await bekle(1_000);
  for (const kac of [1, 2]) {
    const ekran = q.getAllByRole('button', { name: /^Kredi kartı ile öde/, hidden: true }).at(-1)!;
    await waitFor(() => expect(ekran).toBeEnabled(), UZUN);
    if (kac === 1) for (const key of ['3', '0']) fireEvent.click(q.getByRole('button', { name: key }));
    fireEvent.click(ekran);
    const p = await q.findByRole('dialog', { name: 'Kredi kartı ile ödeme', hidden: true }, UZUN);
    fireEvent.click(within(p).getByRole('button', { name: 'Cihazda onaylandı, kaydet', hidden: true }));
    await bekle(4_000);
    console.log('PAY', kesik, kac, s.srv.tickets.get(id)!.payments.map(x => x.amount), uyarilar(s.ikinci!));
  }
  expect(s.srv.tickets.get(id)!.payments).toHaveLength(2);
});
