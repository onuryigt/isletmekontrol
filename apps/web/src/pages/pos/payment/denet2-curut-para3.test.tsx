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



it('B6 onay açık: net dönünce iki dokunuşla kaydedilir', async () => {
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
  for (let i = 0; i < 3 && !s.srv.tickets.get(id)!.payments.length; i++) {
    bas(/^Kredi kartı ile öde/);
    await bekle(3_000);
    console.log('SONUC B6', bas(/^Cihazda çekilen tutarı/));
    await bekle(2_000);
    bas(/^Cihazda onaylandı/);
    await bekle(5_000);
    await son('B6', id);
  }
});
it('H bağlı terminal ret: yeniden dene ve nakit', async () => {
  pkg.paymentMethods[1] = { ...pkg.paymentMethods[1], terminalType: 'CARD', terminalAvailable: true } as never;
  const id = await ac({ canli: true });
  const asil = s.srv.fetchImpl;
  s.srv.fetchImpl = (async (u: RequestInfo | URL, i?: RequestInit) => {
    const r = await asil(u, i);
    if (String(u).endsWith('/commands') && String(i?.body).includes('"PAY"') && r.status === 200) {
      const t = s.srv.tickets.get(id) as Json;
      const p = { ...t, status: 'OPEN', closedAt: null, paidTotal: 0, remaining: 0, pendingTotal: 6000, payments: t.payments.map((x: Json) => ({ ...x, status: 'PENDING' })) };
      s.srv.tickets.set(id, p as never);
      return new Response(JSON.stringify({ ticket: p, duplicate: false }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return r;
  }) as typeof fetch;
  fireEvent.click(within(await nakitPenceresi(s.ikinci!, 'Kredi kartı')).getByRole('button', { name: 'Terminale gönder' }));
  await bekle(4_000);
  // Banka reddetti; sonuç canlı akışla gelir (sunucudaki ret satırı kalanı azaltmaz).
  const t = s.srv.tickets.get(id) as Json;
  s.srv.tickets.set(id, { ...t, version: t.version + 1, pendingTotal: 0, remaining: 6000, payments: t.payments.map((x: Json) => ({ ...x, status: 'FAILED' })) } as never);
  for (const c of akis) try { c.enqueue(new TextEncoder().encode(`event: ticket\ndata: ${JSON.stringify({ ticketId: id, version: t.version + 1 })}\n\n`)); } catch { /* */ }
  await bekle(12_000);
  await son('H-ret', id);
  bas(/^Yeniden dene/);
  await bekle(4_000);
  await son('H-yeniden', id);
  bas(/^Nakit ile öde/);
  await bekle(1_000);
  const p = s.ikinci!.q.queryByRole('dialog', { name: 'Nakit ile ödeme' });
  if (p) onayla(p);
  await bekle(5_000);
  await son('H-nakit ' + JSON.stringify(ozet(await odemeler(s.ikinci!, id))), id);
});
it('F kart penceresi açıkken yenileme; sonra ana kasa interneti döner', async () => {
  const id = await ac();
  await nakitPenceresi(s.ikinci!, 'Kredi kartı');
  s.ikinci!.kapat();
  s.ikinci = s.yenidenAc(s.ikinci!);
  await s.ikinci.q.findByRole('button', { name: /^Tost, ₺/ }, UZUN);
  await bekle(6_000);
  s.ileri(10 * 60_000);
  await bekle(3_000);
  await son('F', id);
  console.log('SONUC F iletiler', s.kabuk.giden.map(e => e.cmd?.cloudPhase), uyarilar(s.ana));
});
