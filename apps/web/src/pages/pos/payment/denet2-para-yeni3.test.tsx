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



import { POS_PACKAGE_KEY } from '../../../lib/posTerminal';
import { adisyon, IKINCI, kes, nakitAl, ikinciyiYenidenAc } from '../twoTillTestKit';
const son3 = async (ad: string) => console.log('SONUC', ad, JSON.stringify({ iki: ozet(await odemeler(s.ikinci!)), top: s.ikinci!.q.queryByLabelText('Toplam')?.textContent, u2: uyarilar(s.ikinci!), hepsi: s.ikinci!.q.queryAllByRole('status').map((e: HTMLElement) => e.textContent).slice(0, 6), srv: [...s.srv.tickets.values()].map((t: Json) => [t.number, t.status, t.payments.map((p: Json) => [p.kind, p.amount])]) }));
const anaOldu = async () => {
  s.kabuk.uygulamaKapandi();
  s.ana.kapat();
  localStorage.setItem('ik.hub.relay.link', '');
};
const nakit = async (ad: string) => {
  let h = '';
  try { await nakitAl(s.ikinci!); } catch (x) { h = String(x).slice(0, 160); }
  await bekle(12_000);
  await son3(ad + ' ' + h);
};
const kapatPencere = async () => { for (const d of s.ikinci!.q.queryAllByRole('dialog')) for (const b of within(d).queryAllByRole('button', { name: /^Vazgeç|^Kapat|Yeni satış|Tamam/ })) { fireEvent.click(b); break; } await bekle(800); };
const urun = async () => { fireEvent.click(s.ikinci!.q.getAllByRole('button', { name: /^Tost, ₺/ })[0]); await bekle(3_000); };
void POS_PACKAGE_KEY; void IKINCI;

it('S1 internet yok, ana kasa öldü: önceden açılmış hesap, sonra yeni hesap, sonra yeniden açılış', async () => {
  s = await sahne({ ikinci: true });
  await kes(s);
  await adisyon(s.ikinci!, ['Tost'], '₺60,00');
  await bekle(2_000);
  await anaOldu();
  await bekle(25_000);
  await nakit('S1-ana kasaya gitmiş kendi hesabı');
  await kapatPencere();
  const yeni = s.ikinci!.q.queryAllByRole('button', { name: /Yeni satış|Yeni adisyon|Beklet/ });
  console.log('SONUC S1 düğmeler', s.ikinci!.q.queryAllByRole('button').map((b: HTMLElement) => b.getAttribute('aria-label') ?? b.textContent).slice(0, 60).join(' | '));
  if (yeni[0]) fireEvent.click(yeni[0]);
  await bekle(1_500);
  await urun();
  await nakit('S1-yeni hesap');
});

it('S2 internet yok, ana kasa öldü, ikinci kasa yeniden açıldı: yeni hesap', async () => {
  s = await sahne({ ikinci: true });
  await kes(s);
  await anaOldu();
  await bekle(20_000);
  s.ikinci = await ikinciyiYenidenAc(s);
  await bekle(5_000);
  await urun();
  await nakit('S2-yeni hesap');
});

it('S2b internet yok, ana kasa öldü ama ikinci kasanın kendi kasa uygulaması çalışıyor, yeniden açıldı', async () => {
  s = await sahne({ ikinci: true });
  await kes(s);
  s.ana.kapat();
  // Uygulama yaşıyor (nabız), ana kasa bağlantısı yok.
  const k = s.kabuk as Json;
  clearInterval(k.timer);
  k.timer = setInterval(() => { s.kabuk.nabiz(); localStorage.setItem('ik.hub.relay.link', JSON.stringify({ at: Date.now(), ok: false, hubTerminalId: ANA })); }, 200);
  await bekle(20_000);
  await urun();
  await nakit('S2b-yeniden açılmadan yeni hesap');
  await kapatPencere();
  s.ikinci = await ikinciyiYenidenAc(s);
  await bekle(5_000);
  await urun();
  await nakit('S2b-yeniden açılınca yeni hesap');
});

it('S3 internet var, ana kasa öldü: eski ve yeni hesap', async () => {
  s = await sahne({ ikinci: true });
  await kes(s);
  await adisyon(s.ikinci!, ['Tost'], '₺60,00');
  await bekle(2_000);
  await anaOldu();
  s.srv.net.down = false;
  await bekle(25_000);
  await nakit('S3-ana kasaya gitmiş hesap');
  await kapatPencere();
  await bekle(3_000);
  await son3('S3-son');
});
