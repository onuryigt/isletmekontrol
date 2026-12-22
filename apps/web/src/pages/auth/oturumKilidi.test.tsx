/**
 * Süresi dolan oturum: aynı kişi parolasıyla döner ve yazdıkları yerinde
 * kalır; başka kişi açık sayfayı görmez. Kapatılan oturum her sekmeyi temizler.
 */
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { BrowserRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { App, makeQueryClient } from '../../App';
import { LANGUAGE_NAMES, PANEL_LANGUAGES, setLanguage, t } from '../../i18n';
import type { Ticket } from '../../lib/pos';
import { ACCOUNT_ID, accountSummary, fakeApi, type FakeRequest, ownerAccess, reply, type Route, user } from '../../test/fakeApi';
import { agDondu, baskaSekmeYazar, baskiyiUygula, DK, dokun, ilerlet, jetonIcerigi, oturumSunucusu, SAAT, saatiKur, sekmeleriBagla, SN, SURESI_DOLDU } from '../../test/oturumSunucusu';
import { renderApp } from '../../test/render';
import { PLATFORM_SESSION_KEY } from '../platform/platformApi';
import { PaymentScreen } from '../pos/payment/PaymentScreen';
import { type Method, paySettings } from '../pos/payment/paymentModel';
import { SessionLock } from './SessionLock';

const KILIT = 'Oturumunuz sona erdi. Lütfen yeniden giriş yapın.';
const TASLAK = 'Yarım kalan işletme';
const baskasi = { id: 'u2', email: 'mehmet@ornek.com', fullName: 'Mehmet Kaya', phone: null };

beforeAll(async () => { await import('../panel/BusinessesPage'); await import('./LoginPage'); await import('../panel/PeoplePage'); await import('../platform/PlatformLayout'); }, 120_000);
beforeEach(saatiKur);
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  sessionStorage.clear();
});

async function panel(sunucu: ReturnType<typeof oturumSunucusu>, ek: Record<string, Route> = {}, token = sunucu.ac()) {
  const ekran = renderApp('/panel/isletmeler', { token, accountId: ACCOUNT_ID, routes: sunucu.yollar(ek) });
  await within(ekran.container).findByRole('heading', { name: 'İşletmeler', hidden: true });
  return { ...ekran, token };
}
async function taslakYaz() {
  fireEvent.click(await screen.findByRole('button', { name: 'İşletme ekle' }));
  fireEvent.change(await screen.findByLabelText('İşletme adı'), { target: { value: TASLAK } });
}
/** Form doluyken süre dolar. */
async function kilitle(sunucu: ReturnType<typeof oturumSunucusu>, ek: Record<string, Route> = {}) {
  const ekran = await panel(sunucu, ek);
  await taslakYaz();
  await ilerlet(SAAT);
  expect(kilit()).toBeInTheDocument();
  return ekran;
}
const kilit = () => screen.queryByRole('dialog', { name: KILIT });
const jeton = () => localStorage.getItem('ik.token');
async function gonder(alan: RegExp, deger: string) {
  const pencere = within(screen.getByRole('dialog', { name: KILIT }));
  fireEvent.change(pencere.getByLabelText(alan), { target: { value: deger } });
  fireEvent.click(pencere.getByRole('button', { name: 'Giriş yap' }));
  await ilerlet(SN);
}
const parola = (deger = 'dogru-parola') => gonder(/Parola/, deger);
const kilitsiz = () => waitFor(() => expect(kilit()).toBeNull());
const cikis = () => fireEvent.click(within(screen.getByRole('dialog', { name: KILIT })).getByRole('button', { name: 'Çıkış yap' }));
const girisSayfasi = () => waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/giris'));

