import { fireEvent, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { POS_SESSION_KEY } from '../../../lib/posTerminal';
import { session } from '../offlineTestKit';
import {
  adisyon, ANA, ayir, bekle, bekleyeniAc, fazlaUyarisi, IKINCI, kes, kesinKayit, nakitAl, nakitPenceresi,
  odemeler, onayla, ozet, pencereKapandi, type Sahne, sahne, UCUNCU, uyarilar,
} from '../twoTillTestKit';

vi.setConfig({ testTimeout: 180_000 });
const UZUN = { timeout: 30_000 };

let s: Sahne;
afterEach(() => s?.bitir());

async function anaKasada() {
  s = await sahne();
  await kes(s);
  return adisyon(s.ana, ['Tost'], '₺60,00');
}

describe('basım sırasında yarım kalan ödeme', () => {
  /** Ana kasa ₺60,00 nakdin fişini basarken sayfası kapanır; rolünü öğrenebilsin diye internet kısa süre gelir. */
  async function yarimKalir(o: { ikinci?: boolean } = {}) {
    s = await sahne(o);
    await kes(s);
    const id = await adisyon(s.ana, ['Tost'], '₺60,00');
    s.kabuk.yazici = 'tut';
    await nakitAl(s.ana);
    await waitFor(() => expect(s.kabuk.tutulan).toHaveLength(1), UZUN); // çekmece açıldı, nakit alındı
    s.ana.kapat();
    return id;
  }

  it('ana kasada belirsiz ₺60,00 dururken öbür kasa aynı hesabı uyarısız almaz', async () => {
    const id = await yarimKalir({ ikinci: true });
    s.srv.net.down = false;
    s.ana = s.yenidenAc(s.ana);
    await s.ana.q.findByRole('button', { name: /^Tost, ₺/ }, UZUN);
    await bekle(3_000);
    await kes(s);
    await s.kabuk.birak();
    await waitFor(() => expect(uyarilar(s.ana).join(' ')).toMatch(/₺60,00 · Ödeme belirsiz/), UZUN);
    await bekle(4_000);
    const k = s.ikinci!;
    await bekleyeniAc(k, '₺60,00');
    onayla(await nakitPenceresi(k));
    await bekle(6_000);
    const alinan = ozet(await odemeler(k, id));
    const uyari = uyarilar(k).filter((t) => /belirsiz|yarım|Kasa 1/i.test(t));
    expect({ alinan, uyari: uyari.length > 0 }).toEqual({ alinan: [], uyari: true });
  });

  it('ödemeyi başlatan kasiyer yokken başka kasiyer belirsiz kaydı inceleyebilir ya da en az hangi hesap ve tutar olduğunu görür', async () => {
    await yarimKalir();
    sessionStorage.setItem(POS_SESSION_KEY, JSON.stringify({ ...session, sessionToken: 'pss_ali', staff: { membershipId: 'm-ali', name: 'Ali Demir', initials: 'AD' } }));
    s.srv.net.down = false;
    const k = s.yenidenAc(s.ana);
    await k.q.findByRole('button', { name: /^Tost, ₺/ }, UZUN);
    await s.kabuk.birak();
    await waitFor(() => expect(uyarilar(k).join(' ')).toMatch(/Önceki kasiyerin/), UZUN);
    const dugme = k.q.queryByRole('button', { name: /^Kontrol et$/ });
    const bilgi = uyarilar(k).some((t) => /Önceki kasiyerin/.test(t) && t.includes('₺60,00'));
    expect({ dugme: !!dugme, bilgi }).not.toEqual({ dugme: false, bilgi: false });
  });
});

describe('kasa uygulaması yavaş yazıcıyı beklerken', () => {
  it('fişi 14 saniyede basılan ödeme kaydedilir ve ana kasa görevini bırakmaz', async () => {
    const id = await anaKasada();
    s.kabuk.yazici = 'tut';
    await nakitAl(s.ana);
    await waitFor(() => expect(s.kabuk.tutulan).toHaveLength(1), UZUN);
    // Gerçek uygulama basımı beklerken sayfaya uğramaz (Kasa.cs Tick → PrintLocal): kalp atışı 8 saniyeyi aşar.
    s.kabuk.dur();
    await bekle(14_000);
    s.kabuk.surdur();
    await s.kabuk.birak();
    await waitFor(async () => expect(ozet(await odemeler(s.ana, id))).toEqual([[ANA, 6000]]), UZUN);
    expect(await ayir(s, id, UCUNCU, 6000, 6000)).toMatchObject({ result: 'rejected' });
  });
});

describe('₺20,00 sığarken ₺30,00 alınmış', () => {
  it('nakit tam tutarıyla saklanır ve buluta öyle gider; hesaba yalnız sığan kısım yansır, fark ana kasada yazar', async () => {
    s = await sahne();
    await kes(s);
    const id = await adisyon(s.ana, ['Tost'], '₺60,00');
    await nakitAl(s.ana, '40');
    await waitFor(() => expect(s.ana.q.getByLabelText('Kalan')).toHaveTextContent('₺20,00'), UZUN);
    await pencereKapandi(s.ana);
    const op = crypto.randomUUID();
    const r = await kesinKayit(s, id, UCUNCU, 3000, 6000, op);
    expect(r).toMatchObject({ result: 'accepted' });
    await waitFor(() => expect(fazlaUyarisi(s.ana, '₺10,00')).not.toEqual([]), UZUN);
    // Kuyruktaki kayıt alınan nakittir; yayındaki ödenen hesabı aşmaz.
    expect(ozet(await odemeler(s.ana, id))).toEqual([[ANA, 4000], [UCUNCU, 3000]]);
    await waitFor(() => expect(s.kabuk.yayin(id) ?? { paid: 6000 }).toMatchObject({ paid: 6000 }), UZUN);
    expect(r.ticket.paid).toBe(6000);
    expect(r.ticket.paidOps?.[op]).toBe(2000);
    // Aynı kayıt yeniden gelirse ikinci kez yazılmaz.
    expect(await kesinKayit(s, id, UCUNCU, 3000, 6000, op)).toMatchObject({ result: 'duplicate' });
    expect(await ayir(s, id, IKINCI, 1000, 1000)).toMatchObject({ result: 'rejected' });
    s.srv.net.down = false;
    const giden = () => s.srv.replays.flat().map((o) => o.body).filter((b) => b.clientOpId === op);
    await waitFor(() => expect(giden().length).toBeGreaterThan(0), { timeout: 40_000 });
    expect(new Set(giden().map((b) => b.amount))).toEqual(new Set([3000]));
    expect(s.srv.tickets.get(id)!.payments.map((p) => p.amount)).toEqual([4000]);
  });

  it('fazla tahsilattan sonra ürün eklenince ana kasa doğru kalan ₺15,00 tutarını alabilir', async () => {
    const id = await anaKasada();
    await nakitAl(s.ana, '40');
    await waitFor(() => expect(s.ana.q.getByLabelText('Kalan')).toHaveTextContent('₺20,00'), UZUN);
    await pencereKapandi(s.ana);
    expect(await kesinKayit(s, id, UCUNCU, 3000, 6000)).toMatchObject({ result: 'accepted' });
    await bekle(1_000);
    fireEvent.click(s.ana.q.getByRole('button', { name: /^Çay, ₺/ }));
    await waitFor(() => expect(s.ana.q.getByLabelText('Kalan')).toHaveTextContent('₺15,00'), UZUN);
    await nakitAl(s.ana);
    await waitFor(async () => expect(ozet(await odemeler(s.ana, id))).toEqual([[ANA, 4000], [UCUNCU, 3000], [ANA, 1500]]), UZUN);
  });
});
