/**
 * Kesintide ana kasa hesabın tutarını bilemiyorsa (menüsü kayıp, ürün menüsünde yok,
 * seçim düzenlenmiş) ne olur? Gerçek satış ekranları, gerçek kalıcı kuyruk, gerçek ana kasa.
 */
import { fireEvent, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { cihazBasinaMenu, menuKutulariniBosalt, menuyuSil } from '../cihazMenusu';
import { HubLink } from '../offline/hub/link';
import { createPosDb } from '../offline/idb';
import { ITEM_CAY, ITEM_TOST, type Json, pkg } from '../offlineTestKit';
import {
  ANA, adisyon, anaKasayaBaglananaKadar, ayir, bekle, bekleyeniAc, gonder, IKINCI, istek, karar, kes, kesinKayit, type Kasa, nakitPenceresi,
  odemeler, onayla, ozet, type Sahne, sahne, tutarYaz, UCUNCU, uyarilar, vazgec,
} from '../twoTillTestKit';

vi.mock('../../../lib/posTerminal', async (asil) => cihazBasinaMenu(await asil<Record<string, unknown>>()));
vi.setConfig({ testTimeout: 180_000 });
const UZUN = { timeout: 30_000 };

let s: Sahne;
afterEach(() => {
  s?.bitir();
  menuKutulariniBosalt();
});

const cayYok = { menu: (t: string) => (t === ANA ? { ...pkg, items: pkg.items.filter((i) => i.id !== ITEM_CAY) } : pkg) };
const y = (r: Json) => (r.result === 'rejected' ? `${r.result} ${r.code}` : r.result);
const kendi = async (k: Kasa, id: string) => (await odemeler(k, id)).filter((p) => p.kasa === k.id).map((p) => p.tutar);
const yineDe = (k: Kasa) => k.q.queryByRole('button', { name: 'Yine de al' });
/** Uyarıdaki düğme; çıkmadıysa kasada görüneni söyler. */
const onayDugmesi = (k: Kasa) => waitFor(() => {
  const b = yineDe(k);
  if (!b) throw new Error(`"Yine de al" yok; görünen: ${JSON.stringify(uyarilar(k))}`);
  return b;
}, { timeout: 5_000 });
const bak = (...a: unknown[]) => { if (process.env.GOZLEM) console.info('GOZLEM', ...a.map((x) => JSON.stringify(x))); };
/** Menü kopyası bellekte 30 saniye tutulur. */
const menuYenidenOkunsun = () => s.ileri(31_000);

/** `terminal` hesabı ağdan açar: Çay ve Tost, ₺75,00. */
async function agdanAc(terminal: string, urunler = [ITEM_CAY, ITEM_TOST]): Promise<{ id: string; kalemler: string[] }> {
  const id = crypto.randomUUID();
  const kalemler: string[] = [];
  const kayit = async (kind: 'OPEN' | 'COMMAND', ek: Json) => {
    const b = istek(id, terminal, { tutar: 1, kalan: 1 });
    delete b.entry.cmd;
    expect((await gonder(s, { ...b, entry: { ...b.entry, kind, ...ek } })).body).toMatchObject({ result: 'accepted' });
    kalemler.push(`tmp-${b.entry.opId}`);
  };
  await kayit('OPEN', { open: { id } });
  for (const menuItemId of urunler) await kayit('COMMAND', { cmd: { type: 'ADD_ITEM', menuItemId, quantity: 1 } });
  return { id, kalemler: kalemler.slice(1) };
}
/** Kasiyer nakit almayı dener. */
async function dene(k: Kasa, id: string, tutar?: string) {
  const p = await nakitPenceresi(k);
  if (tutar) tutarYaz(p, tutar);
  onayla(p);
  await karar(k, id).catch(() => undefined);
  bak(k.ad, tutar ?? 'tam', { alinan: await kendi(k, id), uyari: uyarilar(k), yineDe: !!yineDe(k) });
}
const tumu = async (k: Kasa) => {
  const db = createPosDb(k.depo);
  try {
    return await db.getAll<Json>('outbox');
  } finally {
    db.close();
  }
};
const gunluk = async (k: Kasa) => {
  const db = createPosDb(k.depo);
  try {
    return (await db.getAll<Json>('synclog')).filter((e) => e.kind === 'conflict').map((e) => e.text as string);
  } finally {
    db.close();
  }
};

describe('ana kasanın menüsü kayıpken', () => {
  it.each(['önce', 'sonra'])('yayın onaydan %s gelirken ₺35,00 alınmış hesaptan eski ₺75,00 alınmaz, "Yine de al" çıkmaz; menü dönünce tam ₺40,00 alınır', async (sira) => {
    s = await sahne({ ikinci: true });
    await kes(s);
    const { id } = await agdanAc(UCUNCU);
    await bekle(3_000); // yayın ikinci kasaya ulaşsın
    await bekleyeniAc(s.ikinci!, '₺75,00');
    const p = await nakitPenceresi(s.ikinci!);
    const geri = menuyuSil(ANA);
    menuYenidenOkunsun();
    s.kabuk.yayinTut = sira === 'sonra';
    expect(y(await kesinKayit(s, id, UCUNCU, 3500, 7500))).toBe('accepted');
    if (sira === 'önce') {
      await waitFor(() => expect(within(p).getByRole('alert')).toHaveTextContent('Adisyon değişti'), UZUN);
      expect(within(p).queryByRole('button', { name: /^Ödemeyi al|al, kalanı bırak|^Kart çekildi/ })).toBeNull();
    } else {
      onayla(p);
      s.kabuk.yayinTut = false;
    }
    await waitFor(() => expect(uyarilar(s.ikinci!).join(' ')).toMatch(/Para almayın|yeniden girin|değiş/), UZUN);
    expect(yineDe(s.ikinci!)).toBeNull();
    expect(ozet(await odemeler(s.ana, id))).toEqual([[UCUNCU, 3500]]);
    expect(await kendi(s.ikinci!, id)).toEqual([]);

    geri();
    menuYenidenOkunsun();
    await bekle(3_000);
    await vazgec(s.ikinci!);
    await waitFor(() => expect(s.ikinci!.q.getByLabelText('Toplam')).toHaveTextContent('₺75,00'), UZUN);
    await dene(s.ikinci!, id);
    await waitFor(async () => expect(ozet(await odemeler(s.ana, id))).toEqual([[UCUNCU, 3500], [IKINCI, 4000]]), UZUN);
  });

  it('alınmış paranın geç gelen kaydı bir kez yazılır; uyarı ana kasada, yeniden açılınca günlükte; buluta yabancı alan gitmez', async () => {
    s = await sahne();
    await kes(s);
    const { id } = await agdanAc(IKINCI);
    const geri = menuyuSil(ANA);
    menuYenidenOkunsun();
    const op = crypto.randomUUID();
    expect(y(await kesinKayit(s, id, IKINCI, 7500, 7500, op))).toBe('accepted');
    expect(y(await kesinKayit(s, id, IKINCI, 7500, 7500, op))).toBe('duplicate');
    expect(ozet(await odemeler(s.ana, id))).toEqual([[IKINCI, 7500]]);
    await waitFor(() => expect(uyarilar(s.ana).join(' ')).toMatch(/75,00 tahsilat kaydedildi\. Hesap tutarı doğrulanamadı/), UZUN);
    const once = await gunluk(s.ana);
    expect(once).toHaveLength(1);
    expect(once[0]).toContain(id);
    expect(once[0]).toContain(op);
    geri();
    s.ana.kapat();
    const yeni = s.yenidenAc(s.ana);
    await yeni.q.findByRole('button', { name: /^Tost, ₺/ }, UZUN);
    await bekle(2_000);
    expect(await gunluk(yeni)).toEqual(once);
    fireEvent.click(await yeni.q.findByRole('button', { name: /^Bağlantı:/ }, UZUN));
    await waitFor(() => expect(document.body.textContent).toContain('Hesap tutarı doğrulanamadı'), UZUN);

    s.srv.net.down = false;
    await waitFor(() => expect(s.srv.paymentsByOp.get(op)?.amount).toBe(7500), UZUN);
    expect(s.srv.paymentsByOp.size).toBe(1);
    expect(JSON.stringify(s.srv.replays)).toContain(op);
    expect(JSON.stringify(s.srv.replays)).not.toContain('hubUnverified');
  });
});

describe('ana kasanın bir tek üründen haberi yokken', () => {
  it('ilk tam ödeme alınır ve ana kasa uyarır', async () => {
    s = await sahne({ ikinci: true, ...cayYok });
    await kes(s);
    const id = await adisyon(s.ikinci!, ['Çay', 'Tost'], '₺75,00');
    await dene(s.ikinci!, id);
    await waitFor(async () => expect(ozet(await odemeler(s.ana, id))).toEqual([[IKINCI, 7500]]), UZUN);
    await waitFor(() => expect(uyarilar(s.ana).join(' ')).toContain('Hesap tutarı doğrulanamadı'), UZUN);
  });

  it('parayı alan ikinci kasa da tutarın doğrulanamadığını görür', async () => {
    s = await sahne({ ikinci: true, ...cayYok });
    await kes(s);
    const id = await adisyon(s.ikinci!, ['Çay', 'Tost'], '₺75,00');
    await dene(s.ikinci!, id);
    await waitFor(() => expect(uyarilar(s.ana).join(' ')).toContain('Hesap tutarı doğrulanamadı'), UZUN);
    await bekle(1_000);
    expect(uyarilar(s.ikinci!).join(' ') + (await gunluk(s.ikinci!)).join(' ')).toMatch(/doğrulanamadı/);
  });

  it('aynı anda gelen iki ayırmadan yalnız biri kabul edilir; süre dolunca serbest kalır', async () => {
    s = await sahne(cayYok);
    await kes(s);
    const { id } = await agdanAc(IKINCI);
    const r = (await Promise.all([IKINCI, UCUNCU].map((k) => s.kabuk.anaKasayaBirak(k, istek(id, k, { tutar: 7500, kalan: 7500, ayir: true }))))).map((x) => x.body);
    expect(r.map(y).sort()).toEqual(['accepted', 'rejected PAY_BUSY']);
    s.ileri(80_000);
    expect(y(await ayir(s, id, r[0].result === 'accepted' ? UCUNCU : IKINCI, 7500, 7500))).toBe('accepted');
    expect(await odemeler(s.ana, id)).toEqual([]);
  });

  it('müşteri nakdi ikiye bölerse aynı kasa kalanı da alır (başka kasa bu hesaba dokunmadı)', async () => {
    s = await sahne({ ikinci: true, ...cayYok });
    await kes(s);
    const id = await adisyon(s.ikinci!, ['Çay', 'Tost'], '₺75,00');
    await dene(s.ikinci!, id, '35');
    await waitFor(async () => expect(ozet(await odemeler(s.ana, id))).toEqual([[IKINCI, 3500]]), UZUN);
    await bekle(500);
    await dene(s.ikinci!, id);
    expect(await kendi(s.ikinci!, id)).toEqual([3500, 4000]);
  });
});

it('menüler tamken seçimi düzenlenmiş ürünlü hesapta müşteri nakdi ikiye bölerse aynı kasa kalanı da alır', async () => {
  const grup = { id: 'g', name: 'Boy', kind: 'PORTION' as const, prompt: null, minSelect: 1, maxSelect: 1, allowRepeat: false,
    options: [{ id: 'k', name: 'Küçük', priceDelta: 0, isDefault: true }, { id: 'b', name: 'Büyük', priceDelta: 500, isDefault: false }] };
  s = await sahne({ ikinci: true, menu: () => ({ ...pkg, items: [{ ...pkg.items[0], groupIds: ['g'] }, pkg.items[1]], optionGroups: [grup] }) as never });
  await kes(s);
  const k = s.ikinci!;
  const pencere = async (sec: string | null) => {
    const d = await k.q.findByRole('dialog', undefined, UZUN);
    if (sec) fireEvent.click([...d.querySelectorAll('button,input,[role=radio]')].find((e) => (e.getAttribute('aria-label') ?? e.textContent ?? '').includes(sec))!);
    fireEvent.click(d.querySelector('button[aria-keyshortcuts="Enter"]')!);
    await waitFor(() => expect(k.q.queryByRole('dialog')).not.toBeInTheDocument(), UZUN);
  };
  fireEvent.click(k.q.getByRole('button', { name: /^Tost, ₺/ }));
  await bekle(1_000);
  fireEvent.click(k.q.getByRole('button', { name: /^Çay, ₺/ }));
  await pencere(null);
  await waitFor(() => expect(k.q.getByLabelText('Toplam')).toHaveTextContent('₺75,00'), UZUN);
  const caySatiri = await k.q.findByRole('button', { name: /^Çay \(Küçük\), 1 adet,/ }, UZUN);
  if (caySatiri.getAttribute('aria-expanded') !== 'true') fireEvent.click(caySatiri);
  fireEvent.click(await k.q.findByRole('button', { name: /seçimlerini düzenle$/ }, UZUN));
  await pencere('Büyük');
  await waitFor(() => expect(k.q.getByLabelText('Toplam')).toHaveTextContent('₺80,00'), UZUN);
  let id = '';
  await waitFor(async () => {
    const l = await tumu(s.ana);
    expect(l.map((e) => e.cmd?.type ?? e.kind)).toEqual(['OPEN', 'ADD_ITEM', 'ADD_ITEM', 'UPDATE_LINE']);
    id = l[0].ticketId;
  }, UZUN);
  await bekle(1_000);
  await dene(k, id, '35');
  await waitFor(async () => expect(ozet(await odemeler(s.ana, id))).toEqual([[IKINCI, 3500]]), UZUN);
  await bekle(500);
  await dene(k, id);
  await bekle(1_000);
  expect(await kendi(k, id)).toEqual([3500, 4500]);
});

it('ayırma sürerken bakiye değiştiyse "başka kasada" değil "hesap değişti" yanıtı döner (onayla geçilemez)', async () => {
  s = await sahne();
  await kes(s);
  const { id } = await agdanAc(IKINCI);
  expect(y(await ayir(s, id, UCUNCU, 7500, 7500))).toBe('accepted');
  expect(y(await kesinKayit(s, id, 'term-4', 3500, 7500))).toBe('accepted');
  expect(y(await ayir(s, id, IKINCI, 7500, 7500))).toBe('rejected PAY_STALE');
  expect(y(await ayir(s, id, IKINCI, 4000, 4000))).toBe('rejected PAY_BUSY');
});

describe('"Yine de al"', () => {
  it.each([['tam', undefined, 7500], ['kısmi ₺35,00', '35', 3500]])('başka kasanın ayırması sürerken ikinci kasa kendi hesabında %s ödemeyi onayla alır', async (_ad, tutar, kurus) => {
    s = await sahne({ ikinci: true });
    await kes(s);
    const id = await adisyon(s.ikinci!, ['Çay', 'Tost'], '₺75,00');
    expect(y(await ayir(s, id, UCUNCU, 7500, 7500))).toBe('accepted');
    await dene(s.ikinci!, id, tutar);
    expect(await kendi(s.ikinci!, id)).toEqual([]);
    fireEvent.click(await onayDugmesi(s.ikinci!));
    await waitFor(async () => expect(ozet(await odemeler(s.ana, id))).toEqual([[IKINCI, kurus]]), UZUN);
  });

  it('onay beklerken başka kasa para alırsa eski tutar onayla da alınmaz', async () => {
    s = await sahne({ ikinci: true });
    await kes(s);
    const id = await adisyon(s.ikinci!, ['Çay', 'Tost'], '₺75,00');
    expect(y(await ayir(s, id, UCUNCU, 3500, 7500))).toBe('accepted');
    await dene(s.ikinci!, id);
    const b = await onayDugmesi(s.ikinci!);
    expect(y(await kesinKayit(s, id, UCUNCU, 3500, 7500))).toBe('accepted');
    fireEvent.click(b);
    await waitFor(() => expect(uyarilar(s.ikinci!).join(' ')).toContain('Para almayın'), UZUN);
    expect(await kendi(s.ikinci!, id)).toEqual([]);
    expect(ozet(await odemeler(s.ana, id))).toEqual([[UCUNCU, 3500]]);
  });

  it.each([
    ['tutar değişirse', async () => tutarYaz(s.ikinci!.q.getByRole('dialog', { name: 'Nakit ile ödeme' }), '35'), 'Kasa 3', 3500],
    ['ayırma başka kasaya geçerse', async (id: string) => {
      s.ileri(80_000);
      expect(y(await ayir(s, id, 'term-4', 7500, 7500))).toBe('accepted');
      await bekle(3_000); // saat atlayınca ikinci kasa ana kasayı yeniden canlı görsün
    }, 'Kasa 4', 7500],
  ])('onay yalnız görülen uyarı içindir: %s yeniden sorulur, ikinci onayla alınır', async (_ad, degis, kim, kurus) => {
    s = await sahne({ ikinci: true });
    await kes(s);
    const id = await adisyon(s.ikinci!, ['Çay', 'Tost'], '₺75,00');
    expect(y(await ayir(s, id, UCUNCU, 7500, 7500))).toBe('accepted');
    await dene(s.ikinci!, id);
    await degis(id);
    const once = s.kabuk.giden.filter((e) => e.cmd?.reserve).length;
    fireEvent.click(await onayDugmesi(s.ikinci!));
    await bekle(1_000);
    expect(await kendi(s.ikinci!, id)).toEqual([]);
    if (kurus === 3500) onayla(s.ikinci!.q.getByRole('dialog', { name: 'Nakit ile ödeme' }));
    await waitFor(() => expect(s.kabuk.giden.filter((e) => e.cmd?.reserve)).toHaveLength(once + 1), UZUN);
    await waitFor(() => expect(uyarilar(s.ikinci!).join(' ')).toContain(`(${kim})`), UZUN);
    await bekle(1_000);
    expect(await kendi(s.ikinci!, id)).toEqual([]);
    fireEvent.click(await onayDugmesi(s.ikinci!));
    await waitFor(async () => expect(ozet(await odemeler(s.ana, id))).toEqual([[IKINCI, kurus]]), UZUN);
  });

  it('onay anında ana kasaya ulaşılamazsa para alınmaz; tekrar dokunmak da ayırmayı atlayamaz', async () => {
    s = await sahne({ ikinci: true });
    await kes(s);
    const id = await adisyon(s.ikinci!, ['Çay', 'Tost'], '₺75,00');
    expect(y(await ayir(s, id, UCUNCU, 7500, 7500))).toBe('accepted');
    await dene(s.ikinci!, id);
    s.kabuk.istekKayip = (c) => c.type === 'PAY';
    fireEvent.click(await onayDugmesi(s.ikinci!));
    await waitFor(() => expect(uyarilar(s.ikinci!).join(' ')).toContain('Ana kasa yanıt vermedi'), { timeout: 60_000 });
    expect(await kendi(s.ikinci!, id)).toEqual([]);
    onayla(s.ikinci!.q.getByRole('dialog', { name: 'Nakit ile ödeme' }));
    await waitFor(() => expect(uyarilar(s.ikinci!).join(' ')).toContain('kalan tutarı doğrulamadan para almayın'), UZUN);
    expect(await kendi(s.ikinci!, id)).toEqual([]);
    expect(s.srv.paymentsByOp.size).toBe(0);
  });
});

describe('internet varken açılmış hesap', () => {
  /** Çay ve Tost'lu hesap sunucuda durur (`ek`: indirim, servis); ikinci kasa ve istenirse ana kasa açar. */
  async function buluttaAc(ek: Json = {}, anaBilsin = true): Promise<string> {
    const id = crypto.randomUUID();
    await s.srv.fetchImpl('/api/pos/tickets', { method: 'POST', body: JSON.stringify({ id, clientOpId: crypto.randomUUID() }) });
    for (const menuItemId of [ITEM_CAY, ITEM_TOST]) s.srv.otherDevice(id, { type: 'ADD_ITEM', menuItemId, quantity: 1 });
    const t = s.srv.tickets.get(id)!;
    expect(t.total).toBe(7500);
    s.srv.tickets.set(id, { ...t, ...ek, version: t.version + 1 } as never);
    const tutar = `₺${((ek.total ?? 7500) / 100).toFixed(2).replace('.', ',')}`;
    await bekleyeniAc(s.ikinci!, tutar);
    if (anaBilsin) await bekleyeniAc(s.ana, tutar);
    await bekle(500);
    return id;
  }
  const INDIRIM = { total: 6500, remaining: 6500, discount: { amount: 1000, type: 'AMOUNT', value: 1000, reason: null } };
  const SERVIS = { total: 8250, remaining: 8250, serviceChargeTotal: 750 };

  it('indirimli hesapta yol değişene kadar para almaz, bağlantı gelince yalnız yeni onayla net tutarı alır', async () => {
    s = await sahne({ ikinci: true });
    const id = await buluttaAc(INDIRIM);
    const kasa = s.ikinci!;
    // Ana kasa kesintiyi yayımlasın. İkinci kasanın sıradaki bağlantı kontrolünü geciktir.
    await anaKasayaBaglananaKadar(async () => {
      const kontrol = HubLink.prototype.slow;
      const gecikme = vi.spyOn(HubLink.prototype, 'slow').mockImplementation(async function (this: HubLink) {
        if (this.role !== 'client') await kontrol.call(this);
      });
      try {
        await kes(s);
        await dene(kasa, id);
        expect(uyarilar(kasa).join(' ')).toContain('kalan tutarı doğrulamadan para almayın');
        expect(await kendi(kasa, id)).toEqual([]);
        expect(await odemeler(s.ana, id)).toEqual([]);
        expect(s.srv.paymentsByOp.size).toBe(0);
      } finally {
        gecikme.mockRestore();
      }
    });
    expect(await kendi(kasa, id)).toEqual([]);
    onayla(kasa.q.getByRole('dialog', { name: 'Nakit ile ödeme' }));
    await waitFor(async () => expect(await kendi(kasa, id)).toEqual([INDIRIM.total]), UZUN);
    await waitFor(async () => expect((await odemeler(s.ana, id)).map(p => p.tutar)).toEqual([INDIRIM.total]), UZUN);
  });

  it.each([['indirimli', INDIRIM], ['servis ücretli', SERVIS]])('%s hesapta ikinci kasa net tutarı alır', async (_ad, ek) => {
    s = await sahne({ ikinci: true });
    const id = await buluttaAc(ek);
    // Ana kasanın kesintiyi yayımlaması, ikinci kasanın o yayını okuduğu anlamına gelmez.
    await anaKasayaBaglananaKadar(() => kes(s));
    await dene(s.ikinci!, id);
    expect(await kendi(s.ikinci!, id), uyarilar(s.ikinci!).join(' ')).toEqual([ek.total]);
  });

  // Hesabı tanımayan ana kasa kendi kuyruğundaki ₺35,00 ödemeyi hesaba katmalı.
  it('ana kasa adisyonu tanımıyorsa başka kasanın eklediği ürün eski tutarla kapatılamaz', async () => {
    s = await sahne({ ikinci: true });
    const id = await buluttaAc({}, false);
    await anaKasayaBaglananaKadar(() => kes(s));
    const ek = istek(id, UCUNCU, { tutar: 1, kalan: 1 });
    ek.entry.cmd = { type: 'ADD_ITEM', menuItemId: ITEM_CAY, quantity: 1 };
    expect(y((await gonder(s, ek)).body)).toBe('accepted');
    const result = await ayir(s, id, IKINCI, 7500, 7500);
    expect(y(result)).toBe('rejected PAY_STALE');
    expect(result.paidElsewhere).toBeUndefined();
    expect(await odemeler(s.ana, id)).toEqual([]);
  });

  it.each([[0, false], [100, false], [1_000, false], [0, true]] as const)('%i ms sonra ana kasanın hiç açmadığı hesapta üçüncü kasa ₺35,00 aldıktan sonra eski ₺75,00 alınmaz (istek kayıp %s)', async (gecikme, kayip) => {
    s = await sahne({ ikinci: true });
    const id = await buluttaAc({}, false);
    await kes(s);
    if (gecikme) await bekle(gecikme);
    expect(y(await ayir(s, id, UCUNCU, 3500, 7500))).toBe('accepted');
    expect(y(await kesinKayit(s, id, UCUNCU, 3500, 7500))).toBe('accepted');
    if (kayip) s.kabuk.istekKayip = cmd => cmd.reserve === true;
    await dene(s.ikinci!, id);
    expect(await kendi(s.ikinci!, id)).toEqual([]);
    await bekle(1_000);
    expect(ozet(await odemeler(s.ana, id))).toEqual([[UCUNCU, 3500]]);
  });
});
