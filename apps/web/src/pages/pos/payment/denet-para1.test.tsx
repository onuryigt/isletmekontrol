import { act, fireEvent, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ITEM_TOST, pkg } from '../offlineTestKit';
import { anaKasayiKes, ayir, bekle, bekleyeniAc, IKINCI, nakitAl, nakitPenceresi, odemeler, onayla, ozet, type Sahne, sahne, tutarYaz, UCUNCU, uyarilar } from '../twoTillTestKit';

vi.setConfig({ testTimeout: 150_000 });
const UZUN = { timeout: 30_000 };
const MOBIL = '0b000000-0000-4000-8000-000000000003';
if (!pkg.paymentMethods.some(m => m.id === MOBIL)) pkg.paymentMethods.push({ id: MOBIL, kind: 'MOBILE', name: 'Mobil ödeme' } as never);
let s: Sahne;
afterEach(() => s?.bitir());
async function ac(): Promise<string> {
  s = await sahne({ ikinci: true });
  const id = crypto.randomUUID();
  await s.srv.fetchImpl('/api/pos/tickets', { method: 'POST', body: JSON.stringify({ id, clientOpId: crypto.randomUUID() }) });
  s.srv.otherDevice(id, { type: 'ADD_ITEM', menuItemId: ITEM_TOST, quantity: 1 });
  await bekleyeniAc(s.ana, '₺60,00');
  await bekleyeniAc(s.ikinci!, '₺60,00');
  await anaKasayiKes(s);
  await bekle(4_000);
  return id;
}
const kart = async (ad: string, tutar?: string) => {
  if (ad === 'Mobil ödeme') {
    const e = await s.ikinci!.q.findByRole('button', { name: 'Ödeme ekranı' });
    await waitFor(() => expect(e).toBeEnabled(), UZUN);
    fireEvent.click(e);
  }
  const p = await nakitPenceresi(s.ikinci!, ad);
  const b = within(p).getAllByRole('button').find(x => /kaydet|Onaylandı/.test(x.textContent ?? ''))!;
  fireEvent.click(b);
  return p;
};
const son = async (ad: string, id: string) => {
  const t = s.srv.tickets.get(id)!;
  console.log('SONUC', ad, JSON.stringify({ srv: t.payments.map(p => [p.kind, p.amount]), ana: ozet(await odemeler(s.ana, id)), iki: ozet(await odemeler(s.ikinci!, id)), diff: s.srv.cashDiffs, u1: uyarilar(s.ana), u2: uyarilar(s.ikinci!), rep: s.srv.reports.length }));
};

it('A: ana kasa nakit aldı, ikinci kasa mobil alır', async () => {
  const id = await ac();
  await nakitAl(s.ana);
  await waitFor(async () => expect(await odemeler(s.ana, id)).toHaveLength(1), UZUN);
  await bekle(2_000);
  let e: unknown;
  try { await kart('Mobil ödeme'); } catch (x) { e = String(x).slice(0, 300); }
  await bekle(3_000);
  await son('A-once ' + e, id);
  s.ana.ag.kopuk = false;
  await bekle(6_000);
  await son('A-sonra', id);
  expect(s.srv.tickets.get(id)!.payments.length + 0).toBeGreaterThan(0);
});

it('B: ikinci kasa mobil aldı, ana kasa nakit alır', async () => {
  const id = await ac();
  await kart('Mobil ödeme');
  await waitFor(() => expect(s.srv.tickets.get(id)!.payments).toHaveLength(1), UZUN);
  await bekle(2_000);
  await nakitAl(s.ana);
  await bekle(4_000);
  await son('B-once', id);
  s.ana.ag.kopuk = false;
  await bekle(6_000);
  await son('B-sonra', id);
});

it('D: ikinci kasa kısmi kart aldı; kalan alınabiliyor mu', async () => {
  const id = await ac();
  const e = await s.ikinci!.q.findByRole('button', { name: 'Ödeme ekranı' });
  fireEvent.click(e);
  await s.ikinci!.q.findByRole('button', { name: 'Kredi kartı ile öde' });
  for (const k of ['2', '0']) {
    const all = s.ikinci!.q.getAllByRole('button').filter(b => b.textContent === k);
    fireEvent.click(all[0]);
  }
  const p = await nakitPenceresi(s.ikinci!, 'Kredi kartı');
  console.log('SONUC pencere', p.textContent?.slice(0, 300));
  fireEvent.click(within(p).getAllByRole('button').find(x => /kaydet|Onaylandı/.test(x.textContent ?? ''))!);
  await waitFor(() => expect(s.srv.tickets.get(id)!.payments).toHaveLength(1), UZUN);
  await bekle(3_000);
  await son('D-kart', id);
  let h = '';
  for (const d of [s.ikinci!, s.ana]) for (const b of d.q.queryAllByRole('button', { name: /^Kapat|^Geri|Ödeme ekranını kapat/ })) fireEvent.click(b);
  await bekle(500);
  try { const n = await nakitPenceresi(s.ikinci!); console.log('SONUC pencere2', n.textContent?.slice(0, 200)); onayla(n); } catch (x) { h += '2:' + String(x).slice(0, 200); }
  await bekle(5_000);
  await son('D-ikinci-nakit ' + h, id);
  h = '';
  try { const n = await nakitPenceresi(s.ana); console.log('SONUC pencere1', n.textContent?.slice(0, 200)); onayla(n); } catch (x) { h += '1:' + String(x).slice(0, 200); }
  await bekle(3_000);
  await son('D-ana-nakit ' + h, id);
  // süre geçse de
  s.ileri(10 * 60_000);
  await bekle(5_000);
  console.log('SONUC ayir', JSON.stringify(await ayir(s, id, UCUNCU, 4000, 4000)));
  console.log('SONUC ayir60', JSON.stringify(await ayir(s, id, UCUNCU, 6000, 6000)).slice(0, 400));
});
