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

it('T4 ayırma penceresi açıkken ikinci kasa kapanır', async () => {
  const id = await ac();
  await nakitPenceresi(s.ikinci!, 'Kredi kartı');
  await son('T4-pencere', id);
  s.ikinci!.kapat();
  s.ikinci = s.yenidenAc(s.ikinci!);
  await s.ikinci.q.findByRole('button', { name: /^Tost, ₺/ }, UZUN);
  await bekle(8_000);
  await son('T4-acildi', id);
  const q = s.ikinci.q;
  if (!q.queryByLabelText('Toplam')?.textContent?.includes('60,00')) {
    fireEvent.click(await q.findByRole('button', { name: /^Bekleyenler/ }, UZUN));
    fireEvent.click((await q.findAllByRole('button', { name: /devam et$/ }, UZUN))[0]);
    await bekle(3_000);
  }
  const b = await q.findByRole('button', { name: 'Kredi kartı ile öde' }, UZUN);
  fireEvent.click(b);
  await bekle(5_000);
  await son('T4-kart', id);
  s.ileri(30 * 60_000);
  await bekle(3_000);
  (globalThis as Json).denetId = id;
  console.log('SONUC T4 30 dk 3.kasa', await ucuncu(6000), 'sonuc iletisi', giden());
});

it('T6 sonuç kaybolur, ikinci kasa yeniden açılır, sonra ulaşır; yanıtı da kaybolur', async () => {
  const id = await ac();
  (globalThis as Json).denetId = id;
  s.kabuk.istekKayip = sonucMu;
  await kaydet();
  await waitFor(() => expect(s.srv.tickets.get(id)!.payments).toHaveLength(1), UZUN);
  await bekle(3_000);
  await son('T6-kayip', id);
  s.ikinci!.kapat();
  s.ikinci = s.yenidenAc(s.ikinci!);
  await s.ikinci.q.findByRole('button', { name: /^Tost, ₺/ }, UZUN);
  s.kabuk.istekKayip = () => false;
  s.kabuk.yanitKayip = sonucMu;
  await bekle(20_000);
  await son('T6-yanit kayip', id);
  s.kabuk.yanitKayip = () => false;
  await bekle(15_000);
  const n = giden();
  await bekle(12_000);
  await son('T6-son', id);
  console.log('SONUC T6 iletiler', n, giden(), await ucuncu(6000), await ucuncu(4000));
});

it('T7 ana kasa yeniden başlar, sonuç sonra gelir', async () => {
  const id = await ac();
  (globalThis as Json).denetId = id;
  s.kabuk.istekKayip = sonucMu;
  await kaydet();
  await waitFor(() => expect(s.srv.tickets.get(id)!.payments).toHaveLength(1), UZUN);
  await bekle(2_000);
  const eskiAna = s.ana;
  eskiAna.kapat();
  s.srv.net.down = true; // ana kasa çevrimdışı açılır
  s.ana = s.yenidenAc(eskiAna);
  await s.ana.q.findByRole('button', { name: /^Tost, ₺/ }, UZUN);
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

it('T5 masa adisyonu: ikinci kasa kısmi kart', async () => {
  const id = await ac(true);
  (globalThis as Json).denetId = id;
  let h = '';
  try { await kaydet(); } catch (x) { h = String(x).slice(0, 200); }
  await bekle(8_000);
  await son('T5 ' + h, id);
  console.log('SONUC T5', s.srv.applied.map((a: Json) => [a.type, a.stage]), s.kabuk.giden.map(e => [e.cmd?.type, e.cmd?.stage, e.cmd?.cloudPhase]), await ucuncu(6000), await ucuncu(4000));
});

it('T10 ayırma ile ödeme arasında garson telefonu not ekler', async () => {
  const id = await ac();
  (globalThis as Json).denetId = id;
  s.srv.otherDevice(id, { type: 'SET_TICKET_NOTE', ticketNote: 'acele' });
  await bekle(1_000);
  let h = '';
  try { await kaydet(); } catch (x) { h = String(x).slice(0, 200); }
  await bekle(8_000);
  if (!s.srv.tickets.get(id)!.payments.length) { await son('T10-ilk ' + h, id); }
  await bekle(15_000);
  await son('T10', id);
  console.log('SONUC T10', giden(), await ucuncu(6000), await ucuncu(4000));
});
