/**
 * Kasa (/satis) ile panel aynı tarayıcıda: panelin süresi dolunca ya da aynı
 * kişi yeniden girince açık satış ve ödeme sürer; başka kişi, hesap, cihaz ve
 * çıkış kasayı durdurur. Yanıtı beklenen ödeme iki kez alınmaz.
 */
import { CacheProvider } from '@emotion/react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { App, makeQueryClient } from '../../App';
import { POS_SESSION_KEY, POS_TERMINAL_KEY } from '../../lib/posTerminal';
import { freshEmotionCache } from '../../test/emotion';
import { ACCOUNT_ID, accountSummary, fakeApi, ownerAccess, reply, type Route, user } from '../../test/fakeApi';
import { agDondu, baskaSekmeYazar, ilerlet, jetonIcerigi, oturumSunucusu, SAAT, saatiKur, sekmeleriBagla, SN } from '../../test/oturumSunucusu';
import { renderApp } from '../../test/render';
import { home, offlineServer, session } from './offlineTestKit';

const KILIT = 'Oturumunuz sona erdi. Lütfen yeniden giriş yapın.';
const UYARI = 'Cihaz oturumu değişti';
const TASLAK = 'Yarım kalan işletme';
const baskasi = { id: 'u2', email: 'mehmet@ornek.com', fullName: 'Mehmet Kaya', phone: null };
const OTEKI_HESAP = '99999999-9999-4999-8999-999999999999';
/** Oturum kasanın kendi hareketsizlik kilidinden (5 dk) önce dolar. */
const OMUR = 200;

beforeAll(async () => {
  await import('./PosScreenPage'); await import('../panel/BusinessesPage'); await import('../kiosk/KioskPage'); await import('../auth/LoginPage');
}, 240_000);
beforeEach(() => {
  saatiKur();
  vi.spyOn(home, 'terminal', 'get').mockReturnValue({ ...home.terminal, accountId: ACCOUNT_ID });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  sessionStorage.clear();
  localStorage.clear();
});

type Sunucu = ReturnType<typeof oturumSunucusu>;
const kilit = () => screen.queryByRole('dialog', { name: KILIT, hidden: true });
const jeton = () => localStorage.getItem('ik.token');
const dugme = (name: string | RegExp) => screen.findByRole('button', { name, hidden: true });
const tahsilat = () => screen.queryByRole('dialog', { name: 'Nakit ile ödeme', hidden: true });
const alindi = () => screen.queryByRole('dialog', { name: 'Ödeme alındı', hidden: true });

/** Eşlenmiş kasada bir çay satışı; nakit ödeme penceresi açık. */
async function kasa(sunucu: Sunucu, { token = sunucu.ac(), ek = {} as Record<string, Route>, pos = offlineServer({ replay: true, allowCash: true }) } = {}) {
  localStorage.setItem(POS_TERMINAL_KEY, 'ipt_device');
  sessionStorage.setItem(POS_SESSION_KEY, JSON.stringify({ ...session, expiresAt: new Date(Date.now() + 9 * SAAT).toISOString() }));
  localStorage.setItem('ik.token', token);
  localStorage.setItem('ik.account', ACCOUNT_ID);
  const api = fakeApi(sunucu.yollar(ek));
  /** Kasadan çıkan her ödeme isteği; `tut` doluyken yanıtı bekler (sunucu işledikten sonra). */
  const odemeler: { clientOpId: string }[] = [];
  const ag: { tut: Promise<'gelsin' | 'kaybolsun'> | null } = { tut: null };
  const fetchImpl: typeof fetch = async (url, init) => {
    if (!/\/pos(\/|\?|$)|\/health$/.test(String(url))) return api.fetchImpl(url, init);
    const yanit = await pos.fetchImpl(url, init);
    const govde = typeof init?.body === 'string' ? init.body : '';
    if (!govde.includes('"PAY"')) return yanit;
    odemeler.push(JSON.parse(govde));
    if (ag.tut && (await ag.tut) === 'kaybolsun') throw new TypeError('Failed to fetch');
    return yanit;
  };
  const ekran = render(
    <CacheProvider value={freshEmotionCache()}>
      <MemoryRouter initialEntries={['/satis']}><App fetchImpl={fetchImpl} queryClient={makeQueryClient()} /></MemoryRouter>
    </CacheProvider>,
  );
  return { ...ekran, api, pos, odemeler, ag, token };
}
async function odemeAc(k: Awaited<ReturnType<typeof kasa>>) {
  fireEvent.click(await dugme(/^Çay, ₺/));
  await waitFor(() => expect(k.pos.applied).toHaveLength(1));
  const nakit = await dugme('Nakit ile öde');
  await waitFor(() => expect(nakit).toBeEnabled());
  fireEvent.click(nakit);
  return screen.findByRole('dialog', { name: 'Nakit ile ödeme', hidden: true });
}
const odemeAl = async () => fireEvent.click(await within(tahsilat()!).findByRole('button', { name: /^Ödemeyi al/, hidden: true }));

