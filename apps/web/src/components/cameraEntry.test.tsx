/**
 * Giriş belgesinde kamera kapalıdır (deploy/Caddyfile, Permissions-Policy).
 * Kamera kullanan alana ilk geçişte belge bir kez yenilenir.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { StrictMode, useState } from 'react';
import { BrowserRouter, MemoryRouter, useNavigate } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { ACCOUNT_ID, accountSummary, fakeApi, type Route, signedInRoutes, staffAccess, user } from '../test/fakeApi';
import { adresiIzle, kamerayiKaldir, sahteKamera } from '../test/kamera';

const ANAHTAR = { jeton: 'ik.token', hesap: 'ik.account' };
let adres: ReturnType<typeof adresiIzle>;
let kameraAcik: boolean;

/** Chromium izin durumunu söyler; `null` bunu bildirmeyen tarayıcıdır. */
function izinBildir(bildir: boolean) {
  Object.defineProperty(document, 'featurePolicy', { configurable: true, value: bildir ? { allowsFeature: (ad: string) => ad !== 'camera' || kameraAcik } : undefined });
}
const cevrimici = (deger: boolean) => vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(deger);

beforeEach(() => {
  kameraAcik = false;
  sahteKamera();
  adres = adresiIzle();
  izinBildir(true);
  localStorage.setItem(ANAHTAR.jeton, 'tok');
  localStorage.setItem(ANAHTAR.hesap, ACCOUNT_ID);
});
afterEach(() => {
  kamerayiKaldir();
  vi.doUnmock('../config');
  delete (document as { featurePolicy?: unknown }).featurePolicy;
  delete window.__APP_STAFF_HOST__;
  sessionStorage.clear();
  window.history.replaceState(null, '', '/');
});

/** Belgeyi verilen adreste açar. Modüller yeniden yüklenir; belgenin ilk adresi modülde tutulur. */
async function belgeAc(ilk: string) {
  window.history.replaceState(null, '', ilk);
  vi.resetModules();
  const [{ CameraEntry }, { SessionProvider }] = await Promise.all([import('./CameraEntry'), import('../lib/session')]);
  const formAcildi = vi.fn();
  function Form() {
    useState(formAcildi);
    const git = useNavigate();
    return <><input aria-label="Not" /><button onClick={() => git('/m/qr')}>Diğer sayfa</button></>;
  }
  return {
    formAcildi,
    /** Aynı belgede kamera alanına geçer. `bellekte`: sayfa açılır, tarayıcının adresi değişmez. */
    gec(hedef: string, { bellekte = false } = {}) {
      if (!bellekte) window.history.pushState(null, '', hedef);
      const icerik = <CameraEntry><Form /></CameraEntry>;
      const api = fakeApi(signedInRoutes(staffAccess()));
      return render(
        <StrictMode>
          <QueryClientProvider client={new QueryClient()}>
            <SessionProvider fetchImpl={api.fetchImpl}>
              {bellekte ? <MemoryRouter initialEntries={[hedef]}>{icerik}</MemoryRouter> : <BrowserRouter>{icerik}</BrowserRouter>}
            </SessionProvider>
          </QueryClientProvider>
        </StrictMode>,
      );
    },
  };
}
const formuBekle = () => expect(screen.getByLabelText('Not')).toBeInTheDocument();

it.each(['/panel/stok/urunler?ara=s%C3%BCt&sayfa=2#liste', '/m/qr?alim=1#K1.a.b.c', '/satis?ekran=masalar', '/uye#anahtar'])('girişten %s adresine geçince form açılmadan bir kez yenilenir, adres korunur', async (hedef) => {
  const belge = await belgeAc('/giris');
  belge.gec(hedef);
  await waitFor(() => expect(adres.yenile).toHaveBeenCalledTimes(1));
  await act(async () => { await Promise.resolve(); });
  expect(adres.yenile).toHaveBeenCalledTimes(1);
  expect(belge.formAcildi).not.toHaveBeenCalled();
  expect(window.location.pathname + window.location.search + window.location.hash).toBe(hedef);
  expect(adres.git).not.toHaveBeenCalled();
});

