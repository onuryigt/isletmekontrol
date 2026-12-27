import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { ac, adet, baglan, basimIsareti, dur, ekle, fisler, kasaUygulamasi, kes, korumaSunucusu, type KorumaSunucusu, kuyruk, mutfaga, opsOf, satirlar, sunucuGonderimleri } from './kesintiKorumaKit';
import { DEFAULT_SETTINGS } from '../../lib/posFloor';
import { movedKitchenMarks } from './offline/kitchenGuard';
import { Snapshots } from './offline/snapshots';
import { createPosDb } from './offline/idb';
import type { OutboxEntry } from './offline/outbox';
import { home } from './offlineTestKit';


let kasa: ReturnType<typeof kasaUygulamasi>;
let factory: IDBFactory;
beforeEach(() => {
  factory = new IDBFactory();
  kasa = kasaUygulamasi();
});
afterEach(() => {
  cleanup();
  kasa.kapat();
  sessionStorage.clear();
  localStorage.clear();
});

// Kesintiyi ancak güncel sürüm ve gönderim durumu cihazda kalıcı olunca başlat.
async function mutfakDurumunuBekle(id: string, version: number) {
  const db = createPosDb(factory);
  const snapshots = new Snapshots(db);
  try {
    await waitFor(async () => {
      const ticket = await snapshots.ticket(id);
      expect(ticket?.version).toBe(version);
      expect(ticket?.lines.map(line => line.sent)).toEqual([false]);
    }, { timeout: 1500 });
  } finally {
    db.close();
  }
}

const gonderim = async () => (await kuyruk(factory)).filter((e) => e.cmd?.type === 'SEND').length;
async function bas() {
  const once = await gonderim();
  await mutfaga();
  await waitFor(async () => expect(await gonderim()).toBe(once + 1));
}
const bosaldi = () => waitFor(async () => expect(await kuyruk(factory)).toEqual([]), { timeout: 10_000 });
/** Sunucu, işaretteki adet gönderimdekiyle aynı değilse fişi yeniden basar. */
const yenidenBasilan = (srv: KorumaSunucusu, id: string) =>
  sunucuGonderimleri(srv, id).gonderimler.filter((g) => g.basilan !== Object.values(g.urunler).reduce((a, b) => a + b, 0));

