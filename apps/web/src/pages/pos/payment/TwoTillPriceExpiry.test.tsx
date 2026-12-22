/**
 * İkinci kasa ana kasadan yanıt beklerken fiyat kurallarının süresi dolarsa
 * (yanıt geç gelir ya da hiç gelmez) para alınmış sayılmaz: iki kuyrukta, ana
 * kasada, yazıcıda ve ekranda ödeme yoktur. Bağlantı gelince aynı hesap ödenir.
 */
import { act, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import {
  adisyon, basariEkrani, bekle, kes, nakitAl, nakitPenceresi, odemeler, onayla, type Sahne, sahne, uyarilar, vazgec,
} from '../twoTillTestKit';

// Kasa, fiyat kuralını izin verilen kesinti süresi kadar (240 dakika) geçerli sayar.
const OMUR = 240 * 60_000;
vi.setConfig({ testTimeout: 120_000 });
const UZUN = { timeout: 30_000 };

let s: Sahne;
afterEach(() => s?.bitir());

it.each([
  ['geç kabul yanıtı', true],
  ['yanıt hiç gelmez', false],
])('%s ve bu arada süresi dolan fiyat kuralı: hiçbir yerde ödeme oluşmaz, bağlantı gelince aynı hesap bir kez ödenir', async (_ad, gelir) => {
  s = await sahne({ ikinci: true });
  const okundu = Date.now(); // iki kasa da kuralları bundan önce okudu
  await bekle(3_000); // kesinti kurallardan sonra başlar: süresi dolan yalnız kurallardır
  await kes(s);
  const ikinci = s.ikinci!;
  const id = await adisyon(ikinci, ['Çay', 'Tost'], '₺75,00');
  s.kabuk.yanitTut = (cmd) => cmd.reserve === true;
  await nakitAl(ikinci);
  await waitFor(() => expect(s.kabuk.bekleyenYanit).toBe(1), UZUN);
  await act(async () => {
    s.ileri(okundu + OMUR + 1_000 - Date.now());
    if (gelir) s.kabuk.yanitlariBirak();
  });
  await waitFor(() => expect(uyarilar(ikinci).join(' ')).toMatch(/doğrulanamadı/), UZUN);
  await bekle(1_000);
  expect(await odemeler(ikinci)).toEqual([]);
  expect(await odemeler(s.ana)).toEqual([]);
  expect(s.kabuk.giden.filter((e) => e.cmd?.type === 'PAY' && !e.cmd.reserve)).toEqual([]);
  expect(s.kabuk.isler).toEqual([]); // fiş yok, çekmece açılmadı
  expect(basariEkrani(ikinci)).not.toBeInTheDocument();
  expect(basariEkrani(s.ana)).not.toBeInTheDocument();
  await vazgec(ikinci);
  expect(ikinci.q.getByLabelText('Toplam')).toHaveTextContent('₺75,00');

  // Kasa kurtulur: bağlantı gelir, ürünler gider, hesap açık kalır ve bir kez ödenir.
  s.kabuk.yanitlariBirak();
  s.srv.net.down = false;
  await waitFor(() => expect(s.srv.tickets.get(id)).toMatchObject({ status: 'OPEN', total: 7500, payments: [] }), { timeout: 40_000 });
  await ikinci.q.findByRole('button', { name: /^Bağlantı: (Çevrimiçi|Bağlantı zayıf)/ }, UZUN);
  await bekle(500);
  onayla(await nakitPenceresi(ikinci));
  await waitFor(() => expect(s.srv.tickets.get(id)).toMatchObject({ status: 'PAID', paidTotal: 7500 }), UZUN);
  await waitFor(() => expect(basariEkrani(ikinci)).toBeInTheDocument(), UZUN);
  await bekle(500);
  expect(s.srv.paymentsByOp.size).toBe(1);
});
