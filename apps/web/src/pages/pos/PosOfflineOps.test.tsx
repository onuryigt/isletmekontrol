/**
 * İşlem ayarı kişiye aittir (docs/sozlesme/kesinti-islemleri.md, kural 3): kesintide
 * kasaya giren kişi başkasının yetkisini, limitini ya da onaylayan listesini görmez;
 * kendi kaydı yoksa ya da 24 saatten eskiyse işlem düğmeleri kapalıdır.
 */
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ac, adet, baglan, depoMetinleri, genisPaket, gir, kes, kilitle, korumaSunucusu, type KorumaSunucusu, kuyruk, opsOf, PIN, pinKaydi, pinSaklanmadi } from './kesintiKorumaKit';
import { createPosDb } from './offline/idb';
import { openLineTools } from './ticketPanelTestTools';

const onayci = (name: string) => [{ membershipId: 'm-onay', name }];
const yerel = (name: string) => ({ TREAT: onayci(name), LINE_VOID: onayci(name), WASTE: onayci(name), DISCOUNT: onayci(name), PRICE_DROP: onayci(name) });
/** Ayşe: müdür. Her yetkisi var, deneme kipini açabilir. */
const ayse = () => opsOf({ can: { approve: true }, local: yerel('Ayşenin Onaycısı') });
/** Ali: ikram onaya bağlı; indirim ve zayi yetkisi yok (kuralı da yok, düğmesi görünmez). */
const ali = () => opsOf({
  can: { approve: false, treat: false, discount: false, waste: false, cancelTicket: false },
  rules: [{ action: 'TREAT', threshold: 0, scope: 'BRANCH' }] as never,
  limit: { maxDiscountPercent: 7, maxDiscountAmount: null, maxPriceDropPercent: null } as never,
  local: yerel('Alinin Onaycısı'),
});

let factory: IDBFactory;
beforeEach(() => { factory = new IDBFactory(); });
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  sessionStorage.clear();
  localStorage.clear();
});

const ayarIstegi = (srv: KorumaSunucusu, kisi: string) => srv.istekler.filter((r) => r.path === '/pos/terminal/ops' && r.kisi === kisi && !r.kesikken).length;

/** Kişi internet varken bir kez girer: PIN'i ve (sunucu verdiyse) ayarı cihaza yazılır. */
async function cevrimiciGir(srv: KorumaSunucusu, ad: 'Ayşe Yılmaz' | 'Ali Demir', kayit: number) {
  const kisi = ad === 'Ali Demir' ? 'm-ali' : 'm-ayse';
  const once = ayarIstegi(srv, kisi);
  await gir(ad);
  await waitFor(() => expect(ayarIstegi(srv, kisi)).toBeGreaterThan(once));
  await pinKaydi(factory, kayit);
  if (srv.ops[kisi]) await ayarYazildi(kisi);
  // İşlem menüsü yalnız sunucuya ulaşmış kalemde açılır: adisyon internet varken başlar.
  if (!srv.tickets.size) {
    await userEvent.click(screen.getByRole('button', { name: /^Çay, ₺/ }));
    await waitFor(() => expect(srv.applied).toHaveLength(1));
    await waitFor(async () => expect(await kuyruk(factory)).toEqual([]));
  }
  await kilitle();
}

/** Kişinin ayarı (onaylayan adından tanınır) cihaza yazıldı. */
const ayarYazildi = (kisi: string) =>
  waitFor(async () => {
    const ad = kisi === 'm-ali' ? 'Alinin Onaycısı' : 'Ayşenin Onaycısı';
    expect((await depoMetinleri(factory)).some((x) => x.metin.includes(ad))).toBe(true);
  });