describe('mutfağa ikinci fiş çıkmaz', () => {
  it.each(['doğrudan', 'yanıt kayıp'])('nakit kapanışında yalnız taşınan ürünün işareti korunur (%s)', async durum => {
    const srv = korumaSunucusu({ 'm-ayse': opsOf({ autoPromotions: { timezone: 'Europe/Istanbul', items: [] } }) });
    const farkIstekleri: unknown[] = [];
    if (durum === 'yanıt kayıp') {
      const asil = srv.fetchImpl;
      srv.fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
        if (!String(input).endsWith('/pos/offline/cash-diffs')) return asil(input, init);
        farkIstekleri.push(JSON.parse(String(init?.body)));
        if (farkIstekleri.length === 1) {
          await asil(input, init);
          throw new TypeError('Yanıt kayıp');
        }
        return Response.json({ diff: srv.cashDiffs[0], duplicate: true });
      }) as typeof fetch;
    }
    const view = ac(srv, factory, true);
    await ekle('Tost'); // internet varken eklendi, mutfağa gönderilmedi
    await waitFor(() => expect(srv.applied).toHaveLength(1));
    await bosaldi();
    const eski = [...srv.tickets.keys()][0];
    const t = srv.tickets.get(eski)!;
    srv.tickets.set(eski, { ...t, version: t.version + 1, lines: t.lines.map((l) => ({ ...l, sent: false })) });
    view.unmount();
    const kasaEkrani = ac(srv, factory, true);
    await waitFor(() => expect(adet('Tost')).toBe(1), { timeout: 10_000 });
    await mutfakDurumunuBekle(eski, t.version + 1);
    await kes(srv);
    await ekle('Çay');
    const cash = await screen.findByRole('button', { name: 'Nakit ile öde' });
    await waitFor(() => expect(cash).toBeEnabled(), { timeout: 5000 });
    fireEvent.click(cash);
    const dialog = await screen.findByRole('dialog', { name: 'Nakit ile ödeme' });
    fireEvent.click(within(dialog).getByRole('button', { name: /^Ödemeyi al/ }));
    await waitFor(async () => expect((await kuyruk(factory)).some(e => e.cmd?.type === 'PAY')).toBe(true), { timeout: 8000 });
    expect(fisler(kasa)).toEqual([{ Tost: 1, Çay: 1 }]);
    const rows = await kuyruk(factory);
    const add = rows.find(e => e.cmd?.type === 'ADD_ITEM')!;
    const pay = rows.find(e => e.cmd?.type === 'PAY')!;
    const marks = pay.cmd?.type === 'PAY' ? pay.cmd.localPrinted ?? [] : [];
    expect(basimIsareti({ localPrinted: marks })).toBe(2);
    const localPrinted = movedKitchenMarks(marks, pay.hubPrint, new Set(['tmp-' + add.opId]));
    expect(basimIsareti({ localPrinted })).toBe(1);
    const paid = await screen.findByRole('dialog', { name: 'Ödeme alındı' });
    await userEvent.click(within(paid).getByRole('button', { name: /^Yeni satış/ }));
    srv.close(eski);
    await baglan(srv);
    await userEvent.click(await screen.findByRole('button', { name: 'Çakışmayı aç' }, { timeout: 20_000 }));
    await userEvent.click(within(await screen.findByRole('dialog', { name: /^Çakışma/ })).getByRole('button', { name: /^Kuyruktaki ürünleri yeni adisyona aktar/ }));
    await waitFor(async () => {
      const moved = (await kuyruk(factory)).find(e => e.opId === pay.opId);
      expect(moved?.ticketId).not.toBe(eski);
      expect(moved?.conflict).toMatchObject({ kind: 'payment', pay: { amount: 7500, remaining: 1500 } });
      expect(moved?.cmd).toMatchObject({ type: 'PAY', amount: 7500, localPrinted });
    }, { timeout: 10000 });
    expect(srv.paymentsByOp.size).toBe(0);
    expect(srv.cashDiffs).toHaveLength(0);
    const partial = /^Kalanı .*15,00.*işle.*60,00/;
    await userEvent.click(await screen.findByRole('button', { name: partial }));
    expect(srv.cashDiffs).toHaveLength(0);
    await userEvent.click(await screen.findByRole('button', { name: /^Kalanı .*onayla/ }));
    if (durum === 'yanıt kayıp') {
      await waitFor(() => expect(srv.cashDiffs).toHaveLength(1));
      expect(srv.paymentsByOp.size).toBe(0);
      await waitFor(() => expect(screen.getByRole('button', { name: /^Onaylı kasa farkı kaydını tamamla/ })).toBeEnabled());
      expect(screen.queryByRole('button', { name: /^Onaylı kasa farkı kaydını tamamla: onayla/ })).toBeNull();
      kasaEkrani.unmount();
      ac(srv, factory, true);
      await userEvent.click(await screen.findByRole('button', { name: /^Bağlantı: .*1 çakışma/ }, { timeout: 10000 }));
      await userEvent.click(await screen.findByRole('button', { name: /^Çakışmaları aç/ }));
      expect(screen.queryByRole('button', { name: partial })).toBeNull();
      const note = await screen.findByRole('note', { name: 'Onaylanan kasa farkı' });
      expect(note).toHaveTextContent(/İade kaydı.*60,00/);
      expect(note).toHaveTextContent(/Adisyona işlenecek tutar.*15,00/);
      await userEvent.click(await screen.findByRole('button', { name: /^Onaylı kasa farkı kaydını tamamla/ }));
      await userEvent.click(await screen.findByRole('button', { name: /^Onaylı kasa farkı kaydını tamamla: onayla/ }));
      await waitFor(() => expect(farkIstekleri).toEqual([srv.cashDiffs[0], srv.cashDiffs[0]]));
    }
    await bosaldi();
    expect(srv.cashDiffs).toEqual([expect.objectContaining({ amount: 6000, resolution: 'REFUNDED' })]);
    expect([...srv.paymentsByOp.values()].map(p => p.amount)).toEqual([1500]);
    const yeni = [...srv.tickets.values()].find(t => t.id !== eski)!;
    expect(yeni).toMatchObject({ status: 'PAID', total: 1500 });
    expect(yeni.lines.map(l => l.name)).toEqual(['Çay']);
    const payments = srv.applied.filter(c => c.ticketId === yeni.id && c.type === 'PAY' && c.amount === 1500);
    expect(payments).toHaveLength(1);
    expect(basimIsareti(payments[0])).toBe(1);
    expect(fisler(kasa)).toEqual([{ Tost: 1, Çay: 1 }]);
  });

  it('yeni adisyona aktarımda eski adisyonda kalan ürün basım işaretinden düşülür', async () => {
    const srv = korumaSunucusu({ 'm-ayse': opsOf() });
    const view = ac(srv, factory, true);
    await ekle('Tost'); // internet varken eklendi, mutfağa gönderilmedi
    await waitFor(() => expect(srv.applied).toHaveLength(1));
    await bosaldi();
    const eski = [...srv.tickets.keys()][0];
    const t = srv.tickets.get(eski)!;
    srv.tickets.set(eski, { ...t, version: t.version + 1, lines: t.lines.map((l) => ({ ...l, sent: false })) });
    view.unmount();
    ac(srv, factory, true);
    await waitFor(() => expect(adet('Tost')).toBe(1), { timeout: 10_000 });
    await mutfakDurumunuBekle(eski, t.version + 1);
    await kes(srv);
    await ekle('Çay');
    await bas();
    expect(fisler(kasa)).toEqual([{ Tost: 1, Çay: 1 }]);
    srv.close(eski);
    await baglan(srv);
    await userEvent.click(await screen.findByRole('button', { name: 'Çakışmayı aç' }, { timeout: 20_000 }));
    await userEvent.click(within(await screen.findByRole('dialog', { name: /^Çakışma/ })).getByRole('button', { name: /^Kuyruktaki ürünleri yeni adisyona aktar/ }));
    await bosaldi();
    const yeni = [...srv.tickets.values()][1];
    expect(Object.fromEntries(yeni.lines.map((l) => [l.name, l.quantity]))).toEqual({ Çay: 1 });
    expect(yenidenBasilan(srv, yeni.id)).toEqual([]);
  });

  it('ödeme fişi basılırken sayfa kapanırsa mutfağa giden ürün bağlantı gelince yeniden gönderilmez', async () => {
    const srv = korumaSunucusu({ 'm-ayse': opsOf({ autoPromotions: { timezone: 'Europe/Istanbul', items: [] } }) });
    const asil = srv.fetchImpl;
    srv.fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = new URL(String(input), 'http://test.local').pathname;
      if (!srv.net.down && path === '/api/pos/terminal') {
        return new Response(JSON.stringify({ ...home, settings: { role: 'CASHIER', roleLabel: 'Kasa', profile: null, bridge: null, settings: { ...DEFAULT_SETTINGS, tableSales: false, quickSales: true, startPage: 'QUICK' }, source: {}, version: 'oto', offline: { enabled: true, maxMinutes: 240, allowCash: true, cardLater: false, kitchenOnSync: 'AUTO' } } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return asil(input, init);
    }) as typeof fetch;
    const view = ac(srv, factory, true);
    await screen.findByRole('button', { name: /^Tost, ₺/ });
    await dur(2500); // kasa (çekmece) durumu ve kurallar öğrenildi
    await kes(srv);
    await ekle('Tost');
    kasa.kapat(); // yazıcı işi alır, sonucu sayfa kapanmadan gelmez
    const canli = setInterval(() => localStorage.setItem('ik.pos.till', JSON.stringify({ at: Date.now() })), 50);
    try {
      const dugme = await screen.findByRole('button', { name: 'Nakit ile öde' });
      await waitFor(() => expect(dugme).toBeEnabled(), { timeout: 5000 });
      fireEvent.click(dugme);
      const p = await screen.findByRole('dialog', { name: 'Nakit ile ödeme' });
      fireEvent.click(within(p).getByRole('button', { name: /^Ödemeyi al/ }));
      await waitFor(() => expect(JSON.parse(localStorage.getItem('ik.pos.lp.q') ?? '[]').length).toBeGreaterThan(0), { timeout: 5000 });
    } finally {
      clearInterval(canli);
    }
    view.unmount();
    kasa = kasaUygulamasi();
    await waitFor(() => expect(fisler(kasa)).toEqual([{ Tost: 1 }]));
    ac(srv, factory, true);
    await waitFor(() => expect(adet('Tost')).toBe(1), { timeout: 10_000 });
    srv.applied.length = 0;
    await baglan(srv);
    await dur(5000);
    expect(srv.applied.filter((c) => c.type === 'SEND' && !basimIsareti(c))).toEqual([]);
    expect(srv.istekler.filter((i) => i.method === 'POST' && !i.kesikken && /SEND/.test(JSON.stringify(i.body ?? '')) && !/:KITCHEN:/.test(JSON.stringify(i.body))).map((i) => i.path)).toEqual([]);
  });

  it('eski sürümden kalan kuyrukta basılmış ürünün artışı sunucuya işaretsiz gönderilmez', async () => {
    const srv = korumaSunucusu({ 'm-ayse': opsOf() });
    const view = ac(srv, factory, true);
    await screen.findByRole('button', { name: /^Çay, ₺/ });
    await dur(1000);
    await kes(srv);
    await ekle('Çay');
    await bas();
    view.unmount();
    // Eski sürüm: basılmış satırın adedini 1'den 3'e çıkardı, farkı bastı ve gönderimi işaretledi.
    const db = createPosDb(factory);
    const kayitlar = await db.getAll<OutboxEntry>('outbox');
    const send = kayitlar.find((e) => e.cmd?.type === 'SEND')!;
    const lineId = `tmp-${kayitlar.find((e) => e.cmd?.type === 'ADD_ITEM')!.opId}`;
    const isaret = (send.cmd as { localPrinted: string[] }).localPrinted[0].replace(/\d+$/, '2000');
    const base = { ...send, hubPrint: undefined, base: undefined };
    await db.put('outbox', { ...base, seq: send.seq + 1, opId: crypto.randomUUID(), cmd: { type: 'SET_QUANTITY', lineId, quantity: 3 } });
    await db.put('outbox', { ...base, seq: send.seq + 2, opId: crypto.randomUUID(), cmd: { ...send.cmd, localPrinted: [isaret] } });
    db.close();
    ac(srv, factory, true);
    await waitFor(() => expect(satirlar('Çay').length).toBeGreaterThan(0), { timeout: 10_000 });
    srv.applied.length = 0;
    await baglan(srv);
    await dur(3000);
    // Sunucu, mutfağa gitmiş üründe işaretsiz artışın farkını kendisi basar; kasa onu çoktan bastı.
    expect(srv.applied.filter((c) => c.type === 'SET_QUANTITY' && !basimIsareti(c))).toEqual([]);
  });
});
