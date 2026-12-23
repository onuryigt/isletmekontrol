/**
 * Üç QR/barkod okuyucusunda vazgeçme: kamera ışığı yanık kalmaz, geç gelen
 * izin ya da kare işlem başlatmaz ve geç hata mesajı çıkmaz.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { type ReactElement, useState } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { SessionProvider } from '../lib/session';
import { ACCOUNT_ID, BRANCH_ID, fakeApi, signedInRoutes, staffAccess } from '../test/fakeApi';
import { kamerayiKaldir, sahteKamera, type Yayin, yayin } from '../test/kamera';
import { ScanDialog } from './panel/stock/common';
import { type Extras, OrderSection } from './pos/MemberAppExtras';
import { QrScanPage } from './staff/QrScanPage';

const JETON = `K1.66666666-6666-4666-8666-666666666666.abc12.${'A'.repeat(22)}`;
let kamera: ReturnType<typeof sahteKamera>;
let api: ReturnType<typeof fakeApi>;
const barkodOkundu = vi.fn();

function StokPenceresi() {
  const [acik, setAcik] = useState(false);
  return acik
    ? <ScanDialog onClose={() => setAcik(false)} onText={(metin) => { setAcik(false); barkodOkundu(metin); }} />
    : <button onClick={() => setAcik(true)}>Barkod okut</button>;
}
const bos = { catalog: [], redemptions: [], badges: [], suggestions: { again: [], discover: [] }, branches: [], profile: { birthMonth: null, birthDay: null, autoOff: false }, ratings: [], orders: [], rateWindowDays: 7 } as Extras;

const okuyucular: { ad: string; ekran: ReactElement; ac: string; kapat: string; hata: RegExp; kod: string; sonuc(): unknown[] }[] = [
  { ad: 'personel QR sayfası', ekran: <QrScanPage />, ac: 'Kamerayı aç', kapat: 'Vazgeç', hata: /Kameraya izin verilmedi/, kod: JETON, sonuc: () => api.find('POST', '/attendance/qr') },
  { ad: 'stok barkod penceresi', ekran: <StokPenceresi />, ac: 'Barkod okut', kapat: 'Kapat', hata: /Kamera açılamadı/, kod: '8690000000001', sonuc: () => barkodOkundu.mock.calls },
  { ad: 'üye uygulaması', ekran: <OrderSection session="oturum" extras={bos} fakePay={false} />, ac: 'Masadaki kodu okut', kapat: 'Taramayı durdur', hata: /Kamera açılamadı/, kod: 'https://ornek.com/menu#masa-1', sonuc: () => api.calls.filter((c) => c.path === '/pos/qr' && c.headers['x-menu-token'] === 'masa-1') },
];

beforeEach(() => {
  barkodOkundu.mockClear();
  kamera = sahteKamera();
  localStorage.setItem('ik.token', 'tok');
  localStorage.setItem('ik.account', ACCOUNT_ID);
  api = fakeApi({
    ...signedInRoutes(staffAccess()),
    'POST /attendance/qr': { action: 'in', record: { id: 'r1', branchId: BRANCH_ID, branchName: 'Kadıköy', clockInAt: '2026-12-12T06:00:00Z', clockOutAt: null } },
  });
  // Masa menüsü oturumun sahte API'sini değil doğrudan fetch'i kullanır.
  vi.stubGlobal('fetch', api.fetchImpl);
});
afterEach(kamerayiKaldir);

const bas = (ad: string) => fireEvent.click(screen.getByRole('button', { name: ad }));
/** Vazgeçildikten sonra okuyucunun bir sonraki karesine yetecek süre. */
const biraz = () => act(async () => { await new Promise((r) => setTimeout(r, 400)); });

