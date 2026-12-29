/**
 * Kesintide aynı ana kasaya bağlı kasalar, bugün doğru çalışan davranış: parça
 * parça ödeme, vazgeçme, yazıcı hatası, yolda kaybolan yanıt, süresi dolan
 * ayırma, farklı adisyonlar ve kart. Gerçek satış ekranı, gerçek kalıcı kuyruk
 * ve gerçek ana kasa ile (docs/pos-cevrimdisi.md §24).
 */
import { pkg } from '../offlineTestKit';
import { parseCommandRequest } from '../offline/hub/protocol';
import { fireEvent, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  adisyon, ANA, ayir, basariEkrani, baskaKasaninAdisyonu, bekle, bekleyeniAc, fazlaUyarisi, gonder, IKINCI, istek, kes, kesinKayit, mesgulUyarisi, nakitAl, nakitPenceresi,
  odemeler, onayla, ozet, pencereKapandi, type Sahne, sahne, toplam, tutarYaz, UCUNCU, uyarilar,
  tekFisKontrolu, YAZICI,
} from '../twoTillTestKit';

vi.setConfig({ testTimeout: 120_000 });
const UZUN = { timeout: 30_000 };

let s: Sahne;
afterEach(() => s?.bitir());

describe('iki kasa, aynı adisyon: kesintide nakit', () => {
  it('iki kasanın toplamı hesaba sığan parça ödemeleri sırayla kabul edilir', async () => {
    s = await sahne();
    await kes(s);
    const id = await adisyon(s.ana, ['Tost'], '₺60,00');
    expect(await ayir(s, id, IKINCI, 2000, 6000)).toMatchObject({ result: 'accepted' });
    expect(await kesinKayit(s, id, IKINCI, 2000, 6000)).toMatchObject({ result: 'accepted' });

    // Ana kasa yeni kalanı görür ve bir parça alır.
    await waitFor(() => expect(s.ana.q.getByLabelText('Kalan')).toHaveTextContent('₺40,00'), UZUN);
    const pencere = await nakitPenceresi(s.ana);
    expect(within(pencere).getByLabelText('Ödenecek tutar')).toHaveTextContent('₺40,00');
    tutarYaz(pencere, '15');
    onayla(pencere);
    await waitFor(async () => expect(ozet(await odemeler(s.ana, id))).toEqual([[IKINCI, 2000], [ANA, 1500]]), UZUN);
    await waitFor(() => expect(s.ana.q.getByLabelText('Kalan')).toHaveTextContent('₺25,00'), UZUN);

    await pencereKapandi(s.ana);
    // Ana kasanın ödemesi bitti: öbür kasa beklemeden kalanı alır.
    expect(await ayir(s, id, IKINCI, 2500, 2500)).toMatchObject({ result: 'accepted' });
    expect(await kesinKayit(s, id, IKINCI, 2500, 2500)).toMatchObject({ result: 'accepted' });
    expect(toplam(await odemeler(s.ana, id))).toBe(6000);
    // Hesap ödendi: üçüncü kasa artık para alamaz.
    expect(await ayir(s, id, UCUNCU, 2500, 2500)).toMatchObject({ result: 'rejected' });
    expect(fazlaUyarisi(s.ana, '₺')).toEqual([]);
  });

  it('ana kasa parça ödemenin fişini basarken öbür kasadan sığan ödeme gelirse ikisi de yazılır', async () => {
    s = await sahne();
    await kes(s);
    const id = await adisyon(s.ana, ['Tost'], '₺60,00');
    s.kabuk.yazici = 'tut';
    await nakitAl(s.ana, '20');
    await waitFor(() => expect(s.kabuk.tutulan).toHaveLength(1), UZUN);
    expect(await kesinKayit(s, id, IKINCI, 3000, 6000)).toMatchObject({ result: 'accepted' });
    await s.kabuk.birak();
    await waitFor(async () => expect(ozet(await odemeler(s.ana, id)).sort()).toEqual([[ANA, 2000], [IKINCI, 3000]]), UZUN);
    await waitFor(() => expect(s.ana.q.getByLabelText('Kalan')).toHaveTextContent('₺10,00'), UZUN);
    await pencereKapandi(s.ana);
    expect(fazlaUyarisi(s.ana, '₺')).toEqual([]);
    expect(await ayir(s, id, IKINCI, 1000, 1000)).toMatchObject({ result: 'accepted' });
  });

  it('ana kasa art arda iki parça alırsa kendi ödemesi kendisini bekletmez; hesap kapanır', async () => {
    s = await sahne();
    await kes(s);
    const id = await adisyon(s.ana, ['Tost'], '₺60,00');
    await nakitAl(s.ana, '20');
    await waitFor(async () => expect(ozet(await odemeler(s.ana, id))).toEqual([[ANA, 2000]]), UZUN);
    await waitFor(() => expect(s.ana.q.getByLabelText('Kalan')).toHaveTextContent('₺40,00'), UZUN);
    await pencereKapandi(s.ana);
    await nakitAl(s.ana);
    await waitFor(() => expect(basariEkrani(s.ana)).toBeInTheDocument(), UZUN);
    expect(ozet(await odemeler(s.ana, id))).toEqual([[ANA, 2000], [ANA, 4000]]);
    expect(mesgulUyarisi(s.ana)).toEqual([]);
    expect(fazlaUyarisi(s.ana, '₺')).toEqual([]);
  });

  it('ana kasa ödeme penceresinden vazgeçerse öbür kasa hemen ödeme alır', async () => {
    s = await sahne();
    await kes(s);
    const id = await adisyon(s.ana, ['Tost'], '₺60,00');
    const pencere = await nakitPenceresi(s.ana);
    fireEvent.click(within(pencere).getByRole('button', { name: /^Vazgeç/ }));
    await waitFor(() => expect(s.ana.q.queryByRole('dialog', { name: 'Nakit ile ödeme' })).not.toBeInTheDocument(), UZUN);
    expect(await ayir(s, id, IKINCI, 6000, 6000)).toMatchObject({ result: 'accepted' });
    const opId = crypto.randomUUID();
    expect(await kesinKayit(s, id, IKINCI, 6000, 6000, opId)).toMatchObject({ result: 'accepted' });
    expect(ozet(await odemeler(s.ana, id))).toEqual([[IKINCI, 6000]]);
    // İkinci kasa yalnız çekmeceyi açtı. Ana kasa sadece bu ödemeye ait tek fişi basar.
    await tekFisKontrolu(s, id, opId);
  });

  it('ikinci kasa fişi de bastıysa ana kasa ne fişi tekrarlar ne çekmeceyi açar', async () => {
    s = await sahne();
    await kes(s);
    const id = await adisyon(s.ana, ['Tost'], '₺60,00');
    expect(await ayir(s, id, IKINCI, 6000, 6000)).toMatchObject({ result: 'accepted' });
    const request = istek(id, IKINCI, { tutar: 6000, kalan: 6000, ek: { localPrinted: ['DRAWER', `${YAZICI}:RECEIPT`] } });
    expect((await gonder(s, request)).body).toMatchObject({ result: 'accepted' });
    expect(ozet(await odemeler(s.ana, id))).toEqual([[IKINCI, 6000]]);
    expect(s.kabuk.isler).toEqual([]);
  });

  it('ana kasanın yazıcısı basamazsa alınan para kaybolmaz ve öbür kasa kalanı hemen alır', async () => {
    s = await sahne();
    await kes(s);
    const id = await adisyon(s.ana, ['Tost'], '₺60,00');
    s.kabuk.yazici = 'hata';
    await nakitAl(s.ana, '20');
    await waitFor(async () => expect(ozet(await odemeler(s.ana, id))).toEqual([[ANA, 2000]]), UZUN);
    expect(s.kabuk.isler).toEqual([expect.objectContaining({ ok: false })]);
    await waitFor(() => expect(s.ana.q.getByLabelText('Kalan')).toHaveTextContent('₺40,00'), UZUN);
    await pencereKapandi(s.ana);
    expect(await ayir(s, id, IKINCI, 4000, 4000)).toMatchObject({ result: 'accepted' });
    expect(await kesinKayit(s, id, IKINCI, 4000, 4000)).toMatchObject({ result: 'accepted' });
    expect(toplam(await odemeler(s.ana, id))).toBe(6000);
  });

  it('öbür kasa ayırıp kaybolursa süre dolunca öbür kasalar ve ana kasa uyarısız alır; geç gelen para kaydı ne kaybolur ne ikilenir', async () => {
    s = await sahne();
    await kes(s);
    const id = await adisyon(s.ana, ['Tost'], '₺60,00');
    expect(await ayir(s, id, IKINCI, 6000, 6000)).toMatchObject({ result: 'accepted' });
    expect(await ayir(s, id, UCUNCU, 1000, 6000)).toMatchObject({ result: 'rejected', code: 'PAY_BUSY' });
    s.ileri(80_000);
    await bekle(200);
    expect(await ayir(s, id, UCUNCU, 1000, 6000)).toMatchObject({ result: 'accepted' });
    expect(await kesinKayit(s, id, UCUNCU, 1000, 6000)).toMatchObject({ result: 'accepted' });
    await waitFor(() => expect(s.ana.q.getByLabelText('Kalan')).toHaveTextContent('₺50,00'), UZUN);
    await nakitAl(s.ana, '20');
    await waitFor(async () => expect(ozet(await odemeler(s.ana, id))).toEqual([[UCUNCU, 1000], [ANA, 2000]]), UZUN);
    expect(mesgulUyarisi(s.ana)).toEqual([]);
    // Öbür kasa parayı almıştı; kaydı geç gelir, yanıtını alamaz ve aynı kimlikle yeniden gönderir.
    const kayit = istek(id, IKINCI, { tutar: 6000, kalan: 6000 });
    expect((await gonder(s, kayit)).body).toMatchObject({ result: 'accepted' });
    expect((await gonder(s, { ...kayit, requestId: crypto.randomUUID() })).body).toMatchObject({ result: 'duplicate' });
    expect(await odemeler(s.ana, id)).toEqual([
      expect.objectContaining({ kasa: UCUNCU, tutar: 1000 }),
      expect.objectContaining({ kasa: ANA, tutar: 2000 }),
      { opId: kayit.entry.opId, kasa: IKINCI, tutar: 6000, kart: false },
    ]);
  });
});

