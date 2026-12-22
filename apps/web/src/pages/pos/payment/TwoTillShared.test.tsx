/**
 * Kesintide iki kasanın aynı hesaba para alması, iki gerçek ekranla: aynı anda
 * onay, 35 + 25, yanıtı kaybolan kayıt, 20 sığarken alınan 30, ulaşılamayan ve
 * ekranı kilitli ana kasa. Kural: kayıtlı toplam hesabı aşmaz, alınmış nakit
 * kaybolmaz, aynı işlem kimliği bir kez sayılır (docs/pos-cevrimdisi.md §24).
 */
import { act, fireEvent, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  adisyon, ANA, ayir, basariEkrani, bekle, bekleyeniAc, fazlaUyarisi, IKINCI, karar, kes, kesinKayit, nakitAl, nakitPenceresi,
  odemeler, onayla, ozet, pencereKapandi, type Sahne, sahne, toplam, tutarYaz, UCUNCU, uyarilar,
} from '../twoTillTestKit';

vi.setConfig({ testTimeout: 120_000 });
const UZUN = { timeout: 30_000 };

let s: Sahne;
afterEach(() => s?.bitir());

/** İkinci kasanın açtığı ₺60,00 hesap iki ekranda da açık. */
async function ikiEkranda() {
  s = await sahne({ ikinci: true });
  await kes(s);
  const id = await adisyon(s.ikinci!, ['Tost'], '₺60,00');
  await bekleyeniAc(s.ana, '₺60,00');
  return id;
}

