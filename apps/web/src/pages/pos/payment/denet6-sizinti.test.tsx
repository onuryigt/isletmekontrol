import { fireEvent, within } from '@testing-library/react';
import { afterEach, it, vi } from 'vitest';
import { cihazBasinaMenu, menuKutulariniBosalt } from '../cihazMenusu';
import { createPosDb } from '../offline/idb';
import { ITEM_TOST, type Json } from '../offlineTestKit';
import { anaKasayiKes, ayir, bekle, bekleyeniAc, type Kasa, nakitPenceresi, type Sahne, sahne, uyarilar, UCUNCU } from '../twoTillTestKit';
vi.mock('../../../lib/posTerminal', async (asil) => cihazBasinaMenu(await asil<Record<string, unknown>>()));
vi.setConfig({ testTimeout: 400_000 });
let s: Sahne; afterEach(() => { s?.bitir(); menuKutulariniBosalt(); });
const oku = async (k: Kasa) => { const db = createPosDb(k.depo); try { return { inceleme: (await db.get<Json[]>('meta', 'paymentPrintReview:' + k.id) ?? []).map(r => ({ x: r.external, t: r.amount, rh: r.reservedHub, cn: r.chargeNotified, ab: r.abandonBy, rb: r.returnedBy, o: r.originTerminalId })), sonuc: (await db.get<Json[]>('meta', 'hubCloudResult:' + k.id) ?? []).map(r => r.result) }; } finally { db.close(); } };
const yaz = async (ad: string, id: string, ks: Kasa[]) => { const t = s.srv.tickets.get(id)!; const o: Json = { sunucu: t.payments.map(p => [p.kind, p.amount]), durum: t.status, kalan: t.remaining }; for (const k of ks) o[k.id] = { u: uyarilar(k), d: k.q.queryAllByRole('dialog').map((d: HTMLElement) => [d.textContent?.slice(0, 260), within(d).queryAllByRole('button').map((b: HTMLElement) => b.textContent)]), ...(await oku(k)) }; console.log('S45 ' + ad + ' ' + JSON.stringify(o)); };
const tikla = async (k: Kasa, n: RegExp | string, ms = 1500) => { const b = k.q.queryAllByRole('button', { name: n })[0]; if (b && !b.hasAttribute('disabled')) { fireEvent.click(b); await bekle(ms); return true; } return false; };
const yanit = (b: Json, n = 200) => new Response(JSON.stringify(b), { status: n, headers: { 'Content-Type': 'application/json' } });
let kapali: Map<string, Json>; let kop: boolean; let pay: string[];
async function kur() {
  s = await sahne({ ikinci: true }); const id = crypto.randomUUID(); kop = false; pay = []; kapali = new Map();
  await s.srv.fetchImpl('/api/pos/tickets', { method: 'POST', body: JSON.stringify({ id, clientOpId: crypto.randomUUID() }) });
  s.srv.otherDevice(id, { type: 'ADD_ITEM', menuItemId: ITEM_TOST, quantity: 1 });
  await bekleyeniAc(s.ana, '₺60,00'); await bekleyeniAc(s.ikinci!, '₺60,00');
  const asil = s.srv.fetchImpl;
  s.srv.fetchImpl = async (u, i) => {
    const m = /\/ops\/([^/?]+)(\/abandon)?$/.exec(String(u));
    const odeme = String(i?.body).includes('"PAY"');
    if (kop && (m || odeme)) throw new TypeError('Failed to fetch');
    if (odeme && String(u).endsWith('/commands')) pay.push(String(i!.body));
    if (!s.srv.net.down && m) {
      if (m[2]) kapali.set(m[1], { clientOpId: m[1], applied: false, ticketId: id, cashDiff: null, print: null, payment: null, abandoned: { at: new Date().toISOString(), byName: 'Y' } });
      if (kapali.has(m[1])) return yanit(kapali.get(m[1])!);
    }
    return asil(u, i);
  };
  return id;
}
const sureDoldur = async () => { s.ileri(130_000); await bekle(34_000); };


