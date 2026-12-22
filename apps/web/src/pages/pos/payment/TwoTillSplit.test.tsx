/**
 * Kesintide ikinci kasada eşit bölme, gerçek ana kasa ve başka kasanın
 * ödemeleriyle: 75,00 hesaptan 35,00 alınmışken 20 + 20, alınan pay sayısı ve
 * kalan özeti, meşgul yanıtı, geciken önceki pay, kuruş kalanı ve sayfa yenileme.
 */
import { fireEvent, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { pkg } from '../offlineTestKit';
import {
  adisyon, ayir, basariEkrani, bekle, bekleyeniAc, IKINCI, ikinciyiYenidenAc, type Kasa, kes, kesinKayit, odemeler, onayla, ozet, type Sahne, sahne, toplam, UCUNCU, uyarilar, vazgec,
} from '../twoTillTestKit';

vi.setConfig({ testTimeout: 120_000 });
const UZUN = { timeout: 30_000 };
// Üçe bölününce kuruşu artan fiyat: yalnız bu dosyanın kopyasına eklenir.
pkg.items.push({ ...pkg.items[0], id: '0a000000-0000-4000-8000-000000000110', name: 'Yüzlük', price: 10_000, sortOrder: 10 });

let s: Sahne;
afterEach(() => s?.bitir());

async function ikincide(urunler: string[], tutar: string) {
  s = await sahne({ ikinci: true });
  await kes(s);
  return [s.ikinci!, await adisyon(s.ikinci!, urunler, tutar)] as const;
}

/** "Böl"ü açar, istenen kalanı doğrular ve kişi sayısını girer. */
async function bol(k: Kasa, kisi: number, kalan: string) {
  const b = k.q.getByRole('button', { name: 'Böl' });
  await waitFor(() => expect(b).toBeEnabled(), UZUN);
  fireEvent.click(b);
  const p = await k.q.findByRole('dialog', { name: 'Kaç kişiye bölünsün?' }, UZUN);
  expect(within(p).getByText(kalan)).toBeInTheDocument();
  fireEvent.change(within(p).getByLabelText('Kişi sayısı'), { target: { value: String(kisi) } });
  fireEvent.click(within(p).getByRole('button', { name: 'Böl' }));
}

const bolme = (k: Kasa) => k.q.findByRole('dialog', { name: 'Eşit böl' }, UZUN);

/** Sıradaki payı onaylar; nakit penceresini döner. */
async function pay(k: Kasa, kisi: string, tutar: string) {
  const p = await bolme(k);
  await within(p).findByText(`Kişi ${kisi}`, undefined, UZUN);
  const b = within(p).getByRole('button', { name: `Nakit · ${tutar}` });
  await waitFor(() => expect(b).toBeEnabled(), UZUN);
  fireEvent.click(b);
  const nakit = await k.q.findByRole('dialog', { name: 'Nakit ile ödeme' }, UZUN);
  expect(within(nakit).getByLabelText('Ödenecek tutar')).toHaveTextContent(tutar);
  onayla(nakit);
  return nakit;
}

async function bitirBolmeyi(k: Kasa) {
  const b = within(await bolme(k)).getByRole('button', { name: 'Bölmeyi bitir' });
  await waitFor(() => expect(b).toBeEnabled(), UZUN);
  fireEvent.click(b);
  await waitFor(() => expect(k.q.queryByRole('dialog', { name: 'Eşit böl' })).not.toBeInTheDocument(), UZUN);
}

describe('ikinci kasada eşit bölme ve öbür kasa', () => {
  it('₺75,00 hesaptan öbür kasa ₺35,00 almışsa eski pay yazılmaz; yeni bölme ₺40,00 üzerinden 20 + 20 kapanır', async () => {
    const [k, id] = await ikincide(['Çay', 'Tost'], '₺75,00');
    expect(await kesinKayit(s, id, UCUNCU, 3500, 7500)).toMatchObject({ result: 'accepted' });
    await bekle(300);
    if (!k.q.queryByLabelText('Kalan')?.textContent?.includes('40,00')) {
      // Kasa yeni kalanı ilk payda öğrenir; o pay alınmaz.
      await bol(k, 3, '₺75,00');
      await pay(k, '1/3', '₺25,00');
      await waitFor(() => expect(uyarilar(k).join(' ')).toContain('kalan ₺40,00'), UZUN);
      expect(await odemeler(k, id)).toEqual([]);
      const nakit = k.q.queryByRole('dialog', { name: 'Nakit ile ödeme' });
      if (nakit) await vazgec(k);
      await bitirBolmeyi(k);
    }
    await waitFor(() => expect(k.q.getByLabelText('Kalan')).toHaveTextContent('₺40,00'), UZUN);
    await bol(k, 2, '₺40,00');
    await pay(k, '1/2', '₺20,00');
    await pay(k, '2/2', '₺20,00');
    await waitFor(() => expect(basariEkrani(k)).toBeInTheDocument(), UZUN);
    await waitFor(async () => expect(ozet(await odemeler(s.ana, id))).toEqual([[UCUNCU, 3500], [IKINCI, 2000], [IKINCI, 2000]]), UZUN);
    expect(ozet(await odemeler(k, id))).toEqual([[IKINCI, 2000], [IKINCI, 2000]]);
  });

  it('bölme yarıda bitirilince alınan pay sayısı ve kalan yazar', async () => {
    const [k] = await ikincide(['Çay', 'Tost'], '₺75,00');
    await bol(k, 3, '₺75,00');
    await pay(k, '1/3', '₺25,00');
    await within(await bolme(k)).findByText('Kişi 2/3', undefined, UZUN);
    await bitirBolmeyi(k);
    await waitFor(() => expect(k.q.getAllByRole('alert').map((e: HTMLElement) => e.textContent).join(' ')).toMatch(/Alındı 1\/3 · Kalan ₺50,00/), UZUN);
    expect(k.q.getByLabelText('Kalan')).toHaveTextContent('₺50,00');
  });

  it('öbür kasa ödeme alırken pay yazılmaz: öteki kasanın adı görünür, bölmede "Yine de al" çıkmaz; öbür kasa vazgeçince aynı pay alınır', async () => {
    const [k, id] = await ikincide(['Çay', 'Tost'], '₺75,00');
    await bol(k, 3, '₺75,00');
    expect(await ayir(s, id, UCUNCU, 7500, 7500)).toMatchObject({ result: 'accepted' });
    const nakit = await pay(k, '1/3', '₺25,00');
    expect(await within(nakit).findByText(/Kasa 3/, undefined, UZUN)).toBeInTheDocument();
    expect(k.q.queryByRole('button', { name: 'Yine de al' })).not.toBeInTheDocument();
    expect(await odemeler(k, id)).toEqual([]);
    s.ileri(80_000);
    await bekle(300);
    onayla(nakit);
    await waitFor(async () => expect(ozet(await odemeler(s.ana, id))).toEqual([[IKINCI, 2500]]), UZUN);
    expect(await within(await bolme(k)).findByText('Kişi 2/3', undefined, UZUN)).toBeInTheDocument();
  });

  it('önceki pay ana kasaya ulaşmadan sıradaki pay alınmaz; ulaşınca aynı pencereden bir kez alınır', async () => {
    const [k, id] = await ikincide(['Çay', 'Tost'], '₺75,00');
    s.kabuk.istekKayip = (cmd) => cmd.type === 'PAY' && !cmd.reserve;
    await bol(k, 3, '₺75,00');
    await pay(k, '1/3', '₺25,00');
    const nakit = await pay(k, '2/3', '₺25,00');
    await waitFor(() => expect(uyarilar(k).join(' ')).toMatch(/Önceki ödeme ana kasaya iletiliyor/), UZUN);
    expect(ozet(await odemeler(k, id))).toEqual([[IKINCI, 2500]]);
    expect(await odemeler(s.ana, id)).toEqual([]);
    s.kabuk.istekKayip = () => false;
    await waitFor(async () => expect(ozet(await odemeler(s.ana, id))).toEqual([[IKINCI, 2500]]), { timeout: 60_000 });
    onayla(nakit);
    await pay(k, '3/3', '₺25,00');
    await waitFor(() => expect(basariEkrani(k)).toBeInTheDocument(), UZUN);
    await waitFor(async () => expect(ozet(await odemeler(s.ana, id))).toEqual([[IKINCI, 2500], [IKINCI, 2500], [IKINCI, 2500]]), UZUN);
  });

  it('₺100,00 üç kişi: artan kuruş son paya yazılır, ana kasada toplam tam ₺100,00', async () => {
    const [k, id] = await ikincide(['Yüzlük'], '₺100,00');
    await bol(k, 3, '₺100,00');
    await pay(k, '1/3', '₺33,33');
    await pay(k, '2/3', '₺33,33');
    await pay(k, '3/3', '₺33,34');
    await waitFor(() => expect(basariEkrani(k)).toBeInTheDocument(), UZUN);
    await waitFor(async () => expect(toplam(await odemeler(s.ana, id))).toBe(10_000), UZUN);
    expect(ozet(await odemeler(s.ana, id))).toEqual([[IKINCI, 3333], [IKINCI, 3333], [IKINCI, 3334]]);
  });

  it('bölme sürerken sayfa yenilenirse alınmış pay durur, bölme güncel kalandan yeniden başlar', async () => {
    const [eski, id] = await ikincide(['Çay', 'Tost'], '₺75,00');
    await bol(eski, 3, '₺75,00');
    await pay(eski, '1/3', '₺25,00');
    await within(await bolme(eski)).findByText('Kişi 2/3', undefined, UZUN);
    await waitFor(async () => expect(ozet(await odemeler(s.ana, id))).toEqual([[IKINCI, 2500]]), UZUN);
    const k = await ikinciyiYenidenAc(s);
    expect(k.q.queryByRole('dialog', { name: 'Eşit böl' })).not.toBeInTheDocument();
    if (!k.q.queryByLabelText('Toplam')?.textContent?.includes('75,00')) await bekleyeniAc(k, '₺75,00');
    await waitFor(() => expect(k.q.getByLabelText('Kalan')).toHaveTextContent('₺50,00'), UZUN);
    await bol(k, 2, '₺50,00');
    await pay(k, '1/2', '₺25,00');
    await pay(k, '2/2', '₺25,00');
    await waitFor(() => expect(basariEkrani(k)).toBeInTheDocument(), UZUN);
    expect(ozet(await odemeler(k, id))).toEqual([[IKINCI, 2500], [IKINCI, 2500], [IKINCI, 2500]]);
    s.srv.net.down = false;
    await waitFor(() => expect(s.srv.tickets.get(id)).toMatchObject({ status: 'PAID', paidTotal: 7500 }), { timeout: 40_000 });
    await bekle(500);
    expect([...s.srv.paymentsByOp.values()].map((p) => p.amount)).toEqual([2500, 2500, 2500]);
  });
});