it('yenilenen belgede kamera hâlâ kapalıysa döngüye girmez, form açılır', async () => {
  (await belgeAc('/giris')).gec('/m/qr').unmount();
  expect(adres.yenile).toHaveBeenCalledTimes(1);
  // Tarayıcının yenilemesi: aynı adres, yeni modüller, sunucu kamerayı yine kapalı veriyor.
  (await belgeAc('/m/qr')).gec('/m/qr');
  formuBekle();
  expect(adres.yenile).toHaveBeenCalledTimes(1);
});

it.each(['/panel', '/m', '/m/giris-cikis', '/satis', '/uye'])('belge zaten %s alanında açıldıysa yenilenmez', async (ilk) => {
  (await belgeAc(ilk)).gec('/m/qr');
  formuBekle();
  expect(adres.yenile).not.toHaveBeenCalled();
});

it.each(['/hesaplar', '/menu', '/paneller', '/mutfak'])('kamera kullanmayan %s adresinde yenilenmez', async (hedef) => {
  (await belgeAc('/giris')).gec(hedef);
  formuBekle();
  expect(adres.yenile).not.toHaveBeenCalled();
});

it('kamera bu belgede zaten açıksa yenilenmez', async () => {
  kameraAcik = true;
  (await belgeAc('/giris')).gec('/m');
  formuBekle();
  expect(adres.yenile).not.toHaveBeenCalled();
});

it('başka bir sayfanın içine gömülü belgede yenilenmez', async () => {
  vi.stubGlobal('top', {});
  (await belgeAc('/giris')).gec('/m');
  formuBekle();
  expect(adres.yenile).not.toHaveBeenCalled();
});

it('tarayıcının adresi açılan sayfadan farklıysa yenilenmez', async () => {
  // Yenileme tarayıcıdaki adresi yükler; kişi istediği sayfadan başka yere düşerdi.
  const belge = await belgeAc('/giris');
  belge.gec('/m', { bellekte: true });
  formuBekle();
  expect(window.location.pathname).toBe('/giris');
  expect(adres.yenile).not.toHaveBeenCalled();
});

it('izin durumunu bildirmeyen tarayıcıda yalnız Roof POS adresinde yenilenir', async () => {
  izinBildir(false);
  (await belgeAc('/giris')).gec('/m').unmount();
  expect(adres.yenile).not.toHaveBeenCalled();
  vi.doMock('../config', async (asil) => ({ ...(await asil<object>()), isRoofDomain: true }));
  (await belgeAc('/giris')).gec('/m').unmount();
  expect(adres.yenile).toHaveBeenCalledTimes(1);
  (await belgeAc('/m')).gec('/m');
  formuBekle();
  expect(adres.yenile).toHaveBeenCalledTimes(1);
});

it('kamerası olmayan tarayıcıda ve platform ekibinin adresinde yenilenmez', async () => {
  window.__APP_STAFF_HOST__ = window.location.host;
  (await belgeAc('/giris')).gec('/panel').unmount();
  delete window.__APP_STAFF_HOST__;
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: undefined });
  (await belgeAc('/giris')).gec('/panel');
  formuBekle();
  expect(adres.yenile).not.toHaveBeenCalled();
});

