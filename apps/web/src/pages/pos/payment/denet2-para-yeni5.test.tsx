import { fireEvent, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { createPosDb } from '../offline/idb';
import { ITEM_TOST, type Json, pkg } from '../offlineTestKit';
import { ANA, anaKasayiKes, ayir, bekle, bekleyeniAc, nakitPenceresi, odemeler, onayla, ozet, type Sahne, sahne, UCUNCU, uyarilar } from '../twoTillTestKit';

vi.setConfig({ testTimeout: 200_000 });
const UZUN = { timeout: 30_000 };
let s: Sahne;
const eski = pkg.paymentMethods[1];
afterEach(() => { s?.bitir(); pkg.paymentMethods[1] = eski; });
const J = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { 'Content-Type': 'application/json' } });

async function ac(masa = false) {
  s = await sahne({ ikinci: true });
  const id = crypto.randomUUID();
  await s.srv.fetchImpl('/api/pos/tickets', { method: 'POST', body: JSON.stringify({ id, clientOpId: crypto.randomUUID() }) });
  s.srv.otherDevice(id, { type: 'ADD_ITEM', menuItemId: ITEM_TOST, quantity: 1 });
  if (masa) s.srv.tickets.set(id, { ...s.srv.tickets.get(id)!, tableId: 'masa-1', tableName: 'Masa 1', orderType: 'DINE_IN' } as never);
  await bekleyeniAc(s.ana, '₺60,00');
  await bekleyeniAc(s.ikinci!, '₺60,00');
  await anaKasayiKes(s);
  await bekle(4_000);
  return id;
}
const kilit = async () => {
  const db = createPosDb(s.ana.depo);
  try { return ((await db.get<Json[]>('meta', 'paymentPrintReview:' + ANA)) ?? []).map(r => [r.amount, r.opId?.slice(0, 4)]); } finally { db.close(); }
};
const son = async (ad: string, id: string) => {
  const t = s.srv.tickets.get(id);
  console.log('SONUC', ad, JSON.stringify({ srv: t?.payments.map((p: Json) => [p.kind, p.amount, p.status]), v: t?.version, ana: ozet(await odemeler(s.ana, id)), iki: ozet(await odemeler(s.ikinci!, id)), diff: s.srv.cashDiffs, yayin: s.kabuk.yayin(id)?.paid, kilit: await kilit(), u1: uyarilar(s.ana), u2: uyarilar(s.ikinci!), d2: s.ikinci!.q.queryAllByRole('dialog').map((d: HTMLElement) => d.textContent?.slice(0, 260)) }));
};
const kismi = async (n: string[]) => {
  const q = s.ikinci!.q;
  if (!q.queryByRole('button', { name: 'Kredi kartı ile öde' })) await bekle(500);
  const e = q.queryByRole('button', { name: 'Ödeme ekranı' });
  if (e) fireEvent.click(e);
  await q.findByRole('button', { name: 'Kredi kartı ile öde' }, UZUN);
  for (const k of n) fireEvent.click(q.getAllByRole('button').find((b: HTMLElement) => b.textContent === k)!);
};


const kaydet = async (n = ['2', '0']) => {
  await kismi(n);
  fireEvent.click(within(await nakitPenceresi(s.ikinci!, 'Kredi kartı')).getByRole('button', { name: 'Cihazda onaylandı, kaydet' }));
};
const sonucMu = (cmd: Json) => cmd.cloudPhase === 'result';
const giden = () => s.kabuk.giden.filter(e => e.cmd?.cloudPhase === 'result').length;
const ucuncu = async (t: number) => JSON.stringify(await ayir(s, (globalThis as Json).denetId, UCUNCU, t, t)).slice(80, 420).replace(/"boot.*?stateVersion":\d+,/, '').slice(0, 170);


import { POS_PACKAGE_KEY } from '../../../lib/posTerminal';
const odemeSay = (id: string, n: number) => waitFor(() => expect(s.srv.tickets.get(id)!.payments).toHaveLength(n), UZUN);
const yenidenAcHesap = async () => {
  const q = s.ikinci!.q;
  for (const b of q.queryAllByRole('button', { name: /^Kapat/ })) fireEvent.click(b);
  await bekle(500);
  fireEvent.click(await q.findByRole('button', { name: /^Bekleyenler/ }, UZUN));
  await bekle(1_000);
  fireEvent.click((await q.findAllByRole('button', { name: /devam et$/ }, UZUN))[0]);
  await bekle(2_000);
};

