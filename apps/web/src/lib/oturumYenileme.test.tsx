/**
 * Oturum yenileme: kişi çalıştıkça oturum sürer, arka plan istekleri süreyi
 * uzatmaz, bir saat hareketsizlikte ve girişten 12 saat sonra kapanır.
 */
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { ACCOUNT_ID, type FakeRequest, reply, type Route, user } from '../test/fakeApi';
import { baskaSekmeYazar, DK, dokun, ilerlet, jetonIcerigi, KAPATILDI, oturumSunucusu, SAAT, saatiKur, sekmeleriBagla, SN, SURESI_DOLDU } from '../test/oturumSunucusu';
import { renderApp } from '../test/render';
import { VIEW_KEY } from './session';

const YENILE = '/auth/session/renew';
const SAYAC = '/notifications/unread-count';
const KILIT = 'Oturumunuz sona erdi. Lütfen yeniden giriş yapın.';

beforeAll(async () => { await import('../pages/panel/BusinessesPage'); await import('../pages/pos/PosScreenPage'); await import('../pages/auth/LoginPage'); }, 120_000);
beforeEach(saatiKur);
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  sessionStorage.clear();
  Reflect.deleteProperty(navigator, 'locks');
});

type Ekran = ReturnType<typeof renderApp>;
const hazir = (e: Ekran) => within(e.container).findByRole('heading', { name: 'İşletmeler', hidden: true });
async function panel(sunucu: ReturnType<typeof oturumSunucusu>, ek: Record<string, Route> = {}, token = sunucu.ac()) {
  const ekran = renderApp('/panel/isletmeler', { token, accountId: ACCOUNT_ID, routes: sunucu.yollar(ek) });
  await hazir(ekran);
  return { ...ekran, token, yenilemeler: () => ekran.api.find('POST', YENILE) };
}
const kilit = () => screen.queryByRole('dialog', { name: KILIT });
const jeton = () => localStorage.getItem('ik.token')!;

describe('çalışan kişinin oturumu', () => {
  it('hareket oturumu yeniler; bir saat geçince de sayfa ve yazılanlar yerindedir', async () => {
    const { token, api, yenilemeler } = await panel(oturumSunucusu());
    fireEvent.click(screen.getByRole('button', { name: 'İşletme ekle' }));
    fireEvent.change(screen.getByLabelText('İşletme adı'), { target: { value: 'Yarım kalan' } });
    for (let i = 0; i < 8; i += 1) {
      await ilerlet(10 * DK);
      await dokun();
    }
    expect(yenilemeler()).toHaveLength(8);
    expect(yenilemeler()[0].headers.Authorization).toBe(`Bearer ${token}`);
    expect(jeton()).not.toBe(token);
    expect(jetonIcerigi(jeton())!.sid).toBe(jetonIcerigi(token)!.sid);
    expect(kilit()).toBeNull();
    expect(screen.getByLabelText('İşletme adı')).toHaveValue('Yarım kalan');
    // Sonraki istekler yeni jetonla gider, sayfa baştan yüklenmez.
    await ilerlet(DK);
    expect(api.find('GET', SAYAC).at(-1)!.headers.Authorization).toBe(`Bearer ${jeton()}`);
    expect(api.find('GET', '/businesses')).toHaveLength(1);
  });

  it.each(['pointerDown', 'keyDown', 'wheel', 'touchStart', 'input'] as const)('%s kullanım sayılır', async (olay) => {
    const { yenilemeler } = await panel(oturumSunucusu());
    await ilerlet(6 * DK);
    fireEvent[olay](document.body);
    await ilerlet(50);
    expect(yenilemeler()).toHaveLength(1);
  });

  it.each([[3600, 5 * DK], [400, 100 * SN]])('%i saniyelik jeton ilk kez ömrünün dörtte birinde, en geç beş dakikada yenilenir', async (omur, ilk) => {
    const basla = Date.now();
    const { yenilemeler } = await panel(oturumSunucusu({ omur }));
    await dokun();
    await ilerlet(ilk - 10 * SN - (Date.now() - basla));
    expect(yenilemeler()).toHaveLength(0);
    await ilerlet(12 * SN);
    expect(yenilemeler()).toHaveLength(1);
  });

  it('sonraki yenileme sunucunun bildirdiği süreyi bekler', async () => {
    const sunucu = oturumSunucusu();
    const { yenilemeler } = await panel(sunucu, { 'POST /auth/session/renew': (r: FakeRequest) => ({ ...sunucu.yenile(r), renewAfterSeconds: 120 }) });
    await ilerlet(6 * DK);
    await dokun();
    expect(yenilemeler()).toHaveLength(1);
    await dokun();
    await ilerlet(110 * SN);
    expect(yenilemeler()).toHaveLength(1);
    await ilerlet(15 * SN);
    expect(yenilemeler()).toHaveLength(2);
  });
});

