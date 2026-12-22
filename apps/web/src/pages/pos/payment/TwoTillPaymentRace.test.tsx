/**
 * Kesintide iki kasanın aynı hesaba aynı anda ödeme alması. Beklenen: ana kasa
 * öbür kasanın süren ödemesini görür ve kendi ödemesini fiş çıkmadan duyurur;
 * kasiyerin açık kararı olmadan ikinci para alınmaz; fazla tahsilat başarı gibi
 * gösterilmez. Gerçek satış ekranı, gerçek kalıcı kuyruk ve gerçek ana kasa ile;
 * yalnız ekranda görüneni, kuyruğu ve ana kasanın yanıtlarını sınar.
 */
import { act, fireEvent, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  adisyon, ANA, ayir, basariEkrani, bekle, degistiUyarisi, fazlaUyarisi, gonder, IKINCI, istek, karar, kaydedilmediUyarisi, type Kasa, kes, kesinKayit, mesgulUyarisi, nakitAl, nakitPenceresi,
  odemeler, onayla, ozet, pencereKapandi, type Sahne, sahne, toplam, UCUNCU, uyarilar, vazgec, yarimKalaniKapat,
} from '../twoTillTestKit';

vi.setConfig({ testTimeout: 120_000 });
const UZUN = { timeout: 20_000 };

let s: Sahne;
afterEach(() => s?.bitir());

const yineDeAl = (kasa: Kasa) => kasa.q.findByRole('button', { name: 'Yine de al' }, UZUN);

/** Ana kasada ₺60,00 adisyon, kesinti sürüyor. */
async function anaKasada(o: Parameters<typeof sahne>[0] = {}) {
  s = await sahne(o);
  await kes(s);
  return adisyon(s.ana, ['Tost'], '₺60,00');
}

describe('öbür kasa ödeme alırken ana kasa', () => {
  it('ana kasa uyarılır, karar vermeden para yazılmaz; vazgeçince öbür kasa ödemesini bitirir', async () => {
    const id = await anaKasada();
    expect(await ayir(s, id, IKINCI, 6000, 6000)).toMatchObject({ result: 'accepted' });
    await nakitAl(s.ana);
    await karar(s.ana, id);
    expect(ozet(await odemeler(s.ana, id))).toEqual([]);
    expect(mesgulUyarisi(s.ana)).not.toEqual([]);
    expect(basariEkrani(s.ana)).not.toBeInTheDocument();
    expect(s.kabuk.isler).toEqual([]); // fiş ve çekmece yok
    await vazgec(s.ana);
    expect(await kesinKayit(s, id, IKINCI, 6000, 6000)).toMatchObject({ result: 'accepted' });
    await bekle(300);
    expect(ozet(await odemeler(s.ana, id))).toEqual([[IKINCI, 6000]]);
  });

  it('ana kasa öbür kasanın süren ayırmasını kendi düğmesiyle atlayamaz; öbür kasa bitirince fazla para alınmaz', async () => {
    const id = await anaKasada();
    expect(await ayir(s, id, IKINCI, 6000, 6000)).toMatchObject({ result: 'accepted' });
    await nakitAl(s.ana);
    await karar(s.ana, id);
    expect(mesgulUyarisi(s.ana)).not.toEqual([]);
    expect(s.ana.q.queryByRole('button', { name: 'Yine de al' })).not.toBeInTheDocument();
    expect(await kesinKayit(s, id, IKINCI, 6000, 6000)).toMatchObject({ result: 'accepted' });
    await bekle(300);
    expect(ozet(await odemeler(s.ana, id))).toEqual([[IKINCI, 6000]]);
    expect(s.kabuk.isler).toEqual([]);
  });

  it('öbür kasa ₺20,00 alıp bitirince ana kasa güncel kalan ₺40,00 tutarını bir kez alır', async () => {
    const id = await anaKasada();
    expect(await ayir(s, id, IKINCI, 6000, 6000)).toMatchObject({ result: 'accepted' });
    await nakitAl(s.ana);
    await karar(s.ana, id);
    expect(ozet(await odemeler(s.ana, id))).toEqual([]);
    expect(mesgulUyarisi(s.ana).join(' ')).toContain('Kasa 2');
    await vazgec(s.ana);
    expect(await kesinKayit(s, id, IKINCI, 2000, 6000)).toMatchObject({ result: 'accepted' });
    await waitFor(() => expect(s.ana.q.getByLabelText('Kalan')).toHaveTextContent('₺40,00'), UZUN);
    await nakitAl(s.ana);
    await waitFor(() => expect(basariEkrani(s.ana)).toBeInTheDocument(), UZUN);
    await bekle(300);
    expect(ozet(await odemeler(s.ana, id))).toEqual([[IKINCI, 2000], [ANA, 4000]]);
    expect(s.kabuk.isler).toHaveLength(1);
  });

  it('öbür kasa bitirmezse uyarı süreyle kalkar: ana kasa sonra uyarısız alır', async () => {
    const id = await anaKasada();
    expect(await ayir(s, id, IKINCI, 6000, 6000)).toMatchObject({ result: 'accepted' });
    await nakitAl(s.ana);
    await karar(s.ana, id);
    expect(ozet(await odemeler(s.ana, id))).toEqual([]);
    expect(mesgulUyarisi(s.ana)).not.toEqual([]);
    await vazgec(s.ana);
    s.ileri(80_000);
    await bekle(200);
    await nakitAl(s.ana);
    await waitFor(async () => expect(ozet(await odemeler(s.ana, id))).toEqual([[ANA, 6000]]), UZUN);
    await waitFor(() => expect(basariEkrani(s.ana)).toBeInTheDocument(), UZUN);
  });

  it('ana kasanın penceresi açıkken öbür kasa ₺30,00 alırsa ana kasa eski tutarı almaz', async () => {
    const id = await anaKasada();
    const pencere = await nakitPenceresi(s.ana);
    expect(await kesinKayit(s, id, IKINCI, 3000, 6000)).toMatchObject({ result: 'accepted' });
    onayla(pencere);
    await karar(s.ana, id);
    expect(ozet(await odemeler(s.ana, id))).toEqual([[IKINCI, 3000]]);
    expect(degistiUyarisi(s.ana)).not.toEqual([]);
    expect(basariEkrani(s.ana)).not.toBeInTheDocument();
  });

  it('kart: öbür kasa nakit alırken ana kasanın "sonra eşle" kartı da uyarısız yazılmaz', async () => {
    const id = await anaKasada({ kartSonra: true });
    expect(await ayir(s, id, IKINCI, 6000, 6000)).toMatchObject({ result: 'accepted' });
    onayla(await nakitPenceresi(s.ana, 'Kredi kartı'));
    await karar(s.ana, id);
    // Kart cihazda çekilmiş olabilir: kayıt karara bırakılır ya da uyarıyla bir kez yazılır.
    expect(mesgulUyarisi(s.ana)).not.toEqual([]);
    expect(basariEkrani(s.ana)).not.toBeInTheDocument();
    expect([[], [[ANA, 6000]]]).toContainEqual(ozet(await odemeler(s.ana, id)));
  });
});

