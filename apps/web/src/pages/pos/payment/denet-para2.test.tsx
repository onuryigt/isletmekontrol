import { fireEvent, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { POS_SESSION_KEY } from '../../../lib/posTerminal';
import { ITEM_TOST } from '../offlineTestKit';
import { adisyon, anaKasayiKes, bekle, bekleyeniAc, ikinciyiYenidenAc, kes, kesinKayit, nakitAl, nakitPenceresi, odemeler, onayla, ozet, type Sahne, sahne, UCUNCU, uyarilar } from '../twoTillTestKit';

vi.setConfig({ testTimeout: 150_000 });
const UZUN = { timeout: 30_000 };
let s: Sahne;
afterEach(() => s?.bitir());
async function hazirla(kes1: boolean): Promise<string> {
  s = await sahne({ ikinci: true });
  const id = crypto.randomUUID();
  await s.srv.fetchImpl('/api/pos/tickets', { method: 'POST', body: JSON.stringify({ id, clientOpId: crypto.randomUUID() }) });
  s.srv.otherDevice(id, { type: 'ADD_ITEM', menuItemId: ITEM_TOST, quantity: 1 });
  await bekleyeniAc(s.ana, '₺60,00');
  await bekleyeniAc(s.ikinci!, '₺60,00');
  if (kes1) { await anaKasayiKes(s); await bekle(4_000); }
  return id;
}
const kart = async () => {
  const p = await nakitPenceresi(s.ikinci!, 'Kredi kartı');
  fireEvent.click(within(p).getAllByRole('button').find(x => /kaydet|Onaylandı|Kart çekildi/.test(x.textContent ?? ''))!);
};
const son = async (ad: string, id: string) => {
  const t = s.srv.tickets.get(id);
  console.log('SONUC', ad, JSON.stringify({ srv: t?.payments.map(p => [p.kind, p.amount]), ana: ozet(await odemeler(s.ana, id)), iki: ozet(await odemeler(s.ikinci!, id)), diff: s.srv.cashDiffs, u1: uyarilar(s.ana), u2: uyarilar(s.ikinci!), top2: s.ikinci!.q.queryByLabelText('Toplam')?.textContent }));
};

it('C: ana kasada kısmi ödeme görüldü, kasa uygulaması kapandı, çevrimiçi ikinci kasa kart alır', async () => {
  const id = await hazirla(true);
  expect(await kesinKayit(s, id, UCUNCU, 2000, 6000)).toMatchObject({ result: 'accepted' });
  await bekle(4_000);
  s.kabuk.uygulamaKapandi();
  localStorage.setItem('ik.hub.relay.link', '');
  await bekle(20_000);
  let e = '';
  try { await kart(); } catch (x) { e = String(x).slice(0, 200); }
  await bekle(12_000);
  await son('C ' + e, id);
});

it('F: çevrimiçi kart isteği asılı, sekme/uygulama kapandı, kesintide yeniden açıldı', async () => {
  const id = await hazirla(false);
  const asil = s.srv.fetchImpl;
  s.srv.fetchImpl = (async (u: RequestInfo | URL, i?: RequestInit) => {
    const r = await asil(u, i);
    if (String(u).endsWith('/commands') && String(i?.body).includes('"PAY"')) return new Promise<Response>(() => {});
    return r;
  }) as typeof fetch;
  await kart();
  await waitFor(() => expect(s.srv.tickets.get(id)!.payments).toHaveLength(1), UZUN);
  console.log('SONUC niyet', JSON.stringify(Object.keys(sessionStorage)));
  const oturum = sessionStorage.getItem(POS_SESSION_KEY)!;
  // Uygulama kapanınca sekme belleği gider; kalıcı depo kalır.
  s.srv.net.down = true;
  s.ikinci!.kapat();
  sessionStorage.clear();
  sessionStorage.setItem(POS_SESSION_KEY, oturum);
  const k = await ikinciyiYenidenAc(s);
  s.ikinci = k;
  await bekle(5_000);
  if (!k.q.queryByLabelText('Toplam')?.textContent?.includes('60,00')) await bekleyeniAc(k, '₺60,00');
  await son('F-acilis', id);
  let e = '';
  try { onayla(await nakitPenceresi(k)); } catch (x) { e = String(x).slice(0, 200); }
  await bekle(10_000);
  await son('F-nakit ' + e, id);
});

it('F2: aynı durum ama yalnız sayfa yenilendi (karşılaştırma)', async () => {
  const id = await hazirla(false);
  const asil = s.srv.fetchImpl;
  s.srv.fetchImpl = (async (u: RequestInfo | URL, i?: RequestInit) => {
    const r = await asil(u, i);
    if (String(u).endsWith('/commands') && String(i?.body).includes('"PAY"')) return new Promise<Response>(() => {});
    return r;
  }) as typeof fetch;
  await kart();
  await waitFor(() => expect(s.srv.tickets.get(id)!.payments).toHaveLength(1), UZUN);
  s.srv.net.down = true;
  const k = await ikinciyiYenidenAc(s);
  s.ikinci = k;
  await bekle(5_000);
  let e = '';
  try {
    if (!k.q.queryByLabelText('Toplam')?.textContent?.includes('60,00')) await bekleyeniAc(k, '₺60,00');
    onayla(await nakitPenceresi(k));
  } catch (x) { e = String(x).slice(0, 200); }
  await bekle(8_000);
  await son('F2 ' + e, id);
});

it('G: sonra eşle kart açık, internet tümden kesik, ikinci kasa kart, ana kasa nakit', async () => {
  s = await sahne({ ikinci: true, kartSonra: true });
  await kes(s);
  const id = await adisyon(s.ikinci!, ['Tost'], '₺60,00');
  let e = '';
  try { await kart(); } catch (x) { e = String(x).slice(0, 200); }
  await bekle(6_000);
  await son('G-kart ' + e, id);
  e = '';
  try { await bekleyeniAc(s.ana, '₺60,00'); await nakitAl(s.ana); } catch (x) { e = String(x).slice(0, 200); }
  await bekle(5_000);
  await son('G-nakit ' + e, id);
});