it.each([
  ['başka sekme oturumu değiştirdiyse', () => localStorage.setItem(ANAHTAR.jeton, 'baska-kisi')],
  ['başka sekme hesabı değiştirdiyse', () => localStorage.setItem(ANAHTAR.hesap, 'baska-hesap')],
  ['başka sekme çıkış yaptıysa', () => localStorage.removeItem(ANAHTAR.jeton)],
  ['tarayıcı depolamayı kapattıysa', () => { vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new DOMException('kapalı', 'SecurityError'); }); }],
  ['internet yoksa', () => { cevrimici(false); }],
])('%s yenilenmez; engel sonra kalksa da açık form silinmez', async (_, engelle) => {
  await belgeAc('/giris');
  const { SessionProvider, useSession } = await import('../lib/session');
  const { CameraEntry } = await import('./CameraEntry');
  function Kapi() {
    const [adim, ilerle] = useState(0);
    return <>
      <output>{useSession().token}</output>
      <button onClick={() => ilerle(adim + 1)}>Devam</button>
      {adim > 0 && <CameraEntry><input aria-label="Not" data-adim={adim} /></CameraEntry>}
    </>;
  }
  window.history.pushState(null, '', '/m/qr');
  render(
    <QueryClientProvider client={new QueryClient()}>
      <SessionProvider fetchImpl={fakeApi(signedInRoutes(staffAccess())).fetchImpl}>
        <BrowserRouter><Kapi /></BrowserRouter>
      </SessionProvider>
    </QueryClientProvider>,
  );
  // Oturum bellekte açıldıktan sonra engel çıkar.
  expect(screen.getByRole('status')).toHaveTextContent('tok');
  engelle();
  fireEvent.click(screen.getByRole('button', { name: 'Devam' }));
  fireEvent.change(screen.getByLabelText('Not'), { target: { value: 'yarım kalan yazı' } });
  // Engel kalkar ve ekran yeniden çizilir.
  vi.mocked(Storage.prototype.getItem).mockRestore?.();
  cevrimici(true);
  localStorage.setItem(ANAHTAR.jeton, 'tok');
  localStorage.setItem(ANAHTAR.hesap, ACCOUNT_ID);
  fireEvent(window, new Event('online'));
  fireEvent.click(screen.getByRole('button', { name: 'Devam' }));
  expect(screen.getByLabelText('Not')).toHaveAttribute('data-adim', '2');
  expect(screen.getByLabelText('Not')).toHaveValue('yarım kalan yazı');
  expect(adres.yenile).not.toHaveBeenCalled();
});

it('destek ekibinin görüntüleme sekmesi yenilenmez', async () => {
  // Kayıtlı oturum görüntülemeyle aynı olsa bile yalnız görüntüleme bilgisi yeterlidir.
  sessionStorage.setItem('ik.view', JSON.stringify({ token: 'tok', accountId: ACCOUNT_ID, accountName: 'Yılmaz Gıda', sessionId: 's1', expiresAt: new Date(Date.now() + 600_000).toISOString() }));
  (await belgeAc('/giris')).gec('/panel');
  formuBekle();
  expect(adres.yenile).not.toHaveBeenCalled();
});

it('sayfalar arasında geçerken açık belge yenilenmez', async () => {
  cevrimici(false);
  (await belgeAc('/giris')).gec('/m');
  cevrimici(true);
  fireEvent.click(screen.getByRole('button', { name: 'Diğer sayfa' }));
  expect(window.location.pathname).toBe('/m/qr');
  expect(adres.yenile).not.toHaveBeenCalled();
});

it('giriş formundan personel ekranına geçiş: sayfa verisi istenmeden bir kez yenilenir, oturum saklıdır', async () => {
  localStorage.clear();
  window.history.replaceState(null, '', '/giris');
  vi.resetModules();
  const { App } = await import('../App');
  const erisim = staffAccess();
  const yollar: Record<string, Route> = { ...signedInRoutes(erisim), 'POST /auth/login': { accessToken: 'yeni-jeton', user, accounts: [accountSummary(erisim)] } };
  const api = fakeApi(yollar);
  render(<BrowserRouter><App fetchImpl={api.fetchImpl} /></BrowserRouter>);
  fireEvent.change(await screen.findByLabelText(/E-posta/), { target: { value: 'ayse@ornek.com' } });
  fireEvent.change(screen.getByLabelText(/^Parola/), { target: { value: 'parola' } });
  expect(adres.yenile).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Giriş yap' }));
  await waitFor(() => expect(adres.yenile).toHaveBeenCalledTimes(1));
  expect(window.location.pathname).toBe('/m');
  expect(localStorage.getItem(ANAHTAR.jeton)).toBe('yeni-jeton');
  expect(localStorage.getItem(ANAHTAR.hesap)).toBe(ACCOUNT_ID);
  await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
  expect(adres.yenile).toHaveBeenCalledTimes(1);
  // Yenilemeden önce yalnız giriş ve yetki istenir.
  expect(api.calls.filter((c) => !['/auth/login', '/me', '/me/access'].includes(c.path))).toEqual([]);
});
