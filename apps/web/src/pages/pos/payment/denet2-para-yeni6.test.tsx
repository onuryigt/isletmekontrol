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


it('T7 ana kasa yeniden başlar, sonuç sonra gelir', async () => {
  const id = await ac();
  (globalThis as Json).denetId = id;
  s.kabuk.istekKayip = sonucMu;
  await kaydet();
  await waitFor(() => expect(s.srv.tickets.get(id)!.payments).toHaveLength(1), UZUN);
  await bekle(2_000);
  const asil = s.srv.fetchImpl;
  // Yeniden açılırken sunucudan ne ödeme sonucu ne güncel adisyon alabilir.
  s.srv.fetchImpl = (async (u: RequestInfo | URL, i?: RequestInit) => /\/pos\/(ops|tickets)/.test(String(u)) ? J({ message: 'x' }, 503) : asil(u, i)) as typeof fetch;
  s.ana.kapat();
  s.ana = s.yenidenAc(s.ana);
  await s.ana.q.findByRole('button', { name: /^Tost, ₺/ }, UZUN);
  s.ana.ag.kopuk = true;
  await bekle(4_000);
  s.srv.fetchImpl = asil;
  await bekle(4_000);
  await son('T7-acildi', id);
  console.log('SONUC T7 sonuç gelmeden', await ucuncu(6000));
  s.kabuk.istekKayip = () => false;
  await bekle(20_000);
  await son('T7-son', id);
  console.log('SONUC T7', giden(), await ucuncu(6000), await ucuncu(4000));
});

it('T11 garson telefonu notu; ikinci kasa güncel hali görür, kısmi kart', async () => {
  s = await sahne({ ikinci: true });
  const id = crypto.randomUUID();
  (globalThis as Json).denetId = id;
  await s.srv.fetchImpl('/api/pos/tickets', { method: 'POST', body: JSON.stringify({ id, clientOpId: crypto.randomUUID() }) });
  s.srv.otherDevice(id, { type: 'ADD_ITEM', menuItemId: ITEM_TOST, quantity: 1 });
  await bekleyeniAc(s.ana, '₺60,00');
  await anaKasayiKes(s);
  await bekle(4_000);
  s.srv.otherDevice(id, { type: 'SET_TICKET_NOTE', ticketNote: 'acele' });
  await bekleyeniAc(s.ikinci!, '₺60,00');
  await bekle(2_000);
  await kaydet();
  await waitFor(() => expect(s.srv.tickets.get(id)!.payments).toHaveLength(1), UZUN);
  await bekle(20_000);
  await son('T11', id);
  console.log('SONUC T11', giden(), await ucuncu(4000));
});