/** İkinci sekme: yarım dolu panel formu. */
async function panel(sunucu: Sunucu, token: string) {
  const ekran = renderApp('/panel/isletmeler', { token, accountId: ACCOUNT_ID, routes: sunucu.yollar() });
  fireEvent.click(await within(ekran.container).findByRole('button', { name: 'İşletme ekle', hidden: true }));
  fireEvent.change(await screen.findByLabelText('İşletme adı'), { target: { value: TASLAK } });
  return ekran;
}
async function yenidenGir() {
  const pencere = within(kilit()!);
  fireEvent.change(pencere.getByLabelText(/Parola/), { target: { value: 'dogru-parola' } });
  fireEvent.click(pencere.getByRole('button', { name: 'Giriş yap', hidden: true }));
  await waitFor(() => expect(kilit()).toBeNull());
  await ilerlet(SN);
}
const tekOdeme = (k: Awaited<ReturnType<typeof kasa>>) => {
  expect(k.pos.applied.filter((c) => c.type === 'PAY')).toHaveLength(1);
  expect([...k.pos.tickets.values()].map((t) => [t.status, t.payments.length])).toEqual([['PAID', 1]]);
  expect(new Set(k.odemeler.map((o) => o.clientOpId)).size).toBe(1);
};

describe('kilitli panel ve açık kasa', () => {
  it('ağ gidip gelince form, ortak anahtar ve ödeme penceresi kalır; aynı kişi girince de ödeme alınır', async () => {
    const sunucu = oturumSunucusu({ omur: OMUR });
    const k = await kasa(sunucu);
    const pencere = await odemeAc(k);
    sekmeleriBagla();
    const p = await panel(sunucu, k.token);
    await ilerlet(OMUR * SN);
    expect(kilit()).toBeInTheDocument();
    for (let i = 0; i < 2; i++) { agDondu(); await ilerlet(3 * SN); }
    // Kasa süresi dolmuş anahtarla sordu ve ret aldı; yine de paylaşılan kayda dokunmadı.
    expect(k.api.find('GET', '/me').length).toBeGreaterThan(1);
    expect(jeton()).toBe(k.token);
    expect(localStorage.getItem('ik.account')).toBe(ACCOUNT_ID);
    expect(kilit()).toBeInTheDocument();
    expect(within(p.container).getByTestId('location')).toHaveTextContent('/panel/isletmeler');
    expect(screen.getByLabelText('İşletme adı')).toHaveValue(TASLAK);
    expect(tahsilat()).toBe(pencere);

    await yenidenGir();
    expect(jeton()).not.toBe(k.token);
    expect(screen.getByLabelText('İşletme adı')).toHaveValue(TASLAK);
    expect(screen.queryByText(UYARI)).toBeNull();
    expect(tahsilat()).toBe(pencere);
    await odemeAl();
    await waitFor(() => expect(alindi()).toBeInTheDocument());
    tekOdeme(k);
  });
});