describe('iki ekran, aynı adisyon', () => {
  it('notlu nakit yalnız metin ve 140 karaktere kadar kabul edilir', () => {
    const accepts = (note: unknown) => parseCommandRequest(istek(crypto.randomUUID(), IKINCI, { tutar: 2500, kalan: 7500, ek: { note } })).ok;
    expect(accepts('ş'.repeat(140))).toBe(true);
    for (const note of ['a'.repeat(141), 12, null, {}, ['x']]) expect(accepts(note)).toBe(false);
  });

  it('notlu nakit ana kasanın kalanına yansır ve tek kayıtla eşitlenir', async () => {
    s = await sahne({ ikinci: true, menu: () => ({ ...pkg, paymentMethods: pkg.paymentMethods.map(m =>
      m.kind === 'CASH' ? { ...m, noteMode: 'REQUIRED', notePresets: ['İlk pay'] } : m) }) });
    await kes(s);
    const ikinci = s.ikinci!;
    const id = await adisyon(ikinci, ['Çay', 'Tost'], '₺75,00');
    const pencere = await nakitPenceresi(ikinci);
    tutarYaz(pencere, '25');
    fireEvent.click(within(pencere).getByRole('button', { name: 'İlk pay' }));
    onayla(pencere);
    await waitFor(async () => expect(ozet(await odemeler(s.ana, id))).toEqual([[IKINCI, 2500]]), UZUN);
    await bekleyeniAc(s.ana, '₺75,00');
    const kalan = await nakitPenceresi(s.ana);
    expect(within(kalan).getByLabelText('Ödenecek tutar')).toHaveTextContent('₺50,00');
    expect(within(kalan).getByRole('button', { name: 'İlk pay' })).toHaveAttribute('aria-pressed', 'false');
    s.srv.net.down = false;
    await waitFor(() => expect(s.srv.applied.filter(c => c.type === 'PAY')).toEqual([
      expect.objectContaining({ note: 'İlk pay', amount: 2500 }),
    ]), UZUN);
    expect(s.srv.paymentsByOp.size).toBe(1);
  });

  it('ikinci kasanın açtığı hesabı iki kasa da kendi ekranından parça parça öder; buluta toplam bir kez gider', async () => {
    s = await sahne({ ikinci: true });
    await kes(s);
    const ikinci = s.ikinci!;
    const id = await adisyon(ikinci, ['Çay', 'Tost'], '₺75,00');
    await nakitAl(ikinci, '25');
    await waitFor(async () => expect(ozet(await odemeler(s.ana, id))).toEqual([[IKINCI, 2500]]), UZUN);
    await bekleyeniAc(s.ana, '₺75,00');
    const pencere = await nakitPenceresi(s.ana);
    expect(within(pencere).getByLabelText('Ödenecek tutar')).toHaveTextContent('₺50,00');
    onayla(pencere);
    await waitFor(() => expect(basariEkrani(s.ana)).toBeInTheDocument(), UZUN);
    expect(ozet(await odemeler(s.ana, id))).toEqual([[IKINCI, 2500], [ANA, 5000]]);
    expect(ozet(await odemeler(ikinci, id))).toEqual([[IKINCI, 2500]]);
    expect(fazlaUyarisi(s.ana, '₺')).toEqual([]);
    s.srv.net.down = false;
    await waitFor(() => expect(s.srv.tickets.get(id)).toMatchObject({ status: 'PAID', paidTotal: 7500 }), { timeout: 40_000 });
    await bekle(500);
    expect(s.srv.paymentsByOp.size).toBe(2);
  });

  it('ikinci kasanın kaydı yolda kalır, ayırmasının süresi dolar ve ana kasa hesabı kapatır: ikinci kasanın aldığı para kendi kuyruğunda kalır, kasiyer uyarılır', async () => {
    s = await sahne({ ikinci: true });
    await kes(s);
    const ikinci = s.ikinci!;
    const id = await adisyon(ikinci, ['Çay', 'Tost'], '₺75,00');
    s.kabuk.istekKayip = (cmd) => cmd.type === 'PAY' && !cmd.reserve;
    await nakitAl(ikinci);
    await waitFor(() => expect(basariEkrani(ikinci)).toBeInTheDocument(), UZUN);
    expect(await odemeler(s.ana, id)).toEqual([]);
    s.ileri(80_000);
    await bekleyeniAc(s.ana, '₺75,00');
    await nakitAl(s.ana);
    await waitFor(() => expect(basariEkrani(s.ana)).toBeInTheDocument(), UZUN);
    expect(mesgulUyarisi(s.ana)).toEqual([]);
    s.kabuk.istekKayip = () => false;
    await waitFor(() => expect(uyarilar(ikinci).join(' ')).toMatch(/yeniden tahsil etmeyin/), { timeout: 40_000 });
    expect(ozet(await odemeler(ikinci, id))).toEqual([[IKINCI, 7500]]);
    expect(ozet(await odemeler(s.ana, id))).toEqual([[ANA, 7500]]);
  });
});

