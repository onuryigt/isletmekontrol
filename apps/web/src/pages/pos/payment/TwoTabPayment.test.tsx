/**
 * Aynı kasanın iki sekmesi kesintide aynı hesabı öder (aynı cihaz deposu, iki ekran).
 * Kural: hesaptan fazlası yazılmaz; parası yazılmayan sekme başarı göstermez, kasiyere söyler.
 */
import { act, fireEvent, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  adisyon, ANA, basariEkrani, bekle, type Kasa, kes, nakitAl, nakitPenceresi, odemeler, onayla, ozet, type Sahne, sahne, toplam, tutarYaz, uyarilar, vazgec,
} from '../twoTillTestKit';

vi.setConfig({ testTimeout: 180_000 });
const UZUN = { timeout: 30_000 };
let s: Sahne;
afterEach(() => s?.bitir());

/** ₺60,00 hesap iki sekmede de açık. */
async function ikiSekme() {
  s = await sahne();
  await kes(s);
  const id = await adisyon(s.ana, ['Tost'], '₺60,00');
  const b = s.yenidenAc(s.ana);
  await b.q.findByRole('button', { name: /^Tost, ₺/ }, UZUN);
  await waitFor(() => expect(b.q.getByLabelText('Toplam')).toHaveTextContent('₺60,00'), UZUN);
  return { id, a: s.ana, b };
}
const durduruldu = (k: Kasa) => uyarilar(k).some((t) => /başka sekmede değişti|yarım kalan bir ödeme var|kaydedilmedi/.test(t));

describe('iki sekme aynı hesap', () => {
  it.each<[string, string | undefined, string | undefined, number]>([
    ['tam ve tam', undefined, undefined, 6000], ['₺40,00 ve tam', '40', undefined, 6000], ['₺30,00 ve ₺30,00', '30', '30', 6000],
  ])('aynı anda onay (%s): yalnız biri yazılır, öbür sekme durur ve söyler', async (_ad, x, y, hesap) => {
    const { id, a, b } = await ikiSekme();
    const p = await nakitPenceresi(a);
    const q = await nakitPenceresi(b);
    if (x) tutarYaz(p, x);
    if (y) tutarYaz(q, y);
    act(() => { onayla(p); onayla(q); });
    // Uyarı öbür sekmenin fişi bitince kalkar; bu yüzden onaydan hemen sonra aranır.
    await waitFor(() => expect([a, b].some(durduruldu)).toBe(true), { timeout: 15_000, interval: 10 });
    await waitFor(async () => expect(await odemeler(a, id)).toHaveLength(1), UZUN);
    await bekle(4_000);
    const kayit = await odemeler(a, id);
    expect(kayit).toHaveLength(1);
    expect(toplam(kayit)).toBeLessThanOrEqual(hesap);
    expect([a, b].filter((k) => basariEkrani(k)).length).toBeLessThanOrEqual(1);
    // Duran sekme eski tutarla yeniden denerse de alamaz.
    const duran = [a, b].find((k) => !basariEkrani(k) && !k.q.queryByLabelText('Kalan'));
    expect(duran).toBeTruthy();
    await vazgec(duran!); // durduran uyarı ödeme penceresinde kalmış olabilir
    onayla(await nakitPenceresi(duran!));
    await waitFor(() => expect(uyarilar(duran!).join(' ')).toMatch(/başka sekmede değişti/), { ...UZUN, interval: 10 });
    expect(await odemeler(a, id)).toHaveLength(1);
    s.srv.net.down = false;
    await waitFor(() => expect(s.srv.tickets.get(id)).toMatchObject({ paidTotal: kayit[0].tutar }), { timeout: 40_000 });
    expect(s.srv.paymentsByOp.size).toBe(1);
  });

  it('bir sekme ₺40,00 aldıktan sonra öbürü eski ₺60,00 tutarı alamaz, sebebini söyler ve fiş basmaz', async () => {
    const { id, a, b } = await ikiSekme();
    await nakitAl(a, '40');
    await waitFor(async () => expect(ozet(await odemeler(a, id))).toEqual([[ANA, 4000]]), UZUN);
    await bekle(1_000);
    const fis = s.kabuk.isler.length;
    onayla(await nakitPenceresi(b));
    await waitFor(() => expect(uyarilar(b).join(' ')).toMatch(/ödemesi başka sekmede değişti.*kalan tutarı kontrol edin/), UZUN);
    await bekle(1_000);
    expect(ozet(await odemeler(a, id))).toEqual([[ANA, 4000]]);
    expect(s.kabuk.isler).toHaveLength(fis);
    // Sayfa yenilenince kalan doğrudur ve yalnız o alınır.
    b.kapat();
    const c = s.yenidenAc(b);
    await waitFor(() => expect(c.q.getByLabelText('Kalan')).toHaveTextContent('₺20,00'), UZUN);
    const pencere = await nakitPenceresi(c);
    expect(within(pencere).getByLabelText('Ödenecek tutar')).toHaveTextContent('₺20,00');
    onayla(pencere);
    await waitFor(async () => expect(ozet(await odemeler(c, id))).toEqual([[ANA, 4000], [ANA, 2000]]), UZUN);
  });

  it('sekme fiş yazıcıdayken kapanırsa öbür sekme ve yeniden açılan ekran parayı ikinci kez almaz', async () => {
    const { id, a, b } = await ikiSekme();
    s.kabuk.yazici = 'tut';
    onayla(await nakitPenceresi(a));
    await waitFor(() => expect(s.kabuk.tutulan).toHaveLength(1), UZUN);
    a.kapat();
    await s.kabuk.birak();
    const fis = s.kabuk.isler.length;
    const dene = async (k: Kasa) => {
      const d = k.q.queryByRole('button', { name: 'Nakit ile öde' }) as HTMLButtonElement | null;
      if (d && !d.disabled) {
        fireEvent.click(d);
        await bekle(500);
        const p = k.q.queryByRole('dialog', { name: 'Nakit ile ödeme' });
        if (p) onayla(p);
      }
      await bekle(4_000);
      expect(await odemeler(k, id)).toEqual([]);
      expect(s.kabuk.isler).toHaveLength(fis);
      expect(uyarilar(k).join(' ')).toMatch(/yarım kalan bir ödeme var\. Yeniden para almadan önce/);
    };
    await dene(b);
    b.kapat();
    const c = s.yenidenAc(b);
    await c.q.findByRole('button', { name: /^Tost, ₺/ }, UZUN);
    await bekle(2_000);
    await dene(c);
  });
});
