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


const bas = (re: RegExp) => { const b = s.ikinci!.q.getAllByRole('button', { hidden: true }).filter((x: HTMLElement) => re.test(x.getAttribute('aria-label') ?? x.textContent ?? '')); return b.at(-1) as HTMLButtonElement | undefined; };
it('M1 masa: ödeme ekranından kart', async () => {
  const id = await ac(true);
  fireEvent.click(s.ikinci!.q.getByRole('button', { name: 'Ödeme ekranı' }));
  for (const sn of [2, 15, 30]) {
    await bekle(sn * 1000);
    const b = bas(/^Kredi kartı/);
    if (b) fireEvent.click(b);
    await bekle(700);
    const db = createPosDb(s.ikinci!.depo);
    const kuyruk = (await db.getAll<Json>('outbox')).map(e => [e.kind, e.cmd?.type, e.relay?.relayState]); db.close();
    console.log('SONUC M1', sn, b?.getAttribute('aria-label') ?? b?.textContent, b?.disabled, b?.getAttribute('aria-disabled'), JSON.stringify(kuyruk), uyarilar(s.ikinci!), !!bas(/^Cihazda onaylandı/));
  }
  await son('M1', id);
});
it('M2 masa: hızlı kart düğmesi, çekim, kaydet', async () => {
  const id = await ac(true);
  fireEvent.click(await s.ikinci!.q.findByRole('button', { name: 'Kredi kartı ile öde' }));
  const o = await s.ikinci!.q.findByRole('button', { name: /Cihazda onaylandı/ }, UZUN);
  await bekle(5_000); // müşteri kartını okutur
  fireEvent.click(bas(/^Cihazda onaylandı/) ?? o);
  await bekle(6_000);
  await son('M2-kaydet', id);
  await bekle(20_000);
  const k = bas(/^Cihazda onaylandı/);
  if (k) { fireEvent.click(k); await bekle(5_000); await son('M2-25 sn sonra tekrar', id); }
});