describe('ana kasa fişini basarken öbür kasa', () => {
  it('öbür kasa "ödeme alınıyor" ya da "kalan değişti" yanıtı alır; ana kasa bitince kalanı alabilir', async () => {
    const id = await anaKasada();
    s.kabuk.yazici = 'tut';
    await nakitAl(s.ana, '20');
    await waitFor(() => expect(s.kabuk.tutulan).toHaveLength(1), UZUN);
    const r = await ayir(s, id, IKINCI, 6000, 6000);
    await s.kabuk.birak();
    expect(r).toMatchObject({ result: 'rejected', code: expect.stringMatching(/^PAY_(BUSY|STALE)$/) });
    await waitFor(async () => expect(ozet(await odemeler(s.ana, id))).toEqual([[ANA, 2000]]), UZUN);
    await waitFor(() => expect(s.ana.q.getByLabelText('Kalan')).toHaveTextContent('₺40,00'), UZUN);
    await pencereKapandi(s.ana);
    expect(await ayir(s, id, IKINCI, 4000, 4000)).toMatchObject({ result: 'accepted' });
    expect(await kesinKayit(s, id, IKINCI, 4000, 4000)).toMatchObject({ result: 'accepted' });
    expect(toplam(await odemeler(s.ana, id))).toBe(6000);
  });

  it('öbür kasa o sırada ₺30,00 alırsa ikisi sessizce kabul edilmez: ya kaydı geri çevrilir ya da ana kasa "Ödeme alındı" yerine uyarı görür', async () => {
    const id = await anaKasada();
    s.kabuk.yazici = 'tut';
    await nakitAl(s.ana);
    await waitFor(() => expect(s.kabuk.tutulan).toHaveLength(1), UZUN);
    // Öbür kasa uyarıya rağmen aldı. Ana kasa kaydı alır; hesabı kapanmış sayıyorsa geri çevirir ve para öbür kasanın kuyruğunda kalır.
    const r = await kesinKayit(s, id, IKINCI, 3000, 6000);
    await s.kabuk.birak();
    if (r.result === 'rejected') {
      expect(r.code).toBe('TICKET_CLOSED');
      await waitFor(async () => expect(ozet(await odemeler(s.ana, id))).toEqual([[ANA, 6000]]), UZUN);
      return;
    }
    await waitFor(() => expect(!!basariEkrani(s.ana) || fazlaUyarisi(s.ana, '₺30,00').length > 0 || degistiUyarisi(s.ana).length > 0).toBe(true), UZUN);
    await bekle(300);
    expect(basariEkrani(s.ana)).not.toBeInTheDocument();
    const alinan = await odemeler(s.ana, id);
    expect(ozet(alinan)).toContainEqual([IKINCI, 3000]);
    // Ana kasanın parası da yazıldıysa fazlası tutarıyla söylenir; yazılmadıysa hesabın değiştiği söylenir.
    if (toplam(alinan) > 6000) expect(fazlaUyarisi(s.ana, '₺30,00')).not.toEqual([]);
    else expect(degistiUyarisi(s.ana)).not.toEqual([]);
  });

  it.each([['tam', undefined, '₺60,00'], ['sığmayan kısmi', '40', '₺40,00']])('öbür kasa o sırada ₺30,00 alırsa ana kasanın %s ödemesi yazılmaz: tutar, geçersiz fiş ve iade açıkça yazar, yeni kalan alınabilir', async (_ad, yazilan, metin) => {
    const id = await anaKasada();
    s.kabuk.yazici = 'tut';
    await nakitAl(s.ana, yazilan);
    await waitFor(() => expect(s.kabuk.tutulan).toHaveLength(1), UZUN);
    // Öbür kasa uyarıya rağmen parayı aldı: gerçek nakit reddedilmez.
    expect(await kesinKayit(s, id, IKINCI, 3000, 6000)).toMatchObject({ result: 'accepted' });
    await s.kabuk.birak();
    await waitFor(() => expect(kaydedilmediUyarisi(s.ana)).not.toEqual([]), UZUN);
    const uyari = kaydedilmediUyarisi(s.ana).join(' ');
    expect(uyari).toContain(metin);
    expect(uyari).toMatch(/fiş geçersiz/);
    expect(uyari).toMatch(/geri verin/);
    expect(basariEkrani(s.ana)).not.toBeInTheDocument();
    expect(ozet(await odemeler(s.ana, id))).toEqual([[IKINCI, 3000]]);
    await vazgec(s.ana);
    await yarimKalaniKapat(s.ana, metin);
    await waitFor(() => expect(s.ana.q.getByLabelText('Kalan')).toHaveTextContent('₺30,00'), UZUN);
    await nakitAl(s.ana);
    await waitFor(() => expect(basariEkrani(s.ana)).toBeInTheDocument(), UZUN);
    expect(ozet(await odemeler(s.ana, id))).toEqual([[IKINCI, 3000], [ANA, 3000]]);
  });

  it('sayfa basım sürerken kapanırsa açılan çekmecenin ödemesi yeniden açılışta kuyrukta ya da uyarıda görünür', async () => {
    const id = await anaKasada();
    s.kabuk.yazici = 'tut';
    await nakitAl(s.ana);
    await waitFor(() => expect(s.kabuk.tutulan).toHaveLength(1), UZUN); // iş yazıcıya gitti, çekmece açıldı
    s.ana.kapat();
    const yeni = s.yenidenAc(s.ana);
    await yeni.q.findByRole('button', { name: /^Tost, ₺/ }, UZUN);
    // Yarıda kalan basım üç saniyede bir aranır; bu sürede görünen her uyarı sayılır.
    const uyari: string[] = [];
    for (let i = 0; i < 20; i += 1) {
      uyari.push(...uyarilar(yeni).filter((t) => /₺60,00|ödeme|tahsil/i.test(t)));
      await bekle(200);
    }
    const kayitli = ozet(await odemeler(yeni, id));
    await s.kabuk.birak(); // kapanan sayfanın beklemesi testten sonra sürmesin
    expect(kayitli.length + uyari.length).toBeGreaterThan(0);
    if (kayitli.length) expect(kayitli).toEqual([[ANA, 6000]]);
  });
});