describe('ödeme penceresi açıkken başka sekmede', () => {
  it.each([['sürerken', false], ['süresi dolmuşken', true]])('aynı kişi yeniden girer: oturum %s kasa sürer', async (_ad, dolmus) => {
    const sunucu = oturumSunucusu({ omur: OMUR });
    const k = await kasa(sunucu);
    const pencere = await odemeAc(k);
    if (dolmus) { await ilerlet(OMUR * SN); agDondu(); await ilerlet(3 * SN); }
    await baskaSekmeYazar('ik.token', sunucu.ac());
    await ilerlet(3 * SN);
    expect(screen.queryByText(UYARI)).toBeNull();
    expect(tahsilat()).toBe(pencere);
  });

  const degisimler: [string, (s: Sunucu) => Promise<void>][] = [
    ['başka kişi girer', (s) => baskaSekmeYazar('ik.token', s.ac(baskasi))],
['kişi panelde başka hesap seçer', () => baskaSekmeYazar('ik.account', OTEKI_HESAP)],
    // Tarayıcı iki kaydı da yazdıktan sonra olayları sırayla bildirir: önce anahtar gelir.
    ['aynı kişi başka hesapla girer', (s) => { localStorage.setItem('ik.account', OTEKI_HESAP); return baskaSekmeYazar('ik.token', s.ac()); }],
    ['kasa başka cihaz olarak eşlenir', () => baskaSekmeYazar(POS_TERMINAL_KEY, 'ipt_baska')],
    ['kişi çıkış yapar', () => baskaSekmeYazar('ik.token', null)],
  ];
  it.each(degisimler.flatMap(([ad, f]) => [[ad, 'sürerken', f], [ad, 'süresi dolmuşken', f]] as const))('%s: oturum %s kasa durur', async (_ad, ne, degistir) => {
    const sunucu = oturumSunucusu({ omur: OMUR });
    const k = await kasa(sunucu);
    await odemeAc(k);
    if (ne === 'süresi dolmuşken') { await ilerlet(OMUR * SN); agDondu(); await ilerlet(3 * SN); expect(tahsilat()).toBeInTheDocument(); }
    await degistir(sunucu);
    expect(await screen.findByText(UYARI)).toBeInTheDocument();
    await waitFor(() => expect(tahsilat()).toBeNull());
    expect(screen.queryByRole('button', { name: /^Çay, ₺/, hidden: true })).toBeNull();
    expect(k.odemeler).toHaveLength(0);
  });

  it.each(['/satis', '/kiosk'])('aynı kişi girerken kimlik doğrulanamazsa %s üstünde panel kilidi açılmaz', async (yol) => {
    const sunucu = oturumSunucusu();
    let bozuk = false;
    const ek = { 'GET /me': () => (bozuk ? reply(500, { message: 'x' }) : { user, accounts: [accountSummary(ownerAccess())] }) };
    if (yol === '/satis') await odemeAc(await kasa(sunucu, { ek }));
    else renderApp(yol, { token: sunucu.ac(), accountId: ACCOUNT_ID, routes: sunucu.yollar(ek) });
    await ilerlet(3 * SN);
    bozuk = true;
    const yeni = sunucu.ac();
    await baskaSekmeYazar('ik.token', yeni);
    for (let i = 0; i < 6; i++) { await ilerlet(10 * SN); expect(kilit()).toBeNull(); }
    expect(document.documentElement).not.toHaveAttribute('data-session-locked');
    expect(jeton()).toBe(yeni);
    if (yol === '/satis') expect(tahsilat()).toBeInTheDocument();
  });
});

describe('yanıtı beklenen ödeme', () => {
  /** İstek sunucuya işlendi, yanıt yolda. */
  async function gonder(k: Awaited<ReturnType<typeof kasa>>) {
    let birak!: (v: 'gelsin' | 'kaybolsun') => void;
    k.ag.tut = new Promise((r) => { birak = r; });
    await odemeAl();
    await waitFor(() => expect(k.odemeler.length).toBeGreaterThan(0));
    return async (v: 'gelsin' | 'kaybolsun') => { k.ag.tut = null; birak(v); await ilerlet(5 * SN); };
  }

  it.each(['gelsin', 'kaybolsun'] as const)('panel kilitlenip aynı kişi girer, yanıt %s: sonuç görünür, tek ödeme kalır', async (yanit) => {
    const sunucu = oturumSunucusu({ omur: OMUR });
    const k = await kasa(sunucu);
    await odemeAc(k);
    sekmeleriBagla();
    await panel(sunucu, k.token);
    await ilerlet((OMUR - 20) * SN);
    const birak = await gonder(k);
    await ilerlet(20 * SN);
    expect(kilit()).toBeInTheDocument();
    await yenidenGir();
    expect(alindi()).toBeNull();
    await birak(yanit);
    await waitFor(() => expect(alindi()).toBeInTheDocument());
    expect(screen.queryByText(UYARI)).toBeNull();
    expect(screen.getByLabelText('İşletme adı')).toHaveValue(TASLAK);
    tekOdeme(k);
  });

  it.each(['gelsin', 'kaybolsun'] as const)('başka kişi girer, yanıt %s: kasa durur; asıl kişi dönünce yeniden tahsil edilmez', async (yanit) => {
    const sunucu = oturumSunucusu({ omur: OMUR });
    const k = await kasa(sunucu);
    await odemeAc(k);
    const birak = await gonder(k);
    await baskaSekmeYazar('ik.token', sunucu.ac(baskasi));
    expect(await screen.findByText(UYARI)).toBeInTheDocument();
    await birak(yanit);
    expect(alindi()).toBeNull();
    k.unmount();
    // Uyarıdaki düğme sayfayı yeniler; bu kez kasayı eşleyen kişi girmiş.
    await kasa(sunucu, { pos: k.pos });
    expect(await dugme(/^Çay, ₺/)).toBeInTheDocument();
    await ilerlet(10 * SN);
    expect(screen.queryByRole('button', { name: /^Bekleyenler \(/, hidden: true })).toBeNull();
    expect(tahsilat()).toBeNull();
    tekOdeme(k);
    expect(jetonIcerigi(jeton()!)?.sub).toBe(user.id);
  });
});
