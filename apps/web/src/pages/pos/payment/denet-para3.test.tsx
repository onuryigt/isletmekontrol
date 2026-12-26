import { fireEvent, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { createPosDb } from '../offline/idb';
import { ITEM_TOST, type Json } from '../offlineTestKit';
import { ANA, adisyon, anaKasayiKes, bekle, bekleyeniAc, kes, nakitAl, nakitPenceresi, odemeler, ozet, type Sahne, sahne, uyarilar } from '../twoTillTestKit';

vi.setConfig({ testTimeout: 200_000 });
const UZUN = { timeout: 30_000 };
let s: Sahne;
afterEach(() => s?.bitir());
const son = async (ad: string, id: string) => {
  const t = s.srv.tickets.get(id);
  console.log('SONUC', ad, JSON.stringify({ srv: t?.payments.map(p => [p.kind, p.amount]), ana: ozet(await odemeler(s.ana, id)), iki: s.ikinci && ozet(await odemeler(s.ikinci, id)), diff: s.srv.cashDiffs, u1: uyarilar(s.ana), u2: s.ikinci && uyarilar(s.ikinci) }));
};
const kart = async () => {
  const p = await nakitPenceresi(s.ikinci!, 'Kredi kartı');
  fireEvent.click(within(p).getAllByRole('button').find(x => /kaydet|Onaylandı/.test(x.textContent ?? ''))!);
};
const vaz = () => { for (const b of s.ikinci!.q.queryAllByRole('button', { name: /^Vazgeç/ })) fireEvent.click(b); };

it('H: sunucu kartı kesin reddetti; hesap ana kasada kilitli kalıyor mu (eski sunucuda da)', async () => {
  s = await sahne({ ikinci: true });
  const id = crypto.randomUUID();
  await s.srv.fetchImpl('/api/pos/tickets', { method: 'POST', body: JSON.stringify({ id, clientOpId: crypto.randomUUID() }) });
  s.srv.otherDevice(id, { type: 'ADD_ITEM', menuItemId: ITEM_TOST, quantity: 1 });
  await bekleyeniAc(s.ana, '₺60,00');
  await bekleyeniAc(s.ikinci!, '₺60,00');
  await anaKasayiKes(s);
  await bekle(4_000);
  const asil = s.srv.fetchImpl;
  let red = 1;
  const abandon: string[] = [];
  s.srv.fetchImpl = (async (u: RequestInfo | URL, i?: RequestInit) => {
    if (String(u).includes('/abandon')) abandon.push(String(u));
    if (String(u).endsWith('/commands') && String(i?.body).includes('"PAY"') && red-- > 0) {
      return new Response(JSON.stringify({ statusCode: 403, code: 'FORBIDDEN', message: 'Bu yöntem kapalı.' }), { status: 403, headers: { 'Content-Type': 'application/json' } });
    }
    return asil(u, i);
  }) as typeof fetch;
  await kart();
  await bekle(3_000);
  await son('H-red', id);
  vaz();
  await bekle(500);
  let e = '';
  try { await kart(); } catch (x) { e = String(x).slice(0, 200); }
  await bekle(3_000);
  await son('H-kart2 ' + e, id);
  vaz();
  await bekle(500);
  e = '';
  try { await nakitAl(s.ikinci!); } catch (x) { e = String(x).slice(0, 200); }
  await bekle(4_000);
  await son('H-nakit2 ' + e, id);
  e = '';
  try { await nakitAl(s.ana); } catch (x) { e = String(x).slice(0, 200); }
  await bekle(3_000);
  await son('H-ana-nakit ' + e, id);
  s.ana.ag.kopuk = false;
  s.ileri(10 * 60_000);
  await bekle(5_000);
  await son('H-net-geldi', id);
  try {
    fireEvent.click((await s.ana.q.findAllByRole('button', { name: 'Kontrol et' }, UZUN))[0]);
    fireEvent.click(await s.ana.q.findByRole('button', { name: 'Para alınmadı, işlemi kapat' }, UZUN));
  } catch (x) { console.log('SONUC kapat yok', String(x).slice(0, 200)); }
  await bekle(3_000);
  console.log('SONUC abandon', abandon.length, s.ana.q.queryByText('Kayıt güncellenemedi.')?.textContent);
  await son('H-eski-sunucu-kapat', id);
});

it('I: eski biçimli kuyruk yeni kodla açılır', async () => {
  s = await sahne();
  await kes(s);
  const id = await adisyon(s.ana, ['Tost'], '₺60,00');
  await nakitAl(s.ana, '20');
  await waitFor(async () => expect(await odemeler(s.ana, id)).toHaveLength(1), UZUN);
  await bekle(1_500);
  s.ana.kapat();
  const db = createPosDb(s.ana.depo);
  const rows = await db.getAll<Json>('outbox');
  console.log('SONUC alanlar', JSON.stringify(rows.map(r => [r.kind, r.cmd?.type, Object.keys(r)])));
  for (const r of rows) {
    const { hubExcess, hubUnverified, hubOtherTill, pendingPaymentPrint, ...eski } = r;
    void hubExcess; void hubUnverified; void hubOtherTill; void pendingPaymentPrint;
    if (eski.cmd) { eski.cmd = { ...eski.cmd }; delete eski.cmd.localPrinted; }
    await db.put('outbox', eski);
  }
  db.close();
  s.ana = s.yenidenAc(s.ana);
  await s.ana.q.findByRole('button', { name: /^Tost, ₺/ }, UZUN);
  await bekle(3_000);
  if (!s.ana.q.queryByLabelText('Toplam')?.textContent?.includes('60')) await bekleyeniAc(s.ana, '₺60,00');
  console.log('SONUC I-ekran', s.ana.q.getByLabelText('Toplam').textContent, s.ana.q.queryAllByText(/Kalan/).map((x: HTMLElement) => x.textContent));
  s.srv.net.down = false;
  await waitFor(() => expect(s.srv.tickets.get(id)?.payments).toHaveLength(1), { timeout: 60_000 });
  await son('I', id);
  expect(s.srv.tickets.get(id)).toMatchObject({ paidTotal: 2000, remaining: 4000 });
  void ANA;
});
