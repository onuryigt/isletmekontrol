import { fireEvent, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { cihazBasinaMenu, menuKutulariniBosalt } from '../cihazMenusu';
import { ITEM_TOST, type Json } from '../offlineTestKit';
import { bekle, bekleyeniAc, nakitPenceresi, type Kasa, type Sahne, sahne, uyarilar } from '../twoTillTestKit';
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
  for (const ad of [/Karttan çekildi, kaydet/, /Tutar olarak kaydet/]) { const kay = k.q.queryByRole('button', { name: ad });
  if (kay) { fireEvent.click(kay); await bekle(4000); }
  console.log('DENET kaydet sonrası', !!kay, JSON.stringify(k.q.queryAllByRole('dialog').map(d => [d.textContent])));
  }
  const son = k.q.queryByRole('button', { name: 'Sonra' }); if (son) fireEvent.click(son); await bekle(1000);
  await say('kaydet sonrası', k, id);
}
it('E1 tek kasa: kart çekildi, kayıt anında garson ürün eklemiş (409 TICKET_VERSION)', async () => {
  const { k, id } = await basla(false);
  const asil = s.srv.fetchImpl; let n = 0;
  s.srv.fetchImpl = async (url, init) => {
    if (String(init?.body).includes('"PAY"') && n++ === 0) s.srv.otherDevice(id, { type: 'ADD_ITEM', menuItemId: ITEM_TOST, quantity: 1 });
    return asil(url, init);
  };
  fireEvent.click(within(await nakitPenceresi(k, 'Kredi kartı')).getByRole('button', { name: /Cihazda onaylandı/ }));
  await bekle(5000);
  await say('E1 hemen', k, id);
  console.log('DENET E1 kart yeniden', JSON.stringify(await dene(k, 'Kredi kartı'))); await say('E1 yeniden kart', k, id);
  if (s.srv.tickets.get(id)!.payments.length) return;
  await kontrol(k, id);
  console.log('DENET E1 nakit', JSON.stringify(await dene(k, 'Nakit'))); await say('E1 nakit', k, id);
  expect(s.srv.tickets.get(id)!.payments.map(p => p.amount), 'çekilen kart kaydedilebildi mi').toContain(6000);
});
it('E2 ikinci kasa: kart penceresi açıkken garson ürün eklemiş', async () => {
  const { k, id } = await basla(true);
  const d = await nakitPenceresi(k, 'Kredi kartı');
  s.srv.otherDevice(id, { type: 'ADD_ITEM', menuItemId: ITEM_TOST, quantity: 1 });
  await bekle(4000);
  console.log('DENET E2 pencere', d.textContent);
  const b = within(d).queryByRole('button', { name: /Cihazda çekilen tutarı kaydet|Cihazda onaylandı/ });
  if (b) { fireEvent.click(b); await bekle(1500); }
  const o = k.q.queryByRole('button', { name: /Cihazda onaylandı/ }); if (o) { fireEvent.click(o); await bekle(4000); }
  await say('E2 hemen', k, id);
  console.log('DENET E2 pencereler', JSON.stringify(k.q.queryAllByRole('dialog').map(x => x.textContent)));
  if (s.srv.tickets.get(id)!.payments.length) return;
  const kapat = k.q.queryByRole('button', { name: /Vazgeç|Kapat$/ }); if (kapat) fireEvent.click(kapat); await bekle(1500);
  await kontrol(k, id);
  console.log('DENET E2 kart yeniden', JSON.stringify(await dene(k, 'Kredi kartı'))); await say('E2 yeniden kart', k, id);
  k.kapat(); const y = s.yenidenAc(k);
  await y.q.findByRole('button', { name: /^Tost, ₺/ }, { timeout: 30_000 }); await bekle(4000);
  await kontrol(y, id);
  expect(s.srv.tickets.get(id)!.payments.map(p => p.amount)).toContain(6000);
});