describe('çalışmayan kişinin oturumu', () => {
  it('arka plan istekleri ve sekmeye dönmek süreyi uzatmaz; bir saatte kapanır', async () => {
    const basla = Date.now();
    const { api, yenilemeler } = await panel(oturumSunucusu());
    const once = api.find('GET', SAYAC).length;
    await ilerlet(30 * DK);
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new Event('focus'));
    window.dispatchEvent(new Event('pageshow'));
    await ilerlet(29 * DK - (Date.now() - basla - 30 * DK));
    expect(api.find('GET', SAYAC).length).toBeGreaterThan(once + 50);
    expect(yenilemeler()).toHaveLength(0);
    expect(kilit()).toBeNull();
    await ilerlet(61 * SN);
    expect(kilit()).toBeInTheDocument();
    // Kapanan oturum arka planda istek göndermeyi de bırakır.
    const son = api.calls.length;
    await ilerlet(10 * DK);
    expect(api.calls).toHaveLength(son);
  });

  it('sürekli çalışılsa da girişten 12 saat sonra kapanır', async () => {
    const sunucu = oturumSunucusu();
    const bitis = Date.now() + 20 * DK;
    const { api, yenilemeler } = await panel(sunucu, {}, sunucu.ac(undefined, 11 * SAAT + 40 * DK));
    while (Date.now() < bitis - 2 * DK) {
      await dokun();
      await ilerlet(DK);
    }
    expect(yenilemeler().length).toBeGreaterThan(2);
    expect(kilit()).toBeNull();
    await ilerlet(bitis - Date.now() + SN);
    expect(kilit()).toBeInTheDocument();
    const son = api.calls.length;
    await dokun();
    await ilerlet(10 * DK);
    expect(api.calls).toHaveLength(son);
  });
});

describe('cihaz saati sunucununkinden farklıysa', () => {
  it.each([70, 120])('saat %i dakika ileriyken giriş yapan kilitlenmez; bir saat boşta kalınca kilitlenir', async (dakika) => {
    // Arka plan istekleri yanıtsız kalır: süreyi yalnız cihaz ölçer.
    const { api } = renderApp('/giris', { routes: oturumSunucusu({ saatFarki: dakika * DK }).yollar({ 'GET /notifications/unread-count': () => new Promise(() => undefined) }) });
    fireEvent.change(await screen.findByLabelText(/E-posta/), { target: { value: user.email } });
    fireEvent.change(screen.getByLabelText(/Parola/), { target: { value: 'dogru-parola' } });
    fireEvent.click(screen.getByRole('button', { name: 'Giriş yap' }));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/panel'));
    await ilerlet(58 * DK);
    expect(kilit()).toBeNull();
    expect(api.find('POST', '/auth/login')).toHaveLength(1);
    await ilerlet(2 * DK);
    expect(kilit()).toBeInTheDocument();
  });

  it('saat 10 dakika ileriyken her tuşta yenileme istenmez', async () => {
    const { yenilemeler } = await panel(oturumSunucusu({ saatFarki: 10 * DK }));
    for (let i = 0; i < 12; i += 1) {
      fireEvent.keyDown(document.body, { key: 'a' });
      await ilerlet(SN);
    }
    expect(yenilemeler()).toHaveLength(0);
    await ilerlet(5 * DK);
    expect(yenilemeler()).toHaveLength(1);
  });

  it.each([58, 120])('saat %i dakika geriyken de çalışan kişinin oturumu yenilenir', async (dakika) => {
    const { yenilemeler } = await panel(oturumSunucusu({ saatFarki: -dakika * DK }));
    for (let i = 0; i < 7; i += 1) {
      await ilerlet(10 * DK);
      await dokun();
    }
    expect(yenilemeler()).toHaveLength(7);
    expect(kilit()).toBeNull();
  });

  it('sayfayı yenilemek bir saati baştan başlatmaz', async () => {
    const sunucu = oturumSunucusu({ saatFarki: 2 * SAAT });
    const sessiz = { 'GET /notifications/unread-count': () => new Promise(() => undefined) };
    const ilk = await panel(sunucu, sessiz);
    await ilerlet(6 * DK);
    await dokun();
    expect(ilk.yenilemeler()).toHaveLength(1);
    await ilerlet(50 * DK);
    ilk.unmount();
    await panel(sunucu, sessiz, jeton());
    expect(kilit()).toBeNull();
    await ilerlet(11 * DK);
    expect(kilit()).toBeInTheDocument();
  });
});