describe('süre dolunca aynı kişi', () => {
  it('sayfa gizlenir; parolayla dönünce yazılanlar yerindedir ve yeni oturumla kaydedilir', async () => {
    const sunucu = oturumSunucusu();
    const { api, token } = await kilitle(sunucu, { 'POST /businesses': reply(201, { id: 'b9', name: TASLAK }) });
    // Alttaki sayfa ve form erişilebilir değildir.
    expect(screen.queryByRole('textbox', { name: 'İşletme adı' })).toBeNull();
    expect(screen.queryByRole('heading', { name: 'İşletmeler' })).toBeNull();
    fireEvent.keyDown(kilit()!, { key: 'Escape' });
    await ilerlet(SN);
    expect(kilit()).toBeInTheDocument();

    await parola('yanlis');
    expect(screen.getByText('E-posta ya da parola hatalı.')).toBeInTheDocument();
    expect(kilit()).toBeInTheDocument();
    expect(jeton()).toBe(token);

    await parola();
    await kilitsiz();
    const giris = api.find('POST', '/auth/login').at(-1)!;
    expect(giris.body).toMatchObject({ email: user.email, password: 'dogru-parola' });
    expect(giris.headers.Authorization).toBeUndefined();
    expect(jetonIcerigi(jeton()!)!.sid).not.toBe(jetonIcerigi(token)!.sid);
    expect(screen.getByRole('textbox', { name: 'İşletme adı' })).toHaveValue(TASLAK);

    fireEvent.click(screen.getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('POST', '/businesses')).toHaveLength(1));
    expect(api.find('POST', '/businesses')[0].headers.Authorization).toBe(`Bearer ${jeton()}`);
    expect(api.find('POST', '/businesses')[0].body).toMatchObject({ name: TASLAK });
  });

  it('kaydederken sunucu süre doldu derse form korunur ve girişten sonra kaydedilir', async () => {
    const sunucu = oturumSunucusu();
    let doldu = true;
    const { api } = await panel(sunucu, {
      'POST /businesses': () => (doldu ? reply(401, { code: 'SESSION_EXPIRED', message: 'Oturumunuzun süresi doldu.' }) : reply(201, { id: 'b9', name: TASLAK })),
    });
    await taslakYaz();
    fireEvent.click(screen.getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(kilit()).toBeInTheDocument());
    doldu = false;
    await parola();
    await kilitsiz();
    expect(screen.getByRole('textbox', { name: 'İşletme adı' })).toHaveValue(TASLAK);
    fireEvent.click(screen.getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(screen.queryByRole('textbox', { name: 'İşletme adı' })).toBeNull());
    expect(api.find('POST', '/businesses')).toHaveLength(2);
  });

  it('dönen oturum da çalışıldıkça yenilenir', async () => {
    const { api } = await kilitle(oturumSunucusu());
    await parola();
    await kilitsiz();
    const donus = jeton();
    await ilerlet(6 * DK);
    await dokun();
    expect(api.find('POST', '/auth/session/renew')).toHaveLength(1);
    expect(api.find('POST', '/auth/session/renew')[0].headers.Authorization).toBe(`Bearer ${donus}`);
  });

  it('iki adımlı doğrulama: yanlış kod formu silmez, doğru kodla dönülür', async () => {
    const sunucu = oturumSunucusu();
    const { api, token } = await kilitle(sunucu, {
      'POST /auth/login': { twoFactorRequired: true, challenge: 'adim-1', expiresInSeconds: 300 },
      'POST /auth/login/2fa': (r: FakeRequest) => (r.body.code === '123456' ? sunucu.girisYaniti() : reply(400, { message: 'Kod doğru değil.' })),
    });
    await parola();
    expect(kilit()).toBeInTheDocument();
    expect(screen.queryByLabelText(/Parola/)).toBeNull();
    await gonder(/Doğrulama kodu/, '000000');
    expect(screen.getByText('Kod doğru değil.')).toBeInTheDocument();
    expect(jeton()).toBe(token);
    await gonder(/Doğrulama kodu/, '123456');
    await kilitsiz();
    expect(api.find('POST', '/auth/login/2fa').at(-1)!.body).toMatchObject({ challenge: 'adim-1', code: '123456' });
    expect(api.find('POST', '/auth/login/2fa').at(-1)!.headers.Authorization).toBeUndefined();
    expect(screen.getByRole('textbox', { name: 'İşletme adı' })).toHaveValue(TASLAK);
  });

  it('iki adımlı doğrulamadan parolaya geri dönülebilir', async () => {
    await kilitle(oturumSunucusu(), { 'POST /auth/login': { twoFactorRequired: true, challenge: 'adim-1', expiresInSeconds: 300 } });
    await parola();
    fireEvent.click(screen.getByRole('button', { name: 'Geri dön' }));
    expect(screen.getByLabelText(/Parola/)).toHaveValue('');
    expect(kilit()).toBeInTheDocument();
  });

  it.each([
    ['bağlantı kopması', () => { throw new TypeError('Failed to fetch'); }, /Sunucuya ulaşılamadı/],
    ['sunucu hatası', () => reply(500, { message: 'Internal server error' }), /Sistemde geçici bir sorun var/],
    ['çok fazla deneme', () => reply(429, { message: 'Çok fazla deneme yaptınız.', retryAfterSec: 60 }), /Çok fazla deneme yaptınız/],
  ])('girişte %s: ileti gösterilir, form kaybolmaz', async (_ad, hata, ileti) => {
    const sunucu = oturumSunucusu();
    let bozuk = true;
    await kilitle(sunucu, { 'POST /auth/login': () => (bozuk ? hata() : sunucu.girisYaniti()) });
    await parola();
    expect(within(kilit()!).getByRole('alert')).toHaveTextContent(ileti);
    bozuk = false;
    await parola();
    await kilitsiz();
    expect(screen.getByRole('textbox', { name: 'İşletme adı' })).toHaveValue(TASLAK);
  });

  it('yetkisi bu arada azaldıysa eski form yeni yetkiyle gösterilmez', async () => {
    const sunucu = oturumSunucusu();
    let erisim = ownerAccess();
    await kilitle(sunucu, { 'GET /me/access': () => erisim });
    // Sayfayı hâlâ görür ama işletme ekleyemez.
    const { BUSINESS_CREATE: _alinan, ...kalan } = erisim.permissions;
    erisim = { ...erisim, permissions: kalan };
    await parola();
    await kilitsiz();
    expect(await screen.findByRole('heading', { name: 'İşletmeler' })).toBeInTheDocument();
    expect(screen.queryByDisplayValue(TASLAK)).toBeNull();
    expect(screen.queryByRole('button', { name: 'İşletme ekle' })).toBeNull();
  });
});

