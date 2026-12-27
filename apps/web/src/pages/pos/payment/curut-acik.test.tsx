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
const sonHesap = async (k: Kasa, no: string) => { await bas(k, /^Bekleyenler \(/, 2500); await bas(k, new RegExp('#' + no + ' devam et'), 3500); return k.q.queryByLabelText('Toplam')?.textContent; };
const basla = async () => { s = await sahne({ ikinci: true }); const id = await hesap(1); const k = s.ikinci!; await bekleyeniAc(s.ana, '₺60,00'); await bekleyeniAc(k, '₺60,00'); await anaKasayiKes(s); await bekle(4000); return { id, k }; };
const sonra = async (ad: string, k: Kasa) => {
  const id2 = await hesap(2); console.log('CUR', ad, 'açılan', await sonHesap(k, '42')); await bekle(10_000);
  await bas(k, 'Kredi kartı ile öde', 3500); await yaz(ad + ' ikinci hesap kart penceresi', id2, [k]); await bas(k, /Cihazda onaylandı/, 8000); await yaz(ad + ' ikinci hesap kart onayı', id2, [k]); await bas(k, /^(Vazgeç|Kapat)/, 1500);
  await bas(k, 'Nakit ile öde', 3000); await bas(k, /^Ödemeyi al/, 8000); await yaz(ad + ' ikinci hesap nakit', id2, [k]);
};
it.each([false, true])('W1 kart penceresi açıkken garson ürün ekler, yerel ağ kaybı YOK (ana kasa interneti döner: %s)', async doner => {
  const { id, k } = await basla(); await nakitPenceresi(k, 'Kredi kartı'); await bekle(1500);
  s.srv.otherDevice(id, { type: 'ADD_ITEM', menuItemId: ITEM_TOST, quantity: 1 }); await bekle(6000); await yaz('W1 ürün eklendi', id, [k]);
  console.log('CUR W1 çekileni kaydet', await bas(k, /Cihazda çekilen tutarı kaydet/, 2000)); await yaz('W1 yeni pencere', id, [k]);
  console.log('CUR W1 onay', await bas(k, /Cihazda onaylandı/, 9000)); await yaz('W1 onaydan sonra', id, [k]);
  console.log('CUR W1 kapat', await bas(k, /^(Vazgeç|Kapat)/, 2500)); await yaz('W1 kapattı', id, [k]);
  if (doner) s.ana.ag.kopuk = false; await bekle(12_000); await yaz('W1 12 sn sonra', id, [k]); await sonra('W1', k);
});
it('W2 kart penceresi açıkken ana kasanın interneti döner, kasiyer onaylar', async () => {
  const { id, k } = await basla(); await nakitPenceresi(k, 'Kredi kartı'); s.ana.ag.kopuk = false; await bekle(12_000); await yaz('W2 internet döndü', id, [k]);
  console.log('CUR W2 onay', await bas(k, /Cihazda onaylandı/, 9000)); await yaz('W2 onaydan sonra', id, [k]); await bas(k, /^(Vazgeç|Kapat)/, 2500); await yaz('W2 kapattı', id, [k]); await sonra('W2', k);
});