describe('uyku ve gizli sekme', () => {
  it('uzun uykudan sonraki ilk hareket kilitler; tuş sayfaya ulaşmaz', async () => {
    const { yenilemeler } = await panel(oturumSunucusu());
    const sayfa = vi.fn();
    document.addEventListener('keydown', sayfa);
    // Uykuda saat ilerler, bekleyen zamanlayıcılar çalışmaz.
    vi.setSystemTime(Date.now() + 5 * SAAT);
    expect(kilit()).toBeNull();
    fireEvent.keyDown(document.body, { key: 'Enter' });
    document.removeEventListener('keydown', sayfa);
    expect(kilit()).toBeInTheDocument();
    expect(sayfa).not.toHaveBeenCalled();
    expect(yenilemeler()).toHaveLength(0);
  });

  it('son hareketten sonra gizlenen sekme bir saat dolmadan kilitlenmez', async () => {
    const { yenilemeler } = await panel(oturumSunucusu());
    const gorunum = vi.spyOn(document, 'visibilityState', 'get');
    await ilerlet(4 * DK);
    await dokun();
    gorunum.mockReturnValue('hidden');
    document.dispatchEvent(new Event('visibilitychange'));
    await ilerlet(57 * DK);
    gorunum.mockReturnValue('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    await ilerlet(SN);
    expect(yenilemeler()).toHaveLength(1);
    expect(kilit()).toBeNull();
  });
});

describe('birden çok sekme', () => {
  it('başka sekmede yenilenen oturum bu sekmede de sürer', async () => {
    const sunucu = oturumSunucusu();
    const { api, token } = await panel(sunucu);
    await ilerlet(50 * DK);
    const yeni = sunucu.ver(jetonIcerigi(token)!.sid);
    await baskaSekmeYazar('ik.token', yeni);
    await ilerlet(20 * DK);
    expect(kilit()).toBeNull();
    expect(screen.getByRole('heading', { name: 'İşletmeler' })).toBeInTheDocument();
    expect(api.find('GET', SAYAC).at(-1)!.headers.Authorization).toBe(`Bearer ${yeni}`);
    expect(api.find('GET', '/businesses')).toHaveLength(1);
  });

  it.each([false, true])('aynı anda yenileyen iki sekme de açık kalır (tarayıcı kilidi: %s)', async (kilitVar) => {
    if (kilitVar) {
      let sira: Promise<unknown> = Promise.resolve();
      Object.defineProperty(navigator, 'locks', { configurable: true, value: {
        request: (_ad: string, is: () => Promise<unknown>) => { const sonuc = sira.then(is); sira = sonuc.catch(() => undefined); return sonuc; },
      } });
    }
    sekmeleriBagla();
    const sunucu = oturumSunucusu();
    const gec = { 'POST /auth/session/renew': async (r: FakeRequest) => { await new Promise((ok) => { setTimeout(ok, 300); }); return sunucu.yenile(r); } };
    const token = sunucu.ac();
    const a = await panel(sunucu, gec, token);
    const b = await panel(sunucu, gec, token);
    await ilerlet(6 * DK);
    await dokun();
    await ilerlet(5 * SN);
    expect(a.yenilemeler().length + b.yenilemeler().length).toBe(kilitVar ? 1 : 2);
    await ilerlet(58 * DK);
    expect(kilit()).toBeNull();
    for (const sekme of [a, b]) {
      expect(within(sekme.container).getByRole('heading', { name: 'İşletmeler' })).toBeInTheDocument();
      expect(sekme.api.find('GET', SAYAC).at(-1)!.headers.Authorization).toBe(`Bearer ${jeton()}`);
    }
  });

  it.each([['süresi dolmuş', SURESI_DOLDU], ['kapatılmış', KAPATILDI]])('eski jetonla giden isteğin gecikmiş "%s" yanıtı yeni oturumu kapatmaz', async (_ad, yanit) => {
    const sunucu = oturumSunucusu();
    let birak: ((v: unknown) => void) | undefined;
    let beklet = false;
    const { token, api, yenilemeler } = await panel(sunucu, {
      'GET /notifications/unread-count': () => (beklet ? new Promise((ok) => { beklet = false; birak = ok; }) : { unread: 0 }),
    });
    await ilerlet(4 * DK);
    beklet = true;
    await ilerlet(61 * SN);
    expect(birak).toBeDefined();
    expect(api.find('GET', SAYAC).at(-1)!.headers.Authorization).toBe(`Bearer ${token}`);
    await dokun();
    expect(yenilemeler()).toHaveLength(1);
    const yeni = jeton();
    expect(yeni).not.toBe(token);
    birak!(yanit);
    await ilerlet(SN);
    expect(kilit()).toBeNull();
    expect(jeton()).toBe(yeni);
    expect(screen.getByRole('heading', { name: 'İşletmeler' })).toBeInTheDocument();
  });
});

describe('yenileme başarısız olduğunda', () => {
  it('429: bildirilen süre dolmadan yeniden denemez, sonra ilk harekette yeniler', async () => {
    const sunucu = oturumSunucusu();
    let dolu = true;
    const { token, yenilemeler } = await panel(sunucu, {
      'POST /auth/session/renew': (r: FakeRequest) => (dolu ? reply(429, { code: 'RATE_LIMITED', message: 'Çok fazla deneme.', retryAfterSec: 90 }) : sunucu.yenile(r)),
    });
    await ilerlet(6 * DK);
    await dokun();
    expect(yenilemeler()).toHaveLength(1);
    dolu = false;
    await dokun();
    await ilerlet(80 * SN);
    expect(yenilemeler()).toHaveLength(1);
    expect(kilit()).toBeNull();
    await ilerlet(15 * SN);
    await dokun();
    expect(yenilemeler()).toHaveLength(2);
    expect(jeton()).not.toBe(token);
  });

  it.each([['bağlantı kopması', () => { throw new TypeError('Failed to fetch'); }], ['sunucu hatası', () => reply(500, { message: 'Internal server error' })]])(
    '%s: ekran kapanmaz, hareket sürünce yeniden denenir', async (_ad, hata) => {
      const sunucu = oturumSunucusu();
      let bozuk = true;
      const { token, yenilemeler } = await panel(sunucu, { 'POST /auth/session/renew': (r: FakeRequest) => (bozuk ? hata() : sunucu.yenile(r)) });
      await ilerlet(6 * DK);
      await dokun();
      expect(yenilemeler()).toHaveLength(1);
      expect(jeton()).toBe(token);
      expect(screen.getByRole('heading', { name: 'İşletmeler' })).toBeInTheDocument();
      // Kişi çalışmıyorsa kendi kendine denemez.
      await ilerlet(5 * DK);
      expect(yenilemeler()).toHaveLength(1);
      bozuk = false;
      await dokun();
      expect(yenilemeler()).toHaveLength(2);
      expect(jeton()).not.toBe(token);
    });

  it.each([
    ['403 SESSION_RENEWAL_DENIED', reply(403, { code: 'SESSION_RENEWAL_DENIED', message: 'Oturumunuz uzatılamıyor.' })],
    ['403 PORTAL_DENIED', reply(403, { code: 'PORTAL_DENIED', message: 'Bu adrese erişiminiz yok.' })],
    ['eski sunucu (404)', reply(404, { message: 'Cannot POST /auth/session/renew' })],
  ])('%s: ısrar etmez, ekran süre dolana kadar açık kalır', async (_ad, yanit) => {
    const { token, yenilemeler } = await panel(oturumSunucusu(), { 'POST /auth/session/renew': yanit });
    for (let i = 0; i < 5; i += 1) {
      await ilerlet(10 * DK);
      await dokun();
    }
    expect(yenilemeler()).toHaveLength(1);
    expect(jeton()).toBe(token);
    expect(kilit()).toBeNull();
    expect(screen.getByRole('heading', { name: 'İşletmeler' })).toBeInTheDocument();
  });

  it('eski sunucunun kodsuz 401 yanıtı bugünkü gibi giriş sayfasına götürür', async () => {
    let dustu = false;
    const sunucu = oturumSunucusu();
    await panel(sunucu, {
      'POST /auth/session/renew': reply(404, { message: 'Cannot POST /auth/session/renew' }),
      'GET /notifications/unread-count': () => (dustu ? reply(401, { message: 'Unauthorized' }) : { unread: 0 }),
    });
    dustu = true;
    await ilerlet(61 * SN);
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/giris'));
    expect(kilit()).toBeNull();
    expect(localStorage.getItem('ik.token')).toBeNull();
  });
});

describe('kişi oturumu dışındaki ekranlar', () => {
  it('salt okunur görüntüleme yenilenmez ve kişinin kendi oturumuna dokunmaz', async () => {
    const sunucu = oturumSunucusu();
    const kendi = sunucu.ac();
    const goruntule = sunucu.ac();
    sessionStorage.setItem(VIEW_KEY, JSON.stringify({ token: goruntule, accountId: ACCOUNT_ID, accountName: 'Yılmaz Gıda', expiresAt: new Date(Date.now() + 30 * DK).toISOString(), sessionId: 'vs1' }));
    const { api, yenilemeler } = await panel(sunucu, { 'POST /auth/session/renew': reply(403, { code: 'PLATFORM_VIEW_READ_ONLY', message: 'Salt okunur.' }) }, kendi);
    await ilerlet(10 * DK);
    await dokun();
    await ilerlet(10 * DK);
    await dokun();
    expect(yenilemeler()).toHaveLength(0);
    expect(api.find('GET', SAYAC).at(-1)!.headers.Authorization).toBe(`Bearer ${goruntule}`);
    expect(screen.getByRole('region', { name: 'Salt okunur görüntüleme' })).toBeInTheDocument();
    expect(kilit()).toBeNull();
    expect(jeton()).toBe(kendi);
  });

  it('satış ekranı başka sekmede yenilenen oturumda açık kalır, oturum değişince uyarır', async () => {
    const sunucu = oturumSunucusu();
    const token = sunucu.ac();
    renderApp('/satis', { token, accountId: ACCOUNT_ID, routes: sunucu.yollar() });
    expect(await screen.findByRole('heading', { name: 'Satış terminali kurulumu' })).toBeInTheDocument();
    await baskaSekmeYazar('ik.token', sunucu.ver(jetonIcerigi(token)!.sid));
    expect(screen.queryByText('Cihaz oturumu değişti')).toBeNull();
    await baskaSekmeYazar('ik.token', sunucu.ac());
    expect(await screen.findByText('Cihaz oturumu değişti')).toBeInTheDocument();
  });
});