describe('iki ekran, aynı ₺60,00 hesap', () => {
  it.each([['ikinci kasa', true], ['ana kasa', false]])('iki kasiyer aynı anda onaylar (önce %s): para bir kez yazılır, öteki kasa başarı görmez', async (_ad, onceIkinci) => {
    const id = await ikiEkranda();
    const ikinci = s.ikinci!;
    const a = await nakitPenceresi(s.ana);
    const b = await nakitPenceresi(ikinci);
    act(() => {
      for (const p of onceIkinci ? [b, a] : [a, b]) onayla(p);
    });
    await karar(s.ana, id);
    await karar(ikinci, id);
    await waitFor(async () => expect(ozet(await odemeler(s.ana, id))).toHaveLength(1), UZUN);
    await bekle(1_000);
    expect(toplam(await odemeler(s.ana, id))).toBe(6000);
    expect([s.ana, ikinci].filter((k) => basariEkrani(k))).toHaveLength(1);
    expect(s.kabuk.isler.filter((i) => i.ok)).toHaveLength(1);
    s.srv.net.down = false;
    await waitFor(() => expect(s.srv.tickets.get(id)).toMatchObject({ status: 'PAID', paidTotal: 6000 }), { timeout: 40_000 });
    await bekle(500);
    expect(s.srv.paymentsByOp.size).toBe(1);
  });

  it('ikinci kasa ₺35,00 alır, ana kasa tam kalan ₺25,00 ile kapatır', async () => {
    const id = await ikiEkranda();
    await nakitAl(s.ikinci!, '35');
    await waitFor(async () => expect(ozet(await odemeler(s.ana, id))).toEqual([[IKINCI, 3500]]), UZUN);
    await waitFor(() => expect(s.ana.q.getByLabelText('Kalan')).toHaveTextContent('₺25,00'), UZUN);
    const pencere = await nakitPenceresi(s.ana);
    expect(within(pencere).getByLabelText('Ödenecek tutar')).toHaveTextContent('₺25,00');
    onayla(pencere);
    await waitFor(() => expect(basariEkrani(s.ana)).toBeInTheDocument(), UZUN);
    expect(ozet(await odemeler(s.ana, id))).toEqual([[IKINCI, 3500], [ANA, 2500]]);
    expect(fazlaUyarisi(s.ana, '₺')).toEqual([]);
    expect(await ayir(s, id, UCUNCU, 100, 100)).toMatchObject({ result: 'rejected' });
  });

  it('ana kasa ₺35,00 alır, ikinci kasa eski ₺60,00 yerine ₺25,00 ile kapatır', async () => {
    const id = await ikiEkranda();
    const ikinci = s.ikinci!;
    const eski = await nakitPenceresi(ikinci);
    await nakitAl(s.ana, '35');
    await waitFor(async () => expect(ozet(await odemeler(s.ana, id))).toEqual([[ANA, 3500]]), UZUN);
    if (eski.isConnected) onayla(eski);
    await bekle(1_000);
    expect(await odemeler(ikinci, id)).toEqual([]);
    const kapat = within(eski).queryByRole('button', { name: /^Vazgeç/ });
    if (kapat) fireEvent.click(kapat);
    await pencereKapandi(ikinci);
    await waitFor(() => expect(ikinci.q.getByLabelText('Kalan')).toHaveTextContent('₺25,00'), UZUN);
    const yeni = await nakitPenceresi(ikinci);
    expect(within(yeni).getByLabelText('Ödenecek tutar')).toHaveTextContent('₺25,00');
    onayla(yeni);
    await waitFor(() => expect(basariEkrani(ikinci)).toBeInTheDocument(), UZUN);
    await waitFor(async () => expect(ozet(await odemeler(s.ana, id))).toEqual([[ANA, 3500], [IKINCI, 2500]]), UZUN);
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
});

describe('yanıtı kaybolan kayıt', () => {
  it('kesin kaydın yanıtı üst üste kaybolur: aynı numarayla yeniden gider, ana kasada ve bulutta bir kez sayılır', async () => {
    s = await sahne({ ikinci: true });
    await kes(s);
    const ikinci = s.ikinci!;
    const id = await adisyon(ikinci, ['Tost'], '₺60,00');
    let kayip = 0;
    s.kabuk.yanitKayip = (cmd) => cmd.type === 'PAY' && !cmd.reserve && kayip++ < 2;
    await nakitAl(ikinci);
    await waitFor(() => expect(basariEkrani(ikinci)).toBeInTheDocument(), UZUN);
    const giden = () => s.kabuk.giden.filter((e) => e.cmd?.type === 'PAY' && !e.cmd.reserve).map((e) => e.opId);
    await waitFor(() => expect(giden().length).toBeGreaterThanOrEqual(3), { timeout: 60_000 });
    expect(new Set(giden()).size).toBe(1);
    expect(await odemeler(s.ana, id)).toEqual([{ opId: giden()[0], kasa: IKINCI, tutar: 6000, kart: false }]);
    s.srv.net.down = false;
    await waitFor(() => expect(s.srv.tickets.get(id)).toMatchObject({ status: 'PAID', paidTotal: 6000 }), { timeout: 40_000 });
    await bekle(500);
    expect(s.srv.paymentsByOp.size).toBe(1);
  });
});

describe('ana kasaya ulaşılamaz ya da ekranı kilitli', () => {
  it('ana kasa hiç yanıt vermezse ödeme ikinci kasada bir kez bekler, kasiyer bilgi alır, ana kasa dönünce bir kez işlenir', async () => {
    s = await sahne({ ikinci: true });
    await kes(s);
    const ikinci = s.ikinci!;
    const id = await adisyon(ikinci, ['Tost'], '₺60,00');
    s.kabuk.istekKayip = () => true;
    await nakitAl(ikinci);
    await waitFor(() => expect(uyarilar(ikinci).join(' ')).toMatch(/Ana kasaya ulaşılamadı: ödeme bu cihazda bekliyor/), UZUN);
    await waitFor(async () => expect(ozet(await odemeler(ikinci, id))).toEqual([[IKINCI, 6000]]), UZUN);
    expect(await odemeler(s.ana, id)).toEqual([]);
    s.kabuk.istekKayip = () => false;
    await waitFor(async () => expect(ozet(await odemeler(s.ana, id))).toEqual([[IKINCI, 6000]]), { timeout: 60_000 });
    await bekle(1_000);
    expect(ozet(await odemeler(s.ana, id))).toEqual([[IKINCI, 6000]]);
    expect(ozet(await odemeler(ikinci, id))).toEqual([[IKINCI, 6000]]);
  });

  it('ana kasanın ekranı kilitliyken ikinci kasa hesabı ana kasadan geçirerek öder', async () => {
    s = await sahne({ ikinci: true });
    await kes(s);
    const ikinci = s.ikinci!;
    const once = await adisyon(ikinci, ['Çay'], '₺15,00');
    fireEvent.click(s.ana.q.getByRole('button', { name: 'Ekranı kilitle' }));
    await s.ana.q.findByRole('button', { name: /Ali Demir/ }, UZUN);
    // Kilitten sonra eklenen ürün de ana kasada fiyatlanır.
    fireEvent.click(ikinci.q.getByRole('button', { name: /^Tost, ₺/ }));
    await waitFor(() => expect(s.kabuk.yayin(once)).toMatchObject({ net: 7500 }), UZUN);
    expect(s.kabuk.yayin(once)!.priceIncomplete).toBeUndefined();
    await nakitAl(ikinci);
    await waitFor(() => expect(basariEkrani(ikinci)).toBeInTheDocument(), UZUN);
    await waitFor(async () => expect(ozet(await odemeler(s.ana, once))).toEqual([[IKINCI, 7500]]), UZUN);
    expect(s.kabuk.giden.filter((e) => e.cmd?.reserve)).toHaveLength(1);
    expect(uyarilar(ikinci).join(' ')).not.toMatch(/ulaşılamadı|doğrulanamadı/);
  });

  it('kilitli ana kasada başka kasanın ayırması da korunur: iki kasa aynı parayı alamaz', async () => {
    s = await sahne({ ikinci: true });
    await kes(s);
    const id = await adisyon(s.ikinci!, ['Tost'], '₺60,00');
    fireEvent.click(s.ana.q.getByRole('button', { name: 'Ekranı kilitle' }));
    await s.ana.q.findByRole('button', { name: /Ali Demir/ }, UZUN);
    expect(await ayir(s, id, UCUNCU, 6000, 6000)).toMatchObject({ result: 'accepted' });
    const pencere = await nakitPenceresi(s.ikinci!);
    tutarYaz(pencere, '60');
    onayla(pencere);
    await karar(s.ikinci!, id);
    expect(await odemeler(s.ikinci!, id)).toEqual([]);
    expect(await kesinKayit(s, id, UCUNCU, 6000, 6000)).toMatchObject({ result: 'accepted' });
    expect(ozet(await odemeler(s.ana, id))).toEqual([[UCUNCU, 6000]]);
  });
});