describe('ikinci kasanın ekranı: yanıt yolda kaybolursa', () => {
  it('ayırma yanıtı kaybolur: para alınmaz, bağlantı dönünce kasiyer bir kez tahsil eder', async () => {
    s = await sahne({ ikinci: true });
    await kes(s);
    const ikinci = s.ikinci!;
    const id = await adisyon(ikinci, ['Çay', 'Tost'], '₺75,00');
    s.kabuk.yanitKayip = (cmd) => cmd.reserve === true;
    await nakitAl(ikinci);
    await waitFor(() => expect(uyarilar(ikinci).join(' ')).toContain('kalan tutarı doğrulamadan para almayın'), UZUN);
    expect(await odemeler(ikinci, id)).toEqual([]);
    expect(await odemeler(s.ana, id)).toEqual([]);
    expect(s.srv.paymentsByOp.size).toBe(0);
    s.kabuk.yanitKayip = () => false;
    onayla(ikinci.q.getByRole('dialog', { name: 'Nakit ile ödeme' }));
    await waitFor(async () => expect(ozet(await odemeler(ikinci, id))).toEqual([[IKINCI, 7500]]), UZUN);
    await waitFor(async () => expect(ozet(await odemeler(s.ana, id))).toEqual([[IKINCI, 7500]]), { timeout: 40_000 });
    expect((await odemeler(s.ana, id))[0].opId).toBe((await odemeler(ikinci, id))[0].opId);
    s.srv.net.down = false;
    await waitFor(() => expect(s.srv.tickets.get(id)).toMatchObject({ status: 'PAID', paidTotal: 7500 }), { timeout: 40_000 });
    await bekle(500);
    expect(s.srv.paymentsByOp.size).toBe(1);
  });

  it('ödeme kaydının yanıtı kaybolur ve ayırmanın süresi dolar: aynı işlem kimliğiyle yeniden gider, bir kez sayılır', async () => {
    s = await sahne({ ikinci: true });
    await kes(s);
    const ikinci = s.ikinci!;
    const id = await adisyon(ikinci, ['Çay', 'Tost'], '₺75,00');
    let kayip = 0;
    s.kabuk.yanitKayip = (cmd) => cmd.type === 'PAY' && !cmd.reserve && kayip++ < 1;
    await nakitAl(ikinci, '30');
    await waitFor(() => expect(kayip).toBe(1), UZUN);
    s.ileri(80_000);
    const gidenler = () => s.kabuk.giden.filter((e) => e.cmd?.type === 'PAY' && !e.cmd.reserve).map((e) => e.opId);
    await waitFor(() => expect(gidenler().length).toBeGreaterThanOrEqual(2), { timeout: 40_000 });
    expect(new Set(gidenler()).size).toBe(1);
    await bekle(500);
    expect(await odemeler(s.ana, id)).toEqual([{ opId: gidenler()[0], kasa: IKINCI, tutar: 3000, kart: false }]);
    expect(ozet(await odemeler(ikinci, id))).toEqual([[IKINCI, 3000]]);
    // Kalan bir kez düşer: üçüncü kasa tam ₺45,00 alabilir.
    expect(await ayir(s, id, UCUNCU, 4500, 4500)).toMatchObject({ result: 'accepted' });
  });
});