describe('kilit dururken', () => {
  it('ağın geri gelmesi istek göndermez ve formu silmez', async () => {
    const { api } = await kilitle(oturumSunucusu());
    const once = api.calls.length;
    agDondu();
    await ilerlet(5 * SN);
    expect(kilit()).toBeInTheDocument();
    expect(screen.getByDisplayValue(TASLAK)).toBeInTheDocument();
    expect(api.calls).toHaveLength(once);
    await parola();
    await kilitsiz();
    expect(screen.getByRole('textbox', { name: 'İşletme adı' })).toHaveValue(TASLAK);
  });

  it('panelde Ctrl+K komut paletini açmaz; girişten sonra yine açar', async () => {
    await panel(oturumSunucusu());
    await ilerlet(SAAT);
    const palet = () => screen.queryByRole('dialog', { name: 'Komut paleti', hidden: true });
    for (const yer of [document.body, within(kilit()!).getByLabelText(/Parola/)]) {
      for (const tus of [{ ctrlKey: true }, { metaKey: true }]) {
        fireEvent.keyDown(yer, { key: 'k', ...tus });
        await ilerlet(SN);
        expect(palet()).toBeNull();
      }
    }
    await parola();
    await kilitsiz();
    fireEvent.keyDown(document.body, { key: 'k', ctrlKey: true });
    await waitFor(() => expect(palet()).toBeInTheDocument());
  });

  it('platform yönetiminde Ctrl+K hızlı aramayı açmaz; girişten sonra yine açar', async () => {
    sessionStorage.setItem(PLATFORM_SESSION_KEY, JSON.stringify({ token: 'yonetici', expiresAt: new Date(Date.now() + 5 * SAAT).toISOString() }));
    const sunucu = oturumSunucusu();
    renderApp('/yonetim', { token: sunucu.ac(), routes: sunucu.yollar({
      'GET /platform/me': { isPlatformAdmin: true, role: 'ADMIN', twoFactorEnabled: true, sessionMinutes: 120 },
    }) });
    await screen.findByRole('button', { name: 'Hızlı ara' });
    await ilerlet(SAAT);
    const arama = () => screen.queryByRole('dialog', { name: 'Firma yönetiminde ara', hidden: true });
    for (const yer of [document.body, within(kilit()!).getByLabelText(/Parola/)]) {
      fireEvent.keyDown(yer, { key: 'k', ctrlKey: true });
      await ilerlet(SN);
      expect(arama()).toBeNull();
    }
    await parola();
    await kilitsiz();
    fireEvent.keyDown(document.body, { key: 'k', ctrlKey: true });
    expect(arama()).toBeInTheDocument();
  });

  it('kasa ödeme ekranının tuşları çalışmaz', () => {
    const kapat = vi.fn();
    const sec = vi.fn();
    const ekran = (kilitli: boolean) => (
      <>
        <Odeme kapat={kapat} sec={sec} />
        {kilitli && <SessionLock email={user.email} authenticate={async () => null} logout={() => undefined} />}
      </>
    );
    const { rerender } = render(ekran(true));
    const tutar = screen.getByLabelText('Ödenecek tutar');
    const ilk = tutar.textContent;
    for (const yer of [document.body, screen.getByLabelText(/Parola/)]) {
      for (const key of ['5', 'F9', 'Enter', 'Escape']) fireEvent.keyDown(yer, { key });
    }
    expect(kapat).not.toHaveBeenCalled();
    expect(sec).not.toHaveBeenCalled();
    expect(tutar).toHaveTextContent(ilk!);
    rerender(ekran(false));
    fireEvent.keyDown(document.body, { key: 'F9' });
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(sec).toHaveBeenCalledTimes(1);
    expect(kapat).toHaveBeenCalledTimes(1);
  });

  it('yazdırınca sayfa kâğıda çıkmaz; girişten sonra çıkar', async () => {
    const { container } = await panel(oturumSunucusu());
    const baslik = within(container).getByRole('heading', { name: 'İşletmeler' });
    const kagitta = () => {
      const geriAl = baskiyiUygula();
      try { expect(baslik).toBeVisible(); return true; } catch { return false; } finally { geriAl(); }
    };
    expect(kagitta()).toBe(true);
    await ilerlet(SAAT);
    expect(kilit()).toBeInTheDocument();
    expect(kagitta()).toBe(false);
    await parola();
    await kilitsiz();
    expect(kagitta()).toBe(true);
  });

  it('kilitle kesilen sorgular girişten sonra yeniden çalışır', async () => {
    const sunucu = oturumSunucusu();
    let doldu = true;
    const uye = {
      id: 'm1', status: 'ACTIVE', user: { id: 'p1', fullName: 'Zeynep Ak', email: 'zeynep@ornek.com', phone: null }, isSelf: false,
      role: { id: 'r1', name: 'Garson', isOwner: false }, units: [], restricted: false, createdAt: '2026-12-01T00:00:00Z',
    };
    renderApp('/panel/kisiler', { token: sunucu.ac(), accountId: ACCOUNT_ID, routes: sunucu.yollar({
      'GET /roles': () => (doldu ? SURESI_DOLDU : []),
      // Kilit bu yanıt beklenirken gelir.
      'GET /members': () => (doldu ? new Promise(() => undefined) : [uye]),
    }) });
    await waitFor(() => expect(kilit()).toBeInTheDocument());
    doldu = false;
    await parola();
    await kilitsiz();
    expect(await screen.findByRole('tab', { name: 'Ekip (1)' })).toBeInTheDocument();
    expect(screen.getByText('Zeynep Ak')).toBeInTheDocument();
  });

  it('geri tuşu arkadaki sayfayı değiştirmez; girişten sonra yine çalışır', async () => {
    const sunucu = oturumSunucusu();
    localStorage.setItem('ik.token', sunucu.ac());
    localStorage.setItem('ik.account', ACCOUNT_ID);
    window.history.replaceState(null, '', '/panel/kisiler');
    const { unmount } = render(<BrowserRouter><App fetchImpl={fakeApi(sunucu.yollar()).fetchImpl} queryClient={makeQueryClient()} /></BrowserRouter>);
    const git = async (yol: string) => {
      act(() => { window.history.pushState({ idx: window.history.state.idx + 1, key: yol, usr: null }, '', yol); window.dispatchEvent(new PopStateEvent('popstate', { state: window.history.state })); });
      await ilerlet(SN);
    };
    const geri = async (adim = 1) => { act(() => { for (let i = 0; i < adim; i++) window.history.back(); }); await ilerlet(SN); };
    await screen.findByRole('heading', { name: 'Kişiler' });
    await git('/panel/roller');
    await git('/panel/isletmeler');
    await taslakYaz();
    await ilerlet(SAAT);
    expect(kilit()).toBeInTheDocument();
    for (const adim of [1, 2]) {
      await geri(adim);
      expect(window.location.pathname).toBe('/panel/isletmeler');
      expect(screen.getByDisplayValue(TASLAK)).toBeInTheDocument();
    }
    await parola();
    await kilitsiz();
    expect(screen.getByRole('textbox', { name: 'İşletme adı' })).toHaveValue(TASLAK);
    await geri();
    expect(window.location.pathname).toBe('/panel/roller');
    expect(screen.queryByDisplayValue(TASLAK)).toBeNull();
    unmount();
    window.history.replaceState(null, '', '/');
  });

  it('kilitten sonra açılan pencere parola alanını ekran okuyucudan gizlemez', async () => {
    const sunucu = oturumSunucusu();
    await kilitle(sunucu);
    act(() => { window.dispatchEvent(new Event('ik:palette')); });
    await ilerlet(SN);
    const pencereler = Array.from(document.querySelectorAll('.MuiDialog-root'));
    expect(pencereler.length).toBeGreaterThan(1);
    expect(pencereler.filter((p) => !p.hasAttribute('data-session-lock')).every((p) => p.hasAttribute('inert'))).toBe(true);
    // `getByRole` ekran okuyucudan gizlenen öğeyi bulmaz.
    expect(within(screen.getByRole('dialog', { name: KILIT })).getByLabelText(/Parola/)).toBeInTheDocument();
    await parola();
    await kilitsiz();
    expect(document.querySelectorAll('[inert]')).toHaveLength(0);
    expect(screen.getByDisplayValue(TASLAK)).toBeInTheDocument();
  });

  it('kimin oturumu olduğu yazar; yanlış paroladan sonra imleç alana döner', async () => {
    await kilitle(oturumSunucusu());
    const pencere = within(kilit()!);
    expect(pencere.getByText(user.email)).toBeInTheDocument();
    // Fareyle basınca odak düğmeye geçer.
    act(() => pencere.getByRole('button', { name: 'Giriş yap' }).focus());
    await parola('yanlis');
    expect(pencere.getByText('E-posta ya da parola hatalı.')).toBeInTheDocument();
    expect(pencere.getByLabelText(/Parola/)).toHaveFocus();
  });

  it.each(PANEL_LANGUAGES.filter((dil) => dil !== 'tr').map((dil) => [LANGUAGE_NAMES[dil], dil] as const))('%s: ekranda ve hatada Türkçe metin kalmaz', async (_ad, dil) => {
    const metinler = ['Oturumunuz sona erdi. Lütfen yeniden giriş yapın.', 'Parola', 'Giriş yap', 'Çıkış yap', 'Bir sorun oluştu. Lütfen tekrar deneyin.'];
    await act(() => setLanguage(dil, { remember: false }));
    render(<SessionLock email={user.email} authenticate={() => Promise.reject(new Error('beklenmeyen'))} logout={() => undefined} />);
    fireEvent.change(document.querySelector('input[name="answer"]')!, { target: { value: 'x' } });
    fireEvent.click(screen.getByRole('button', { name: t('Giriş yap') }));
    const uyari = await screen.findByRole('alert');
    for (const metin of metinler) {
      expect(t(metin)).not.toBe(metin);
      expect(screen.getByRole('dialog')).not.toHaveTextContent(metin);
    }
    expect(uyari).toHaveTextContent(t(metinler[4]));
  });
});