describe('iki kasa aynı anda', () => {
  it.each([
    ['öbür kasanın isteği önce', true],
    ['ana kasanın onayı önce', false],
  ])('%s: yalnız biri parayı alır, öteki uyarılır', async (_ad, onceObur) => {
    const id = await anaKasada();
    const pencere = await nakitPenceresi(s.ana);
    const govde = istek(id, IKINCI, { tutar: 6000, kalan: 6000, ayir: true });
    let yanit!: ReturnType<typeof gonder>;
    act(() => {
      if (!onceObur) onayla(pencere);
      yanit = s.kabuk.anaKasayaBirak(IKINCI, govde);
      if (onceObur) onayla(pencere);
    });
    const obur = (await yanit).body;
    await karar(s.ana, id);
    if (obur.result === 'accepted') await kesinKayit(s, id, IKINCI, 6000, 6000);
    await bekle(300);
    expect(ozet(await odemeler(s.ana, id))).toEqual([[obur.result === 'accepted' ? IKINCI : ANA, 6000]]);
    if (obur.result === 'accepted') expect(mesgulUyarisi(s.ana)).not.toEqual([]);
  });
});

describe('fazla tahsilat', () => {
  it('ana kasada açık duran ₺60,00 hesaba kasalardan ₺90,00 gelirse fazla ₺30,00 uyarıyla yazar', async () => {
    const id = await anaKasada();
    expect(await kesinKayit(s, id, IKINCI, 6000, 6000)).toMatchObject({ result: 'accepted' });
    expect(await kesinKayit(s, id, UCUNCU, 3000, 6000)).toMatchObject({ result: 'accepted' });
    expect(toplam(await odemeler(s.ana, id))).toBe(9000);
    // Bugün yalnız "Ödeme alındı, adisyon açık kaldı" yazar; fazla para görünmez.
    await waitFor(() => expect(fazlaUyarisi(s.ana, '₺30,00')).not.toEqual([]), UZUN);
  });
});

