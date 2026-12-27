import { fireEvent, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { cihazBasinaMenu, menuKutulariniBosalt } from '../cihazMenusu';
import { createPosDb } from '../offline/idb';
import { ITEM_TOST, type Json } from '../offlineTestKit';
import { ANA, anaKasayiKes, ayir, bekle, bekleyeniAc, IKINCI, type Kasa, nakitPenceresi, odemeler, onayla, type Sahne, sahne, UCUNCU, uyarilar } from '../twoTillTestKit';
import { POS_PACKAGE_KEY } from '../../../lib/posTerminal';
import { home } from '../offlineTestKit';

vi.mock('../../../lib/posTerminal', async (asil) => cihazBasinaMenu(await asil<Record<string, unknown>>()));
vi.setConfig({ testTimeout: 240_000 });
const UZUN = { timeout: 40_000 };
let s: Sahne;
afterEach(() => { s?.bitir(); menuKutulariniBosalt(); });

async function hesap() {
  s = await sahne({ ikinci: true });
  const id = crypto.randomUUID();
  await s.srv.fetchImpl('/api/pos/tickets', { method: 'POST', body: JSON.stringify({ id, clientOpId: crypto.randomUUID() }) });
  s.srv.otherDevice(id, { type: 'ADD_ITEM', menuItemId: ITEM_TOST, quantity: 1 });
  await bekleyeniAc(s.ana, '₺60,00');
  await bekleyeniAc(s.ikinci!, '₺60,00');
  return id;
}
const oku = async (k: Kasa) => { const db = createPosDb(k.depo); try { return {
  sonuc: await db.get<Json[]>('meta', 'hubCloudResult:' + k.id), inceleme: await db.get<Json[]>('meta', 'paymentPrintReview:' + k.id), kayip: await db.get<Json[]>('meta', 'lostOps') }; } finally { db.close(); } };
const pencereler = (k: Kasa) => k.q.queryAllByRole('dialog').map((d: HTMLElement) => [d.textContent?.slice(0, 500), within(d).queryAllByRole('button').map((b: HTMLElement) => b.textContent)]);
const yaz = (ad: string, v: unknown) => console.log('DENET4B', ad, JSON.stringify(v));

/** Sunucuda "alınmadı" ucu. `eski`: uç yok (404). */
function kapatmaUcu(eski: boolean) {
  const kapali = new Map<string, Json>();
  const asil = s.srv.fetchImpl;
  s.srv.fetchImpl = (async (u: RequestInfo | URL, i?: RequestInit) => {
    if (s.srv.net.down) return asil(u, i);
    const m = /\/pos\/ops\/([^/?]+)(\/abandon)?$/.exec(String(u));
    if (m?.[2]) {
      if (eski) return new Response(JSON.stringify({ statusCode: 404, message: 'Cannot POST /api/pos/ops/' + m[1] + '/abandon' }), { status: 404, headers: { 'Content-Type': 'application/json' } });
      const b = JSON.parse(String(i?.body));
      kapali.set(m[1], { clientOpId: m[1], applied: false, ticketId: b.ticketId, cashDiff: null, print: null, payment: null, abandoned: { at: new Date().toISOString(), byName: 'Ayşe' } });
    }
    if (m && kapali.has(m[1])) return new Response(JSON.stringify(kapali.get(m[1])), { status: 200, headers: { 'Content-Type': 'application/json' } });
    return asil(u, i);
  }) as typeof fetch;
  return kapali;
}

it('T1 ikinci kasada ÇEKİLMİŞ kart ana kasadan "alınmadı" diye kapatılırsa ikinci kasada kayıt kalır mı', async () => {
  const id = await hesap();
  const kapali = kapatmaUcu(false);
  const d = await nakitPenceresi(s.ikinci!, 'Kredi kartı');
  s.srv.net.down = true;
  fireEvent.click(within(d).getByRole('button', { name: /Cihazda onaylandı/ }));
  await waitFor(async () => expect((await oku(s.ana)).inceleme).toHaveLength(1), UZUN);
  yaz('T1 ikinci', await oku(s.ikinci!)); yaz('T1 ana', await oku(s.ana));
  s.ikinci!.ag.kopuk = true;
  s.srv.net.down = false;
  await bekle(3000); s.ileri(125_000); await bekle(33_000);
  for (const b of s.ana.q.queryAllByRole('button', { name: 'Kontrol et' })) fireEvent.click(b);
  await bekle(1000);
  yaz('T1 ana pencere', pencereler(s.ana));
  const kapat = s.ana.q.queryByRole('button', { name: /Para alınmadı, işlemi kapat/ });
  yaz('T1 düğme', !!kapat);
  if (kapat) fireEvent.click(kapat);
  await bekle(3000);
  yaz('T1 kapandı', [...kapali.values()]);
  s.ikinci!.ag.kopuk = false;
  await bekle(40_000);
  yaz('T1 son ikinci', { ...(await oku(s.ikinci!)), uyari: uyarilar(s.ikinci!), pencere: pencereler(s.ikinci!), sunucu: s.srv.tickets.get(id)!.payments });
});

it('T2 ana kasanın açıkça reddettiği kart ayırmasının ret bildirimi kuyruktan çıkar mı', async () => {
  const id = await hesap();
  await anaKasayiKes(s);
  await bekle(4000);
  for (let n = 0; n < 3; n++) {
    expect(await ayir(s, id, UCUNCU, 6000, 6000)).toMatchObject({ result: 'accepted' });
    const b = await s.ikinci!.q.findByRole('button', { name: 'Kredi kartı ile öde' }, UZUN);
    await waitFor(() => expect(b).toBeEnabled(), UZUN);
    fireEvent.click(b);
    await bekle(2500);
  }
  yaz('T2 uyarı', uyarilar(s.ikinci!));
  const once = s.kabuk.giden.length;
  await bekle(30_000);
  const giden = s.kabuk.giden.slice(once).filter(e => e.cmd?.cloudPhase === 'result');
  yaz('T2', { kuyruk: (await oku(s.ikinci!)).sonuc?.length, istek30sn: giden.length, inceleme: (await oku(s.ikinci!)).inceleme });
});

it.each([true, false])('T3 kart penceresi açıkken ikinci kasa yeniden açılır, para çekilmemiştir (eski sunucu %s)', async eski => {
  const id = await hesap();
  kapatmaUcu(eski);
  await anaKasayiKes(s);
  await bekle(4000);
  await nakitPenceresi(s.ikinci!, 'Kredi kartı');
  yaz('T3 önce', (await oku(s.ikinci!)).inceleme);
  s.ikinci!.kapat();
  const paket = localStorage.getItem(POS_PACKAGE_KEY);
  if (paket) localStorage.setItem(POS_PACKAGE_KEY, JSON.stringify({ ...JSON.parse(paket), terminal: { ...home.terminal, id: IKINCI } }));
  s.ikinci = s.yenidenAc(s.ikinci!);
  const k = s.ikinci;
  await k.q.findByRole('button', { name: /^Tost, ₺/ }, UZUN);
  await bekle(3000); s.ileri(125_000); await bekle(33_000);
  const bak = async (ad: string) => { const b = k.q.queryByRole('button', { name: 'Kontrol et' }); if (b) fireEvent.click(b); await bekle(800); yaz(ad, { uyari: uyarilar(k), pencere: pencereler(k) }); };
  await bak('T3 pencere');
  const kapat = k.q.queryByRole('button', { name: /Para alınmadı, işlemi kapat/ });
  if (kapat) fireEvent.click(kapat);
  await bekle(8000);
  await bak('T3 kapatma sonrası');
  yaz('T3 ikinci', await oku(k)); yaz('T3 ana', await oku(s.ana));
  // Hesap başka yoldan kapanır; uyarı kalkar mı?
  s.srv.tickets.set(id, { ...s.srv.tickets.get(id)!, status: 'CANCELLED', version: 99 } as never);
  await bekle(35_000);
  yaz('T3 hesap iptal edildikten sonra', { uyari: uyarilar(k), inceleme: (await oku(k)).inceleme?.length });
});

it('T4 yeniden açılmadan önce hiç aktarılmadan açılan kendi adisyonunda nakit; ortakta engel', async () => {
  const id = await hesap();
  s.kabuk.uygulamaKapandi();
  localStorage.setItem('ik.hub.relay.link', '');
  s.srv.net.down = true;
  for (const k of [s.ana, s.ikinci!]) await k.q.findByRole('button', { name: /^Bağlantı: Çevrimdışı/ }, UZUN);
  await bekle(20_000);
  const paket = localStorage.getItem(POS_PACKAGE_KEY)!;
  s.ikinci!.kapat();
  localStorage.setItem(POS_PACKAGE_KEY, JSON.stringify({ ...JSON.parse(paket), terminal: { ...home.terminal, id: IKINCI } }));
  const k = s.ikinci = s.yenidenAc(s.ikinci!);
  await k.q.findByRole('button', { name: /^Tost, ₺/ }, UZUN);
  await k.q.findByRole('button', { name: /^Bağlantı: Çevrimdışı/ }, UZUN);
  // ortak hesap
  await bekleyeniAc(k, '₺60,00');
  const b = await k.q.findByRole('button', { name: 'Nakit ile öde' });
  if (!b.hasAttribute('disabled')) { fireEvent.click(b); await bekle(800); const p = k.q.queryByRole('dialog', { name: 'Nakit ile ödeme' }); if (p) onayla(p); }
  await bekle(5000);
  yaz('T4 ortak', { odeme: await odemeler(k, id), uyari: uyarilar(k) });
  expect(await odemeler(k, id)).toEqual([]);
  void ANA;
});
