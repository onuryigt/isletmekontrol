/**
 * Kesintide silme, iki sekme, kasiyer değişimi ve saat. Ekrandan silinen ürün ana kasada, hesapta ve
 * bulutta da silinir. Ana kasaya iletilmiş eklemeyi ikinci kasanın yalnız kendi
 * kuyruğundan çıkarması ürünü öbür kasada ve hesapta bırakır.
 */
import { fireEvent, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { POS_SESSION_KEY } from '../../../lib/posTerminal';
import { session } from '../offlineTestKit';
import { adisyon, ANA, bekle, bekleyeniAc, IKINCI, type Kasa, kes, nakitAl, nakitPenceresi, odemeler, onayla, ozet, type Sahne, sahne, uyarilar } from '../twoTillTestKit';

vi.setConfig({ testTimeout: 180_000 });
const UZUN = { timeout: 30_000 };
let s: Sahne;
afterEach(() => s?.bitir());

async function sil(k: Kasa, ad: string) {
  const li = (await k.q.findAllByRole('button', { name: new RegExp(`^${ad}, [\\d.,]+ adet`) })).at(-1)!.closest('li') as HTMLElement;
  const arac = within(li).getByRole('button', { name: `${ad} araçları` });
  await waitFor(() => expect(arac).toBeEnabled(), UZUN);
  if (arac.getAttribute('aria-expanded') !== 'true') fireEvent.click(arac);
  fireEvent.click(await within(li).findByRole('button', { name: new RegExp(`^${ad} kalemini (sil|iptal et)$`) }));
}
const toplam = (k: Kasa) => k.q.getByLabelText('Toplam').textContent;

it('ikinci kasa kendi adisyonunda çayı silince ana kasada da silinir; müşteriden yalnız ₺60,00 alınır', async () => {
  s = await sahne({ ikinci: true });
  await kes(s);
  const k = s.ikinci!;
  const id = await adisyon(k, ['Tost', 'Çay'], '₺75,00');
  await waitFor(() => expect(s.kabuk.yayin(id)).toMatchObject({ total: 7500 }), UZUN);
  await sil(k, 'Çay');
  await waitFor(() => expect(k.q.getByLabelText('Toplam')).toHaveTextContent('₺60,00'), UZUN);
  await bekle(4_000);
  const once = { ikinci: toplam(k), ana: s.kabuk.yayin(id)?.total };
  await nakitAl(k);
  await bekle(4_000);
  const odeme = ozet(await odemeler(k, id));
  const uyari = uyarilar(k).filter((x) => /değişmiş/.test(x));
  s.srv.net.down = false;
  await bekle(5_000);
  const urunler = s.srv.tickets.get(id)?.lines.map((l) => [l.name, l.quantity]);
  expect({ once, odeme, uyari, urunler }).toEqual({ once: { ikinci: expect.stringContaining('₺60,00'), ana: 6000 }, odeme: [[IKINCI, 6000]], uyari: [], urunler: [['Tost', 1]] });
});

it('ikinci kasa öbür kasanın adisyonuna eklediği çayı silince eklediği çay ana kasada da gider', async () => {
  s = await sahne({ ikinci: true });
  await kes(s);
  const id = await adisyon(s.ana, ['Tost'], '₺60,00');
  const k = s.ikinci!;
  await k.q.findByRole('button', { name: /^Bekleyenler \(1\)/ }, UZUN);
  await bekleyeniAc(k, '₺60,00');
  fireEvent.click(await k.q.findByRole('button', { name: /^Çay, ₺/ }, UZUN));
  await waitFor(() => expect(s.kabuk.yayin(id)).toMatchObject({ total: 7500 }), UZUN);
  await waitFor(() => expect(k.q.getByLabelText('Toplam')).toHaveTextContent('₺75,00'), UZUN);
  await sil(k, 'Çay');
  await bekle(4_000);
  expect({ ikinci: toplam(k), ana: s.kabuk.yayin(id)?.total }).toEqual({ ikinci: expect.stringContaining('₺60,00'), ana: 6000 });
});

it('tek kasa: iki kez dokunulan çay silinince tümü gider', async () => {
  s = await sahne();
  await kes(s);
  await adisyon(s.ana, ['Tost'], '₺60,00');
  for (const tutar of ['₺75,00', '₺90,00']) {
    fireEvent.click(await s.ana.q.findByRole('button', { name: /^Çay, ₺/ }));
    await waitFor(() => expect(s.ana.q.getByLabelText('Toplam')).toHaveTextContent(tutar), UZUN);
  }
  await sil(s.ana, 'Çay');
  await bekle(1_500);
  expect(toplam(s.ana)).toContain('₺60,00');
});

it('sekmenin biri ₺60,00 aldıktan sonra aynı kasadaki öbür sekme aynı hesabı yeniden almaz', async () => {
  s = await sahne();
  await kes(s);
  const id = await adisyon(s.ana, ['Tost'], '₺60,00');
  const b = s.yenidenAc(s.ana);
  await b.q.findByRole('button', { name: /^Tost, ₺/ }, UZUN);
  await waitFor(() => expect(b.q.getByLabelText('Toplam')).toHaveTextContent('₺60,00'), UZUN);
  await nakitAl(s.ana);
  await waitFor(async () => expect(ozet(await odemeler(s.ana, id))).toEqual([[ANA, 6000]]), UZUN);
  await bekle(2_000);
  onayla(await nakitPenceresi(b));
  await waitFor(() => expect(uyarilar(b).join(' ')).toMatch(/ödemesi başka sekmede değişti/), UZUN);
  await bekle(2_000);
  expect(ozet(await odemeler(s.ana, id))).toEqual([[ANA, 6000]]);
});

it('ana kasada kuralı bu cihazda kayıtlı olmayan kasiyer açıkken ikinci kasa ₺75,00 hesabı alabilir', async () => {
  s = await sahne({ ikinci: true });
  await kes(s);
  const k = s.ikinci!;
  const id = await adisyon(k, ['Tost', 'Çay'], '₺75,00');
  s.ana.kapat();
  sessionStorage.setItem(POS_SESSION_KEY, JSON.stringify({ ...session, sessionToken: 'pss_ali', staff: { membershipId: 'm-ali', name: 'Ali Demir', initials: 'AD' } }));
  s.ana = s.yenidenAc(s.ana);
  await s.ana.q.findByRole('button', { name: /^Tost, ₺/ }, UZUN);
  await bekle(6_000);
  await nakitAl(k);
  await bekle(4_000);
  expect({ odeme: ozet(await odemeler(k, id)), uyari: uyarilar(k).filter((x) => /doğrulayamadı/.test(x)) }).toEqual({ odeme: [[IKINCI, 7500]], uyari: [] });
});

it('kesintide cihaz saati 10 dakika geri kayarsa açık hesap yine ödenir', async () => {
  s = await sahne();
  await kes(s);
  const id = await adisyon(s.ana, ['Tost'], '₺60,00');
  s.ileri(-10 * 60_000);
  await bekle(3_000);
  await nakitAl(s.ana);
  await bekle(4_000);
  expect({ odeme: ozet(await odemeler(s.ana, id)), uyari: uyarilar(s.ana).filter((x) => /doğrulanamadı/.test(x)) }).toEqual({ odeme: [[ANA, 6000]], uyari: [] });
});

it('₺40,00 alındıktan sonra toplamı ₺15,00 yapan silme durur, fazla ₺25,00 söylenir ve sunucuda da kalan ₺35,00 olur', async () => {
  s = await sahne();
  await kes(s);
  const id = await adisyon(s.ana, ['Tost', 'Çay'], '₺75,00');
  await nakitAl(s.ana, '40');
  await waitFor(() => expect(s.ana.q.getByLabelText('Kalan')).toHaveTextContent('₺35,00'), UZUN);
  await bekle(1_000);
  await sil(s.ana, 'Tost');
  await waitFor(() => expect(uyarilar(s.ana).join(' ')).toMatch(/uygulanmadı\. ₺25,00 fazla ödeme kalır/), UZUN);
  expect(toplam(s.ana)).toContain('₺75,00');
  expect(s.ana.q.getByLabelText('Kalan')).toHaveTextContent('₺35,00');
  s.srv.net.down = false;
  await waitFor(() => expect(s.srv.tickets.get(id)).toMatchObject({ status: 'OPEN', total: 7500, paidTotal: 4000 }), { timeout: 40_000 });
  expect(s.srv.tickets.get(id)!.lines).toHaveLength(2);
});
