/**
 * Personel QR sayfası üç kodu tanır: giriş-çıkış, personel alımı, terminal girişi.
 * Okunan adres açılmaz; alım ve terminal kodu yalnız onay ekranını getirir.
 */
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { ACCOUNT_ID, BRANCH_ID, type FakeRequest, reply, type Route, signedInRoutes, staffAccess } from '../../test/fakeApi';
import { adresiIzle, kamerayiKaldir, sahteKamera, yayin } from '../../test/kamera';
import { renderApp } from '../../test/render';

const DEVICE = '66666666-6666-4666-8666-666666666666';
const GIRIS = `K1.${DEVICE}.abc12.${'A'.repeat(22)}`;
const ALIM = 'aB3_-'.repeat(6) + 'xy';
const TERMINAL = 'cD4_-'.repeat(8) + 'xyz';
const alimYolu = `/m/puanim/onay/${ALIM}`;
const terminalYolu = `/m/pos-giris#${TERMINAL}`;
const APP = 'https://app.roofpos.com';
const POS = 'https://pos.roofpos.com';
const GECERSIZ = 'Bu QR bir giriş-çıkış kodu değil.';
const YALNIZ_ALIM = 'Kasadaki personel alımı QR kodunu okutun.';

const kayit = { id: 'r1', branchId: BRANCH_ID, branchName: 'Kadıköy', clockInAt: '2026-12-12T06:00:00Z', clockOutAt: null };
const alim = { id: 'sp1', status: 'PENDING', businessName: 'Yılmaz Kafe', branchName: 'Kadıköy', ticketNumber: 57, items: [{ name: 'Cheesecake', quantity: 1, pointsEach: 70, points: 70 }], required: 70, short: 0, wallet: { balance: 100, dailyLeft: 0, available: 100 }, expiresAt: '2026-12-13T10:05:00.000Z', mine: false };

let kamera: ReturnType<typeof sahteKamera>;
let adres: ReturnType<typeof adresiIzle>;
let okunan: number;
beforeEach(() => { okunan = 0; kamera = sahteKamera(); adres = adresiIzle(); });
afterEach(kamerayiKaldir);

function ac(yol = '/m/qr', ek: Record<string, Route> = {}) {
  return renderApp(yol, {
    token: 'tok', accountId: ACCOUNT_ID,
    routes: {
      ...signedInRoutes(staffAccess()),
      'POST /attendance/qr': { action: 'in', record: kayit },
      [`GET /me/staff-points/purchases/${ALIM}`]: alim,
      'POST /pos/terminal/qr/confirm': { terminal: 'Kasa 1', branch: 'Kadıköy' },
      ...ek,
    },
  });
}
const gonderilen = (api: ReturnType<typeof ac>['api']) => api.calls.filter((c) => c.method !== 'GET');
const yer = () => screen.getByTestId('location').textContent;

async function kameraylaOkut(...metinler: string[]) {
  const y = yayin();
  fireEvent.click(await screen.findByRole('button', { name: 'Kamerayı aç' }));
  await kamera.izin.liste.at(-1)!.tamam(y);
  await kamera.oynat.liste.at(-1)!.tamam();
  for (const metin of metinler) {
    okunan += 1;
    await waitFor(() => expect(kamera.kare.liste).toHaveLength(okunan));
    await kamera.kare.liste.at(-1)!.tamam([{ rawValue: metin }]);
  }
  return y;
}