describe('farklı adisyonlar ve kart', () => {
  it('bir adisyondaki ödeme öbür adisyonu bekletmez', async () => {
    s = await sahne();
    await kes(s);
    const b = await baskaKasaninAdisyonu(s, IKINCI);
    const c = await baskaKasaninAdisyonu(s, UCUNCU);
    const a = await adisyon(s.ana, ['Tost'], '₺60,00');
    // Öbür kasa kendi adisyonunda ödeme alırken ana kasa kendi adisyonunda uyarısız alır.
    expect(await ayir(s, b, IKINCI, 6000, 6000)).toMatchObject({ result: 'accepted' });
    expect(await ayir(s, c, UCUNCU, 6000, 6000)).toMatchObject({ result: 'accepted' });
    s.kabuk.yazici = 'tut';
    await nakitAl(s.ana);
    await waitFor(() => expect(s.kabuk.tutulan).toHaveLength(1), UZUN);
    expect(mesgulUyarisi(s.ana)).toEqual([]);
    // Ana kasa fişini basarken öbür adisyonun ödemesi tamamlanır.
    expect(await ayir(s, b, IKINCI, 6000, 6000)).toMatchObject({ result: 'accepted' });
    expect(await kesinKayit(s, b, IKINCI, 6000, 6000)).toMatchObject({ result: 'accepted' });
    await s.kabuk.birak();
    await s.ana.q.findByRole('dialog', { name: 'Ödeme alındı' }, UZUN);
    expect(ozet(await odemeler(s.ana, a))).toEqual([[ANA, 6000]]);
    expect(ozet(await odemeler(s.ana, b))).toEqual([[IKINCI, 6000]]);
  });

  it('kart: ana kasa kendi "sonra eşle" kartını bir kez yazar; başka kasanın kartı ana kasadan geçmez', async () => {
    s = await sahne({ kartSonra: true });
    await kes(s);
    const id = await adisyon(s.ana, ['Tost'], '₺60,00');
    for (const ayirma of [true, false]) {
      const r = await gonder(s, istek(id, IKINCI, { tutar: 6000, kalan: 6000, ayir: ayirma, ek: { matchLater: true } }));
      expect(r.status === 200 ? r.body.result : 'rejected').toBe('rejected');
    }
    expect(await odemeler(s.ana, id)).toEqual([]);
    onayla(await nakitPenceresi(s.ana, 'Kredi kartı'));
    await waitFor(() => expect(basariEkrani(s.ana)).toBeInTheDocument(), UZUN);
    expect(await odemeler(s.ana, id)).toEqual([expect.objectContaining({ kasa: ANA, tutar: 6000, kart: true })]);
  });
});
