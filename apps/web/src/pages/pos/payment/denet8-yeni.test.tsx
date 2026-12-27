import { fireEvent, within } from '@testing-library/react';
import { afterEach, it, vi } from 'vitest';
import { cihazBasinaMenu, menuKutulariniBosalt } from '../cihazMenusu';
import { createPosDb } from '../offline/idb';
import { ITEM_TOST, type Json } from '../offlineTestKit';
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

it('N1 iki kasa çevrimiçi: bildirim, değişmiş hesaba kayıt, sonuç kuyruğu, kalan nakit', async () => {
  const id = await kur(); const k = s.ikinci!; kayip = true;
  await nakitPenceresi(k, 'Kredi kartı'); await tikla(k, /Cihazda onaylandı/, 6000); await yaz('N1 kayıp', id, [s.ana, k]);
  s.srv.otherDevice(id, { type: 'ADD_ITEM', menuItemId: ITEM_TOST, quantity: 1 }); kayip = false; await tikla(k, /^(Vazgeç|Kapat)/); await sureDoldur();
  await tikla(k, 'Kontrol et'); await tikla(k, /Karttan çekildi, kaydet/, 4000); let n = s.kabuk.giden.length; await tikla(k, /Tutar olarak kaydet/, 6000);
  await yaz('N1 kaydedildi', id, [s.ana, k]); await bekle(36_000); await yaz('N1 36sn sonra', id, [s.ana, k]);
  n = s.kabuk.giden.length; await bekle(20_000); console.log('S45 N1 20 sn içinde sonuç isteği', sonucSay(n));
  await tikla(s.ana, 'Nakit ile öde'); await tikla(s.ana, /^Ödemeyi al/, 5000); await yaz('N1 ana kalan nakit', id, [s.ana, k]);
});
it('N1b aynı, hesap değişmeden kısmi yok: tam kayıt', async () => {
  const id = await kur(); const k = s.ikinci!; kayip = true;
  await nakitPenceresi(k, 'Kredi kartı'); await tikla(k, /Cihazda onaylandı/, 6000); kayip = false; await tikla(k, /^(Vazgeç|Kapat)/); await sureDoldur();
  await tikla(k, 'Kontrol et'); await tikla(k, /Karttan çekildi, kaydet/, 6000); await bekle(34_000); await yaz('N1b', id, [s.ana, k]);
});
it('N2 bildirimden sonra ikinci kasa hiç dönmüyor; ana kasa çevrimiçi (acceptsStartedBy var)', async () => {
  const id = await kur(); const k = s.ikinci!; kayip = true; starter = true;
  await nakitPenceresi(k, 'Kredi kartı'); await tikla(k, /Cihazda onaylandı/, 7000); await yaz('N2 bildirildi', id, [s.ana, k]);
  k.kapat(); kayip = false; await sureDoldur(); await tikla(s.ana, 'Kontrol et', 3000); await yaz('N2 ana pencere', id, [s.ana]); await tikla(s.ana, 'Sonra');
  await tikla(s.ana, 'Nakit ile öde'); await tikla(s.ana, /^Ödemeyi al/, 5000); await yaz('N2 ana nakit', id, [s.ana]); await tikla(s.ana, /^Vazgeç/);
  s.ileri(7_200_000); await bekle(34_000); s.ana = s.yenidenAc(s.ana); await bekle(8000); await tikla(s.ana, 'Kontrol et', 3000); await yaz('N2 iki saat sonra, ana yeniden açıldı', id, [s.ana]);
});
it('N3 ödeme isteği yoldayken ana kasa aynı anda nakit alır', async () => {
  const id = await kur(); const k = s.ikinci!; kayip = true; tut = 15_000;
  await nakitPenceresi(k, 'Kredi kartı'); await tikla(k, /Cihazda onaylandı/, 5000); await yaz('N3 istek yolda', id, [s.ana]);
  await tikla(s.ana, 'Nakit ile öde'); await tikla(s.ana, /^Ödemeyi al/, 5000); await yaz('N3 ana nakit', id, [s.ana]);
  for (let i = 0; i < 40 && !(await oku(k)).inceleme.some(r => r.cn); i++) await bekle(1000);
  console.log('S45 N3 bildirim gecikmesi ms', Date.now() - odemeAni); kayip = false; await yaz('N3 bildirim sonrası', id, [s.ana, k]);
  await tikla(k, /^(Vazgeç|Kapat)/); await sureDoldur(); await tikla(k, 'Kontrol et', 3000); await yaz('N3 ikinci pencere', id, [k]);
  await tikla(k, /Cihazdaki iptal veya iadeyi bildir/); await tikla(k, /Cihaz fişini kontrol ettim/, 9000); await yaz('N3 iade', id, [s.ana, k]);
});
it('N4 yanıt kaybolan bildirim yinelenir; iade sonrası geciken bildirim kilit açmaz', async () => {
  const id = await kur(); const k = s.ikinci!; kayip = true; s.kabuk.yanitKayip = c => c.cloudPhase === 'notice';
  await nakitPenceresi(k, 'Kredi kartı'); await tikla(k, /Cihazda onaylandı/, 9000); await yaz('N4 yanıt kayıp', id, [s.ana, k]);
  s.kabuk.yanitKayip = () => false; await bekle(12_000); kayip = false; await yaz('N4 yeniden', id, [s.ana, k]);
  const eski = [...s.kabuk.giden].reverse().find(e => e.cmd?.cloudPhase === 'notice')!;
  const t = s.srv.tickets.get(id)!; s.srv.tickets.set(id, { ...t, total: 4000, remaining: 4000, version: t.version + 1 } as never);
  await tikla(k, /^(Vazgeç|Kapat)/); await sureDoldur(); await tikla(k, 'Kontrol et', 3000); await tikla(k, /Cihazdaki iptal veya iadeyi bildir/); await tikla(k, /Cihaz fişini kontrol ettim/, 9000); await yaz('N4 iade', id, [s.ana, k]);
  const r = await s.kabuk.anaKasayaBirak(IKINCI, { v: 1, app: '2', requestId: crypto.randomUUID(), boot: 'x', entry: { ...eski, origin: { ...eski.origin, sig: 'imza', epoch: 1 } } } as Json).catch(e => ({ hata: String(e) }));
  console.log('S45 N4 geç bildirim', JSON.stringify(r).slice(0, 300)); await yaz('N4 son', id, [s.ana, k]);
});