describe('kilitliyken geç kalan ya da değişen kimlik', () => {
  it('çıkıştan sonra gelen giriş yanıtı oturum açmaz ve sunucuda kapatılır', async () => {
    const sunucu = oturumSunucusu();
    let birak!: (yanit: unknown) => void;
    await kilitle(sunucu, { 'POST /auth/login': () => new Promise((ok) => { birak = ok; }) });
    await parola();
    cikis();
    await girisSayfasi();
    const gec = sunucu.girisYaniti();
    birak(gec);
    await ilerlet(SN);
    expect(jeton()).toBeNull();
    expect(screen.getByTestId('location')).toHaveTextContent('/giris');
    expect(sunucu.acik(jetonIcerigi(gec.accessToken)!.sid)).toBe(false);
  });

  it('hesaptan çıkarılan kişi formu göremez ve açılan oturum kapatılır', async () => {
    const sunucu = oturumSunucusu();
    let yeni = '';
    await kilitle(sunucu, { 'POST /auth/login': () => {
      const yanit = sunucu.girisYaniti();
      yeni = yanit.accessToken;
      return { ...yanit, accounts: [] };
    } });
    await parola();
    await girisSayfasi();
    await ilerlet(SN);
    expect(screen.queryByDisplayValue(TASLAK)).toBeNull();
    expect(jeton()).toBeNull();
    expect(sunucu.acik(jetonIcerigi(yeni)!.sid)).toBe(false);
  });
});

