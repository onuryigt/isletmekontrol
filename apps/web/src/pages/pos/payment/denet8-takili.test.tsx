import { fireEvent, within } from '@testing-library/react';
import { afterEach, it, vi } from 'vitest';
import { cihazBasinaMenu, menuKutulariniBosalt } from '../cihazMenusu';
import { createPosDb } from '../offline/idb';
import { ITEM_TOST, type Json } from '../offlineTestKit';
import { anaKasayiKes, bekle, bekleyeniAc, type Kasa, nakitPenceresi, type Sahne, sahne, uyarilar } from '../twoTillTestKit';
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

const ac120 = async (k: Kasa) => { await tikla(k, /^Bekleyenler \(/, 3000); const l = k.q.queryAllByRole('button', { name: /devam et$/ }); console.log('S45 K1 liste', JSON.stringify(l.map((b: HTMLElement) => b.getAttribute('aria-label') ?? b.textContent))); const h = l.find((b: HTMLElement) => /120/.test((b.getAttribute('aria-label') ?? '') + b.textContent + b.closest('li,tr,[class*=Card],[class*=Paper]')?.textContent)) ?? l[l.length - 1]; if (h) { fireEvent.click(h); await bekle(4000); } console.log('S45 K1 toplam', k.q.queryByLabelText('Toplam')?.textContent); };
const yeniHesap = async (ad: string) => { const id = crypto.randomUUID(); await s.srv.fetchImpl('/api/pos/tickets', { method: 'POST', body: JSON.stringify({ id, clientOpId: crypto.randomUUID() }) }); s.srv.otherDevice(id, { type: 'ADD_ITEM', menuItemId: ITEM_TOST, quantity: 2 }); void ad; return id; };
it.each(['charged', 'check'])('K1 ikinci kasa: onay bildirimi (%s) bir kez kaybolur, kasiyer aynı düğmeye yeniden basar; BAŞKA hesapta satış', async faz => {
  const id = await kur(); const k = s.ikinci!; await anaKasayiKes(s); await bekle(4000);
  s.kabuk.istekKayip = c => c.cloudPhase === faz;
  await nakitPenceresi(k, 'Kredi kartı'); await tikla(k, /Cihazda onaylandı/, 11_000); await yaz('K1 ' + faz + ' ilk basış', id, [k]);
  s.kabuk.istekKayip = () => false; console.log('S45 K1 ikinci basış', await tikla(k, /Cihazda onaylandı/, 9000)); await yaz('K1 ' + faz + ' ikinci basış', id, [k]);
  s.ana.ag.kopuk = false; await bekle(12_000);
  const id2 = await yeniHesap('b'); await ac120(k);
  for (const y of ['Nakit', 'Kredi kartı']) {
    console.log('S45 K1 düğme', y, await tikla(k, y + ' ile öde', 3000)); await tikla(k, y === 'Nakit' ? /^Ödemeyi al/ : /Cihazda onaylandı/, 7000);
    await yaz('K1 ' + faz + ' başka hesap ' + y, id2, [k]); await tikla(k, /^(Vazgeç|Kapat)/, 1500);
  }
  await bekle(60_000); await tikla(k, 'Nakit ile öde', 3000); await tikla(k, /^Ödemeyi al/, 7000); await yaz('K1 ' + faz + ' bir dakika sonra', id2, [k]);
  k.kapat(); const y = s.yenidenAc(k); await bekle(5000); await ac120(y); await tikla(y, 'Nakit ile öde', 3000); await tikla(y, /^Ödemeyi al/, 7000); await yaz('K1 ' + faz + ' yeniden açınca', id2, [y]);
});
