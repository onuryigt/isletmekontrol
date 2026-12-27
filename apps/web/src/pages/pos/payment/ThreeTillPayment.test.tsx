/**
 * Üç kasa, tek hesap: ikinci kasa ₺75,00 açar, üçüncü kasa bir kısmını ya da tamamını
 * alır, sonra eski tutarla yeniden para istenir. Ana kasa gerçek satış ekranıdır;
 * üçüncü kasa (gerektiğinde ikinci kasa da) yerel ağ mesajlarıyla konuşur.
 *
 * Beklenen: para alınmadan önce eski tutar reddedilir, kalan ₺40,00 alınabilir.
 * Para alındıktan sonra gelen kesin kayıt tasarım gereği reddedilmez (belge §24.1/4);
 * fazlası bulutta kasa farkı olur.
 */
import { act, fireEvent, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { cihazBasinaMenu, menuKutulariniBosalt } from '../cihazMenusu';
import { ITEM_CAY, ITEM_TOST, type Json, pkg } from '../offlineTestKit';
import {
  ANA, adisyon, ayir, bekle, bekleyeniAc, gonder, IKINCI, istek, karar, kes, kesinKayit, type Kasa, nakitPenceresi,
  odemeler, onayla, ozet, type Sahne, sahne, toplam, tutarYaz, UCUNCU, uyarilar, vazgec,
} from '../twoTillTestKit';

vi.mock('../../../lib/posTerminal', async (asil) => cihazBasinaMenu(await asil<Record<string, unknown>>()));

vi.setConfig({ testTimeout: 180_000 });
const UZUN = { timeout: 30_000 };
const MASA = '0d000000-0000-4000-8000-000000000001';

let s: Sahne;
afterEach(() => {
  s?.bitir();
  menuKutulariniBosalt();
});

/** Yanıtın sınanan özeti. */
const y = (r: Json) => (r.result === 'rejected' ? `${r.result} ${r.code}` : r.result);

/** İkinci kasa hesabı ağdan açar: Çay ve Tost, ₺75,00. */
async function uzaktanAc(tableId?: string): Promise<string> {
  const id = crypto.randomUUID();
  const kayit = async (kind: 'OPEN' | 'COMMAND', ek: Json) => {
    const b = istek(id, IKINCI, { tutar: 1, kalan: 1 });
    delete b.entry.cmd;
    expect((await gonder(s, { ...b, entry: { ...b.entry, kind, ...ek } })).body).toMatchObject({ result: 'accepted' });
  };
  await kayit('OPEN', { open: { id, ...(tableId ? { tableId } : {}) } });
  for (const menuItemId of [ITEM_CAY, ITEM_TOST]) await kayit('COMMAND', { cmd: { type: 'ADD_ITEM', menuItemId, quantity: 1 } });
  return id;
}
const cayEkle = async (id: string) => {
  const b = istek(id, IKINCI, { tutar: 1, kalan: 1 });
  b.entry.cmd = { type: 'ADD_ITEM', menuItemId: ITEM_CAY, quantity: 1 };
  expect((await gonder(s, b)).body.result).toBe('accepted');
};
/** Üçüncü kasa: önce ayırma, sonra para alınmış kesin kayıt. */
async function ucuncuAlir(id: string, tutar: number, kalan = 7500) {
  expect(y(await ayir(s, id, UCUNCU, tutar, kalan))).toBe('accepted');
  expect(y(await kesinKayit(s, id, UCUNCU, tutar, kalan))).toBe('accepted');
}
/** Kasiyer ekrandaki tutarla (yazılırsa o tutarla) nakit almayı dener. */
async function dene(k: Kasa, id: string, tutar?: string) {
  const dugme = () => k.q.queryByRole('button', { name: 'Nakit ile öde' }) as HTMLButtonElement | null;
  await waitFor(() => expect(dugme()).toBeEnabled(), { timeout: 5_000 }).catch(() => undefined);
  const b = dugme();
  if (!b || b.disabled) return;
  const p = await nakitPenceresi(k);
  if (tutar) tutarYaz(p, tutar);
  onayla(p);
  await karar(k, id).catch(() => undefined);
}
const kendi = async (k: Kasa, id: string) => (await odemeler(k, id)).filter((p) => p.kasa === k.id).map((p) => p.tutar);
async function yenile(k: Kasa): Promise<Kasa> {
  k.kapat();
  const yeni = s.yenidenAc(k);
  await yeni.q.findByRole('button', { name: /^Tost, ₺/ }, UZUN);
  await bekle(4_000); // görevini ve yayını öğrenmesi için süre
  return yeni;
}

describe('ana kasa mesajları: üçüncü kasa ₺35,00 aldıktan sonra', () => {
  it('eski ₺75,00 ayırması reddedilir, kalan ₺40,00 kabul edilir', async () => {
    s = await sahne();
    await kes(s);
    const id = await uzaktanAc();
    await ucuncuAlir(id, 3500);
    expect(s.kabuk.yayin(id)).toMatchObject({ total: 7500, paid: 3500 });
    expect(y(await ayir(s, id, IKINCI, 7500, 7500))).toBe('rejected PAY_STALE');
    expect(y(await ayir(s, id, IKINCI, 4000, 4000))).toBe('accepted');
    expect(y(await kesinKayit(s, id, IKINCI, 4000, 4000))).toBe('accepted');
    expect(toplam(await odemeler(s.ana, id))).toBe(7500);
  });

  it('üründe seçim kesintide değiştirildiyse (ana kasa yeni fiyatı bilmez) de eski ₺75,00 ayırması reddedilir, kalan ₺40,00 kabul edilir', async () => {
    s = await sahne();
    await kes(s);
    const id = await uzaktanAc();
    const b = istek(id, IKINCI, { tutar: 1, kalan: 1 });
    b.entry.cmd = { type: 'UPDATE_LINE', lineId: s.kabuk.yayin(id)!.lines[0].id, options: [], note: 'demli' };
    expect((await gonder(s, b)).body.result).toBe('accepted');
    await ucuncuAlir(id, 3500);
    const eski = y(await ayir(s, id, IKINCI, 7500, 7500));
    s.ileri(80_000);
    const kalan = y(await ayir(s, id, IKINCI, 4000, 4000));
    expect({ eski, kalan }).toEqual({ eski: 'rejected PAY_STALE', kalan: 'accepted' });
  });

  it.each([
    ['ürün ana kasanın menüsünde yokken', { menu: (t: string) => (t === ANA ? { ...pkg, items: pkg.items.filter((i) => i.id !== ITEM_CAY) } : pkg) }, undefined],
    ['masa hesabında, ana kasada masalı satış kapalıyken', { masasiz: true }, MASA],
  ])('%s de eski ₺75,00 ayırması reddedilir, kalan ₺40,00 kabul edilir', async (_ad, o, masa) => {
    s = await sahne(o);
    await kes(s);
    const id = await uzaktanAc(masa);
    await ucuncuAlir(id, 3500);
    const eski = y(await ayir(s, id, IKINCI, 7500, 7500));
    s.ileri(80_000); // kabul edildiyse ayırması düşsün
    const kalan = y(await ayir(s, id, IKINCI, 4000, 4000));
    expect({ eski, kalan }).toEqual({ eski: 'rejected PAY_STALE', kalan: 'accepted' });
  });

  it.each([
    ['ürün ana kasanın menüsünde yokken', { menu: (t: string) => (t === ANA ? { ...pkg, items: pkg.items.filter((i) => i.id !== ITEM_CAY) } : pkg) }],
    ['ürün menüdeyken', {}],
  ])('hesabın tamamı ödenince eski tutar yeniden ayrılmaz: %s', async (_ad, o) => {
    s = await sahne(o);
    await kes(s);
    const id = await uzaktanAc();
    await ucuncuAlir(id, 7500);
    expect(y(await ayir(s, id, IKINCI, 7500, 7500))).toMatch(/^rejected (PAY_STALE|TICKET_CLOSED)$/);
  });

  it('para alınmış eski ₺75,00 kesin kaydı reddedilmez; internet gelince sunucu ikinci kez saymaz, kayıt incelemede kalır', async () => {
    s = await sahne();
    await kes(s);
    const id = await uzaktanAc();
    await ucuncuAlir(id, 3500);
    expect(y(await kesinKayit(s, id, IKINCI, 7500, 7500))).toBe('accepted');
    expect(ozet(await odemeler(s.ana, id))).toEqual([[UCUNCU, 3500], [IKINCI, 7500]]);
    s.srv.net.down = false;
    await waitFor(() => expect(s.srv.paymentsByOp.size).toBe(1), UZUN);
    await bekle(5_000);
    expect([...s.srv.paymentsByOp.values()].map((p) => p.amount)).toEqual([3500]);
    // Kayıt kaybolmaz: kuyrukta ya da eşitleme raporunda (yönetici çözer) durur.
    expect(uyarilar(s.ana).join(' ') + JSON.stringify(s.srv.reports) + JSON.stringify(await odemeler(s.ana, id))).toMatch(/75,00|7500/);
  });
});

describe('iki kasa aynı anda ve doğru kalması gerekenler', () => {
  it('aynı anda gelen iki ayırmadan yalnız biri kabul edilir; ayırma düşünce tutar serbest kalır', async () => {
    s = await sahne();
    await kes(s);
    const id = await uzaktanAc();
    let r: Json[] = [];
    await act(async () => {
      r = (await Promise.all([IKINCI, UCUNCU].map((k) => s.kabuk.anaKasayaBirak(k, istek(id, k, { tutar: 7500, kalan: 7500, ayir: true }))))).map((x) => x.body);
    });
    expect(r.map(y).sort()).toEqual(['accepted', 'rejected PAY_BUSY']);
    // Vazgeçilen ödeme: ayrı iptal mesajı yoktur, ayırma 75 saniyede düşer.
    s.ileri(80_000);
    const bekleyen = r[0].result === 'accepted' ? UCUNCU : IKINCI;
    expect(y(await ayir(s, id, bekleyen, 7500, 7500))).toBe('accepted');
    expect(await odemeler(s.ana, id)).toEqual([]);
  });

  it('aynı işlem kimliği iki kez gelirse bir kez sayılır', async () => {
    s = await sahne();
    await kes(s);
    const id = await uzaktanAc();
    const op = crypto.randomUUID();
    expect(y(await kesinKayit(s, id, UCUNCU, 3500, 7500, op))).toBe('accepted');
    expect(y(await kesinKayit(s, id, UCUNCU, 3500, 7500, op))).toBe('duplicate');
    expect(ozet(await odemeler(s.ana, id))).toEqual([[UCUNCU, 3500]]);
    expect(s.kabuk.yayin(id)).toMatchObject({ paid: 3500 });
  });

  it('ödemeden sonra eklenen ürün kalanı artırır: ₺40,00 eski, ₺55,00 günceldir', async () => {
    s = await sahne();
    await kes(s);
    const id = await uzaktanAc();
    await ucuncuAlir(id, 3500);
    await cayEkle(id);
    expect(y(await ayir(s, id, IKINCI, 4000, 4000))).toBe('rejected PAY_STALE');
    expect(y(await ayir(s, id, IKINCI, 5500, 5500))).toBe('accepted');
  });
});

describe('ana kasanın kendi ekranı', () => {
  it.each([['bir kısmını (₺35,00)', 3500], ['tamamını (₺75,00)', 7500]])('ödeme penceresi açıkken üçüncü kasa %s alırsa ana kasa eski ₺75,00 tutarı kaydetmez', async (_ad, tutar) => {
    s = await sahne();
    await kes(s);
    const id = await uzaktanAc();
    await bekleyeniAc(s.ana, '₺75,00');
    const p = await nakitPenceresi(s.ana);
    tutarYaz(p, '75');
    await ucuncuAlir(id, tutar);
    await bekle(1_500);
    // Yeni sürümler hesap değişince onay düğmesini kaldırır; kasiyer yine de Enter'a basabilir.
    if (within(p).queryByRole('button', { name: /^Ödemeyi al|al, kalanı bırak/ })) onayla(p);
    else if (p.isConnected) fireEvent.keyDown(p, { key: 'Enter' });
    await karar(s.ana, id).catch(() => undefined);
    expect(toplam(await odemeler(s.ana, id))).toBeLessThanOrEqual(7500);
  });

  it('üçüncü kasa ₺35,00 aldıktan sonra ana kasa kalan ₺40,00 tutarı alır', async () => {
    s = await sahne();
    await kes(s);
    const id = await uzaktanAc();
    await ucuncuAlir(id, 3500);
    await bekleyeniAc(s.ana, '₺75,00');
    await dene(s.ana, id);
    expect(ozet(await odemeler(s.ana, id))).toEqual([[UCUNCU, 3500], [ANA, 4000]]);
  });

  it('üçüncü kasanın ayırması sürerken ana kasa uyarısız ₺75,00 almaz', async () => {
    s = await sahne();
    await kes(s);
    const id = await uzaktanAc();
    await bekleyeniAc(s.ana, '₺75,00');
    expect(y(await ayir(s, id, UCUNCU, 7500, 7500))).toBe('accepted');
    await dene(s.ana, id);
    expect({ alinan: await kendi(s.ana, id), uyari: uyarilar(s.ana).length > 0 }).toEqual({ alinan: [], uyari: true });
  });
});

describe('ikinci kasanın kendi ekranı', () => {
  it('üçüncü kasa ₺35,00 aldıktan sonra eski ₺75,00 alınmaz; kasiyer kalan ₺40,00 tutarı alabilir', async () => {
    s = await sahne({ ikinci: true });
    await kes(s);
    const id = await adisyon(s.ikinci!, ['Çay', 'Tost'], '₺75,00');
    await ucuncuAlir(id, 3500);
    await bekle(3_500);
    await dene(s.ikinci!, id, '75');
    const ilk = await kendi(s.ikinci!, id);
    expect(ilk.filter((t) => t > 4000)).toEqual([]);
    if (!ilk.length) {
      await vazgec(s.ikinci!);
      await dene(s.ikinci!, id, '40');
    }
    await waitFor(async () => expect(await kendi(s.ikinci!, id)).toEqual([4000]), { timeout: 20_000 });
  });

  it.each([['bir kısmını (₺35,00)', 3500], ['tamamını (₺75,00)', 7500]])('kesintide yeniden açılınca üçüncü kasanın %s aldığı hesaptan uyarısız ₺75,00 almaz', async (_ad, tutar) => {
    s = await sahne({ ikinci: true });
    await kes(s);
    const id = await adisyon(s.ikinci!, ['Çay', 'Tost'], '₺75,00');
    await ucuncuAlir(id, tutar);
    const k = await yenile(s.ikinci!);
    if (!k.q.queryByLabelText('Toplam')?.textContent?.includes('75,00')) await bekleyeniAc(k, '₺75,00').catch(() => undefined);
    await dene(k, id);
    expect((await kendi(k, id)).filter((t) => t > 7500 - tutar)).toEqual([]);
  });
});

describe('ana kasa kesintide yeniden açılırsa', () => {
  it('alınmış ₺35,00 unutulmaz: istekleri yanıtlar, eski ₺75,00 reddedilir, ₺40,00 kabul edilir', async () => {
    s = await sahne();
    await kes(s);
    const id = await uzaktanAc();
    await ucuncuAlir(id, 3500);
    await yenile(s.ana);
    expect(ozet(await odemeler(s.ana, id))).toEqual([[UCUNCU, 3500]]);
    expect(y(await ayir(s, id, IKINCI, 7500, 7500))).toBe('rejected PAY_STALE');
    expect(y(await ayir(s, id, IKINCI, 4000, 4000))).toBe('accepted');
  });
});

describe('internet varken', () => {
  it('başka kasa ₺35,00 aldıysa sunucu eski ₺75,00 ödemesini almaz ve kasiyer uyarılır', async () => {
    s = await sahne();
    for (const ad of ['Çay', 'Tost']) fireEvent.click(s.ana.q.getByRole('button', { name: new RegExp(`^${ad}, ₺`) }));
    await waitFor(() => expect([...s.srv.tickets.values()][0]?.total).toBe(7500), UZUN);
    await bekle(1_000);
    const id = [...s.srv.tickets.keys()][0];
    const p = await nakitPenceresi(s.ana);
    tutarYaz(p, '75');
    s.srv.otherDevice(id, { type: 'PAY', paymentMethodId: pkg.paymentMethods[0].id, amount: 3500, mode: 'AMOUNT' });
    onayla(p);
    await bekle(4_000);
    const metin = document.body.textContent ?? '';
    expect([...s.srv.paymentsByOp.values()].reduce((n, x) => n + x.amount, 0)).toBeLessThanOrEqual(7500);
    expect([...s.srv.paymentsByOp.values()].map((x) => x.amount)).not.toContain(7500);
    expect(metin).toMatch(/değiş|fazla|kalan/i);
  });
});