describe('süre dolunca başka kişi', () => {
  it('çıkıp kendi hesabıyla girince önceki sayfayı görmez', async () => {
    const sunucu = oturumSunucusu();
    let giren = user;
    await kilitle(sunucu, {
      'GET /me': () => ({ user: giren, accounts: [accountSummary(ownerAccess())] }),
      'POST /auth/login': () => { giren = baskasi; return sunucu.girisYaniti(baskasi); },
    });
    cikis();
    await girisSayfasi();
    expect(screen.queryByDisplayValue(TASLAK)).toBeNull();
    expect(jeton()).toBeNull();
    fireEvent.change(await screen.findByLabelText(/E-posta/), { target: { value: baskasi.email } });
    fireEvent.change(screen.getByLabelText(/Parola/), { target: { value: 'dogru-parola' } });
    fireEvent.click(screen.getByRole('button', { name: 'Giriş yap' }));
    await waitFor(() => expect(screen.getByTestId('location')).not.toHaveTextContent('/giris'));
    expect(jetonIcerigi(jeton()!)!.sub).toBe(baskasi.id);
    expect(screen.queryByDisplayValue(TASLAK)).toBeNull();
  });

  it('sunucu başka kişi döndürürse sayfa temizlenir ve açılan oturum kapatılır', async () => {
    const sunucu = oturumSunucusu();
    const { api } = await kilitle(sunucu, { 'POST /auth/login': () => sunucu.girisYaniti(baskasi) });
    await parola();
    await girisSayfasi();
    expect(screen.queryByDisplayValue(TASLAK)).toBeNull();
    expect(jeton()).toBeNull();
    const kapanan = api.find('POST', '/auth/logout');
    expect(kapanan).toHaveLength(1);
    expect(jetonIcerigi(kapanan[0])!.sub).toBe(baskasi.id);
  });
});

