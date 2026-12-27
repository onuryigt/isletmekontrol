import { fireEvent, within, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { cihazBasinaMenu, menuKutulariniBosalt } from '../cihazMenusu';
import { HubLink } from '../offline/hub/link';
import { ITEM_CAY, ITEM_TOST, type Json, pkg } from '../offlineTestKit';
import { ayir, bekle, bekleyeniAc, kes, nakitPenceresi, odemeler, onayla, type Kasa, type Sahne, sahne, UCUNCU, uyarilar } from '../twoTillTestKit';
import { createPosDb } from '../offline/idb';

vi.mock('../../../lib/posTerminal', async (asil) => cihazBasinaMenu(await asil<Record<string, unknown>>()));
vi.setConfig({ testTimeout: 180_000 });
const UZUN = { timeout: 30_000 };
let s: Sahne;
afterEach(() => { s?.bitir(); menuKutulariniBosalt(); });

async function ac() {
  s = await sahne({ ikinci: true });
  const id = crypto.randomUUID();
  await s.srv.fetchImpl('/api/pos/tickets', { method: 'POST', body: JSON.stringify({ id, clientOpId: crypto.randomUUID() }) });
  for (const menuItemId of [ITEM_CAY, ITEM_TOST]) s.srv.otherDevice(id, { type: 'ADD_ITEM', menuItemId, quantity: 1 });
  const t = s.srv.tickets.get(id)!;
  s.srv.tickets.set(id, { ...t, total: 6500, remaining: 6500, discount: { amount: 1000, type: 'AMOUNT', value: 1000, reason: null }, version: t.version + 1 } as never);
  await bekleyeniAc(s.ikinci!, '₺65,00');
  await bekleyeniAc(s.ana, '₺65,00');
  await bekle(500);
  return id;
}
const meta = async (k: Kasa) => { const db = createPosDb(k.depo); try { return { lost: await db.get<Json>('meta', 'lostOps'), review: await db.get<Json>('meta', 'paymentPrintReview:' + k.id) }; } finally { db.close(); } };
async function durum(ad: string, id: string) {
  const k = s.ikinci!;
  console.log('DENET', ad, JSON.stringify({ kuyruk: await odemeler(k, id), ana: await odemeler(s.ana, id), sunucu: s.srv.tickets.get(id)!.payments.map(p => [p.kind, p.amount]),
    uyari: uyarilar(k), pencere: k.q.queryAllByRole('dialog').map((d: HTMLElement) => d.textContent?.slice(0, 260)), kayit: await meta(k) }));
}

const yontem = (ad: string) => {
  if (ad !== 'Mobil') return () => undefined;
  const eski = pkg.paymentMethods.splice(1, 1, { ...pkg.paymentMethods[1], kind: 'MOBILE' as const, name: 'Mobil', id: crypto.randomUUID() });
  return () => { pkg.paymentMethods.splice(1, 1, ...eski); };
};

it.each(['Nakit', 'Kredi kartı', 'Mobil'])('A pencere açıkken internet gider, hemen onay: %s', async ad => {
  const geri = yontem(ad);
  try {
    const id = await ac();
    const k = s.ikinci!;
    if (ad === 'Mobil') fireEvent.click(k.q.getByRole('button', { name: 'Ödeme ekranı' }));
    const p = await nakitPenceresi(k, ad);
    s.srv.net.down = true;
    fireEvent.click(within(p).getByRole('button', { name: /^Ödemeyi al|Cihazda onaylandı/ }));
    await bekle(1500);
    await durum('A1 ' + ad, id);
    await bekle(10_000);
    await durum('A2 ana kasa yolu geldi ' + ad, id);
    const acik = k.q.queryAllByRole('dialog').map((d: HTMLElement) => within(d).queryByRole('button', { name: /^Ödemeyi al|Cihazda onaylandı/ })).find(Boolean);
    if (acik) { fireEvent.click(acik); await bekle(6000); await durum('A2b aynı pencerede yeniden onay ' + ad, id); }
    // Kasiyer nakitle yeniden dener.
    const b = k.q.queryByRole('button', { name: 'Nakit ile öde' });
    console.log('DENET nakit düğmesi', ad, !!b, b?.hasAttribute('disabled'));
    if (b && !b.hasAttribute('disabled')) { fireEvent.click(b); await bekle(1000); const d = k.q.queryByRole('dialog', { name: 'Nakit ile ödeme' }); if (d) { const o = within(d).queryByRole('button', { name: /^Ödemeyi al/ }); if (o) fireEvent.click(o); await bekle(8000); } }
    await durum('A3 ikinci deneme nakit ' + ad, id);
    console.log('DENET üçüncü kasa', ad, JSON.stringify(await ayir(s, id, UCUNCU, 6500, 6500)));
    s.srv.net.down = false;
    await bekle(8_000);
    await durum('A4 internet geldi ' + ad, id);
    await bekle(30_000); s.ileri(120_000); await bekle(8000);
    await durum('A5 ' + ad, id);
    console.log('DENET ekran', document.body.textContent?.match(/.{0,80}belirsiz.{0,80}/g));
  } finally { geri(); }
});

it.each(['Nakit', 'Kredi kartı', 'Mobil'])('B kesinti biliniyor, yol hâlâ cloud: %s', async ad => {
  const geri = yontem(ad);
  const kontrol = HubLink.prototype.slow;
  try {
    const id = await ac();
    const k = s.ikinci!;
    const g = vi.spyOn(HubLink.prototype, 'slow').mockImplementation(async function (this: HubLink) { if (this.role !== 'client') await kontrol.call(this); });
    try {
      if (ad === 'Mobil') fireEvent.click(k.q.getByRole('button', { name: 'Ödeme ekranı' }));
      await kes(s);
      await bekle(500);
      const b0 = k.q.queryByRole('button', { name: ad + ' ile öde' });
      console.log('DENET B yöntem', ad, !!b0, b0?.hasAttribute('disabled'), uyarilar(k));
      if (b0 && !b0.hasAttribute('disabled')) fireEvent.click(b0);
      await bekle(1000);
      const p: HTMLElement | null = k.q.queryByRole('dialog', { name: ad + ' ile ödeme' });
      if (!p) { await durum('B1 pencere açılmadı ' + ad, id); }
      else {
      const btn = within(p).queryByRole('button', { name: /^Ödemeyi al|Cihazda onaylandı|^Kart çekildi/ });
      console.log('DENET B düğme', ad, btn?.textContent, btn?.hasAttribute('disabled'), p.textContent?.slice(0, 300));
      if (btn && !btn.hasAttribute('disabled')) fireEvent.click(btn);
      await bekle(3000);
      await durum('B1 ' + ad, id); }
    } finally { g.mockRestore(); }
    await bekle(8000);
    await durum('B2 ' + ad, id);
    const d = k.q.queryByRole('dialog', { name: 'Nakit ile ödeme' });
    if (ad === 'Nakit' && d) { onayla(d); await waitFor(async () => expect(await odemeler(k, id)).toHaveLength(1), UZUN); }
    s.srv.net.down = false;
    await bekle(8000);
    await durum('B3 ' + ad, id);
  } finally { geri(); }
});
