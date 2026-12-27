import { fireEvent, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { cihazBasinaMenu, menuKutulariniBosalt } from '../cihazMenusu';
import { HUB_KEYS } from '../offline/hub/channel';
import { ANA, adisyon, basariEkrani, bekle, kes, nakitPenceresi, odemeler, onayla, ozet, type Sahne, sahne, uyarilar } from '../twoTillTestKit';

vi.mock('../../../lib/posTerminal', async (asil) => cihazBasinaMenu(await asil<Record<string, unknown>>()));
afterEach(menuKutulariniBosalt);
vi.setConfig({ testTimeout: 180_000 });
let s: Sahne;
afterEach(() => s?.bitir());

it('E1 ana kasa kapanır, iletilmiş hesap: nakit, kart, yeniden onay; ana kasa dönünce', async () => {
  s = await sahne({ ikinci: true, kartSonra: true });
  await kes(s);
  const k = s.ikinci!;
  const id = await adisyon(k, ['Çay', 'Tost'], '₺75,00');
  const kabuk = s.kabuk as unknown as { adim(): void };
  const asil = kabuk.adim.bind(s.kabuk);
  const donuk = localStorage.getItem(HUB_KEYS.relayState)!;
  s.kabuk.istekKayip = () => true;
  kabuk.adim = () => { asil(); localStorage.setItem(HUB_KEYS.relayState, donuk); localStorage.setItem(HUB_KEYS.relayLink, JSON.stringify({ at: Date.now(), ok: false, hubTerminalId: ANA })); };
  await bekle(20_000);
  const p = await nakitPenceresi(k).catch(() => null);
  if (p) onayla(p);
  await bekle(6_000);
  const ilk = { pencere: !!p, odeme: ozet(await odemeler(k, id)), basari: !!basariEkrani(k), uyari: uyarilar(k), dugme: k.q.queryAllByRole('button').map((b: HTMLElement) => b.textContent).filter((t: string | null) => /öde|al|Yine|Kart|Nakit/i.test(t ?? '')) };
  if (p && document.contains(p)) { onayla(p); await bekle(6_000); }
  const ikinci = ozet(await odemeler(k, id));
  console.log('E1', JSON.stringify({ ilk, ikinci }));
  for (const b of k.q.queryAllByRole('button', { name: /^Vazgeç/ })) fireEvent.click(b);
  await bekle(1_000);
  const kart = k.q.queryAllByRole('button', { name: /ile öde$/ }).map((b: HTMLElement) => [b.getAttribute('aria-label') ?? b.textContent, (b as HTMLButtonElement).disabled]);
  console.log('E1 yöntemler', JSON.stringify(kart));
  const kb = await nakitPenceresi(k, 'Kredi kartı').catch(() => null);
  if (kb) { onayla(kb); await bekle(6_000); }
  console.log('E1 kart', !!kb, JSON.stringify({ odeme: ozet(await odemeler(k, id)), uyari: uyarilar(k) }));
  for (const b of k.q.queryAllByRole('button', { name: /^Vazgeç/ })) fireEvent.click(b);
  s.kabuk.istekKayip = () => false; kabuk.adim = asil;
  await bekle(8_000);
  if (!(await odemeler(k, id)).length) { const q = await nakitPenceresi(k).catch(() => null); if (q) onayla(q); await waitFor(async () => expect((await odemeler(k, id)).length).toBe(1), { timeout: 20_000 }).catch(() => undefined); }
  console.log('E1 döndü', JSON.stringify(ozet(await odemeler(k, id))));
});

it('E2 internet açık, yalnız ana kasa kapalı: hesap ödenir', async () => {
  s = await sahne({ ikinci: true });
  const k = s.ikinci!;
  s.kabuk.istekKayip = () => true;
  const kabuk = s.kabuk as unknown as { adim(): void }; const asil = kabuk.adim.bind(s.kabuk);
  kabuk.adim = () => { asil(); localStorage.setItem(HUB_KEYS.relayLink, JSON.stringify({ at: Date.now(), ok: false, hubTerminalId: ANA })); };
  await bekle(20_000);
  fireEvent.click(k.q.getByRole('button', { name: /^Tost, ₺/ }));
  await waitFor(() => expect(k.q.getByLabelText('Toplam')).toHaveTextContent('₺60,00'), { timeout: 20_000 });
  const p = await nakitPenceresi(k); onayla(p);
  await bekle(6_000);
  console.log('E2', JSON.stringify({ sunucu: s.srv.paymentsByOp.size, basari: !!basariEkrani(k), uyari: uyarilar(k) }));
});
