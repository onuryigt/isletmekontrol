/**
 * Yalnız ana kasanın interneti kesik, ikinci kasa çevrimiçi. Ana kasanın aldığı para sunucuya henüz
 * gitmemiştir: ikinci kasa sunucudaki eski kalanı doğrudan tahsil ederse müşteri iki kez öder.
 */
import { waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { ITEM_TOST } from '../offlineTestKit';
import { anaKasayiKes, ayir, IKINCI, bekle, bekleyeniAc, kesinKayit, nakitPenceresi, odemeler, onayla, ozet, type Sahne, sahne, tutarYaz, UCUNCU, uyarilar } from '../twoTillTestKit';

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

it('ana kasada bekleyen ödeme varken çevrimiçi ikinci kasa eski kalanı almaz, nedenini görür', async () => {
  const id = await ac();
  expect(await kesinKayit(s, id, UCUNCU, 2000, 6000)).toMatchObject({ result: 'accepted' });
  await bekle(4_000);
  const p = await nakitPenceresi(s.ikinci!);
  tutarYaz(p, '5');
  onayla(p);
  await waitFor(() => expect(uyarilar(s.ikinci!).join(' ')).toMatch(/Başka kasada bu hesaptan ödeme alınmış\. Para almayın\./), UZUN);
  expect(s.srv.tickets.get(id)!.payments).toEqual([]);
  expect(ozet(await odemeler(s.ana, id))).toEqual([[UCUNCU, 2000]]);
  // İnternet gelince ana kasanın aldığı para sunucuya bir kez yazılır.
  s.ana.ag.kopuk = false;
  await waitFor(() => expect(s.srv.tickets.get(id)!.payments).toHaveLength(1), UZUN);
  expect(s.srv.tickets.get(id)).toMatchObject({ paidTotal: 2000, remaining: 4000 });
});

it('ana kasa kesikken ikinci kasanın nakdi önce ana kasaya, bağlantı dönünce bir kez sunucuya gider', async () => {
  const id = await ac();
  await bekle(4_000);
  onayla(await nakitPenceresi(s.ikinci!));
  await waitFor(async () => expect(ozet(await odemeler(s.ana, id))).toEqual([[IKINCI, 6000]]), { timeout: 8000 });
  expect(s.srv.tickets.get(id)!.payments).toEqual([]);
  expect(await ayir(s, id, UCUNCU, 6000, 6000)).toMatchObject({ result: 'rejected' });
  s.ana.ag.kopuk = false;
  await waitFor(() => expect(s.srv.tickets.get(id)!.payments).toHaveLength(1), UZUN);
  expect(s.srv.tickets.get(id)).toMatchObject({ paidTotal: 6000, remaining: 0 });
});
