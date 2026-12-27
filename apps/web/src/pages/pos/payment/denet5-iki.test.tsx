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

it('S1 çekildi bildirimi ana kasaya ulaşmıyor, sonra ulaşıyor', async () => {
  const id = await kur(); const k = s.ikinci!; await anaKasayiKes(s); await bekle(4000);
  s.kabuk.istekKayip = c => c.cloudPhase === 'charged';
  await nakitPenceresi(k, 'Kredi kartı'); await tikla(k, /Cihazda onaylandı/, 11_000);
  await yaz('S1 bildirim kayıp', id, [s.ana, k]); console.log('S45 S1 PAY sayısı', pay.length);
  console.log('S45 S1 ikinci basış', await tikla(k, /Cihazda onaylandı/, 9000)); await yaz('S1 ikinci basış sonrası', id, [k]);
  s.kabuk.istekKayip = () => false; await bekle(12_000); await yaz('S1 bildirim ulaştı', id, [s.ana, k]);
  await tikla(k, /^(Vazgeç|Kapat)/); await sureDoldur(); await tikla(k, 'Kontrol et'); await yaz('S1 pencere', id, [k]);
  await tikla(k, /Karttan çekildi, kaydet/, 6000); await yaz('S1 kayıt', id, [s.ana, k]); console.log('S45 S1 PAY', pay.length, new Set(pay.map(p => JSON.parse(p).clientOpId)).size);
  s.ana.ag.kopuk = false; await bekle(38_000); await yaz('S1 ana çevrimiçi', id, [s.ana]);
  // Yeni hesapta kart yolu açık mı
  const id2 = crypto.randomUUID();
  await s.srv.fetchImpl('/api/pos/tickets', { method: 'POST', body: JSON.stringify({ id: id2, clientOpId: crypto.randomUUID() }) });
  s.srv.otherDevice(id2, { type: 'ADD_ITEM', menuItemId: ITEM_TOST, quantity: 1 });
  await tikla(s.ana, /Kapat|Yeni satış|Tamam/); await tikla(k, /Yeni satış|Tamam|Kapat/); await yaz('S1 yeni öncesi', id2, [k]);
});

it('S2 cihaz iadesi iki kasa çevrimiçiyken bildirilir; ana kasadaki CHARGED kilidi kalkar mı', async () => {
  const id = await kur(); const k = s.ikinci!; await anaKasayiKes(s); await bekle(4000);
  await nakitPenceresi(k, 'Kredi kartı'); kop = true; await tikla(k, /Cihazda onaylandı/, 9000);
  await yaz('S2 PAY kayıp', id, [s.ana, k]);
  s.ana.ag.kopuk = false; await bekle(5000); kop = false;
  // Yönetici indirim yaptı: kalan çekilenden az.
  const t = s.srv.tickets.get(id)!; s.srv.tickets.set(id, { ...t, total: 4000, remaining: 4000, version: t.version + 1 } as never);
  await tikla(k, /^(Vazgeç|Kapat)/); await sureDoldur(); await tikla(k, 'Kontrol et'); await yaz('S2 ikinci pencere', id, [k]);
  await tikla(k, /Cihazdaki iptal veya iadeyi bildir/); await tikla(k, /Cihaz fişini kontrol ettim/, 5000); await bekle(3000);
  await yaz('S2 iade bildirildi', id, [s.ana, k]); console.log('S45 S2 kapalı', kapali.size);
  s.ileri(600_000); await bekle(70_000); await yaz('S2 on dakika sonra', id, [s.ana, k]);
  await tikla(s.ana, 'Kontrol et'); await yaz('S2 ana pencere', id, [s.ana]); await tikla(s.ana, 'Sonra');
  console.log('S45 S2 ana nakit düğmesi', await tikla(s.ana, 'Nakit ile öde')); await tikla(s.ana, /^Ödemeyi al/, 5000); await yaz('S2 ana nakit denemesi', id, [s.ana]);
});

