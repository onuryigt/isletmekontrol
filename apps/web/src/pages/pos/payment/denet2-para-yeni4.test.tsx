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
  localStorage.setItem('ik.pos.relay.link', '');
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


const dok = async (ad: string) => { const db = createPosDb(s.ikinci!.depo); try { console.log('SONUC kuyruk', ad, JSON.stringify((await db.getAll<Json>('outbox')).map(e => [e.kind, e.cmd?.type, e.relay?.relayState, e.relay?.maybeRelayed, e.noRelay, e.maybeSent, e.terminalId]))); } finally { db.close(); } };
/** Ana kasa bilgisayarı öldü; ikinci kasanın kendi uygulaması çalışıyor. */
const anaPcOldu = () => {
  s.ana.kapat();
  const k = s.kabuk as Json;
  clearInterval(k.timer);
  const KEY = 'ik.pos.relay.q', RES = 'ik.pos.relay.r';
  k.timer = setInterval(() => {
    const now = Date.now();
    localStorage.setItem('ik.pos.till', localStorage.getItem('ik.pos.till') ?? '');
    s.kabuk.nabiz();
    const shell = JSON.parse(localStorage.getItem('ik.pos.hub.shell') ?? 'null');
    void shell;
    localStorage.setItem('ik.pos.relay.link', JSON.stringify({ at: now, ok: false, hubTerminalId: ANA }));
    const q = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    if (q.length) { localStorage.setItem(KEY, '[]'); const r = JSON.parse(localStorage.getItem(RES) ?? '{}'); for (const { opId } of q) r[opId] = { kind: 'timeout', at: now }; localStorage.setItem(RES, JSON.stringify(r)); }
  }, 200);
};

it('S4 internet yok, ana kasa bilgisayarı öldü: yeni hesap, eski hesap, yeniden açılış', async () => {
  s = await sahne({ ikinci: true });
  await kes(s);
  await adisyon(s.ikinci!, ['Tost'], '₺60,00');
  await bekle(2_000);
  anaPcOldu();
  await bekle(35_000);
  await dok('eski');
  console.log('SONUC durum', s.ikinci!.q.queryAllByRole('button').map((b: HTMLElement) => b.getAttribute('aria-label') ?? '').filter((x: string) => /Bağlantı|kasa/i.test(x)));
  await nakit('S4-ana kasaya gitmiş kendi hesabı');
  await kapatPencere();
  s.ikinci!.kapat();
  s.ikinci = null;
});

it('S5 internet yok, ana kasa bilgisayarı öldü: yeni hesap, sonra yeniden açılış', async () => {
  s = await sahne({ ikinci: true });
  await kes(s);
  anaPcOldu();
  await bekle(35_000);
  await urun();
  await dok('yeni');
  await nakit('S5-yeni hesap');
  await kapatPencere();
  s.ikinci = await ikinciyiYenidenAc(s);
  await bekle(8_000);
  await urun();
  await dok('yeniden açılınca');
  await nakit('S5-yeniden açılınca yeni hesap');
});

it('S6 internet var, ana kasa bilgisayarı öldü', async () => {
  s = await sahne({ ikinci: true });
  await kes(s);
  await adisyon(s.ikinci!, ['Tost'], '₺60,00');
  await bekle(2_000);
  anaPcOldu();
  s.srv.net.down = false;
  await bekle(30_000);
  await nakit('S6-ana kasaya gitmiş hesap');
  await kapatPencere();
  await urun();
  await nakit('S6-yeni hesap');
});
