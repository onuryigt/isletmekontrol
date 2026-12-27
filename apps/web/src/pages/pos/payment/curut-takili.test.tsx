import { fireEvent, within } from '@testing-library/react';
import { afterEach, it, vi } from 'vitest';
import { cihazBasinaMenu, menuKutulariniBosalt } from '../cihazMenusu';
import { createPosDb } from '../offline/idb';
import { ITEM_TOST, type Json } from '../offlineTestKit';
import { anaKasayiKes, bekle, bekleyeniAc, type Kasa, nakitPenceresi, type Sahne, sahne, uyarilar } from '../twoTillTestKit';
vi.mock('../../../lib/posTerminal', async (asil) => cihazBasinaMenu(await asil<Record<string, unknown>>()));
vi.setConfig({ testTimeout: 400_000 });
let s: Sahne; afterEach(() => { s?.bitir(); menuKutulariniBosalt(); });
void anaKasayiKes; void nakitPenceresi; void bekleyeniAc;
const kayit = async (k: Kasa) => { const db = createPosDb(k.depo); try { return { inceleme: (await db.get<Json[]>('meta', 'paymentPrintReview:' + k.id) ?? []).map(r => [r.ticket, r.external ?? null, r.amount, r.originTerminalId ?? null]), sonuc: (await db.get<Json[]>('meta', 'hubCloudResult:' + k.id) ?? []).length }; } finally { db.close(); } };
const yaz = async (ad: string, id: string, ks: Kasa[]) => { const t = s.srv.tickets.get(id)!; const o: Json = { sunucu: t.payments.map(p => [p.kind, p.amount]), durum: t.status, kalan: t.remaining }; for (const k of ks) o[k.id] = { uyari: uyarilar(k).map(x => x.slice(0, 130)), metin: k.q.queryAllByRole('dialog').map((d: HTMLElement) => d.textContent?.slice(0, 60)), pencere: k.q.queryAllByRole('dialog').map((d: HTMLElement) => within(d).queryAllByRole('button').map((b: HTMLElement) => b.textContent).filter((x): x is string => !!x && x.length > 3)), ...(await kayit(k)) }; console.log('CUR', ad, JSON.stringify(o)); };
const bas = async (k: Kasa, n: RegExp | string, ms = 1500) => { const b = k.q.queryAllByRole('button', { name: n }).find((x: HTMLElement) => !x.hasAttribute('disabled')); if (!b) return false; fireEvent.click(b); await bekle(ms); for (let i = 0; i < 25 && k.q.queryAllByRole('dialog').some((d: HTMLElement) => /Kaydediliyor/.test(d.textContent ?? '')); i++) await bekle(1000); return true; };
const yanit = (b: unknown, n = 200) => new Response(JSON.stringify(b), { status: n, headers: { 'Content-Type': 'application/json' } });
const hesap = async (adet: number) => { const id = crypto.randomUUID(); await s.srv.fetchImpl('/api/pos/tickets', { method: 'POST', body: JSON.stringify({ id, clientOpId: crypto.randomUUID() }) }); s.srv.otherDevice(id, { type: 'ADD_ITEM', menuItemId: ITEM_TOST, quantity: adet }); return id; };
const sonHesap = async (k: Kasa, no: string) => { await bas(k, /^Bekleyenler \(/, 2500); await bas(k, new RegExp('#' + no + ' devam et'), 14_000); return k.q.queryByLabelText('Toplam')?.textContent; };
async function takil(faz: string, yanitMi = false) {
  s = await sahne({ ikinci: true }); const id = await hesap(1); const k = s.ikinci!;
  await bekleyeniAc(s.ana, '₺60,00'); await bekleyeniAc(k, '₺60,00'); await anaKasayiKes(s); await bekle(4000);
  let n = 0; const f = (c: Json) => c.cloudPhase === faz && ++n > 0;
  if (yanitMi) s.kabuk.yanitKayip = f; else s.kabuk.istekKayip = f;
  await nakitPenceresi(k, 'Kredi kartı'); await bas(k, /Cihazda onaylandı/, 11_000); await yaz(faz + ' ilk basış, düşen istek ' + n, id, [k]);
  s.kabuk.istekKayip = () => false; s.kabuk.yanitKayip = () => false;
  return { id, k };
}
it.each([['charged', false], ['check', true]] as const)('T1 %s bir kez kayıp (yalnız yanıt %s), ikinci basış, sonra ikinci hesapta kart; çıkışlar', async (faz, y) => {
  const { id, k } = await takil(faz, y); await bas(k, /Cihazda onaylandı/, 9000); await yaz('T1 ikinci basış', id, [k]);
  s.ana.ag.kopuk = false; await bekle(12_000);
  const id2 = await hesap(2); console.log('CUR T1 açılan', await sonHesap(k, '42'));
  console.log('CUR T1 kart düğmesi', await bas(k, 'Kredi kartı ile öde', 3500), 'onay', await bas(k, /Cihazda onaylandı/, 7000)); await yaz('T1 ikinci hesap kart onayı', id2, [k]);
  await bas(k, /^(Vazgeç|Kapat)/, 1500); await yaz('T1 kart penceresi kapandı', id2, [k]);
  console.log('CUR T1 kilitle', await bas(k, 'Ekranı kilitle', 2500)); console.log('CUR T1 kişi', await bas(k, /Ayşe Yılmaz/, 1500));
  for (const c of '1234') await bas(k, c, 200); console.log('CUR T1 giriş', await bas(k, /^(Giriş|Gir|Onayla|Aç|Devam)/, 1000)); await bekle(8000);
  console.log('CUR T1 yeniden giriş sonrası', k.q.queryAllByRole('button').slice(0, 25).map((b: HTMLElement) => b.getAttribute('aria-label') ?? b.textContent).join('|'));
  console.log('CUR T1 açılan', await sonHesap(k, '42')); await bas(k, 'Nakit ile öde', 3000); await bas(k, /^Ödemeyi al/, 7000); await yaz('T1 kilitle ve PIN sonrası nakit', id2, [k]);
});
it('T2 karşılaştırma: ilk hatadan sonra kasiyer pencereyi kapatırsa', async () => {
  const { k } = await takil('check'); console.log('CUR T2 kapat', await bas(k, /^(Vazgeç|Kapat)/, 2000)); s.ana.ag.kopuk = false; await bekle(12_000);
  const id2 = await hesap(2); console.log('CUR T2 açılan', await sonHesap(k, '42')); await bas(k, 'Nakit ile öde', 3000); await bas(k, /^Ödemeyi al/, 7000); await yaz('T2 ikinci hesap nakit', id2, [k]);
});