it('S9 bildirim kaybolunca düğmeye iki kez basan kasiyer yeni hesapta satış yapabiliyor mu', async () => {
  const id = await kur(); const k = s.ikinci!; await anaKasayiKes(s); await bekle(4000);
  s.kabuk.istekKayip = c => c.cloudPhase === 'charged';
  await nakitPenceresi(k, 'Kredi kartı'); await tikla(k, /Cihazda onaylandı/, 11_000); await yaz('S9 ilk', id, [k]);
  console.log('S45 S9 ikinci basış', await tikla(k, /Cihazda onaylandı/, 9000)); await yaz('S9 ikinci', id, [k]);
  s.kabuk.istekKayip = () => false;
  s.ana.ag.kopuk = false; await bekle(8000);
  console.log('S45 düğmeler', k.q.queryAllByRole('button').map((b: HTMLElement) => b.getAttribute('aria-label') ?? b.textContent).join(' | ').slice(0, 1500));
  s.srv.tickets.set(id, { ...s.srv.tickets.get(id)! } as never);
  await tikla(k, /^Yeni satış|^Yeni adisyon|^Beklet/, 2500);
  await tikla(k, /^Tost, ₺/, 4000);
  console.log('S45 S9 açık hesaplar', [...s.srv.tickets.values()].map(t => [t.id === id, t.total, t.status]));
  await tikla(k, 'Nakit ile öde', 2000); await tikla(k, /^Ödemeyi al/, 6000); await yaz('S9 yeni nakit', id, [k]);
  await tikla(k, /^(Vazgeç|Kapat)/, 2000);
  await tikla(k, 'Kredi kartı ile öde', 3000); await tikla(k, /Cihazda onaylandı/, 6000); await yaz('S9 yeni kart', id, [k]);
  console.log('S45 S9 son hesaplar', JSON.stringify([...s.srv.tickets.values()].map(t => [t.id === id, t.total, t.status, t.payments.map(p => [p.kind, p.amount])])));
  void ayir; void UCUNCU; void sureDoldur;
});
it('S4b bildirimden önce ana kasada ürün eklenir, ana kasa nakit alır', async () => {
  const id = await kur(); const k = s.ikinci!; s.kabuk.istekKayip = c => c.cloudPhase === 'hold';
  await nakitPenceresi(k, 'Kredi kartı'); s.srv.net.down = true; await tikla(k, /Cihazda onaylandı/, 5000);
  await tikla(s.ana, /^Tost, ₺/, 4000); s.kabuk.istekKayip = () => false; const n = s.kabuk.giden.length; await bekle(20_000);
  console.log('S45 S4b giden', s.kabuk.giden.slice(n).map(e => e.cmd?.cloudPhase).join());
  await tikla(s.ana, 'Nakit ile öde'); await tikla(s.ana, /^Ödemeyi al/, 6000); await yaz('S4b ana nakit', id, [s.ana]);
  const db = createPosDb(s.ana.depo); console.log('S45 S4b ana kuyruk', JSON.stringify((await db.getAll<Json>('outbox')).filter(e => e.cmd?.type === 'PAY').map(e => e.cmd.amount))); db.close();
  s.srv.net.down = false; await bekle(8000); await sureDoldur(); await tikla(k, /^(Vazgeç|Kapat)/); await tikla(k, 'Kontrol et'); await yaz('S4b son', id, [s.ana, k]);
});
it('S2b CHARGED kilidi sonraki ana kasa kesintisinde kalkıyor mu', async () => {
  const id = await kur(); const k = s.ikinci!; await anaKasayiKes(s); await bekle(4000);
  await nakitPenceresi(k, 'Kredi kartı'); kop = true; await tikla(k, /Cihazda onaylandı/, 9000);
  s.ana.ag.kopuk = false; await bekle(5000); kop = false;
  const t = s.srv.tickets.get(id)!; s.srv.tickets.set(id, { ...t, total: 4000, remaining: 4000, version: t.version + 1 } as never);
  await sureDoldur(); await tikla(k, 'Kontrol et'); await tikla(k, /Cihazdaki iptal veya iadeyi bildir/); await tikla(k, /Cihaz fişini kontrol ettim/, 8000);
  await yaz('S2b çevrimiçi', id, [s.ana, k]); await anaKasayiKes(s); await bekle(12_000); await yaz('S2b kesintide', id, [s.ana, k]);
});
