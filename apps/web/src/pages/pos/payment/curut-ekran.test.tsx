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
it.each([[true, 'yeni'], [false, 'eski']] as const)('U1 nakit: PAY 502 alır, sorgu yanıt verir (%s, %s sunucu)', async (yeni, ad) => {
  s = await sahne({}); const id = await hesap(1); const k = s.ana; await bekleyeniAc(k, '₺60,00');
  const asil = s.srv.fetchImpl; let bozuk = true; let pay = 0; const kapali = new Set<string>();
  s.srv.fetchImpl = async (u, i) => {
    if (bozuk && String(i?.body).includes('"PAY"')) { pay++; return yanit({ statusCode: 502, message: 'Bad Gateway' }, 502); }
    const m = /\/ops\/([^/?]+)(\/abandon)?$/.exec(String(u));
    if (m?.[2]) { if (!yeni) return yanit({ statusCode: 404, message: 'Cannot POST /api/pos/ops/' + m[1] + '/abandon', error: 'Not Found' }, 404); kapali.add(m[1]); }
    if (m && kapali.has(m[1])) return yanit({ clientOpId: m[1], applied: false, ticketId: id, payment: null, abandoned: { at: new Date().toISOString(), byName: 'A' }, cashDiff: null, print: null });
    return asil(u, i);
  };
  await nakitPenceresi(k, 'Nakit'); await bas(k, /^Ödemeyi al/, 9000); await yaz('U1 ' + ad + ' alındı, PAY denemesi ' + pay, id, [k]); bozuk = false;
  s.ileri(190_000); await bekle(34_000); await bas(k, 'Kontrol et', 1500); await yaz('U1 ' + ad + ' pencere', id, [k]);
  console.log('CUR U1 alınmadı', await bas(k, /Para alınmadı/, 4000)); await yaz('U1 ' + ad + ' kapatma', id, [k]); await bas(k, 'Sonra', 1000);
  await bas(k, 'Nakit ile öde', 3000); await bas(k, /^Ödemeyi al/, 6000); await yaz('U1 ' + ad + ' yeniden nakit', id, [k]);
  s.ileri(3 * 3600_000); await bekle(3000); k.kapat(); const y = s.yenidenAc(k); await bekle(8000); await yaz('U1 ' + ad + ' 3 saat sonra yeniden açıldı', id, [y]);
});
it('U2 ana kasa çevrimiçi, ikinci kasa çekim bildirdi ve bozuldu; hesap üçüncü cihazda ödendi', async () => {
  s = await sahne({ ikinci: true }); const id = await hesap(1); const k = s.ikinci!; await bekleyeniAc(s.ana, '₺60,00'); await bekleyeniAc(k, '₺60,00');
  const asil = s.srv.fetchImpl; let kopuk = true;
  s.srv.fetchImpl = async (u, i) => { if (kopuk && String(i?.body).includes('externalCardConfirmed')) throw new TypeError('Failed to fetch'); const r = await asil(u, i); if (/\/ops\/[^/]+$/.test(String(u))) { const j = await r.clone().json(); if (j.applied === false) return yanit({ ...j, acceptsStartedBy: true }); } return r; };
  await nakitPenceresi(k, 'Kredi kartı'); await bas(k, /Cihazda onaylandı/, 9000); await yaz('U2 bildirim', id, [s.ana, k]); k.kapat(); kopuk = false;
  s.ileri(190_000); await bekle(34_000); await bas(s.ana, 'Kontrol et', 2000); await yaz('U2 ana pencere', id, [s.ana]); await bas(s.ana, 'Sonra', 800);
  await bas(s.ana, 'Nakit ile öde', 2500); await bas(s.ana, /^Ödemeyi al/, 5000); await yaz('U2 ana nakit denemesi', id, [s.ana]); await bas(s.ana, /^Vazgeç/, 800);
  const id2 = await hesap(2); console.log('CUR U2 başka hesap', await sonHesap(s.ana, '42')); await bas(s.ana, 'Nakit ile öde', 2500); await bas(s.ana, /^Ödemeyi al/, 5000); await yaz('U2 başka hesap nakit', id2, [s.ana]);
  const t = s.srv.tickets.get(id)!; s.srv.tickets.set(id, { ...t, status: 'PAID', paidTotal: 6000, remaining: 0, version: t.version + 1, payments: [{ id: 'baska', kind: 'CASH', name: 'Nakit', amount: 6000, status: 'SUCCESS' }] } as never);
  s.ileri(7200_000); await bekle(34_000); await bas(s.ana, 'Kontrol et', 2000); await yaz('U2 hesap başka cihazda ödendi, 2 saat sonra', id, [s.ana]);
  const y = s.yenidenAc(k); await bekle(9000); await yaz('U2 ikinci kasa geri döndü', id, [y]);
});
it('U3 yöntem düzeltildi, sonra ilk yönteme geri alındı (ekran)', async () => {
  s = await sahne({}); const id = await hesap(1); const k = s.ana; await bekleyeniAc(k, '₺60,00');
  const asil = s.srv.fetchImpl; let kopuk = true;
  s.srv.fetchImpl = async (u, i) => { const p = String(i?.body).includes('"PAY"'); if (kopuk && (p || /\/ops\//.test(String(u)))) { if (p) await asil(u, i); throw new TypeError('Failed to fetch'); } return asil(u, i); };
  await nakitPenceresi(k, 'Kredi kartı'); await bas(k, /Cihazda onaylandı/, 9000); await yaz('U3 yanıt kayıp', id, [k]);
  const ilk = s.srv.tickets.get(id)!; const degis = (m: string, kind: string) => { const t = s.srv.tickets.get(id)!; s.srv.tickets.set(id, { ...t, version: t.version + 1, payments: t.payments.map(p => ({ ...p, paymentMethodId: m, kind })) } as never); };
  degis('0b000000-0000-4000-8000-000000000001', 'CASH'); kopuk = false; s.ileri(190_000); await bekle(34_000); await bas(k, 'Kontrol et', 1500); await yaz('U3 yöntem nakit yapıldı', id, [k]);
  degis(ilk.payments[0].paymentMethodId!, 'CARD'); await bekle(34_000); await yaz('U3 yöntem geri alındı', id, [k]);
});
