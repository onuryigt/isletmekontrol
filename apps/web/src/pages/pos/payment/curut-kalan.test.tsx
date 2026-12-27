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
const yaz = async (ad: string, id: string, ks: Kasa[]) => { const t = s.srv.tickets.get(id)!; const o: Json = { sunucu: t.payments.map(p => [p.kind, p.amount]), durum: t.status, kalan: t.remaining }; for (const k of ks) o[k.id] = { uyari: uyarilar(k).map(x => x.slice(0, 130)), pencere: k.q.queryAllByRole('dialog').map((d: HTMLElement) => within(d).queryAllByRole('button').map((b: HTMLElement) => b.textContent).filter((x): x is string => !!x && x.length > 3)), ...(await kayit(k)) }; console.log('CUR', ad, JSON.stringify(o)); };
const bas = async (k: Kasa, n: RegExp | string, ms = 1500) => { const b = k.q.queryAllByRole('button', { name: n }).find((x: HTMLElement) => !x.hasAttribute('disabled')); if (!b) return false; fireEvent.click(b); await bekle(ms); return true; };
const yanit = (b: unknown, n = 200) => new Response(JSON.stringify(b), { status: n, headers: { 'Content-Type': 'application/json' } });
const hesap = async (adet: number) => { const id = crypto.randomUUID(); await s.srv.fetchImpl('/api/pos/tickets', { method: 'POST', body: JSON.stringify({ id, clientOpId: crypto.randomUUID() }) }); s.srv.otherDevice(id, { type: 'ADD_ITEM', menuItemId: ITEM_TOST, quantity: adet }); return id; };
const sonHesap = async (k: Kasa, no: string) => { await bas(k, /^Bekleyenler \(/, 2500); await bas(k, new RegExp('#' + no + ' devam et'), 3500); return k.q.queryByLabelText('Toplam')?.textContent; };
it.each([true, false])('Z değişmiş hesaba kayıt, sonra ana kasa (ana kasa kesik: %s)', async kesik => {
  const ad = kesik ? 'kesik' : 'çevrimiçi'; s = await sahne({ ikinci: true }); const id = await hesap(1); const k = s.ikinci!;
  await bekleyeniAc(s.ana, '₺60,00'); await bekleyeniAc(k, '₺60,00'); if (kesik) { await anaKasayiKes(s); await bekle(4000); }
  const asil = s.srv.fetchImpl; let kopuk = !kesik; s.srv.fetchImpl = async (u, i) => { if (kopuk && (String(i?.body).includes('externalCardConfirmed') || (k as never) === null)) throw new TypeError('Failed to fetch'); return asil(u, i); };
  await nakitPenceresi(k, 'Kredi kartı'); await bekle(1000); s.srv.otherDevice(id, { type: 'ADD_ITEM', menuItemId: ITEM_TOST, quantity: 1 }); await bas(k, /Cihazda onaylandı/, 9000); kopuk = false; await yaz('Z ' + ad + ' onay', id, [s.ana, k]);
  s.ileri(190_000); await bekle(34_000); await bas(k, 'Kontrol et', 2500); await yaz('Z pencere', id, [k]);
  for (let i = 0; i < 2; i++) console.log('CUR Z kaydet', await bas(k, /Karttan çekildi, kaydet|kaydet ·/, 4000)); await yaz('Z ' + ad + ' kaydedildi', id, [s.ana, k]);
  await bekle(35_000); await yaz('Z ' + ad + ' 35 sn', id, [s.ana, k]);
  if (kesik) { s.ana.ag.kopuk = false; await bekle(45_000); await yaz('Z ana döndü 45 sn', id, [s.ana, k]); }
  await bas(s.ana, 'Sonra', 500); await bas(s.ana, 'Nakit ile öde', 3000); await bas(s.ana, /^Ödemeyi al/, 9000); await yaz('Z ' + ad + ' ana kalan nakit', id, [s.ana, k]);
});
