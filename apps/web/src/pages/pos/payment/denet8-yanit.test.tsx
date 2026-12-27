import { fireEvent, within } from '@testing-library/react';
import { afterEach, it, vi } from 'vitest';
import { cihazBasinaMenu, menuKutulariniBosalt } from '../cihazMenusu';
import { createPosDb } from '../offline/idb';
import { ITEM_TOST, pkg, type Json } from '../offlineTestKit';
import { bekle, bekleyeniAc, type Kasa, nakitPenceresi, type Sahne, sahne, uyarilar, IKINCI } from '../twoTillTestKit';
vi.mock('../../../lib/posTerminal', async (asil) => cihazBasinaMenu(await asil<Record<string, unknown>>()));
vi.setConfig({ testTimeout: 400_000 });
let s: Sahne; afterEach(() => { s?.bitir(); menuKutulariniBosalt(); });
const oku = async (k: Kasa) => { const db = createPosDb(k.depo); try { return { inceleme: (await db.get<Json[]>('meta', 'paymentPrintReview:' + k.id) ?? []).map(r => ({ x: r.external, t: r.amount, rh: r.reservedHub, nh: r.notifyingHub, cn: r.chargeNotified, rb: r.returnedBy, o: r.originTerminalId, op: r.opId.slice(0, 4) })), sonuc: (await db.get<Json[]>('meta', 'hubCloudResult:' + k.id) ?? []).map(r => r.result.status) }; } finally { db.close(); } };
const yaz = async (ad: string, id: string, ks: Kasa[]) => { const t = s.srv.tickets.get(id)!; const o: Json = { sunucu: t.payments.map(p => [p.kind, p.amount]), durum: t.status, kalan: t.remaining }; for (const k of ks) o[k.id] = { u: uyarilar(k).map(x => x.slice(0, 110)), d: k.q.queryAllByRole('dialog').map((d: HTMLElement) => [d.textContent?.slice(0, 160), within(d).queryAllByRole('button').map((b: HTMLElement) => b.textContent).filter(b => (b?.length ?? 0) > 4)]), ...(await oku(k)) }; console.log('S45 ' + ad + ' ' + JSON.stringify(o)); };
const tikla = async (k: Kasa, n: RegExp | string, ms = 1500) => { const b = k.q.queryAllByRole('button', { name: n })[0]; if (b && !b.hasAttribute('disabled')) { fireEvent.click(b); await bekle(ms); return true; } return false; };
const yanit = (b: Json, n = 200) => new Response(JSON.stringify(b), { status: n, headers: { 'Content-Type': 'application/json' } });
let kapali: Map<string, Json>; let kayip: boolean; let tut: number; let starter: boolean; let odemeAni = 0;
async function kur() {
  s = await sahne({ ikinci: true }); const id = crypto.randomUUID(); kayip = false; tut = 0; starter = false; kapali = new Map();
  await s.srv.fetchImpl('/api/pos/tickets', { method: 'POST', body: JSON.stringify({ id, clientOpId: crypto.randomUUID() }) });
  s.srv.otherDevice(id, { type: 'ADD_ITEM', menuItemId: ITEM_TOST, quantity: 1 });
  await bekleyeniAc(s.ana, '₺60,00'); await bekleyeniAc(s.ikinci!, '₺60,00');
  const asil = s.srv.fetchImpl;
  s.srv.fetchImpl = async (u, i) => {
    const m = /\/ops\/([^/?]+)(\/abandon)?$/.exec(String(u)); const b = String(i?.body);
    if (kayip && b.includes('"PAY"') && b.includes('externalCardConfirmed')) { odemeAni = Date.now(); if (tut) await new Promise(r => setTimeout(r, tut)); throw new TypeError('Failed to fetch'); }
    if (m) {
      if (m[2]) kapali.set(m[1], { clientOpId: m[1], applied: false, ticketId: id, cashDiff: null, print: null, payment: null, abandoned: { at: new Date().toISOString(), byName: 'Y' } });
      if (kapali.has(m[1])) return yanit(kapali.get(m[1])!);
      if (starter) { const r = await asil(u, i); const j = await r.clone().json(); return j.applied === false ? yanit({ ...j, acceptsStartedBy: true }) : r; }
    }
    return asil(u, i);
  };
  return id;
}
const sureDoldur = async () => { s.ileri(130_000); await bekle(34_000); };
const sonucSay = (n: number) => s.kabuk.giden.slice(n).filter(e => e.cmd?.cloudPhase === 'result').length;