describe('ikinci kasanın ekranı', () => {
  it('başka kasa ödeme alırken uyarı ve "Yine de al" görünür; basınca ödeme bir kez yazılır', async () => {
    s = await sahne({ ikinci: true });
    await kes(s);
    const ikinci = s.ikinci!;
    const id = await adisyon(ikinci, ['Çay', 'Tost'], '₺75,00');
    expect(await ayir(s, id, UCUNCU, 7500, 7500)).toMatchObject({ result: 'accepted' });
    await nakitAl(ikinci);
    await karar(ikinci, id);
    expect(ozet(await odemeler(ikinci, id))).toEqual([]);
    expect(mesgulUyarisi(ikinci).join(' ')).toContain('Kasa 3');
    expect(s.kabuk.isler).toEqual([]);
    const dugme = await yineDeAl(ikinci);
    fireEvent.click(dugme);
    fireEvent.click(dugme);
    await waitFor(() => expect(basariEkrani(ikinci)).toBeInTheDocument(), UZUN);
    await waitFor(async () => expect(ozet(await odemeler(s.ana, id))).toEqual([[IKINCI, 7500]]), UZUN);
    await bekle(300);
    expect(ozet(await odemeler(ikinci, id))).toEqual([[IKINCI, 7500]]);
    expect(s.kabuk.isler).toHaveLength(1);
  });

  it('kendi açtığı adisyonda hesap değiştiyse yeni kalanı öğrenir ve tam o tutarı alabilir', async () => {
    s = await sahne({ ikinci: true });
    await kes(s);
    const ikinci = s.ikinci!;
    const id = await adisyon(ikinci, ['Çay', 'Tost'], '₺75,00');
    const eski = await nakitPenceresi(ikinci);
    expect(within(eski).getByLabelText('Ödenecek tutar')).toHaveTextContent('₺75,00');
    expect(await kesinKayit(s, id, UCUNCU, 3500, 7500)).toMatchObject({ result: 'accepted' });
    onayla(eski);
    await karar(ikinci, id);
    expect(ozet(await odemeler(ikinci, id))).toEqual([]);
    expect(degistiUyarisi(ikinci).join(' ')).toContain('₺40,00');
    await vazgec(ikinci);
    await waitFor(() => expect(ikinci.q.getByLabelText('Kalan')).toHaveTextContent('₺40,00'), UZUN);
    const yeni = await nakitPenceresi(ikinci);
    expect(within(yeni).getByLabelText('Ödenecek tutar')).toHaveTextContent('₺40,00');
    onayla(yeni);
    await waitFor(async () => expect(ozet(await odemeler(s.ana, id))).toEqual([[UCUNCU, 3500], [IKINCI, 4000]]), UZUN);
    await waitFor(() => expect(basariEkrani(ikinci)).toBeInTheDocument(), UZUN);
  });
});
