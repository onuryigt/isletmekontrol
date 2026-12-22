/**
 * İşlem ayarı kişiye aittir (docs/sozlesme/kesinti-islemleri.md, kural 3): kesintide
 * kasaya giren kişi başkasının yetkisini, limitini ya da onaylayan listesini görmez;
 * kendi kaydı yoksa ya da 24 saatten eskiyse işlem düğmeleri kapalıdır.
 */
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ac, adet, baglan, depoMetinleri, gir, kes, kilitle, korumaSunucusu, type KorumaSunucusu, kuyruk, opsOf, PIN, pinKaydi, pinSaklanmadi } from './kesintiKorumaKit';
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
    expect((await depoMetinleri(factory)).some((x) => x.yer.endsWith('/snapshots') && x.metin === ad)).toBe(true);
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

  it('internet varken ayar isteği düşen kişi de önceki kişinin ayarını almaz', async () => {
    const srv = korumaSunucusu({ 'm-ayse': ayse() });
    ac(srv, factory);
    await cevrimiciGir(srv, 'Ayşe Yılmaz', 1);
    const once = ayarIstegi(srv, 'm-ali');
    await gir('Ali Demir');
    await waitFor(() => expect(ayarIstegi(srv, 'm-ali')).toBeGreaterThan(once));
    kapali(await kalemMenusu());
  });

  it.each([[23, true], [25, false]])('%i saatlik kendi kaydı: kullanılır mı %s', async (saat, gecerli) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2032-03-15T08:00:00.000Z'));
    const srv = korumaSunucusu({ 'm-ayse': ayse() });
    const ilk = ac(srv, factory);
    await cevrimiciGir(srv, 'Ayşe Yılmaz', 1);
    ilk.unmount();
    srv.net.down = true;
    vi.setSystemTime(new Date(Date.parse('2032-03-15T08:00:00.000Z') + (saat as number) * 3600_000));
    ac(srv, factory);
    await gir('Ayşe Yılmaz');
    const m = await kalemMenusu();
    kapali(m);
    if (gecerli) ayseninki(m);
    else await ikramiDene('Ayşenin Onaycısı');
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

  it('bağlantı gelince ayar sunucudan tazelenir, sonraki kesintide yeni ayar kullanılır', async () => {
    const srv = korumaSunucusu({ 'm-ayse': ayse(), 'm-ali': ali() });
    ac(srv, factory);
    await cevrimiciGir(srv, 'Ali Demir', 1);
    await kes(srv);
    await gir('Ali Demir');
    alininki(await kalemMenusu());
    srv.ops['m-ali'] = opsOf({ local: yerel('Yeni Onaycı') }); // panelden yetki verildi
    await baglan(srv);
    await waitFor(async () => ayseninki(await kalemMenusu()), { timeout: 20_000 });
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
