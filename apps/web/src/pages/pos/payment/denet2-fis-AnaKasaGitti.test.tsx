import { fireEvent, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { cihazBasinaMenu, menuKutulariniBosalt } from '../cihazMenusu';
import { HUB_KEYS } from '../offline/hub/channel';
import { ANA, basariEkrani, bekle, IKINCI, kes, nakitPenceresi, odemeler, onayla, ozet, type Sahne, sahne, uyarilar } from '../twoTillTestKit';

vi.mock('../../../lib/posTerminal', async (asil) => cihazBasinaMenu(await asil<Record<string, unknown>>()));
afterEach(menuKutulariniBosalt);
vi.setConfig({ testTimeout: 180_000 });
let s: Sahne;
afterEach(() => s?.bitir());

/** İnternet kesikken ana kasa bilgisayarı da kapanır: yayın ve yanıt yok, ikinci kasanın uygulaması çalışır. */
function anaKasaGitti() {
  s.kabuk.istekKayip = () => true;
  const k = s.kabuk as unknown as { adim(): void };
  const asil = k.adim.bind(s.kabuk);
  const donuk = localStorage.getItem(HUB_KEYS.relayState);
  k.adim = () => { asil(); if (donuk) localStorage.setItem(HUB_KEYS.relayState, donuk); localStorage.setItem(HUB_KEYS.relayLink, JSON.stringify({ at: Date.now(), ok: false, hubTerminalId: ANA })); };
}
async function dene(id?: string) {
  const k = s.ikinci!;
  const p = await nakitPenceresi(k).catch(() => null);
  if (p) onayla(p);
  await bekle(9_000);
  const o = { pencere: !!p, basari: !!basariEkrani(k), odeme: ozet(await odemeler(k, id)), uyari: uyarilar(k) };
  return o;
}

it('C1 ana kasa bilgisayarı kapanınca ikinci kasa, daha önce açtığı hesabın nakdini alabilir', async () => {
  s = await sahne({ ikinci: true });
  await kes(s);
  const k = s.ikinci!;
  fireEvent.click(k.q.getByRole('button', { name: /^Tost, ₺/ }));
  await waitFor(() => expect(k.q.getByLabelText('Toplam')).toHaveTextContent('₺60,00'), { timeout: 20_000 });
  await bekle(4_000);
  anaKasaGitti();
  await bekle(45_000);
  const o = await dene();
  console.log('C1', JSON.stringify(o));
  expect(o.odeme).toEqual([[IKINCI, 6000]]);
});

it('C2 ana kasa kapandıktan sonra ikinci kasada açılan yeni satışın nakdi alınır', async () => {
  s = await sahne({ ikinci: true });
  await kes(s);
  anaKasaGitti();
  await bekle(45_000);
  const k = s.ikinci!;
  fireEvent.click(k.q.getByRole('button', { name: /^Tost, ₺/ }));
  await waitFor(() => expect(k.q.getByLabelText('Toplam')).toHaveTextContent('₺60,00'), { timeout: 20_000 });
  await bekle(4_000);
  const o = await dene();
  console.log('C2', JSON.stringify(o));
  expect(o.odeme).toEqual([[IKINCI, 6000]]);
});