describe.each(okuyucular)('$ad', ({ ekran, ac, kapat, hata, kod, sonuc }) => {
  async function goster() {
    const cizilen = render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <SessionProvider fetchImpl={api.fetchImpl}><MemoryRouter initialEntries={['/m/qr']}>{ekran}</MemoryRouter></SessionProvider>
      </QueryClientProvider>,
    );
    // Oturum bilgisi gelsin; ekran tarama sırasında yeniden çizilmesin.
    await waitFor(() => expect(api.find('GET', '/me')).toHaveLength(1));
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    return cizilen;
  }
  async function kareyeKadar(): Promise<Yayin> {
    const y = yayin();
    bas(ac);
    await kamera.izin.liste.at(-1)!.tamam(y);
    await kamera.oynat.liste.at(-1)!.tamam();
    await waitFor(() => expect(kamera.kare.iste).toHaveBeenCalled());
    return y;
  }
  const kapandi = async (y: Yayin) => {
    await biraz();
    expect(y.durdu()).toBe(true);
    expect(sonuc()).toHaveLength(0);
    expect(screen.queryByText(hata)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: ac })).toBeInTheDocument();
  };

  it('izin sorusu açıkken vazgeçilir, izin sonra gelir', async () => {
    await goster();
    bas(ac);
    bas(kapat);
    const y = yayin();
    await kamera.izin.liste[0]!.tamam(y);
    await kapandi(y);
    expect(kamera.oynat.iste).not.toHaveBeenCalled();
    expect(kamera.kare.iste).not.toHaveBeenCalled();
  });

  it('izin sorusu açıkken vazgeçilir, izin sonra reddedilir: hata çıkmaz', async () => {
    await goster();
    bas(ac);
    bas(kapat);
    await kamera.izin.liste[0]!.hata();
    await biraz();
    expect(screen.queryByText(hata)).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('görüntü başlarken vazgeçilir', async () => {
    await goster();
    bas(ac);
    const y = yayin();
    await kamera.izin.liste[0]!.tamam(y);
    expect(y.acik()).toBe(true);
    bas(kapat);
    expect(y.durdu()).toBe(true);
    // Kapanan yayında tarayıcı `play()` sözünü hatayla bitirir.
    await kamera.oynat.liste[0]!.hata('AbortError');
    await kapandi(y);
    expect(kamera.kare.iste).not.toHaveBeenCalled();
  });

  it('kare okunurken vazgeçilir: bulunan kod işlem başlatmaz, yeni kare okunmaz', async () => {
    await goster();
    const y = await kareyeKadar();
    bas(kapat);
    expect(y.durdu()).toBe(true);
    await kamera.kare.liste[0]!.tamam([{ rawValue: kod }]);
    await kapandi(y);
    expect(kamera.kare.iste).toHaveBeenCalledTimes(1);
  });

  it('kareler arasında vazgeçilir: sıradaki kare okunmaz', async () => {
    await goster();
    const y = await kareyeKadar();
    await kamera.kare.liste[0]!.tamam([]);
    bas(kapat);
    await kapandi(y);
    expect(kamera.kare.iste).toHaveBeenCalledTimes(1);
  });

  it('izin beklerken sayfadan çıkılırsa kamera kapanır', async () => {
    const { unmount } = await goster();
    bas(ac);
    unmount();
    const y = yayin();
    await kamera.izin.liste[0]!.tamam(y);
    expect(y.durdu()).toBe(true);
    expect(sonuc()).toHaveLength(0);
  });

  it('vazgeçip yeniden açınca eski izin yeni taramayı bozmaz', async () => {
    await goster();
    bas(ac);
    bas(kapat);
    const yeni = await kareyeKadar();
    const eski = yayin();
    await kamera.izin.liste[0]!.tamam(eski);
    expect(eski.durdu()).toBe(true);
    expect(yeni.acik()).toBe(true);
    await kamera.kare.liste.at(-1)!.tamam([{ rawValue: kod }]);
    await waitFor(() => expect(sonuc()).toHaveLength(1));
    expect(yeni.durdu()).toBe(true);
  });

  it('izin reddedilince mesaj gösterilir', async () => {
    await goster();
    bas(ac);
    await kamera.izin.liste[0]!.hata();
    expect(await screen.findByText(hata)).toBeInTheDocument();
    expect(sonuc()).toHaveLength(0);
  });

  it('kod okununca kamera kapanır ve işlem bir kez başlar', async () => {
    await goster();
    const y = await kareyeKadar();
    await kamera.kare.liste[0]!.tamam([{ rawValue: kod }]);
    await waitFor(() => expect(sonuc()).toHaveLength(1));
    await biraz();
    expect(sonuc()).toHaveLength(1);
    expect(y.durdu()).toBe(true);
    expect(kamera.kare.iste).toHaveBeenCalledTimes(1);
  });
});
