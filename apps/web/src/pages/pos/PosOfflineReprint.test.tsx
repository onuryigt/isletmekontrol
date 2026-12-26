/**
 * Mutfağa bir kez basılan ürün ikinci kez sipariş olmaz (docs/sozlesme/kesinti-islemleri.md, kural 11):
 * artan adet bağlantı gelince, eşitleme yarıda kalınca, kesinti yinelenince, sayfa basım
 * sürerken yenilenince ya da fişi öbür kasa basmışken de.
 */
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { ac, adet, arti, baglan, basimIsareti, dur, ekle, fisler, kasaUygulamasi, kes, korumaSunucusu, kuyruk, mutfaga, opsOf, urun } from './kesintiKorumaKit';
import { createPosDb } from './offline/idb';
import { QUEUE_KEY, TILL_KEY } from './offline/tillPrint';
import { ITEM_TOST, type Json } from './offlineTestKit';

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

const komutlar = async () => (await kuyruk(factory)).map((e) => e.cmd?.type ?? e.kind);
async function bas() {
  const once = fisler(kasa).length;
  const eski = new Set((await kuyruk(factory)).map(e => e.opId));
  await mutfaga();
  await waitFor(async () => {
    expect(fisler(kasa)).toHaveLength(once + 1);
    // Düğme son ürün gönderilince kapanır. Kalıcı gönderim kaydını ve basılan adedi doğrula.
    const yeni = (await kuyruk(factory)).filter(e => !eski.has(e.opId) && e.cmd?.type === 'SEND');
    expect(yeni).toHaveLength(1);
    expect(basimIsareti(yeni[0].cmd!)).toBe(Object.values(fisler(kasa)[once]).reduce((a, b) => a + b, 0));
  }, { timeout: 5000 });
}
const bosaldi = () => waitFor(async () => expect(await kuyruk(factory)).toEqual([]), { timeout: 5000 });

/**
 * Gerçek sunucu gibi gönderilen kalemi `sent` döndürür. `yaridaKes`: ilk gönderim
 * sunucuya işlendikten sonra bağlantı yeniden kopar, kuyruğun kalanı cihazda kalır.
 */
