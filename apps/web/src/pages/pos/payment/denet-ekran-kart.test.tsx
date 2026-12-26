import { fireEvent, within, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { createPosDb } from '../offline/idb';
import { PrintReviews } from '../offline/printReview';
import { ITEM_TOST } from '../offlineTestKit';
import { ANA, anaKasayiKes, bekle, bekleyeniAc, nakitPenceresi, type Sahne, sahne, uyarilar } from '../twoTillTestKit';

vi.setConfig({ testTimeout: 180_000 });
const UZUN = { timeout: 30_000 };
let s: Sahne;
afterEach(() => s?.bitir());

async function ac(): Promise<string> {
  s = await sahne({ ikinci: true });
  const id = crypto.randomUUID();
  await s.srv.fetchImpl('/api/pos/tickets', { method: 'POST', body: JSON.stringify({ id, clientOpId: crypto.randomUUID() }) });
  s.srv.otherDevice(id, { type: 'ADD_ITEM', menuItemId: ITEM_TOST, quantity: 1 });
  await bekleyeniAc(s.ana, '₺60,00');
  await bekleyeniAc(s.ikinci!, '₺60,00');
  await anaKasayiKes(s);
  await bekle(4_000);
  return id;
}
const kart = async () => fireEvent.click(within(await nakitPenceresi(s.ikinci!, 'Kredi kartı')).getByRole('button', { name: 'Cihazda onaylandı, kaydet' }));
const incelemeler = async () => {
  const db = createPosDb(s.ana.depo);
  try { return await new PrintReviews(db, id => id).interrupted(ANA); } finally { db.close(); }
};

it('sunucunun kesin reddettiği kart denemesinden sonra ikinci deneme alınabilir mi', async () => {
  const id = await ac();
  const asil = s.srv.fetchImpl;
  let red = 0;
  s.srv.fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    if (String(input).endsWith('/commands') && body.type === 'PAY' && red++ === 0) {
      return new Response(JSON.stringify({ statusCode: 400, code: 'POS_PAYMENT_DEVICE', message: 'Kesin ret' }), { status: 400, headers: { 'Content-Type': 'application/json' } });
    }
    return asil(input, init);
  }) as typeof fetch;
  await kart();
  await waitFor(() => expect(red).toBe(1), UZUN);
  await bekle(1_000);
  console.log('RET SONRASI', uyarilar(s.ikinci!), JSON.stringify(await incelemeler()));
  const p = s.ikinci!.q.queryByRole('dialog', { name: 'Kredi kartı ile ödeme' });
  if (p) fireEvent.click(within(p).getByRole('button', { name: 'Cihazda onaylandı, kaydet' })); else await kart();
  await bekle(4_000);
  console.log('IKINCI DENEME', red, uyarilar(s.ikinci!), s.srv.tickets.get(id)!.payments.length);
  // Internet geri gelir, 2 dk geçer: ana kasa kendiliğinden bırakıyor mu.
  s.ana.ag.kopuk = false;
  s.ileri(130_000);
  await bekle(3_000);
  console.log('INTERNET DONDU', JSON.stringify(await incelemeler()), uyarilar(s.ana));
  expect(s.srv.tickets.get(id)!.payments).toHaveLength(1);
});

it('eski ana kasa (cloudHeld bilmez) ile ikinci kasa çevrimiçi kart alabilir mi', async () => {
  const id = await ac();
  // Eski ana kasa bilmediği alanı yok sayıp olağan ayırmayı kabul eder.
  const asil = s.kabuk.anaKasayaBirak.bind(s.kabuk);
  s.kabuk.anaKasayaBirak = async (d, b) => {
    const cmd = { ...b.entry.cmd };
    if (!cmd.cloudPhase) return asil(d, b);
    delete cmd.cloudPhase;
    return asil(d, { ...b, entry: { ...b.entry, cmd } });
  };
  await kart();
  await bekle(5_000);
  console.log('ESKI HUB', uyarilar(s.ikinci!), s.srv.tickets.get(id)!.payments.length);
  expect(s.srv.tickets.get(id)!.payments).toHaveLength(1);
});
