/**
 * Hesap internet varken yalnız ikinci kasada açılmış, ana kasa hiç görmemiştir.
 * Kesintide başka kasa para aldıysa ikinci kasa eski tutarı almamalı; nedenini görmeli.
 */
import { afterEach, expect, it, vi } from 'vitest';

import { cihazBasinaMenu, menuKutulariniBosalt } from '../cihazMenusu';
import { ITEM_CAY, ITEM_TOST, type Json } from '../offlineTestKit';
import { anaKasayaBaglananaKadar, ayir, bekle, bekleyeniAc, IKINCI, karar, kes, kesinKayit, nakitPenceresi, odemeler, onayla, ozet, type Sahne, sahne, tutarYaz, UCUNCU, uyarilar } from '../twoTillTestKit';

vi.mock('../../../lib/posTerminal', async (asil) => cihazBasinaMenu(await asil<Record<string, unknown>>()));
vi.setConfig({ testTimeout: 120_000 });

let s: Sahne;
afterEach(() => {
  s?.bitir();
  menuKutulariniBosalt();
});

async function ac(ek: Json): Promise<string> {
  s = await sahne({ ikinci: true });
  const id = crypto.randomUUID();
  await s.srv.fetchImpl('/api/pos/tickets', { method: 'POST', body: JSON.stringify({ id, clientOpId: crypto.randomUUID() }) });
  for (const menuItemId of [ITEM_CAY, ITEM_TOST]) s.srv.otherDevice(id, { type: 'ADD_ITEM', menuItemId, quantity: 1 });
  const t = s.srv.tickets.get(id)!;
  s.srv.tickets.set(id, { ...t, ...ek, version: t.version + 1 } as never);
  await bekleyeniAc(s.ikinci!, `₺${((ek.total ?? 7500) / 100).toFixed(2).replace('.', ',')}`);
  await anaKasayaBaglananaKadar(() => kes(s));
  return id;
}
const INDIRIM = { total: 6500, remaining: 6500, discount: { amount: 1000, type: 'AMOUNT', value: 1000, reason: null } };
const SERVIS = { total: 8250, remaining: 8250, serviceChargeTotal: 750 };

it.each<[string, Json, string | undefined]>([
  ['indirimli hesapta kalanın tamamı', INDIRIM, undefined],
  ['servis ücretli hesapta kalanın tamamı', SERVIS, undefined],
  ['bölünen hesabın bir payı', {}, '20'],
])('başka kasa para aldıysa %s alınmaz, kasiyer nedenini görür', async (_ad, ek, pay) => {
  const id = await ac(ek);
  const kalan = ek.total ?? 7500;
  expect(await ayir(s, id, UCUNCU, 3500, kalan)).toMatchObject({ result: 'accepted' });
  expect(await kesinKayit(s, id, UCUNCU, 3500, kalan)).toMatchObject({ result: 'accepted' });
  const p = await nakitPenceresi(s.ikinci!);
  if (pay) tutarYaz(p, pay);
  onayla(p);
  await karar(s.ikinci!, id);
  expect(uyarilar(s.ikinci!).join(' ')).toMatch(/Başka kasada bu hesaptan ödeme alınmış\. Para almayın\./);
  expect(ozet(await odemeler(s.ana, id))).toEqual([[UCUNCU, 3500]]);
  expect(ozet(await odemeler(s.ikinci!, id))).toEqual([]);
});

it('başka kasa ödeme almadıysa ikinci kasa hesabı ikiye bölünmüş nakitle bitirir', async () => {
  const id = await ac({});
  tutarYazVeAl(await nakitPenceresi(s.ikinci!), '35');
  await vi.waitFor(async () => expect(ozet(await odemeler(s.ana, id))).toEqual([[IKINCI, 3500]]), 30_000);
  await bekle(500);
  onayla(await nakitPenceresi(s.ikinci!));
  await vi.waitFor(async () => expect(ozet(await odemeler(s.ana, id))).toEqual([[IKINCI, 3500], [IKINCI, 4000]]), 30_000);
});

function tutarYazVeAl(p: HTMLElement, tutar: string) {
  tutarYaz(p, tutar);
  onayla(p);
}