describe('açık sayfa dururken başka sekmede', () => {
  it('iki sekme kilitlenince birinde giriş ikisini de açar; iki form da kalır', async () => {
    sekmeleriBagla();
    const sunucu = oturumSunucusu();
    const token = sunucu.ac();
    const sekmeler = [await panel(sunucu, {}, token), await panel(sunucu, {}, token)];
    for (const [i, sekme] of sekmeler.entries()) {
      fireEvent.click(within(sekme.container).getByRole('button', { name: 'İşletme ekle', hidden: true }));
      await waitFor(() => expect(screen.getAllByLabelText('İşletme adı')).toHaveLength(i + 1));
      fireEvent.change(screen.getAllByLabelText('İşletme adı')[i], { target: { value: `${TASLAK} ${i}` } });
    }
    await ilerlet(SAAT);
    const kilitler = () => screen.queryAllByRole('dialog', { name: KILIT, hidden: true });
    expect(kilitler()).toHaveLength(2);
    const pencere = within(kilitler()[0]);
    fireEvent.change(pencere.getByLabelText(/Parola/), { target: { value: 'dogru-parola' } });
    fireEvent.click(pencere.getByRole('button', { name: 'Giriş yap', hidden: true }));
    await waitFor(() => expect(kilitler()).toHaveLength(0));
    for (const [i, sekme] of sekmeler.entries()) {
      expect(within(sekme.container).getByTestId('location')).toHaveTextContent('/panel/isletmeler');
      expect(screen.getByDisplayValue(`${TASLAK} ${i}`)).toBeInTheDocument();
    }
    expect(sekmeler.flatMap((s) => s.api.find('POST', '/auth/login'))).toHaveLength(1);
  });

  it('kilitliyken açılan yeni sekme kilitli sekmeyi atmaz; orada girince form döner', async () => {
    sekmeleriBagla();
    const sunucu = oturumSunucusu();
    const { container, token } = await kilitle(sunucu);
    const yeni = renderApp('/panel/isletmeler', { routes: sunucu.yollar() });
    await waitFor(() => expect(within(yeni.container).getByTestId('location')).toHaveTextContent('/giris'));
    await ilerlet(SN);
    expect(kilit()).toBeInTheDocument();
    expect(jeton()).toBe(token);
    expect(within(container).getByTestId('location')).toHaveTextContent('/panel/isletmeler');
    const giris = within(yeni.container);
    fireEvent.change(await giris.findByLabelText(/E-posta/), { target: { value: user.email } });
    fireEvent.change(giris.getByLabelText(/Parola/), { target: { value: 'dogru-parola' } });
    fireEvent.click(giris.getByRole('button', { name: 'Giriş yap', hidden: true }));
    await kilitsiz();
    expect(screen.getByDisplayValue(TASLAK)).toBeInTheDocument();
  });

  it('aynı kişi girer ama kimlik o an doğrulanamazsa kilit durur; parolayla form döner', async () => {
    const sunucu = oturumSunucusu();
    let bozuk = false;
    await panel(sunucu, { 'GET /me': () => (bozuk ? reply(500, { message: 'x' }) : { user, accounts: [accountSummary(ownerAccess())] }) });
    await taslakYaz();
    bozuk = true;
    await baskaSekmeYazar('ik.token', sunucu.ac());
    await ilerlet(5 * SN);
    expect(kilit()).toBeInTheDocument();
    bozuk = false;
    await parola();
    await kilitsiz();
    expect(screen.getByRole('textbox', { name: 'İşletme adı' })).toHaveValue(TASLAK);
  });

  it('aynı kişi azalmış yetkiyle girerse eski form gösterilmez', async () => {
    const sunucu = oturumSunucusu();
    let erisim = ownerAccess();
    await panel(sunucu, { 'GET /me/access': () => erisim });
    await taslakYaz();
    const { BUSINESS_CREATE: _alinan, ...kalan } = erisim.permissions;
    erisim = { ...erisim, permissions: kalan };
    await baskaSekmeYazar('ik.token', sunucu.ac());
    await kilitsiz();
    expect(await screen.findByRole('heading', { name: 'İşletmeler' })).toBeInTheDocument();
    expect(screen.queryByDisplayValue(TASLAK)).toBeNull();
    expect(screen.queryByRole('button', { name: 'İşletme ekle' })).toBeNull();
  });

  it('başka kişi girerse bu sekme temizlenir, onun oturumuna dokunulmaz', async () => {
    const sunucu = oturumSunucusu();
    const { api } = await panel(sunucu);
    await taslakYaz();
    const onunki = sunucu.ac(baskasi);
    await baskaSekmeYazar('ik.token', onunki);
    await girisSayfasi();
    expect(screen.queryByDisplayValue(TASLAK)).toBeNull();
    expect(jeton()).toBe(onunki);
    expect(api.calls.some((c) => c.headers.Authorization === `Bearer ${onunki}`)).toBe(false);
  });
});

