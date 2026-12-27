import { fireEvent, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { cihazBasinaMenu, menuKutulariniBosalt } from '../cihazMenusu';
import { ITEM_TOST, type Json } from '../offlineTestKit';
import { bekle, bekleyeniAc, nakitAl, nakitPenceresi, type Kasa, type Sahne, sahne, uyarilar } from '../twoTillTestKit';
import { OfflineRuntime } from '../offline/runtime';
import { createPosDb } from '../offline/idb';
vi.mock('../../../lib/posTerminal', async (asil) => cihazBasinaMenu(await asil<Record<string, unknown>>()));
vi.setConfig({ testTimeout: 180_000 });
let s: Sahne;
afterEach(() => { vi.restoreAllMocks(); s?.bitir(); menuKutulariniBosalt(); });
const meta = async (k: Kasa) => { const db = createPosDb(k.depo); try { return { lost: (await db.get<Json[]>('meta', 'lostOps'))?.length ?? 0, inceleme: (await db.get<Json[]>('meta', 'paymentPrintReview:' + k.id))?.length ?? 0 }; } finally { db.close(); } };

it.each([['Kredi kartı', true, false], ['Nakit', true, false], ['Kredi kartı', false, false], ['Kredi kartı', true, true]] as const)('L %s: kayıt isteği sunucuya hiç ulaşmadı, internet döndü (ikinci kasada %s, inceleme saklansın %s)', async (yontem, ikinci, sakla) => {
  if (sakla) { const asil = OfflineRuntime.prototype.rememberLostOp; vi.spyOn(OfflineRuntime.prototype, 'rememberLostOp').mockImplementation(async function (this: OfflineRuntime, op) { await asil.call(this, op); return false; }); }
  console.log('DENET ==', yontem, ikinci, sakla);
  s = await sahne({ ikinci: true });
  const id = crypto.randomUUID();
  await s.srv.fetchImpl('/api/pos/tickets', { method: 'POST', body: JSON.stringify({ id, clientOpId: crypto.randomUUID() }) });
  s.srv.otherDevice(id, { type: 'ADD_ITEM', menuItemId: ITEM_TOST, quantity: 1 });
  const k = ikinci ? s.ikinci! : s.ana;
  await bekleyeniAc(k, '₺60,00');
  const asil = s.srv.fetchImpl;
  let kopuk = true;
  s.srv.fetchImpl = async (url, init) => {
    if (kopuk && (/\/ops\//.test(String(url)) || String(init?.body).includes('"PAY"'))) throw new TypeError('Failed to fetch');
    return asil(url, init);
  };
  const p = await nakitPenceresi(k, yontem);
  fireEvent.click(within(p).getByRole('button', { name: /Cihazda onaylandı|^Ödemeyi al/ }));
  await bekle(5000);
  console.log('DENET L1 hemen', JSON.stringify([uyarilar(k), await meta(k)]));
  kopuk = false;
  await bekle(12_000); s.ileri(150_000); await bekle(35_000);
  console.log('DENET L2 internet var, 3 dk sonra', JSON.stringify([uyarilar(k), await meta(k), k.q.queryAllByRole('button', { name: 'Kontrol et' }).length]));
  for (const [ad, dugme] of [['Kredi kartı', /Cihazda onaylandı/], ['Nakit', /^Ödemeyi al/]] as const) {
    const b = k.q.queryByRole('button', { name: ad + ' ile öde' });
    if (!b || b.hasAttribute('disabled')) { console.log('DENET L3', ad, 'düğme kapalı'); continue; }
    fireEvent.click(b); await bekle(1500);
    const d = k.q.queryByRole('dialog', { name: ad + ' ile ödeme' });
    const o = d && within(d).queryByRole('button', { name: dugme });
    if (o) fireEvent.click(o);
    await bekle(4000);
    console.log('DENET L3 yeniden', ad, JSON.stringify([!!d, uyarilar(k), s.srv.tickets.get(id)!.payments.length, await meta(k)]));
  }
  k.kapat();
  const y = s.yenidenAc(k);
  await y.q.findByRole('button', { name: /^Tost, ₺/ }, { timeout: 30_000 });
  await bekle(5000);
  console.log('DENET L4 yeniden açıldı', JSON.stringify([uyarilar(y), await meta(y)]));
  if (!ikinci || sakla) return;
  await bekleyeniAc(s.ana, '₺60,00');
  await nakitAl(s.ana);
  await bekle(5000);
  console.log('DENET L5 ana kasada nakit', JSON.stringify([uyarilar(s.ana), s.srv.tickets.get(id)!.payments.map(x => [x.kind, x.amount])]));
  expect(true).toBe(true);
});
