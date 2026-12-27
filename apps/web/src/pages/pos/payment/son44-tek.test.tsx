import { fireEvent, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { cihazBasinaMenu, menuKutulariniBosalt } from '../cihazMenusu';
import { ITEM_TOST, pkg, type Json } from '../offlineTestKit';
import { bekle, bekleyeniAc, nakitPenceresi, anaKasayiKes, type Kasa, type Sahne, sahne, uyarilar } from '../twoTillTestKit';
import { createPosDb } from '../offline/idb';
vi.mock('../../../lib/posTerminal', async (asil) => cihazBasinaMenu(await asil<Record<string, unknown>>()));
vi.setConfig({ testTimeout: 180_000 });
let s: Sahne;
afterEach(() => { vi.restoreAllMocks(); s?.bitir(); menuKutulariniBosalt(); });
const meta = async (k: Kasa) => { const db = createPosDb(k.depo); try { return (await db.get<Json[]>('meta', 'paymentPrintReview:' + k.id) ?? []).map(r => [r.external, r.amount, !!r.recovery, !!r.reservedHub]); } finally { db.close(); } };
const say = async (ad: string, k: Kasa, id: string) => console.log('DENET', ad, JSON.stringify({ uyari: uyarilar(k), kayit: await meta(k), sunucu: s.srv.tickets.get(id)!.payments.map(p => p.amount), kalan: s.srv.tickets.get(id)!.remaining }));
async function basla(ikinci: boolean) {
  s = await sahne({ ikinci });
  const k = ikinci ? s.ikinci! : s.ana;
  const id = crypto.randomUUID();
  await s.srv.fetchImpl('/api/pos/tickets', { method: 'POST', body: JSON.stringify({ id, clientOpId: crypto.randomUUID() }) });
  s.srv.otherDevice(id, { type: 'ADD_ITEM', menuItemId: ITEM_TOST, quantity: 1 });
  await bekleyeniAc(k, '₺60,00');
  return { k, id };
}
const dene = async (k: Kasa, ad: string) => {
  const b = k.q.queryByRole('button', { name: ad + ' ile öde' });
  if (!b || b.hasAttribute('disabled')) return 'kapalı';
  fireEvent.click(b); await bekle(1500);
  const d = k.q.queryByRole('dialog', { name: ad + ' ile ödeme' });
  const o = d && within(d).queryByRole('button', { name: /Cihazda onaylandı|^Ödemeyi al/ });
  if (o) fireEvent.click(o);
  await bekle(4000); return [!!d, !!o];
};
async function kontrol(k: Kasa, id: string) {
  s.ileri(180_000); await bekle(33_000);
  await say('3 dk sonra', k, id);
  const c = k.q.queryByRole('button', { name: 'Kontrol et' });
  if (!c) { console.log('DENET kontrol düğmesi yok'); return; }
  fireEvent.click(c); await bekle(1500);
  console.log('DENET pencere', JSON.stringify(k.q.queryAllByRole('dialog').map(d => [d.textContent])));
  for (const ad of [/Karttan çekildi, kaydet/, /Tutar olarak kaydet/, /Para alınmadı/]) { const kay = k.q.queryByRole('button', { name: ad });
  if (kay) { console.log('DENET basildi', kay.textContent); fireEvent.click(kay); await bekle(4000); } }
  console.log('DENET kaydet sonrası', JSON.stringify(k.q.queryAllByRole('dialog').map(d => [d.textContent])));
  const son = k.q.queryByRole('button', { name: 'Sonra' }); if (son) fireEvent.click(son); await bekle(1000);
  await say('kaydet sonrası', k, id);
}


async function kalemKart(kaybol: (asil: () => Promise<Response>, kopuk: boolean, pay: boolean) => Promise<Response>) {
  const { k, id } = await basla(false);
  s.srv.otherDevice(id, { type: 'ADD_ITEM', menuItemId: pkg.items.find(i => i.id !== ITEM_TOST)!.id, quantity: 1 });
  k.kapat(); const y = s.yenidenAc(k);
  await y.q.findByRole('button', { name: /^Tost, ₺/ }, { timeout: 30_000 });
  await bekle(2000);
  if (!y.q.queryByRole('button', { name: 'Ödeme ekranı' })) await bekleyeniAc(y, '₺75,00');
  await bekle(1500);
  fireEvent.click(y.q.getByRole('button', { name: 'Ödeme ekranı' })); await bekle(1500);
  const ps = y.q.getByRole('list', { name: 'Ödenecek kalemler' }).closest('[role=dialog]') as HTMLElement ?? document.body;
  fireEvent.click(within(ps).getByRole('checkbox', { name: /^Tost,/ })); await bekle(500);
  fireEvent.click(within(ps).getByRole('button', { name: 'Kredi kartı ile öde' })); await bekle(1500);
  const asil = s.srv.fetchImpl; const st = { kopuk: true };
  s.srv.fetchImpl = async (url, init) => { const pay = String(init?.body).includes('"PAY"'); if (pay || /\/ops\//.test(String(url))) return kaybol(() => asil(url, init), st.kopuk, pay); return asil(url, init); };
  fireEvent.click(y.q.getByRole('button', { name: /Cihazda onaylandı/ })); await bekle(5000);
  return { y, id, st };
}
it('N1 kalem secerek kart, istek ve sorgu kayip, iki basis', async () => {
  const { y, id, st } = await kalemKart(async (f, kopuk) => { if (kopuk) throw new TypeError('Failed to fetch'); return f(); });
  await say('N1 hemen', y, id); st.kopuk = false; await kontrol(y, id);
  console.log('DENET N1 kalan nakit', JSON.stringify(await dene(y, 'Nakit'))); await say('N1 son', y, id);
  expect(s.srv.tickets.get(id)!.payments.map(p => p.amount)).toEqual([6000, 1500]);
});
it('N3 kalem karti sunucuya islendi, yanit kayip; yontem panelden duzeltildi; kalan alinabiliyor mu', async () => {
  const { y, id, st } = await kalemKart(async (f, kopuk, pay) => { if (!kopuk) return f(); if (pay) await f(); throw new TypeError('Failed to fetch'); });
  await say('N3 hemen', y, id);
  const t = s.srv.tickets.get(id)!; const nakitId = pkg.paymentMethods.find(m => m.kind === 'CASH')!.id;
  s.srv.tickets.set(id, { ...t, version: t.version + 1, payments: t.payments.map(p => ({ ...p, paymentMethodId: nakitId, kind: 'CASH', name: 'Nakit' })) } as never);
  st.kopuk = false; await kontrol(y, id);
  console.log('DENET N3 kalan nakit', JSON.stringify(await dene(y, 'Nakit'))); await say('N3 son', y, id);
});
it.each([true, false])('N2 nakit: PAY istegi hic ulasmadi, sorgu applied:false (yeni sunucu %s)', async yeni => {
  const { k, id } = await basla(false);
  const asil = s.srv.fetchImpl; let kopuk = true; const kapali = new Set<string>();
  s.srv.fetchImpl = async (url, init) => { const u = String(url);
    if (kopuk && String(init?.body).includes('"PAY"')) throw new TypeError('Failed to fetch');
    const m = /\/ops\/([^/]+)(\/abandon)?$/.exec(u);
    const j = (st: number, b: unknown) => new Response(JSON.stringify(b), { status: st, headers: { 'Content-Type': 'application/json' } });
    if (m?.[2]) { if (!yeni) return j(404, { statusCode: 404, message: 'Cannot POST /api/pos/ops/' + m[1] + '/abandon', error: 'Not Found' }); kapali.add(m[1]); }
    if (m && kapali.has(m[1])) return j(200, { clientOpId: m[1], applied: false, abandoned: { at: new Date().toISOString(), byName: 'A' }, ticketId: id, ticket: s.srv.tickets.get(id), cashDiff: null, print: null });
    return asil(url, init); };
  fireEvent.click(within(await nakitPenceresi(k, 'Nakit')).getByRole('button', { name: /^Ödemeyi al/ })); await bekle(6000);
  await say('N2 hemen', k, id); kopuk = false;
  await kontrol(k, id);
  console.log('DENET N2 nakit yeniden', JSON.stringify(await dene(k, 'Nakit'))); await say('N2 son', k, id);
});