describe('kamerayla okutma', () => {
  it('alım kodu yalnız onay ekranını açar; istek ancak Onayla ile gider', async () => {
    const { api } = ac('/m/qr', { [`POST /me/staff-points/purchases/${ALIM}/confirm`]: {} });
    const y = await kameraylaOkut(window.location.origin + alimYolu);
    expect(await screen.findByText('Cheesecake')).toBeInTheDocument();
    expect(yer()).toBe(alimYolu);
    expect(y.durdu()).toBe(true);
    expect(gonderilen(api)).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: 'Onayla' }));
    await waitFor(() => expect(gonderilen(api).map((c) => c.path)).toEqual([`/me/staff-points/purchases/${ALIM}/confirm`]));
    expect(adres.git).not.toHaveBeenCalled();
  });

  it('terminal kodu yalnız onay ekranını açar; jeton ancak Girişi onayla ile gider', async () => {
    const { api } = ac();
    const y = await kameraylaOkut(window.location.origin + terminalYolu);
    const onayla = await screen.findByRole('button', { name: 'Girişi onayla' });
    expect(yer()).toBe('/m/pos-giris');
    expect(y.durdu()).toBe(true);
    expect(gonderilen(api)).toEqual([]);
    fireEvent.click(onayla);
    expect(await screen.findByText(/Bu terminale giriş yapıldı/)).toBeInTheDocument();
    expect(gonderilen(api).map((c) => [c.path, c.body])).toEqual([['/pos/terminal/qr/confirm', { token: TERMINAL }]]);
    expect(adres.git).not.toHaveBeenCalled();
  });

  it('yabancı adres ve tanınmayan kod atlanır, kamera açık kalır; sonraki geçerli kod işlenir', async () => {
    const { api } = ac();
    const y = await kameraylaOkut(`https://app.roofpos.com.kotu.example${terminalYolu}`, 'https://kotu.example/', '8690000000001');
    await waitFor(() => expect(kamera.kare.liste).toHaveLength(4));
    expect(y.acik()).toBe(true);
    expect(yer()).toBe('/m/qr');
    expect(gonderilen(api)).toEqual([]);
    await kamera.kare.liste[3]!.tamam([{ rawValue: GIRIS }]);
    expect(await screen.findByText('Giriş yapıldı')).toBeInTheDocument();
    expect(adres.git).not.toHaveBeenCalled();
  });

  it('giriş-çıkışta ikinci onay biletiyle yinelenir; vazgeçince aynı kod yeniden okutulabilir', async () => {
    const bilet = `T1.${DEVICE}.abc.sig0123456789`;
    const { api } = ac('/m/qr', {
      'POST /attendance/qr': (req: FakeRequest) => req.body.confirm
        ? { action: 'out', record: { ...kayit, clockOutAt: '2026-12-12T13:00:00Z' } }
        : reply(409, { statusCode: 409, code: 'CONFIRM_REQUIRED', kind: 'EARLY_OUT', minutes: 120, message: 'Vardiyanız 18:00 itibarıyla bitiyor.', shift: { startsAt: '2026-12-12T06:00:00Z', endsAt: '2026-12-12T15:00:00Z' }, ticket: bilet }),
    });
    await kameraylaOkut(`${window.location.origin}/m/qr#${GIRIS}`);
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Vazgeç' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await kameraylaOkut(`${window.location.origin}/m/qr#${GIRIS}`);
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Evet, çıkış yap' }));
    expect(await screen.findByText('Çıkış yapıldı')).toBeInTheDocument();
    expect(gonderilen(api).map((c) => c.body)).toEqual([{ token: GIRIS }, { token: GIRIS }, { token: bilet, confirm: 'EARLY_OUT' }]);
  });
});

/** Metni telefonun kamerasından gelen bağlantı gibi verir; ayrıştırma kamerayla aynıdır. */
const metniAc = (metin: string, arama = '') => ac(`/m/qr${arama}#${metin}`);

