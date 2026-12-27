import { fireEvent, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { cihazBasinaMenu, menuKutulariniBosalt } from '../cihazMenusu';
import { HUB_KEYS } from '../offline/hub/channel';
import { ANA, basariEkrani, bekle, nakitPenceresi, odemeler, onayla, ozet, type Sahne, sahne, uyarilar } from '../twoTillTestKit';

vi.mock('../../../lib/posTerminal', async (asil) => cihazBasinaMenu(await asil<Record<string, unknown>>()));
afterEach(menuKutulariniBosalt);
vi.setConfig({ testTimeout: 180_000 });
let s: Sahne;
afterEach(() => s?.bitir());

it('M1 modem bozulur: internet ve yerel ağ birlikte gider; internet varken açılmış hesap', async () => {
  s = await sahne({ ikinci: true });
  const k = s.ikinci!;
  fireEvent.click(k.q.getByRole('button', { name: /^Tost, ₺/ }));
  await waitFor(() => expect(k.q.getByLabelText('Toplam')).toHaveTextContent('₺60,00'), { timeout: 20_000 });
  await bekle(4_000);
  const kabuk = s.kabuk as unknown as { adim(): void }; const asil = kabuk.adim.bind(s.kabuk);
  s.kabuk.istekKayip = () => true;
  kabuk.adim = () => { asil(); localStorage.setItem(HUB_KEYS.relayLink, JSON.stringify({ at: Date.now(), ok: false, hubTerminalId: ANA })); };
  s.srv.net.down = true;
  await k.q.findByRole('button', { name: /^Bağlantı: Çevrimdışı/ }, { timeout: 30_000 });
  const sonuc = [];
  for (const ms of [20_000, 40_000]) {
    await bekle(ms);
    const p = k.q.queryByRole('dialog', { name: 'Nakit ile ödeme' }) ?? await nakitPenceresi(k).catch(() => null);
    if (p) onayla(p as HTMLElement);
    await bekle(6_000);
    sonuc.push({ pencere: !!p, odeme: ozet(await odemeler(k)), basari: !!basariEkrani(k), uyari: uyarilar(k) });
  }
  console.log('M1', JSON.stringify(sonuc));
});