describe('oturumu kapatma', () => {
  it('kapatılan oturum bütün sekmeleri ve yönetici oturumunu temizler', async () => {
    sekmeleriBagla();
    sessionStorage.setItem(PLATFORM_SESSION_KEY, JSON.stringify({ token: 'yonetici', expiresAt: new Date(Date.now() + SAAT).toISOString() }));
    const sunucu = oturumSunucusu();
    const token = sunucu.ac();
    const a = await panel(sunucu, {}, token);
    // İkinci sekme sunucuya sormaz: kapanışı yalnız diğer sekmeden öğrenir.
    const b = await panel(sunucu, { 'GET /notifications/unread-count': () => new Promise(() => undefined) }, token);
    await taslakYazIcinde(a.container);
    const oncekiB = b.api.calls.length;
    sunucu.kapat(jetonIcerigi(token)!.sid);
    await ilerlet(62 * SN);
    for (const sekme of [a, b]) {
      await waitFor(() => expect(within(sekme.container).getByTestId('location')).toHaveTextContent('/giris'));
    }
    expect(b.api.calls.slice(oncekiB).filter((c) => c.headers.Authorization)).toHaveLength(0);
    expect(kilit()).toBeNull();
    expect(screen.queryByDisplayValue(TASLAK)).toBeNull();
    expect(jeton()).toBeNull();
    expect(localStorage.getItem('ik.account')).toBeNull();
    expect(sessionStorage.getItem(PLATFORM_SESSION_KEY)).toBeNull();
  });

  it.each([['çalışırken', false], ['kesikken', true]])('süresi dolmuş jetonla çıkış, bağlantı %s bu cihazda tamamlanır', async (_ad, kopuk) => {
    const sunucu = oturumSunucusu();
    const ekran = await kilitle(sunucu, kopuk ? { 'POST /auth/logout': () => { throw new TypeError('Failed to fetch'); } } : {});
    const { sid } = jetonIcerigi(ekran.token)!;
    cikis();
    await girisSayfasi();
    await ilerlet(SN);
    expect(jeton()).toBeNull();
    expect(kilit()).toBeNull();
    expect(screen.queryByDisplayValue(TASLAK)).toBeNull();
    const istek = ekran.api.find('POST', '/auth/logout');
    expect(istek).toHaveLength(1);
    expect(istek[0].headers.Authorization).toBe(`Bearer ${ekran.token}`);
    expect(sunucu.acik(sid)).toBe(kopuk);
  });
});