async function sunucu() {
  const srv = korumaSunucusu({ 'm-ayse': opsOf() });
  const asil = srv.fetchImpl;
  const gonderilen = new Set<string>();
  const ayar = { yaridaKes: false };
  const isle = (t: Json) => ({ ...t, lines: t.lines.map((l: Json) => ({ ...l, sent: gonderilen.has(l.id) })) });
  srv.fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const res = await asil(input, init);
    const yol = new URL(String(input), 'http://test.local').pathname;
    if (!res.ok || !/\/pos\/(replay|tickets\/[^/]+(\/commands)?)$/.test(yol)) return res;
    const govde = init?.body ? (JSON.parse(String(init.body)) as Json) : {};
    const veri = (await res.json()) as Json;
    const komut = (c: Json | undefined, r: Json) => {
      if (c?.type === 'SEND' && r.ticket) for (const l of r.ticket.lines) gonderilen.add(l.id);
      return r.ticket ? { ...r, ticket: isle(r.ticket) } : r;
    };
    const sonuc = yol.endsWith('/replay')
      ? { results: veri.results.map((r: Json, i: number) => komut(govde.ops[i].body, r)) }
      : yol.endsWith('/commands') ? komut(govde, veri) : isle(veri);
    if (ayar.yaridaKes && gonderilen.size) srv.net.down = true;
    return new Response(JSON.stringify(sonuc), { status: res.status, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;
  const view = ac(srv, factory, true);
  await urun('Çay');
  return { srv, view, ayar };
}
async function kesikte(...urunler: string[]) {
  const s = await sunucu();
  await kes(s.srv);
  for (const u of urunler) await ekle(u);
  return s;
}

describe('mutfağa basılan ürün ikinci kez sipariş olmaz', () => {
  it('kesintide artırılıp basılan adet bağlantı gelince sunucuya basılmış olarak gider', async () => {
    const { srv } = await kesikte('Çay', 'Çay');
    await bas();
    await arti('Çay');
    await waitFor(() => expect(adet('Çay')).toBe(3));
    await bas();
    expect(fisler(kasa)).toEqual([{ Çay: 2 }, { Çay: 1 }]);
    await baglan(srv);
    await bosaldi();
    // Sunucu gönderilmiş kalemin SET_QUANTITY artışında hemen "+1" fişi basar ve arkasındaki boş SEND'i
    // POS_NOTHING_TO_SEND ile reddeder. Artış ya yeni kalemdir ya da basıldığını kendi üstünde taşır.
    const ilk = srv.applied.findIndex((c) => c.type === 'SEND');
    const artis = srv.applied.slice(ilk + 1).filter((c) => c.type === 'SET_QUANTITY' || c.type === 'UPDATE_LINE');
    expect(artis.filter((c) => !basimIsareti(c)).map((c) => [c.type, c.quantity])).toEqual([]);
  });

  it('ilk kesintide basılan ürün ikinci kesintide artırılınca yalnız artış basılır', async () => {
    const { srv } = await kesikte('Çay', 'Çay');
    await bas();
    await baglan(srv);
    await bosaldi();
    await kes(srv);
    await arti('Çay');
    await waitFor(() => expect(adet('Çay')).toBe(3));
    await bas();
    expect(fisler(kasa)).toEqual([{ Çay: 2 }, { Çay: 1 }]);
  });

  it('eşitleme yarıda kalınca sonraki fiş yalnız yeni ürünü basar', async () => {
    const { srv, ayar } = await kesikte('Çay');
    await bas();
    await arti('Çay');
    await waitFor(() => expect(adet('Çay')).toBe(2));
    await bas();
    expect(fisler(kasa)).toEqual([{ Çay: 1 }, { Çay: 1 }]);
    ayar.yaridaKes = true;
    await baglan(srv);
    await waitFor(async () => {
      expect(srv.net.down).toBe(true);
      expect(await komutlar()).not.toContain('OPEN');
      expect((await kuyruk(factory)).filter((e) => e.cmd?.type === 'SEND').length).toBeLessThan(2);
    }, { timeout: 5000 });
    await kes(srv);
    await ekle('Tost');
    await bas();
    expect(fisler(kasa)).toEqual([{ Çay: 1 }, { Çay: 1 }, { Tost: 1 }]);
  });

  it('sayfa fiş basılırken yenilenirse aynı ürün sorulmadan yeniden basılmaz', async () => {
    const { srv, view } = await kesikte('Çay');
    kasa.kapat();
    localStorage.setItem(TILL_KEY, JSON.stringify({ at: Date.now() }));
    await mutfaga();
    const sira = () => JSON.parse(localStorage.getItem(QUEUE_KEY) ?? '[]') as { qty?: number }[];
    await waitFor(() => expect(sira().map((j) => j.qty)).toEqual([1]));
    // Kasa fişi aldı ve basıyor; yanıtı gelmeden sayfa gider.
    localStorage.setItem(QUEUE_KEY, '[]');
    view.unmount();
    kasa = kasaUygulamasi();
    ac(srv, factory, true);
    await waitFor(() => expect(adet('Çay')).toBe(1));
    // Kalıcı basım kaydı kurtarılıncaya kadar tekrar göndermeyi deneme.
    const dugme = await waitFor(() => {
      const d = screen.getByRole('button', { name: /^Mutfağa gönder/ });
      expect(d).toBeEnabled();
      return d;
    }, { timeout: 15_000 }).catch(() => null);
    if (dugme) await userEvent.click(dugme);
    await dur(800);
    // Fişin çıktığı bilinemez: basmamak ya da kasiyere sormak kabul, sessizce ikinci fiş değil.
    if (!screen.queryByRole('dialog') && !screen.queryByRole('alertdialog')) expect(fisler(kasa)).toEqual([]);
  }, 30_000);

  it('ikinci kasanın kendi yazıcısından bastığı ürünü ana kasa yeniden basmaz', async () => {
    const { srv, view } = await kesikte('Çay');
    await bas();
    const [open] = await kuyruk(factory);
    view.unmount();
    // İkinci kasadan ana kasanın kuyruğuna gelmiş iki tost ve onun kendi bastığı gönderim.
    const db = createPosDb(factory);
    const gelen = (cmd: Json) => db.put('outbox', {
      opId: crypto.randomUUID(), terminalId: 'term-2', ticketId: open.ticketId, kind: 'COMMAND', cmd, membershipId: 'm-ali', staffName: 'Ali Demir',
      createdAt: new Date().toISOString(), offline: true, state: 'queued', attempts: 0, relayed: true, origin: { terminalId: 'term-2', terminalName: 'Kasa 2' },
    } as never);
    await gelen({ type: 'ADD_ITEM', menuItemId: ITEM_TOST, quantity: 2 });
    await gelen({ type: 'SEND', holdCourses: false, localPrinted: ['11111111-1111-4111-8111-111111111111:KITCHEN:2000'] });
    ac(srv, factory, true);
    await waitFor(() => expect([adet('Çay'), adet('Tost')]).toEqual([1, 2]));
    await ekle('Çay');
    await bas();
    expect(fisler(kasa)).toEqual([{ Çay: 1 }, { Çay: 1 }]);
  });
});

describe('mutfağa gitmeyen ürün gitmiş görünmez', () => {
  it('kesintiden hemen önce eklenip gönderilmemiş ürün fişe girer ya da kasiyere söylenir', async () => {
    const { srv } = await sunucu();
    await ekle('Çay');
    await ekle('Çay');
    await waitFor(() => expect(srv.applied).toHaveLength(2));
    await bosaldi();
    await kes(srv);
    await ekle('Tost');
    await bas();
    await waitFor(() => {
      const uyari = screen.queryAllByRole('alert').some((a) => /Çay|gitmedi|basılmadı/.test(a.textContent ?? ''));
      if (!uyari) expect(fisler(kasa)).toEqual([{ Çay: 2, Tost: 1 }]);
    });
  });
});
