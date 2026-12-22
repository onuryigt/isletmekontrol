/**
 * Süresi dolan oturum: aynı kişi parolasıyla döner ve yazdıkları yerinde
 * kalır; başka kişi açık sayfayı görmez. Kapatılan oturum her sekmeyi temizler.
 */
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { ACCOUNT_ID, accountSummary, type FakeRequest, ownerAccess, reply, type Route, user } from '../../test/fakeApi';
import { baskaSekmeYazar, DK, dokun, ilerlet, jetonIcerigi, oturumSunucusu, SAAT, saatiKur, sekmeleriBagla, SN } from '../../test/oturumSunucusu';
import { renderApp } from '../../test/render';
import { PLATFORM_SESSION_KEY } from '../platform/platformApi';

const KILIT = 'Oturumunuz sona erdi. Lütfen yeniden giriş yapın.';
const TASLAK = 'Yarım kalan işletme';
const baskasi = { id: 'u2', email: 'mehmet@ornek.com', fullName: 'Mehmet Kaya', phone: null };

beforeAll(async () => { await import('../panel/BusinessesPage'); await import('./LoginPage'); }, 120_000);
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