async function taslakYazIcinde(kok: HTMLElement) {
  fireEvent.click(within(kok).getByRole('button', { name: 'İşletme ekle', hidden: true }));
  fireEvent.change(await screen.findByLabelText('İşletme adı'), { target: { value: TASLAK } });
}

const yontemler: Method[] = [{ id: 'cash', name: 'Nakit', kind: 'CASH' }, { id: 'card', name: 'Kredi kartı', kind: 'CARD' }];
const adisyon: Ticket = {
  id: 'a1', number: 12, status: 'OPEN', total: 7500, paidTotal: 0, pendingTotal: 0, remaining: 7500, canClose: false, payments: [],
  version: 1, orderType: 'DINE_IN', openedAt: '2026-01-01T10:00:00Z', openedByName: 'Test', closedAt: null, closedByName: null,
  terminalName: 'Kasa', businessDate: '2026-01-01', taxTotal: 682, changeGiven: 0, itemCount: 1, customerLabel: null, hasSale: false,
  lines: [{
    id: 'l1', name: 'Tost', menuItemId: 'tost', code: null, categoryName: null, quantity: 1, unitPrice: 7500, total: 7500, taxRateBp: 1000,
    addedByName: 'Test', kind: 'ITEM', note: null, configKey: null, children: [], displayUnitPrice: 7500, displayTotal: 7500, unpaidNet: 7500,
  }],
};
function Odeme({ kapat, sec }: { kapat(): void; sec(): void }) {
  return (
    <PaymentScreen open ticket={adisyon} methods={yontemler.map((method) => ({ method, disabled: null }))}
      settings={paySettings({ defaultPaymentAmount: 'REMAINING' })} fKeys={new Map([['F9', yontemler[1]]])}
      busy={false} online suspended={false} blocked={null} onChoose={sec} onCloseTicket={async () => undefined} onSplit={async () => undefined}
      onSplitGroups={async () => undefined} onVoid={() => undefined} onEdit={() => undefined} onWait={() => undefined} onClose={kapat} />
  );
}