it('N6 bildirilen çekim; hesap üçüncü cihazda ödenir, ikinci kasa cihaz iadesini bildirir; ana kasadaki kayıt kalkar mı', async () => {
  const id = await kur(); const k = s.ikinci!; const asilBirak = s.kabuk.anaKasayaBirak.bind(s.kabuk);
  s.kabuk.anaKasayaBirak = async (d, b) => { const r = await asilBirak(d, b); if (b.entry?.cmd?.cloudPhase) console.log('S45 N6 yanıt', b.entry.cmd.cloudPhase, r.status, r.body?.result ?? r.body?.error, r.body?.code, r.body?.message); return r; };
  kayip = true; await nakitPenceresi(k, 'Kredi kartı'); await tikla(k, /Cihazda onaylandı/, 7000); kayip = false; await yaz('N6 bildirildi', id, [s.ana, k]);
  s.srv.otherDevice(id, { type: 'PAY', paymentMethodId: pkg.paymentMethods[0].id, mode: 'FULL', amount: 6000 }); await bekle(6000); await yaz('N6 başka cihaz ödedi', id, [s.ana, k]);
  await tikla(k, /^(Vazgeç|Kapat)/); await sureDoldur(); await tikla(k, 'Kontrol et', 3000); await tikla(k, /Cihazdaki iptal veya iadeyi bildir/); await tikla(k, /Cihaz fişini kontrol ettim/, 9000); await yaz('N6 iade', id, [s.ana, k]);
  s.ileri(600_000); await bekle(45_000); await tikla(s.ana, 'Kontrol et', 3000); await yaz('N6 on dakika sonra', id, [s.ana, k]);
  s.ana = s.yenidenAc((s.ana.kapat(), s.ana)); await bekle(35_000); await yaz('N6 ana yeniden açıldı', id, [s.ana, k]);
});
it('N3b istek yoldayken nakit; yanıt ayrıntısı', async () => {
  const id = await kur(); const k = s.ikinci!; const asilBirak = s.kabuk.anaKasayaBirak.bind(s.kabuk);
  s.kabuk.anaKasayaBirak = async (d, b) => { const t0 = Date.now(); try { const r = await asilBirak(d, b); if (b.entry?.cmd?.cloudPhase) console.log('S45 N3b yanıt', b.entry.cmd.cloudPhase, Date.now() - t0, r.status, r.body?.result ?? r.body?.error, r.body?.message); return r; } catch (e) { console.log('S45 N3b yanıt yok', b.entry?.cmd?.cloudPhase); throw e; } };
  kayip = true; tut = 15_000;
  await nakitPenceresi(k, 'Kredi kartı'); await tikla(k, /Cihazda onaylandı/, 5000);
  await tikla(s.ana, 'Nakit ile öde'); await tikla(s.ana, /^Ödemeyi al/, 5000); await bekle(20_000); await yaz('N3b önce', id, [s.ana, k]);
  console.log('S45 N3b yeni satış', await tikla(s.ana, /Yeni satış/, 15_000)); await yaz('N3b sonra', id, [s.ana, k]);
  const eski = [...s.kabuk.giden].reverse().find(e => e.cmd?.cloudPhase === 'notice'); console.log('S45 N3b giden', s.kabuk.giden.map(e => e.cmd?.cloudPhase).join(), !!eski);
});
