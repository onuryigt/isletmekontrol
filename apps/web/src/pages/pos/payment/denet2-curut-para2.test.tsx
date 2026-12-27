import { fireEvent, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from '../../../lib/posFloor';
import { createPosDb } from '../offline/idb';
import { home, ITEM_TOST, type Json, pkg } from '../offlineTestKit';
import { ANA, anaKasayiKes, ayir, bekle, bekleyeniAc, ikinciyiYenidenAc, kes, nakitAl, nakitPenceresi, odemeler, onayla, ozet, type Sahne, sahne, UCUNCU, uyarilar } from '../twoTillTestKit';

vi.setConfig({ testTimeout: 200_000 });
const UZUN = { timeout: 30_000 };
let s: Sahne;
const yontemler = [...pkg.paymentMethods];
let akis: ReadableStreamDefaultController<Uint8Array>[] = [];
afterEach(() => { s?.bitir(); pkg.paymentMethods.splice(0, 9, ...yontemler); delete (home as Json).settings; akis = []; });
const ayar = (confirmPayment: boolean) => { (home as Json).settings = { role: 'CASHIER', roleLabel: 'Kasa', profile: null, bridge: null, settings: { ...DEFAULT_SETTINGS, tableSales: false, quickSales: true, startPage: 'QUICK', confirmPayment }, source: {}, version: 'd', offline: { enabled: true, maxMinutes: 240, allowCash: true } }; };
async function ac(o: { masa?: boolean; canli?: boolean } = {}) {
  s = await sahne({ ikinci: true });
  const id = crypto.randomUUID();
  await s.srv.fetchImpl('/api/pos/tickets', { method: 'POST', body: JSON.stringify({ id, clientOpId: crypto.randomUUID() }) });
  s.srv.otherDevice(id, { type: 'ADD_ITEM', menuItemId: ITEM_TOST, quantity: 1 });
  if (o.masa) s.srv.tickets.set(id, { ...s.srv.tickets.get(id)!, tableId: 'masa-1', tableName: 'Masa 1', orderType: 'DINE_IN' } as never);
  if (o.canli) {
    const asil = s.srv.fetchImpl;
    s.srv.fetchImpl = (async (u: RequestInfo | URL, i?: RequestInit) => String(u).endsWith('/pos/stream')
      ? new Response(new ReadableStream<Uint8Array>({ start: (c) => { akis.push(c); } }), { status: 200, headers: { 'Content-Type': 'text/event-stream' } }) : asil(u, i)) as typeof fetch;
  }
  await bekleyeniAc(s.ana, '₺60,00');
  await bekleyeniAc(s.ikinci!, '₺60,00');
  await anaKasayiKes(s);
  await bekle(4_000);
  return id;
}
const not = (id: string, canli = false) => {
  s.srv.otherDevice(id, { type: 'SET_TICKET_NOTE', ticketNote: 'acele' });
  if (canli) for (const c of akis) try { c.enqueue(new TextEncoder().encode(`event: ticket\ndata: ${JSON.stringify({ ticketId: id, version: s.srv.tickets.get(id)!.version })}\n\n`)); } catch { /* kapandı */ }
};
const kilit = async () => { const db = createPosDb(s.ana.depo); try { return ((await db.get<Json[]>('meta', 'paymentPrintReview:' + ANA)) ?? []).map(r => r.amount); } finally { db.close(); } };
const son = async (ad: string, id: string) => {
  const t = s.srv.tickets.get(id);
  const u = await ayir(s, id, UCUNCU, t?.remaining ?? 6000, t?.remaining ?? 6000);
  console.log('SONUC', ad, JSON.stringify({ srv: t?.payments.map((p: Json) => [p.kind, p.amount]), st: t?.status, v: t?.version, kilit: await kilit(), yayin: s.kabuk.yayin(id)?.paid, uc: [u.result, u.code, u.message], u2: uyarilar(s.ikinci!), akis: akis.length, dug: s.ikinci!.q.queryAllByRole('button', { hidden: true }).map((b: HTMLElement) => b.textContent ?? '').filter((x: string) => /çek|Çek|kaydet|kontrol et/i.test(x)) }));
};
const bas = (re: RegExp) => { const b = s.ikinci!.q.getAllByRole('button', { hidden: true }).filter((x: HTMLElement) => re.test(x.getAttribute('aria-label') ?? x.textContent ?? '')).at(-1); if (b) fireEvent.click(b); return !!b; };


it('B4 onay açık: internet dönünce pencereyi kapatıp yeniden kaydeder', async () => {
  ayar(true);
  const id = await ac({ masa: true });
  fireEvent.click(await s.ikinci!.q.findByRole('button', { name: 'Kredi kartı ile öde' }));
  await s.ikinci!.q.findByRole('button', { name: /Cihazda onaylandı/ }, UZUN);
  await bekle(4_000);
  bas(/^Cihazda onaylandı/);
  await bekle(3_000);
  bas(/^Kapat, ödemeyi kontrol et/);
  s.ana.ag.kopuk = false;
  await bekle(15_000);
  bas(/^Kredi kartı ile öde/);
  await bekle(3_000);
  bas(/^Cihazda onaylandı/);
  await bekle(5_000);
  await son('B4', id);
});
it('B5 varsayılan ayar, masa, ödeme ekranı açılmış; nakit alınır mı', async () => {
  ayar(false);
  const id = await ac({ masa: true });
  fireEvent.click(s.ikinci!.q.getByRole('button', { name: 'Ödeme ekranı' }));
  await bekle(5_000);
  bas(/^Nakit/);
  onayla(await s.ikinci!.q.findByRole('dialog', { name: 'Nakit ile ödeme' }, UZUN));
  await bekle(6_000);
  console.log('SONUC B5', ozet(await odemeler(s.ikinci!, id)), ozet(await odemeler(s.ana, id)), uyarilar(s.ikinci!));
});
it('D cihazsız yöntem (Diğer) 409 alır', async () => {
  pkg.paymentMethods.push({ id: '0b000000-0000-4000-8000-000000000009', kind: 'OTHER', name: 'Havale' });
  const id = await ac();
  not(id);
  bas(/^Havale/);
  await bekle(1_500);
  const p = s.ikinci!.q.queryAllByRole('dialog').at(-1);
  console.log('SONUC D pencere', p?.textContent);
  if (p) fireEvent.click(within(p).getAllByRole('button').at(-1)!);
  await bekle(6_000);
  await son('D', id);
});
const anaPcOldu = () => {
  s.ana.kapat();
  const k = s.kabuk as Json;
  clearInterval(k.timer);
  k.timer = setInterval(() => {
    const now = Date.now();
    s.kabuk.nabiz();
    localStorage.setItem('ik.pos.relay.link', JSON.stringify({ at: now, ok: false, hubTerminalId: ANA }));
    const q = JSON.parse(localStorage.getItem('ik.pos.relay.q') ?? '[]');
    if (!q.length) return;
    localStorage.setItem('ik.pos.relay.q', '[]');
    const r = JSON.parse(localStorage.getItem('ik.pos.relay.r') ?? '{}');
    for (const { opId } of q) r[opId] = { kind: 'timeout', at: now };
    localStorage.setItem('ik.pos.relay.r', JSON.stringify(r));
  }, 200);
};
it('E ana kasa öldü, internet yok, yeniden açılış; sonra internet gelir', async () => {
  s = await sahne({ ikinci: true });
  await kes(s);
  anaPcOldu();
  await bekle(35_000);
  s.ikinci = await ikinciyiYenidenAc(s);
  await bekle(5_000);
  fireEvent.click(s.ikinci!.q.getAllByRole('button', { name: /^Tost, ₺/ })[0]);
  await bekle(2_000);
  await nakitAl(s.ikinci!);
  await bekle(6_000);
  console.log('SONUC E kesik', ozet(await odemeler(s.ikinci!)), uyarilar(s.ikinci!));
  s.srv.net.down = false;
  await bekle(40_000);
  for (const d of s.ikinci!.q.queryAllByRole('dialog')) { const v = within(d).queryByRole('button', { name: /^Vazgeç/ }); if (v) fireEvent.click(v); }
  await bekle(1_000);
  await nakitAl(s.ikinci!).catch(e => console.log('SONUC E', String(e).slice(0, 120)));
  await bekle(6_000);
  console.log('SONUC E net', [...s.srv.tickets.values()].map((t: Json) => [t.status, t.payments.map((p: Json) => [p.kind, p.amount])]), uyarilar(s.ikinci!));
});
it('G not ana kasa kesildikten sonra; ikinci kasa canlı görür; kısmi kart', async () => {
  const id = await ac({ canli: true });
  not(id, true);
  await bekle(3_000);
  fireEvent.click(s.ikinci!.q.getByRole('button', { name: 'Ödeme ekranı' }));
  await bekle(1_000);
  for (const n of ['2', '0']) fireEvent.click(s.ikinci!.q.getAllByRole('button').find((b: HTMLElement) => b.textContent === n)!);
  bas(/^Kredi kartı/);
  await s.ikinci!.q.findByRole('button', { name: /Cihazda onaylandı/ }, UZUN);
  bas(/^Cihazda onaylandı/);
  await bekle(15_000);
  await son('G', id);
  // ikinci kasadan kalan nakit
  bas(/^Nakit/);
  await bekle(1_000);
  const p = s.ikinci!.q.queryByRole('dialog', { name: 'Nakit ile ödeme' });
  if (p) onayla(p);
  await bekle(5_000);
  console.log('SONUC G nakit', ozet(await odemeler(s.ikinci!, id)), uyarilar(s.ikinci!), 'uc6000', await ayir(s, id, UCUNCU, 6000, 6000).then((r: Json) => [r.result, r.code]));
});
