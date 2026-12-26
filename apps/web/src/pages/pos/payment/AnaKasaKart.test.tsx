import { fireEvent, within, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { createPosDb } from '../offline/idb';
import { PrintReviews } from '../offline/printReview';
import { ITEM_TOST, pkg } from '../offlineTestKit';
import { ANA, adisyon, kes, kesinKayit, uyarilar, anaKasayiKes, bekle, bekleyeniAc, nakitPenceresi, odemeler, type Sahne, sahne, UCUNCU, IKINCI, KART, istek, gonder, ayir } from '../twoTillTestKit';

vi.setConfig({ testTimeout: 120_000 });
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
  return id;
}

it('kart ayırması ana kasada tahsilata dönüşmez, başka kasanın nakdini durdurur', async () => {
  const id = await ac();
  const opId = crypto.randomUUID();
  const ask = (cloudPhase: string) => gonder(s, istek(id, IKINCI, {
    tutar: 2000, kalan: 6000, ayir: true, opId, ek: { cloudPhase, paymentMethodId: KART },
  }));
  expect((await ask('hold')).body).toMatchObject({ result: 'accepted', cloudHeld: true });
  await ask('check');
  const db = createPosDb(s.ana.depo);
  try {
    const fresh = new PrintReviews(db, id => id);
    expect(await fresh.interrupted(ANA)).toMatchObject([
      { ticketId: id, opId, originTerminalId: IKINCI, amount: 2000, card: true, confirmation: true },
    ]);
  } finally { db.close(); }
  expect(await ayir(s, id, UCUNCU, 6000, 6000)).toMatchObject({ result: 'rejected', paymentUncertain: true });
  expect(await odemeler(s.ana, id)).toEqual([]);
});

it('ikinci kasa kartla tahsil edince ana kasa sonucu doğrulayana kadar nakit alamaz', async () => {
  const id = await ac();
  await bekle(4_000);
  fireEvent.click(within(await nakitPenceresi(s.ikinci!, 'Kredi kartı')).getByRole('button', { name: 'Cihazda onaylandı, kaydet' }));
  await waitFor(() => expect(s.srv.tickets.get(id)!.payments).toHaveLength(1), UZUN);
  expect(await ayir(s, id, UCUNCU, 6000, 6000)).toMatchObject({ result: 'rejected', paymentUncertain: true });
  expect(await odemeler(s.ana, id)).toEqual([]);
});

it('bilinmeyen hesap, eski kalan ve ayırma olmayan kart iletisi para veya kilit oluşturmaz', async () => {
  const id = await ac();
  const ask = (ticketId: string, kalan: number, ayir: boolean) => gonder(s, istek(ticketId, IKINCI, {
    tutar: 2000, kalan, ayir, ek: { cloudPhase: 'hold', paymentMethodId: KART },
  }));
  expect((await ask(crypto.randomUUID(), 6000, true)).body).toMatchObject({ result: 'rejected' });
  expect((await ask(id, 7000, true)).body).toMatchObject({ result: 'rejected' });
  expect((await ask(id, 6000, false)).status).toBe(400);
  expect(await ayir(s, id, UCUNCU, 6000, 6000)).toMatchObject({ result: 'accepted' });
  expect(await odemeler(s.ana)).toEqual([]);
});

it('ikinci kasada mobil ödeme de önce ana kasada aynı hesabı ayırır', async () => {
  const mobil = { ...pkg.paymentMethods[1], kind: 'MOBILE' as const, name: 'Mobil', id: crypto.randomUUID() };
  const eski = pkg.paymentMethods.splice(1, 1, mobil);
  try {
    const id = await ac();
    await bekle(4_000);
    fireEvent.click(s.ikinci!.q.getByRole("button", { name: "Ödeme ekranı" }));
    fireEvent.click(within(await nakitPenceresi(s.ikinci!, 'Mobil')).getByRole('button', { name: 'Cihazda onaylandı, kaydet' }));
    await waitFor(() => expect(s.srv.tickets.get(id)!.payments).toHaveLength(1), UZUN);
    expect(await ayir(s, id, UCUNCU, 6000, 6000)).toMatchObject({ result: 'rejected' });
    expect(await odemeler(s.ana, id)).toEqual([]);
  } finally {
    pkg.paymentMethods.splice(1, 1, ...eski);
  }
});

it('ikinci kasada kesintide sonradan eşlenecek kartla tahsilat başlatılamaz', async () => {
  s = await sahne({ ikinci: true, kartSonra: true });
  await kes(s);
  const id = await adisyon(s.ikinci!, ['Tost'], '₺60,00');
  const button = s.ikinci!.q.queryByRole('button', { name: 'Kredi kartı ile öde' });
  if (button) expect(button).toBeDisabled();
  expect(s.ikinci!.q.getByRole('button', { name: 'Nakit ile öde' })).toBeEnabled();
  expect(await odemeler(s.ikinci!, id)).toEqual([]);
});

it('ana kasa bağlantısı kopunca bilinen nakit sunucuya ulaşmadan tam kart tahsilatı yapılamaz', async () => {
  const id = await ac();
  expect(await kesinKayit(s, id, UCUNCU, 2000, 6000)).toMatchObject({ result: 'accepted' });
  await bekle(4_000);
  s.kabuk.uygulamaKapandi();
  localStorage.setItem('ik.hub.relay.link', '');
  await bekle(20_000);
  fireEvent.click(within(await nakitPenceresi(s.ikinci!, 'Kredi kartı')).getByRole('button', { name: 'Cihazda onaylandı, kaydet' }));
  await waitFor(() => expect(uyarilar(s.ikinci!).join(' ')).toMatch(/Başka kasada bu hesaptan ödeme alınmış/), UZUN);
  expect(s.srv.tickets.get(id)!.payments).toEqual([]);
});