it('T7 ana kasa yeniden başlar, sonuç sonra gelir', async () => {
  const id = await ac();
  (globalThis as Json).denetId = id;
  s.kabuk.istekKayip = sonucMu;
  await kaydet();
  await odemeSay(id, 1);
  await bekle(2_000);
  const paket = localStorage.getItem(POS_PACKAGE_KEY)!;
  s.ana.kapat();
  const p = JSON.parse(paket);
  localStorage.setItem(POS_PACKAGE_KEY, JSON.stringify({ ...p, terminal: { ...p.terminal, id: ANA, name: 'Kasa 1' } }));
  s.srv.net.down = true;
  s.ana = s.yenidenAc(s.ana);
  await s.ana.q.findByRole('button', { name: /^Tost, ₺/ }, UZUN);
  localStorage.setItem(POS_PACKAGE_KEY, paket);
  s.ana.ag.kopuk = true;
  s.srv.net.down = false;
  await bekle(6_000);
  await son('T7-acildi', id);
  console.log('SONUC T7 sonuç gelmeden', await ucuncu(6000));
  s.kabuk.istekKayip = () => false;
  await bekle(20_000);
  await son('T7-son', id);
  console.log('SONUC T7', giden(), await ucuncu(6000), await ucuncu(4000));
});

it('T5b masa: ekran açılıp 12 sn beklenir, kısmi kart', async () => {
  const id = await ac(true);
  fireEvent.click(s.ikinci!.q.getByRole('button', { name: 'Ödeme ekranı' }));
  await bekle(12_000);
  const b = s.ikinci!.q.queryAllByRole('button', { name: /Kredi kartı ile öde/ });
  console.log('SONUC T5b düğme', b.map((x: Json) => [x.disabled, x.title, x.getAttribute('aria-describedby') && document.getElementById(x.getAttribute('aria-describedby'))?.textContent]));
  if (b[0]) fireEvent.click(b[0]);
  await bekle(4_000);
  await son('T5b-pencere', id);
  const o = s.ikinci!.q.queryByRole('button', { name: 'Cihazda onaylandı, kaydet' });
  if (o) { fireEvent.click(o); await bekle(6_000); await son('T5b-son', id); }
});

it('T5c masa: hızlı kart düğmesi', async () => {
  const id = await ac(true);
  fireEvent.click(await s.ikinci!.q.findByRole('button', { name: 'Kredi kartı ile öde' }));
  const o = await s.ikinci!.q.findByRole('button', { name: 'Cihazda onaylandı, kaydet' }, UZUN).catch(() => null);
  await son('T5c-pencere', id);
  if (o) fireEvent.click(o);
  await bekle(6_000);
  await son('T5c-kaydet', id);
  const p = s.ikinci!.q.queryAllByRole('button', { name: /Çekim|çekilen|kaydet|Kapat, / }).map((b: HTMLElement) => b.textContent);
  console.log('SONUC T5c düğmeler', p);
});

it('T11 garson telefonu nottan sonra ikinci kasa güncel hali görür, kısmi kart', async () => {
  const id = await ac();
  (globalThis as Json).denetId = id;
  s.srv.otherDevice(id, { type: 'SET_TICKET_NOTE', ticketNote: 'acele' });
  await yenidenAcHesap();
  await kaydet();
  await odemeSay(id, 1);
  await bekle(20_000);
  await son('T11', id);
  console.log('SONUC T11', giden(), await ucuncu(4000));
});

it('T12 ilk kart FAILED (bağlı cihaz hemen yanıtladı), ikinci kısmi kart SUCCESS', async () => {
  pkg.paymentMethods[1] = { ...eski, terminalType: 'CARD', terminalAvailable: true } as never;
  const id = await ac();
  (globalThis as Json).denetId = id;
  const asil = s.srv.fetchImpl;
  s.srv.fetchImpl = (async (u: RequestInfo | URL, i?: RequestInit) => {
    const r = await asil(u, i);
    if (String(u).endsWith('/commands') && String(i?.body).includes('"PAY"') && r.status === 200) {
      const t = s.srv.tickets.get(id) as Json;
      if (t.payments.length === 1) {
        const f = { ...t, payments: [], paidTotal: 0, remaining: 6000 };
        s.srv.tickets.set(id, f);
        return J({ ...(await r.json()), ticket: { ...f, payments: [{ ...t.payments[0], id: 'pay-red', status: 'FAILED' }] } });
      }
    }
    return r;
  }) as typeof fetch;
  await kismi(['2', '0']);
  fireEvent.click(within(await nakitPenceresi(s.ikinci!, 'Kredi kartı')).getByRole('button', { name: 'Terminale gönder' }));
  await bekle(6_000);
  await son('T12-red', id);
  s.srv.fetchImpl = asil;
  const y = s.ikinci!.q.queryByRole('button', { name: 'Yeniden dene' });
  if (y) fireEvent.click(y);
  await bekle(20_000);
  await son('T12-ikinci', id);
  console.log('SONUC T12', giden(), await ucuncu(4000));
});

it('T14 bağlı cihaz, sunucu 409 verir (cihaza hiç gitmedi)', async () => {
  pkg.paymentMethods[1] = { ...eski, terminalType: 'CARD', terminalAvailable: true } as never;
  const id = await ac();
  (globalThis as Json).denetId = id;
  s.srv.otherDevice(id, { type: 'SET_TICKET_NOTE', ticketNote: 'acele' });
  fireEvent.click(within(await nakitPenceresi(s.ikinci!, 'Kredi kartı')).getByRole('button', { name: 'Terminale gönder' }));
  await bekle(8_000);
  await son('T14', id);
  console.log('SONUC T14', await ucuncu(6000));
});
