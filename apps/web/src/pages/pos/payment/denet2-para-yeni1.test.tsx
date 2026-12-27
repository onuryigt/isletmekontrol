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
  void masa;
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

for (const sonuc of ['SUCCESS', 'FAILED']) it('T1 bağlı terminal bekleyen 20 TL sonra ' + sonuc, async () => {
  pkg.paymentMethods[1] = { ...eski, terminalType: 'CARD', terminalAvailable: true } as never;
  const id = await ac();
  const asil = s.srv.fetchImpl;
  let durum = 'PENDING';
  const coz = () => {
    const t = s.srv.tickets.get(id) as Json;
    const payments = t.payments.map((p: Json, i: number) => i === 0 ? { ...p, status: durum } : { status: 'SUCCESS', ...p });
    const ok = payments.filter((p: Json) => p.status === 'SUCCESS').reduce((n: number, p: Json) => n + p.amount, 0);
    const bek = payments.filter((p: Json) => p.status === 'PENDING').reduce((n: number, p: Json) => n + p.amount, 0);
    for (const p of s.srv.paymentsByOp.values()) if (p.id === payments[0]?.id) p.status = durum;
    const n = { ...t, payments, paidTotal: ok, pendingTotal: bek, remaining: 6000 - ok - bek };
    s.srv.tickets.set(id, n as never);
    return n;
  };
  s.srv.fetchImpl = (async (u: RequestInfo | URL, i?: RequestInit) => {
    const url = String(u);
    if (url.includes('/payments/')) { console.log('SONUC istek', url); durum = sonuc; s.srv.tickets.set(id, { ...s.srv.tickets.get(id)!, version: s.srv.tickets.get(id)!.version + 1 }); return J({ ticket: coz() }); }
    const r = await asil(u, i);
    if (url.endsWith('/commands') && String(i?.body).includes('"PAY"') && r.status === 200) return J({ ...(await r.json()), ticket: coz() });
    return r;
  }) as typeof fetch;
  await kismi(['2', '0']);
  fireEvent.click(within(await nakitPenceresi(s.ikinci!, 'Kredi kartı')).getByRole('button', { name: 'Terminale gönder' }));
  await waitFor(() => expect(s.srv.tickets.get(id)!.payments).toHaveLength(1), UZUN);
  await bekle(2_000);
  await son('T1-bekliyor', id);
  const b = await s.ikinci!.q.findByRole('button', { name: /Kontrol et|Durumu/ }, UZUN);
  fireEvent.click(b);
  await bekle(8_000);
  await son('T1-' + sonuc, id);
  console.log('SONUC ana 3.kasa', JSON.stringify(await ayir(s, id, UCUNCU, sonuc === 'SUCCESS' ? 4000 : 6000, sonuc === 'SUCCESS' ? 4000 : 6000)).slice(0, 420));
  let h = '';
  try {
    const r = s.ikinci!.q.queryByRole('button', { name: 'Yeniden dene' });
    if (r) fireEvent.click(r);
    else {
      const p = await nakitPenceresi(s.ikinci!, 'Kredi kartı');
      fireEvent.click(within(p).getByRole('button', { name: 'Terminale gönder' }));
    }
  } catch (x) { h = String(x).slice(0, 160); }
  await bekle(5_000);
  await son('T1-ikinci pay ' + h, id);
});

it('T3 403: çekilmiş kart, çıkış yolu', async () => {
  const id = await ac();
  const asil = s.srv.fetchImpl;
  let red = 1;
  const abandon: Json[] = [];
  s.srv.fetchImpl = (async (u: RequestInfo | URL, i?: RequestInit) => {
    const url = String(u);
    if (url.includes('/abandon')) {
      abandon.push(JSON.parse(String(i?.body)));
      const op = /ops\/([^/]+)\/abandon/.exec(url)![1];
      return J({ clientOpId: op, applied: false, abandoned: { at: new Date().toISOString() }, ticketId: id, cashDiff: null, print: null });
    }
    if (url.endsWith('/commands') && String(i?.body).includes('"PAY"') && red-- > 0) return J({ statusCode: 403, code: 'FORBIDDEN', message: 'Bu yöntem kapalı.' }, 403);
    return asil(u, i);
  }) as typeof fetch;
  fireEvent.click(within(await nakitPenceresi(s.ikinci!, 'Kredi kartı')).getByRole('button', { name: 'Cihazda onaylandı, kaydet' }));
  await bekle(3_000);
  await son('T3-red', id);
  fireEvent.click(s.ikinci!.q.getByRole('button', { name: 'Cihazda onaylandı, kaydet' }));
  await bekle(3_000);
  await son('T3-ayni pencerede tekrar', id);
  fireEvent.click(s.ikinci!.q.getByRole('button', { name: 'Kapat, ödemeyi kontrol et' }));
  await bekle(1_000);
  await son('T3-kapat', id);
  const k = await s.ikinci!.q.findByRole('button', { name: 'Kredi kartı ile öde' });
  fireEvent.click(k);
  await bekle(4_000);
  await son('T3-yeni kart', id);
  const p = await nakitPenceresi(s.ikinci!).catch(() => null);
  if (p) { onayla(p); await bekle(4_000); }
  await son('T3-nakit', id);
  s.ileri(60 * 60_000);
  await bekle(3_000);
  console.log('SONUC T3 1 saat sonra 3.kasa', JSON.stringify(await ayir(s, id, UCUNCU, 6000, 6000)).slice(0, 330));
  s.ana.ag.kopuk = false;
  await bekle(8_000);
  await son('T3-net', id);
  for (const b of s.ana.q.queryAllByRole('button', { name: 'Kontrol et' })) fireEvent.click(b);
  await bekle(1_500);
  console.log('SONUC T3 pencere', s.ana.q.queryAllByRole('dialog').map((d: HTMLElement) => d.textContent));
  const kap = s.ana.q.queryByRole('button', { name: 'Para alınmadı, işlemi kapat' });
  if (kap) { fireEvent.click(kap); await bekle(4_000); }
  console.log('SONUC T3 abandon', JSON.stringify(abandon));
  await son('T3-kapatildi', id);
});

it('T4 ayırma penceresi açıkken ikinci kasa kapanır', async () => {
  const id = await ac();
  await nakitPenceresi(s.ikinci!, 'Kredi kartı');
  await son('T4-pencere', id);
  s.ikinci!.kapat();
  s.ikinci = s.yenidenAc(s.ikinci!);
  await s.ikinci.q.findByRole('button', { name: /^Tost, ₺/ }, UZUN);
  await bekle(8_000);
  await son('T4-acildi', id);
  if (!s.ikinci.q.queryByLabelText('Toplam')?.textContent?.includes('60,00')) await bekleyeniAc(s.ikinci, '₺60,00').catch(x => console.log('SONUC bek', String(x).slice(0, 100)));
  const b = await s.ikinci.q.findByRole('button', { name: 'Kredi kartı ile öde' }, UZUN);
  fireEvent.click(b);
  await bekle(5_000);
  await son('T4-kart', id);
  s.ileri(30 * 60_000);
  await bekle(3_000);
  console.log('SONUC T4 30 dk 3.kasa', JSON.stringify(await ayir(s, id, UCUNCU, 6000, 6000)).slice(0, 330));
});