describe('kodun adresi', () => {
  it.each([
    ['kendi adresi', undefined, 'http://localhost:3000'],
    ['yalnız yol', undefined, ''],
    ['uygulama adresi, uygulamada', APP, APP],
    ['kasa adresi, uygulamada', APP, POS],
    ['uygulama adresi, kasada', POS, APP],
    ['büyük harf ve varsayılan kapı', APP, 'HTTPS://APP.RoofPOS.com:443'],
  ])('kabul edilir: %s', async (_, origin, kok) => {
    if (origin) adres = adresiIzle({ origin });
    const alimEkrani = metniAc(kok + alimYolu);
    await waitFor(() => expect(yer()).toBe(alimYolu));
    alimEkrani.unmount();
    const { api } = metniAc(` ${kok}${terminalYolu}\n`);
    await waitFor(() => expect(yer()).toBe('/m/pos-giris'));
    expect(gonderilen(api)).toEqual([]);
    expect(adres.git).not.toHaveBeenCalled();
  });

  it.each([
    ['yabancı adres', APP, 'https://kotu.example'],
    ['Roof POS kodu, başka kurulumda', undefined, APP],
    ['şifresiz bağlantı', APP, 'http://app.roofpos.com'],
    ['başka kapı', APP, 'https://app.roofpos.com:8443'],
    ['başka alt alan', APP, 'https://hq.roofpos.com'],
    ['alan adı sonuna eklenmiş', APP, 'https://app.roofpos.com.kotu.example'],
    ['alan adı başına eklenmiş', APP, 'https://kotu-app.roofpos.com'],
    ['noktası değişmiş', APP, 'https://app-roofpos.com'],
    ['Kiril harfli', APP, 'https://аpp.roofpos.com'],
    ['adres kullanıcı adında', APP, 'https://app.roofpos.com@kotu.example'],
    ['adres kullanıcı adında, ters eğik çizgi', APP, 'https://kotu.example\\@app.roofpos.com'],
    ['adres yolda', APP, 'https://kotu.example/app.roofpos.com'],
    ['protokolsüz yabancı adres', APP, '//kotu.example'],
    ['kullanıcı adı ve parola', APP, 'https://ayse:gizli@app.roofpos.com'],
    ['yalnız kullanıcı adı', APP, 'https://ayse@app.roofpos.com'],
    ['blob', APP, 'blob:https://app.roofpos.com'],
    ['betik', APP, 'javascript:https://app.roofpos.com'],
  ])('reddedilir: %s', async (_, origin, kok) => {
    if (origin) adres = adresiIzle({ origin });
    for (const yol of [alimYolu, terminalYolu]) {
      const { api, unmount } = metniAc(kok + yol);
      expect(await screen.findByText(GECERSIZ)).toBeInTheDocument();
      expect(yer()).toBe('/m/qr');
      expect(gonderilen(api)).toEqual([]);
      unmount();
    }
    expect(adres.git).not.toHaveBeenCalled();
  });

  it.each([
    ['alım kodu kısa', alimYolu.slice(0, -1)],
    ['alım kodu uzun', alimYolu + 'x'],
    ['alım kodunda geçersiz harf', alimYolu.slice(0, -1) + '.'],
    ['alım kodunda ek yol', alimYolu + '/onayla'],
    ['alım kodunda soru işareti', alimYolu + '?onay=1'],
    ['alım kodunda ek parça', alimYolu + '#ek'],
    ['terminal kodu kısa', terminalYolu.slice(0, -1)],
    ['terminal kodu uzun', terminalYolu + 'x'],
    ['terminal kodunda geçersiz harf', terminalYolu.slice(0, -1) + '%'],
    ['terminal kodunda soru işareti', `/m/pos-giris?sonra=1#${TERMINAL}`],
    ['terminal kodu yolda', `/m/pos-giris/${TERMINAL}`],
    ['başka sayfa', `/panel/ayarlar#${TERMINAL}`],
    ['500 harften uzun', '/.'.repeat(260) + terminalYolu],
  ])('kendi adresinde de reddedilir: %s', async (_, yol) => {
    const { api } = metniAc(window.location.origin + yol);
    expect(await screen.findByText(GECERSIZ)).toBeInTheDocument();
    expect(yer()).toBe('/m/qr');
    expect(gonderilen(api)).toEqual([]);
  });

  it('giriş-çıkış jetonu yabancı bağlantıda da olsa yalnız kendi sunucumuza gider, bağlantı açılmaz', async () => {
    const { api } = metniAc(`https://kotu.example/m/qr#${GIRIS}`);
    expect(await screen.findByText('Giriş yapıldı')).toBeInTheDocument();
    expect(gonderilen(api).map((c) => [c.path, c.body])).toEqual([['/attendance/qr', { token: GIRIS }]]);
    expect(adres.git).not.toHaveBeenCalled();
  });
});

describe('yalnız personel alımı (?alim=1)', () => {
  it.each([['giriş-çıkış', GIRIS], ['terminal', window.location.origin + terminalYolu]])('%s kodu işlenmez, doğru kod istenir', async (_, metin) => {
    const { api } = ac('/m/qr?alim=1');
    const y = await kameraylaOkut(metin);
    expect(await screen.findByText(YALNIZ_ALIM)).toBeInTheDocument();
    expect(yer()).toBe('/m/qr');
    expect(y.durdu()).toBe(true);
    expect(gonderilen(api)).toEqual([]);
  });

  it('alım kodu onay ekranını açar', async () => {
    const { api } = ac('/m/qr?alim=1');
    await kameraylaOkut(window.location.origin + alimYolu);
    expect(await screen.findByText('Cheesecake')).toBeInTheDocument();
    expect(gonderilen(api)).toEqual([]);
  });
});
