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

it.each([false, true])('B hızlı kart, masa, onay ayarı %s', async onay => {
  ayar(onay);
  const id = await ac({ masa: true });
  fireEvent.click(await s.ikinci!.q.findByRole('button', { name: 'Kredi kartı ile öde' }));
  await s.ikinci!.q.findByRole('button', { name: /Cihazda onaylandı/ }, UZUN);
  await bekle(4_000);
  bas(/^Cihazda onaylandı/);
  await bekle(6_000);
  await son('B-kesinti ' + onay, id);
  if (s.srv.tickets.get(id)!.payments.length) return;
  s.ana.ag.kopuk = false;
  await bekle(15_000);
  await son('B-net döndü', id);
  console.log('SONUC B tekrar', bas(/^Cihazda onaylandı|çekilen tutarı kaydet/));
  await bekle(4_000);
  bas(/^Cihazda onaylandı/);
  await bekle(4_000);
  await son('B-net sonra kaydet', id);
});

it('B3 varsayılan ayar, masa, ödeme ekranından kart, sonra nakit', async () => {
  ayar(false);
  const id = await ac({ masa: true });
  fireEvent.click(s.ikinci!.q.getByRole('button', { name: 'Ödeme ekranı' }));
  await bekle(5_000);
  bas(/^Kredi kartı/);
  await bekle(1_500);
  await son('B3-kart', id);
  const p = await nakitPenceresi(s.ikinci!).catch(e => (console.log('SONUC B3 nakit yok', String(e).slice(0, 100)), null));
  if (p) onayla(p);
  await bekle(5_000);
  console.log('SONUC B3 nakit', ozet(await odemeler(s.ikinci!, id)), ozet(await odemeler(s.ana, id)));
});

it('C1 canlı akış açık: kart okunurken not gelir', async () => {
  const id = await ac({ canli: true });
  await nakitPenceresi(s.ikinci!, 'Kredi kartı');
  await bekle(1_000);
  not(id, true);
  await bekle(3_000);
  await son('C1-not geldi', id);
  console.log('SONUC C1 bas', bas(/çekilen tutarı kaydet|^Cihazda onaylandı/));
  await bekle(2_000);
  console.log('SONUC C1 bas2', bas(/^Cihazda onaylandı/));
  await bekle(6_000);
  await son('C1-son', id);
});

it('C2 akış yok: 409, sonra internet döner, kasiyer aynı kartı kaydeder', async () => {
  const id = await ac();
  await nakitPenceresi(s.ikinci!, 'Kredi kartı');
  not(id);
  bas(/^Cihazda onaylandı/);
  await bekle(5_000);
  await son('C2-409', id);
  s.ana.ag.kopuk = false;
  await bekle(12_000);
  await son('C2-net', id);
  bas(/^Kredi kartı ile öde/);
  await bekle(3_000);
  bas(/^Cihazda onaylandı/);
  await bekle(5_000);
  await son('C2-kaydet', id);
});

it('D cihazsız yöntem (Diğer) 409 alır', async () => {
  pkg.paymentMethods.push({ id: '0b000000-0000-4000-8000-000000000009', kind: 'OTHER', name: 'Havale' });
  const id = await ac();
  not(id);
  await nakitPenceresi(s.ikinci!, 'Havale');
  console.log('SONUC D düğme', s.ikinci!.q.getByRole('dialog', { name: 'Havale ile ödeme' }).textContent);
  const p = s.ikinci!.q.getByRole('dialog', { name: 'Havale ile ödeme' });
  fireEvent.click(within(p).getAllByRole('button').at(-1)!);
  await bekle(6_000);
  await son('D', id);
});
