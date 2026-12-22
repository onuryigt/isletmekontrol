/** Ana kasa kendi kuyruğunda ödeme bekletirken ikinci kasa aynı hesabı yeniden almamalıdır. */
import { fireEvent, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { adisyon, basariEkrani, bekle, bekleyeniAc, type Kasa, kes, nakitAl, nakitPenceresi, odemeler, onayla, type Sahne, sahne, uyarilar } from '../twoTillTestKit';

vi.setConfig({ testTimeout: 180_000 });
const UZUN = { timeout: 30_000 };
let s: Sahne;
afterEach(() => s?.bitir());

async function dene(k: Kasa) {
  const d = k.q.queryByRole('button', { name: 'Nakit ile öde' }) as HTMLButtonElement | null;
  if (d && !d.disabled) onayla(await nakitPenceresi(k));
  await bekle(12_000);
}

it('yalnız ana kasanın interneti kesikken aldığı ₺60,00 çevrimiçi ikinci kasada yeniden alınmaz', async () => {
  s = await sahne({ ikinci: true });
  fireEvent.click(s.ana.q.getByRole('button', { name: /^Tost, ₺/ }));
  await waitFor(() => expect([...s.srv.tickets.values()][0]?.total).toBe(6000), UZUN);
  await bekle(3_000);
  const id = [...s.srv.tickets.keys()][0];
  fireEvent.click(await s.ikinci!.q.findByRole('button', { name: /^Bekleyenler \(\d+\)/ }, UZUN));
  const ref = `Adisyon #${s.srv.tickets.get(id)!.number} devam et`;
  fireEvent.click((await s.ikinci!.q.findAllByRole('button', { name: ref }, UZUN))[0]);
  await waitFor(() => expect(s.ikinci!.q.getByLabelText('Toplam')).toHaveTextContent('₺60,00'), UZUN);
  s.ana.ag.kesik = true;
  // Ana kasa kopukluğu ilk istekte öğrenir.
  window.dispatchEvent(new Event('offline'));
  await s.ana.q.findByRole('button', { name: /^Bağlantı: Çevrimdışı/ }, UZUN);
  window.dispatchEvent(new Event('online'));
  await bekle(2_000);
  await nakitAl(s.ana);
  await waitFor(async () => expect(await odemeler(s.ana, id)).toHaveLength(1), UZUN);
  await dene(s.ikinci!);
  expect({ sunucu: s.srv.paymentsByOp.size, basari: !!basariEkrani(s.ikinci!) }).toEqual({ sunucu: 0, basari: false });
});

it('kesintide ana kasaya da ulaşılamazken ikinci kasa ödenmiş hesabı uyarısız almaz', async () => {
  s = await sahne({ ikinci: true });
  await kes(s);
  const id = await adisyon(s.ana, ['Tost'], '₺60,00');
  await s.ikinci!.q.findByRole('button', { name: 'Bekleyenler (1)' }, { timeout: 60_000 }); // liste aralıkla tazelenir
  await bekleyeniAc(s.ikinci!, '₺60,00');
  s.kabuk.istekKayip = () => true;
  const yaz = Storage.prototype.setItem;
  // Yönlendirici kapalı: ana kasanın yayını da ikinci kasaya ulaşmaz.
  const sp = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, k: string, v: string) {
    if (k === 'ik.pos.relay.state') return;
    if (k === 'ik.pos.relay.link') return yaz.call(this, k, JSON.stringify({ at: Date.now(), ok: false }));
    return yaz.call(this, k, v);
  });
  await bekle(7_000);
  await nakitAl(s.ana);
  await waitFor(async () => expect(await odemeler(s.ana, id)).toHaveLength(1), UZUN);
  await dene(s.ikinci!);
  const b = await odemeler(s.ikinci!, id);
  sp.mockRestore();
  expect(b.length === 0 || uyarilar(s.ikinci!).some((t) => /Ana kasa/.test(t))).toBe(true);
});

it('502 sırasında nakit alınca fiş ve çekmece kasadan çıkar', async () => {
  s = await sahne();
  fireEvent.click(s.ana.q.getByRole('button', { name: /^Tost, ₺/ }));
  await bekle(3_000);
  s.srv.fetchImpl = (async () => new Response('<html>hata</html>', { status: 502 })) as typeof fetch;
  await bekle(500);
  await dene(s.ana);
  expect(await odemeler(s.ana)).toHaveLength(1);
  expect(s.kabuk.isler.length).toBeGreaterThan(0);
});