it('S3 ikinci kasa bir daha açılmıyor; ana kasanın çıkışı var mı', async () => {
  const id = await kur(); const k = s.ikinci!; await anaKasayiKes(s); await bekle(4000);
  await nakitPenceresi(k, 'Kredi kartı'); kop = true; await tikla(k, /Cihazda onaylandı/, 9000);
  k.kapat(); s.ana.ag.kopuk = false; await bekle(5000); kop = false; await sureDoldur();
  await tikla(s.ana, 'Kontrol et'); await yaz('S3 ana pencere', id, [s.ana]); await tikla(s.ana, 'Sonra');
  await tikla(s.ana, 'Nakit ile öde'); await tikla(s.ana, /^Ödemeyi al/, 5000); await yaz('S3 ana nakit', id, [s.ana]);
  s.srv.tickets.set(id, { ...s.srv.tickets.get(id)!, status: 'CANCELLED', version: 99 } as never); await bekle(35_000); await yaz('S3 hesap iptal', id, [s.ana]);
});

it('S4 bildirimden önce ana kasada ürün eklenir', async () => {
  const id = await kur(); const k = s.ikinci!; s.kabuk.istekKayip = c => c.cloudPhase === 'hold';
  await nakitPenceresi(k, 'Kredi kartı'); s.srv.net.down = true; await tikla(k, /Cihazda onaylandı/, 5000);
  await tikla(s.ana, /^Tost, ₺/, 4000); s.kabuk.istekKayip = () => false; await bekle(20_000);
  await yaz('S4 ürün eklendi', id, [s.ana, k]);
  console.log('S45 S4 üçüncü kasa', JSON.stringify(await ayir(s, id, UCUNCU, 12000, 12000)).slice(0, 200));
  console.log('S45 S4 ana nakit', await tikla(s.ana, 'Nakit ile öde')); await tikla(s.ana, /^Ödemeyi al/, 5000); await yaz('S4 ana nakit', id, [s.ana]);
  s.srv.net.down = false; await bekle(8000); await sureDoldur(); await tikla(k, 'Kontrol et'); await yaz('S4 son', id, [s.ana, k]);
});

it('S6 değişmiş hesaba kaydedilen çekimden sonra ana kasa çevrimdışıyken kalan alınabiliyor mu', async () => {
  const id = await kur(); const k = s.ikinci!; await anaKasayiKes(s); await bekle(4000);
  await nakitPenceresi(k, 'Kredi kartı'); kop = true; await tikla(k, /Cihazda onaylandı/, 9000);
  s.srv.otherDevice(id, { type: 'ADD_ITEM', menuItemId: ITEM_TOST, quantity: 1 }); kop = false;
  await tikla(k, /^(Vazgeç|Kapat)/); await sureDoldur(); await tikla(k, 'Kontrol et'); await yaz('S6 pencere', id, [k]);
  await tikla(k, /Karttan çekildi, kaydet/, 4000); await yaz('S6 değişti', id, [k]); await tikla(k, /Tutar olarak kaydet/, 6000); await yaz('S6 kaydedildi', id, [s.ana, k]);
  await tikla(k, 'Kredi kartı ile öde', 4000); await yaz('S6 kalan kart', id, [k]); await tikla(k, /^(Vazgeç|Kapat)/);
  await tikla(k, 'Nakit ile öde', 2000); await tikla(k, /^Ödemeyi al/, 9000); await yaz('S6 kalan nakit', id, [s.ana, k]);
  s.ana.ag.kopuk = false; await bekle(40_000); await yaz('S6 ana çevrimiçi', id, [s.ana, k]);
});

it('S8 bildirim hiç ulaşmadan ana kasa alınmadı der', async () => {
  const id = await kur(); const k = s.ikinci!; await anaKasayiKes(s); await bekle(4000);
  s.kabuk.istekKayip = c => c.cloudPhase === 'charged';
  await nakitPenceresi(k, 'Kredi kartı'); await tikla(k, /Cihazda onaylandı/, 11_000); await tikla(k, /^(Vazgeç|Kapat)/);
  k.ag.kopuk = true; s.ana.ag.kopuk = false; await bekle(5000); await sureDoldur();
  await tikla(s.ana, 'Kontrol et'); await yaz('S8 ana pencere', id, [s.ana]); console.log('S45 S8 bastı', await tikla(s.ana, /Para alınmadı, işlemi kapat/, 4000)); await yaz('S8 ana kapattı', id, [s.ana, k]);
  s.kabuk.istekKayip = () => false; k.ag.kopuk = false; await bekle(40_000); await yaz('S8 ikinci sonra', id, [s.ana, k]);
  await tikla(k, 'Kontrol et'); await yaz('S8 ikinci pencere', id, [k]);
  await tikla(k, /Cihazdaki iptal veya iadeyi bildir/); await tikla(k, /Cihaz fişini kontrol ettim/, 5000); await yaz('S8 iade', id, [s.ana, k]);
});