interface Menu { hepsi: string[]; acik: string[] }
/** Çay kaleminin işlem menüsü; düğme ya da menü yoksa boş. */
async function kalemMenusu(): Promise<Menu> {
  await waitFor(() => expect(adet('Çay')).toBe(1));
  await openLineTools('Çay');
  const dugme = screen.queryByRole('button', { name: 'Çay işlemleri' }) as HTMLButtonElement | null;
  if (!dugme || dugme.disabled) return { hepsi: [], acik: [] };
  await userEvent.click(dugme);
  const ogeler = (await screen.findAllByRole('menuitem')) as HTMLButtonElement[];
  const ad = (e: HTMLElement) => e.getAttribute('aria-label')!;
  const out = { hepsi: ogeler.map(ad), acik: ogeler.filter((e) => !e.disabled).map(ad) };
  await userEvent.keyboard('{Escape}');
  await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
  return out;
}
/** Kişinin kendi ayarının menüdeki izi. */
const ayseninki = (m: Menu) => {
  expect(m.hepsi.some((x) => /^İkram(?! \(yönetici)/.test(x))).toBe(true);
  expect(m.hepsi.some((x) => /^İndirim/.test(x))).toBe(true);
  expect(m.hepsi.some((x) => /^Zayi/.test(x))).toBe(true);
};
const alininki = (m: Menu) => {
  expect(m.hepsi.some((x) => /^İkram \(yönetici onayı gerekir\)/.test(x))).toBe(true);
  expect(m.hepsi.filter((x) => /^(İndirim|Zayi)/.test(x))).toEqual([]);
};
/** Sunucu kararı isteyen hiçbir işlem açık değil; kalemi çıkarmak işlem yetkisi istemez. */
const kapali = (m: Menu) => expect(m.acik.filter((x) => !/^Çıkar/.test(x))).toEqual([]);

const ikramAcik = (m: Menu) => expect(m.acik.some((x) => /^İkram(?! \(yönetici)/.test(x))).toBe(true);

/** "Çevrimdışını dene" yalnız onay yetkisi olana görünür. */
async function denemeKipi(): Promise<boolean> {
  await userEvent.click(screen.getByRole('button', { name: /^Bağlantı: / }));
  const panel = await screen.findByRole('dialog', { name: /Bağlantı/ });
  const var_ = !!within(panel).queryByRole('switch', { name: 'Çevrimdışını dene' }) || !!within(panel).queryByRole('checkbox', { name: 'Çevrimdışını dene' });
  await userEvent.keyboard('{Escape}');
  await waitFor(() => expect(screen.queryByRole('dialog', { name: /Bağlantı/ })).toBeNull());
  return var_;
}

/** Açık görünen ikram sonuna kadar denenir: başkasının onaylayanı görünmez, PIN istenmez. */
async function ikramiDene(yabanci: string) {
  await openLineTools('Çay');
  const dugme = screen.queryByRole('button', { name: 'Çay işlemleri' }) as HTMLButtonElement | null;
  if (dugme && !dugme.disabled) {
    await userEvent.click(dugme);
    const ikram = screen.queryByRole('menuitem', { name: /^İkram/ }) as HTMLButtonElement | null;
    if (ikram && !ikram.disabled) {
      await userEvent.click(ikram);
      await userEvent.click(await screen.findByRole('radio', { name: 'Sadık müşteri' }));
      await userEvent.click(screen.getByRole('button', { name: /^İkram et/ }));
    }
  }
  expect(document.body.textContent).not.toContain(yabanci);
  expect(screen.queryByRole('dialog', { name: 'Yönetici onayı' })).toBeNull();
}

describe('kesintide işlem ayarı kişiye aittir', () => {
  it('kesintide kasiyer değişince role kapalı nakit ve F8 önceki kullanıcıdan devralınmaz', async () => {
    const cash = genisPaket.paymentMethods.find(m => m.kind === 'CASH')!;
    const srv = korumaSunucusu({ 'm-ayse': ayse(), 'm-ali': { ...ali(), restrictedPaymentMethodIds: [cash.id] } });
    ac(srv, factory);
    await cevrimiciGir(srv, 'Ali Demir', 1);
    await cevrimiciGir(srv, 'Ayşe Yılmaz', 2);
    await kes(srv);
    await gir('Ali Demir');
    await userEvent.click(await screen.findByRole('button', { name: /^Çay,/ }));
    await screen.findByRole('button', { name: /^Kredi kartı ile öde/ });
    expect(screen.queryByRole('button', { name: /^Nakit ile öde/ })).toBeNull();
    await userEvent.keyboard('{F8}');
    expect(screen.queryByRole('dialog', { name: 'Nakit ile ödeme' })).toBeNull();
    expect((await kuyruk(factory)).some(row => row.cmd?.type === 'PAY')).toBe(false);
  });

  it('Ali kendi kaydıyla girer; son giren Ayşenin yetkisini ve onaylayanını görmez, Ayşe yeniden girince kendi kaydını kullanır', async () => {
    const srv = korumaSunucusu({ 'm-ayse': ayse(), 'm-ali': ali() });
    ac(srv, factory);
    await cevrimiciGir(srv, 'Ali Demir', 1);
    await cevrimiciGir(srv, 'Ayşe Yılmaz', 2);
    await kes(srv);

    await gir('Ali Demir');
    const m = await kalemMenusu();
    alininki(m);
    kapali(m);
    expect(await denemeKipi()).toBe(false);
    await ikramiDene('Ayşenin Onaycısı');
    for (let i = 0; i < 3 && screen.queryByRole('dialog'); i++) await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    await kilitle();
    await gir('Ayşe Yılmaz');
    expect(await denemeKipi()).toBe(true);
    const a = await kalemMenusu();
    ayseninki(a);
    kapali(a);
    expect(srv.istekler.filter((r) => r.kesikken && r.method === 'POST' && r.path.includes('/commands'))).toEqual([]);
    await pinSaklanmadi(factory);
  });

  it('sayfa yenilenince de herkes kendi kaydını kullanır', async () => {
    const srv = korumaSunucusu({ 'm-ayse': ayse(), 'm-ali': ali() });
    const ilk = ac(srv, factory);
    await cevrimiciGir(srv, 'Ayşe Yılmaz', 1);
    await cevrimiciGir(srv, 'Ali Demir', 2);
    ilk.unmount();
    srv.net.down = true;
    ac(srv, factory);
    await gir('Ayşe Yılmaz');
    expect(await denemeKipi()).toBe(true);
    ayseninki(await kalemMenusu());
    await pinSaklanmadi(factory);
  });

  it('kendi kaydı olmayan kişiye işlem kapalıdır, Ayşenin ayarı kullanılmaz', async () => {
    const srv = korumaSunucusu({ 'm-ayse': ayse() }); // Ali'nin ayar isteği yolda düşer
    ac(srv, factory);
    await cevrimiciGir(srv, 'Ali Demir', 1);
    await cevrimiciGir(srv, 'Ayşe Yılmaz', 2);
    await kes(srv);
    await gir('Ali Demir');
    kapali(await kalemMenusu());
    await ikramiDene('Ayşenin Onaycısı');
    await pinSaklanmadi(factory);
  });

  it('internet varken ayar isteği düşerse kişinin kendi kaydı kullanılır, önceki kişininki değil', async () => {
    const srv = korumaSunucusu({ 'm-ayse': ayse(), 'm-ali': ali() });
    ac(srv, factory);
    await cevrimiciGir(srv, 'Ali Demir', 1);
    await cevrimiciGir(srv, 'Ayşe Yılmaz', 2);
    delete srv.ops['m-ali'];
    delete srv.ops['m-ayse'];
    await gir('Ali Demir');
    const m = await kalemMenusu();
    alininki(m);
    expect(m.acik.some((x) => /^İkram/.test(x))).toBe(true);
    await kilitle();
    await gir('Ayşe Yılmaz');
    ikramAcik(await kalemMenusu());
  });

  it('geç gelen ayar yanıtı, arada giren kişinin kaydı olmaz', async () => {
    const srv = korumaSunucusu({ 'm-ayse': ayse() }); // Ali'nin ayar isteği yolda düşer
    ac(srv, factory);
    await cevrimiciGir(srv, 'Ali Demir', 1);
    let birak = () => {};
    srv.geciken['m-ayse'] = new Promise<void>((ok) => { birak = ok; });
    const once = ayarIstegi(srv, 'm-ayse');
    await gir('Ayşe Yılmaz');
    await waitFor(() => expect(ayarIstegi(srv, 'm-ayse')).toBeGreaterThan(once));
    await pinKaydi(factory, 2);
    await kilitle();
    await gir('Ali Demir');
    birak(); // Ayşe'nin yanıtı Ali'nin oturumunda gelir
    await new Promise((ok) => setTimeout(ok, 200));
    kapali(await kalemMenusu());
    await kilitle();
    await kes(srv);
    await gir('Ali Demir');
    kapali(await kalemMenusu());
    expect((await kalemMenusu()).hepsi.filter((x) => /^(İkram|İndirim|Zayi)/.test(x))).toEqual([]);
  });

  it('internet varken ayar isteği düşen kişi de önceki kişinin ayarını almaz', async () => {
    const srv = korumaSunucusu({ 'm-ayse': ayse() });
    ac(srv, factory);
    await cevrimiciGir(srv, 'Ayşe Yılmaz', 1);
    const once = ayarIstegi(srv, 'm-ali');
    await gir('Ali Demir');
    await waitFor(() => expect(ayarIstegi(srv, 'm-ali')).toBeGreaterThan(once));
    kapali(await kalemMenusu());
  });

  // Kesintide işlemler zaten kapalıdır; süre, bağlantı varken yalnız ayar isteği düşünce ayırt edilir.
  const ILK = Date.parse('2032-03-15T08:00:00.000Z');
  const saatte = (saat: number) => vi.setSystemTime(ILK + saat * 3600_000);
  it.each<[string, { ara?: 'kesinti' | 'internet'; bak: number; acik: boolean }]>([
    ['23 saatlik kendi kaydı kullanılır', { bak: 23, acik: true }],
    ['25 saatlik kendi kaydı kullanılmaz', { bak: 25, acik: false }],
    ['20. saatte kesintide kullanılmış olsa da 25 saatlik kayıt kullanılmaz', { ara: 'kesinti', bak: 25, acik: false }],
    ['20. saatte sunucudan yeniden alınan ayar 25. saatte kullanılır', { ara: 'internet', bak: 25, acik: true }],
  ])('%s: süre ayarın alındığı andan sayılır', async (_ad, { ara, bak, acik }) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(ILK);
    const srv = korumaSunucusu({ 'm-ayse': ayse() });
    let ekran = ac(srv, factory);
    await cevrimiciGir(srv, 'Ayşe Yılmaz', 1);
    if (ara) {
      ekran.unmount();
      saatte(20);
      srv.net.down = ara === 'kesinti';
      ekran = ac(srv, factory);
      const once = ayarIstegi(srv, 'm-ayse');
      await gir('Ayşe Yılmaz');
      if (ara === 'internet') await waitFor(() => expect(ayarIstegi(srv, 'm-ayse')).toBeGreaterThan(once));
      ayseninki(await kalemMenusu());
      await kilitle();
    }
    ekran.unmount();
    srv.net.down = false;
    delete srv.ops['m-ayse'];
    saatte(bak);
    ekran = ac(srv, factory);
    const once = ayarIstegi(srv, 'm-ayse');
    await gir('Ayşe Yılmaz');
    await waitFor(() => expect(ayarIstegi(srv, 'm-ayse')).toBeGreaterThan(once));
    const m = await kalemMenusu();
    if (acik) ikramAcik(m);
    else kapali(m);
    // Aynı kayıtla kesintide işlem yine kapalıdır.
    await kilitle();
    await kes(srv);
    await gir('Ayşe Yılmaz');
    const k = await kalemMenusu();
    kapali(k);
    if (acik) ayseninki(k);
  });

  it('eski sürümden kalan sahipsiz ortak kayıt kimse için kullanılmaz', async () => {
    const srv = korumaSunucusu();
    const ilk = ac(srv, factory);
    await cevrimiciGir(srv, 'Ali Demir', 1);
    await cevrimiciGir(srv, 'Ayşe Yılmaz', 2);
    ilk.unmount();
    await createPosDb(factory).put('snapshots', { value: ayse(), savedAt: new Date().toISOString() }, 'ops');
    srv.net.down = true;
    ac(srv, factory);
    for (const ad of ['Ali Demir', 'Ayşe Yılmaz'] as const) {
      await gir(ad);
      kapali(await kalemMenusu());
      await ikramiDene('Ayşenin Onaycısı');
      for (let i = 0; i < 3 && screen.queryByRole('dialog'); i++) await userEvent.keyboard('{Escape}');
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      await kilitle();
    }
  });

  it('bağlantı gelince yeniden giren kişi yeni ayarı alır, sonraki kesintide yeni ayar kullanılır', async () => {
    const srv = korumaSunucusu({ 'm-ayse': ayse(), 'm-ali': ali() });
    ac(srv, factory);
    await cevrimiciGir(srv, 'Ali Demir', 1);
    await kes(srv);
    await gir('Ali Demir');
    alininki(await kalemMenusu());
    srv.ops['m-ali'] = opsOf({ local: yerel('Yeni Onaycı') }); // panelden yetki verildi
    await kilitle();
    await baglan(srv);
    const once = ayarIstegi(srv, 'm-ali');
    await gir('Ali Demir');
    await waitFor(() => expect(ayarIstegi(srv, 'm-ali')).toBeGreaterThan(once));
    ikramAcik(await kalemMenusu());
    await kilitle();
    await kes(srv);
    await gir('Ali Demir');
    ayseninki(await kalemMenusu());
  });

  it('yanlış ve doğru PIN denemelerinden sonra cihazda düz PIN kalmaz', async () => {
    const srv = korumaSunucusu({ 'm-ayse': ayse(), 'm-ali': ali() });
    ac(srv, factory);
    await userEvent.click(await screen.findByRole('button', { name: /^Ali Demir/ }));
    await userEvent.keyboard('604928');
    await screen.findByText(/PIN hatalı/);
    await userEvent.keyboard(PIN['m-ali']);
    await screen.findByRole('button', { name: /^Çay, ₺/ });
    await pinKaydi(factory, 1);
    await kilitle();
    await kes(srv);
    await userEvent.click(screen.getByRole('button', { name: /^Ali Demir/ }));
    await userEvent.keyboard('604928');
    await screen.findByText(/PIN hatalı/);
    await userEvent.keyboard(PIN['m-ali']);
    await screen.findByRole('button', { name: /^Çay, ₺/ });
    await pinSaklanmadi(factory, [...Object.values(PIN), '604928']);
  });
});
