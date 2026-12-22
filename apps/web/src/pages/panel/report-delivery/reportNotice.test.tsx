/**
 * Rapor dosyası bildirimi: bağlantıyla açılan ekran, hesap geçişi, listede
 * olmayan dosya, erişimi değişen dosya ve bildirim tercihi.
 */
import { QueryClientProvider } from '@tanstack/react-query';
import { act, configure, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { makeQueryClient } from '../../../App';
import { loadDictionary } from '../../../i18n';
import { SessionProvider, useSession, VIEW_KEY } from '../../../lib/session';
import { ACCOUNT_ID, accountSummary, fakeApi, type FakeRequest, ownerAccess, reply, type Route, signedInRoutes, user } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';
import { ReportDeliveryPage } from './ReportDeliveryPage';

// Panel kabuğuyla açılan ekran yoğun makinede 5 saniyeyi aşabiliyor.
configure({ asyncUtilTimeout: 20_000 });

const OTHER = '99999999-9999-4999-8999-999999999999';
const SUSPENDED = '88888888-8888-4888-8888-888888888888';
const FILE = 'aaaaaaaa-0000-4000-8000-000000000001';
const OLDER = 'aaaaaaaa-0000-4000-8000-000000000002';
const PAGE = '/panel/raporlar/dosyalar';
const UNREACHABLE = 'Bu hesaptan bildirimdeki dosyaya erişilemiyor.';
const signedIn = { token: 'oturum', accountId: ACCOUNT_ID };

const file = (over: object = {}) => ({
  id: FILE,
  slug: 'sell-counts',
  title: 'Satış sayıları',
  format: 'xlsx',
  params: { from: '2026-12-01', to: '2026-12-20' },
  status: 'READY',
  fileName: 'satis-sell-counts.xlsx',
  sizeBytes: 20480,
  rowCount: 1200,
  error: null,
  createdByName: 'Ayşe Yılmaz',
  createdAt: '2026-12-21T08:00:00Z',
  finishedAt: '2026-12-21T08:00:05Z',
  expiresAt: '2026-12-28T08:00:00Z',
  ...over,
});
const other = file({ id: OLDER, title: 'Gün defteri', slug: 'ledger', fileName: 'ledger.xlsx' });
const listOf = (...items: object[]) => ({ items, counts: { READY: items.length }, totalBytes: 0, ttlDays: 7 });
const link = (dosya: string, hesap: string) => `${PAGE}?${new URLSearchParams({ dosya, hesap })}`;

function routes(extra: Record<string, Route> = {}): Record<string, Route> {
  const access = ownerAccess();
  return {
    ...signedInRoutes(access),
    'GET /me': {
      user,
      accounts: [
        accountSummary(access),
        { ...accountSummary(access), id: OTHER, name: 'Deniz Restoran' },
        { ...accountSummary(access), id: SUSPENDED, name: 'Kapalı Hesap', status: 'SUSPENDED' },
      ],
    },
    'GET /report-files/catalog': [{ slug: 'sell-counts', title: 'Satış sayıları', group: 'Ürün' }],
    'GET /report-files': listOf(other),
    ...extra,
  };
}
const fileCalls = (api: { calls: FakeRequest[] }) => api.calls.filter((c) => c.path.startsWith('/report-files'));
const changed = reply(403, { statusCode: 403, code: 'REPORT_ACCESS_CHANGED', message: 'Bu dosya artık erişiminiz olmayan bilgiler içeriyor. Raporu yeniden hazırlayın.' });

let saved: string[];
beforeEach(() => {
  saved = [];
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    if (this.download) saved.push(this.download);
  });
  Object.assign(URL, { createObjectURL: () => 'blob:rapor', revokeObjectURL: () => undefined });
});
afterEach(() => {
  vi.restoreAllMocks();
  Reflect.deleteProperty(URL, 'createObjectURL');
  Reflect.deleteProperty(URL, 'revokeObjectURL');
  sessionStorage.removeItem(VIEW_KEY);
});

describe('Bildirim başka hesabın dosyasını gösteriyorsa', () => {
  it('kişi seçene kadar hiçbir dosya istenmez; seçince yalnız o hesaptan okunur ve dosya odaklanır', async () => {
    const { api } = renderApp(link(FILE, OTHER), {
      ...signedIn,
      routes: routes({ 'GET /report-files': (req: FakeRequest) => listOf(req.headers['X-Account-Id'] === OTHER ? file() : other) }),
    });
    const go = await screen.findByRole('button', { name: 'Deniz Restoran hesabına geç' });
    expect(screen.getByRole('alert')).toHaveTextContent('Bu rapor Deniz Restoran hesabına ait. Dosyayı görmek için o hesaba geçin.');
    expect(fileCalls(api)).toEqual([]);
    expect(api.calls.filter((c) => c.headers['X-Account-Id'] === OTHER)).toEqual([]);
    expect(localStorage.getItem('ik.account')).toBe(ACCOUNT_ID);
    expect(screen.queryByText('Satış sayıları')).toBeNull();

    go.focus();
    await userEvent.keyboard('{Enter}');
    const row = (await screen.findByText('Bildirimdeki dosya')).closest('li')!;
    expect(within(row).getByText('Satış sayıları')).toBeInTheDocument();
    expect(row).toHaveAttribute('aria-current', 'true');
    await waitFor(() => expect(row).toHaveFocus());
    expect(localStorage.getItem('ik.account')).toBe(OTHER);
    expect(fileCalls(api).length).toBeGreaterThan(0);
    expect(fileCalls(api).every((c) => c.headers['X-Account-Id'] === OTHER)).toBe(true);
    expect(screen.queryByText('Gün defteri')).toBeNull();
  });

  it.each([
    ['üyesi olunmayan hesap', '77777777-7777-4777-8777-777777777777'],
    ['askıdaki hesap', SUSPENDED],
    ['boş kimlik', ''],
    ['betik adresi', 'javascript:alert(1)'],
    ['dış adres', '//kotu.example/panel'],
    ['işaretleme', `${OTHER}"><img src=x>`],
  ])('%s: geçiş sunulmaz, istek gitmez, kendi raporlarına dönülür', async (_, hesap) => {
    const { api } = renderApp(link(FILE, hesap), { ...signedIn, routes: routes() });
    expect(await screen.findByText(UNREACHABLE)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /hesabına geç/ })).toBeNull();
    expect(screen.queryByText(/Kapalı Hesap|kotu\.example|javascript:/)).toBeNull();
    expect(fileCalls(api)).toEqual([]);

    await userEvent.click(screen.getByRole('button', { name: 'Bu hesabın raporlarını göster' }));
    expect(await screen.findByText('Gün defteri')).toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveAttribute('data-search', '');
    expect(fileCalls(api).every((c) => c.headers['X-Account-Id'] === ACCOUNT_ID)).toBe(true);
    expect(localStorage.getItem('ik.account')).toBe(ACCOUNT_ID);
  });

  it('destek görüntülemesinde hesap geçişi sunulmaz', async () => {
    sessionStorage.setItem(VIEW_KEY, JSON.stringify({ token: 'gorme', accountId: ACCOUNT_ID, accountName: 'Yılmaz Gıda', expiresAt: new Date(Date.now() + 3_600_000).toISOString(), sessionId: 's' }));
    const { api } = renderApp(link(FILE, OTHER), { routes: routes() });
    expect(await screen.findByText(UNREACHABLE)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /hesabına geç/ })).toBeNull();
    expect(fileCalls(api)).toEqual([]);
  });

  it('indirme sürerken hesap değişirse önceki hesabın dosyası kaydedilmez', async () => {
    let finish!: (v: unknown) => void;
    const api = fakeApi(routes({ 'GET /report-files': (req: FakeRequest) => (req.headers['X-Account-Id'] === OTHER ? listOf() : listOf(file())), [`GET /report-files/${FILE}/download`]: () => new Promise((r) => (finish = r)) }));
    localStorage.setItem('ik.token', 'oturum');
    localStorage.setItem('ik.account', ACCOUNT_ID);
    const Switcher = () => {
      const { selectAccount } = useSession();
      return <button onClick={() => selectAccount(OTHER)}>hesap değiştir</button>;
    };
    render(
      <QueryClientProvider client={makeQueryClient()}>
        <SessionProvider fetchImpl={api.fetchImpl}>
          <MemoryRouter initialEntries={[PAGE]}>
            <Switcher />
            <ReportDeliveryPage />
          </MemoryRouter>
        </SessionProvider>
      </QueryClientProvider>,
    );
    await userEvent.click(await screen.findByRole('button', { name: 'Satış sayıları dosyasını indir' }));
    await waitFor(() => expect(api.find('GET', `/report-files/${FILE}/download`)).toHaveLength(1));
    await userEvent.click(screen.getByRole('button', { name: 'hesap değiştir' }));
    expect(await screen.findByText('Henüz hazırlanan dosya yok')).toBeInTheDocument();
    await act(async () => {
      finish('gizli');
      await new Promise((r) => setTimeout(r, 50));
    });
    expect(saved).toEqual([]);
  });
});

describe('Bildirimdeki dosya', () => {
  it('son 200 kayıtta yoksa tek başına kendi hesabından okunur, başta gösterilir ve indirilir', async () => {
    const { api } = renderApp(link(FILE, ACCOUNT_ID), {
      ...signedIn,
      routes: routes({ [`GET /report-files/${FILE}`]: file(), [`GET /report-files/${FILE}/download`]: 'dosya' }),
    });
    await screen.findByText('Bildirimdeki dosya');
    const rows = within(screen.getByRole('list', { name: 'Rapor dosyaları' })).getAllByRole('listitem');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent('Satış sayıları');
    expect(rows[1]).not.toHaveAttribute('aria-current');
    await waitFor(() => expect(rows[0]).toHaveFocus());
    const single = api.find('GET', `/report-files/${FILE}`);
    expect(single).toHaveLength(1);
    expect(single[0].headers['X-Account-Id']).toBe(ACCOUNT_ID);
    await userEvent.click(within(rows[0]).getByRole('button', { name: 'Satış sayıları dosyasını indir' }));
    await waitFor(() => expect(saved).toEqual(['satis-sell-counts.xlsx']));
  });

  it('listedeyse ayrıca istenmez ve tek satırda durur', async () => {
    const { api } = renderApp(link(FILE, ACCOUNT_ID), { ...signedIn, routes: routes({ 'GET /report-files': listOf(other, file()) }) });
    await screen.findByText('Bildirimdeki dosya');
    const rows = within(screen.getByRole('list', { name: 'Rapor dosyaları' })).getAllByRole('listitem');
    expect(rows.map((r) => r.getAttribute('aria-current'))).toEqual(['true', null]);
    expect(api.find('GET', `/report-files/${FILE}`)).toEqual([]);
  });

  it.each(['f1', '../members', `${FILE}/download`, `${FILE}?x=1`, 'https://kotu.example', ''])('kurcalanmış dosya kimliği (%s) sunucuya gitmez', async (id) => {
    const { api } = renderApp(link(id, ACCOUNT_ID), { ...signedIn, routes: routes() });
    expect(await screen.findByText(UNREACHABLE)).toBeInTheDocument();
    expect(await screen.findByText('Gün defteri')).toBeInTheDocument();
    expect(fileCalls(api).map((c) => c.path).filter((p) => p !== '/report-files' && p !== '/report-files/catalog')).toEqual([]);
    expect(api.calls.some((c) => c.path === '/members')).toBe(false);
    expect(screen.queryByText('Bildirimdeki dosya')).toBeNull();
  });

  it.each([
    ['silinmiş ya da süresi dolmuş', reply(404, { message: 'Dosya bulunamadı.' })],
    ['yetki dışı', reply(403, { message: 'Bu hesaba erişiminiz yok.' })],
    ['başka dosya dönen', file({ id: OLDER, title: 'Başkasının raporu' })],
  ])('%s yanıtta dosya gösterilmez, nedeni söylenir', async (_, answer) => {
    renderApp(link(FILE, ACCOUNT_ID), { ...signedIn, routes: routes({ [`GET /report-files/${FILE}`]: answer }) });
    expect(await screen.findByText(UNREACHABLE)).toBeInTheDocument();
    expect(screen.queryByText('Bildirimdeki dosya')).toBeNull();
    expect(screen.queryByText('Başkasının raporu')).toBeNull();
    expect(screen.getByText('Gün defteri')).toBeInTheDocument();
  });

  it('geçici sunucu hatasında erişilemiyor denmez, yeniden denenir', async () => {
    let n = 0;
    renderApp(link(FILE, ACCOUNT_ID), { ...signedIn, routes: routes({ [`GET /report-files/${FILE}`]: () => (n++ ? file() : reply(503, { message: 'Sunucu yoğun.' })) }) });
    expect(await screen.findByText('Sunucu yoğun.')).toBeInTheDocument();
    expect(screen.queryByText(UNREACHABLE)).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Tekrar dene' }));
    expect(await screen.findByText('Bildirimdeki dosya')).toBeInTheDocument();
  });

  it('hazırlanırken indirilemez, hazır olunca kendiliğinden indirilebilir', async () => {
    let n = 0;
    renderApp(link(FILE, ACCOUNT_ID), {
      ...signedIn,
      routes: routes({ [`GET /report-files/${FILE}`]: () => (n++ ? file() : file({ status: 'RUNNING', fileName: null, sizeBytes: null, rowCount: null })) }),
    });
    const row = (await screen.findByText('Bildirimdeki dosya')).closest('li')!;
    expect(within(row).getByText('Hazırlanıyor')).toBeInTheDocument();
    expect(within(row).getByRole('button', { name: 'Satış sayıları dosyasını indir' })).toBeDisabled();
    expect(await within(row).findByText('Hazır')).toBeInTheDocument();
    expect(within(row).getByRole('button', { name: 'Satış sayıları dosyasını indir' })).toBeEnabled();
  });

  it('hazırlanamadıysa nedeni görünür, indirme kapalıdır', async () => {
    renderApp(link(FILE, ACCOUNT_ID), { ...signedIn, routes: routes({ [`GET /report-files/${FILE}`]: file({ status: 'FAILED', error: 'Dosya hazırlanırken zaman aşımı oldu.', fileName: null, sizeBytes: null, rowCount: null }) }) });
    const row = (await screen.findByText('Bildirimdeki dosya')).closest('li')!;
    expect(within(row).getByText('Dosya hazırlanırken zaman aşımı oldu.')).toBeInTheDocument();
    expect(within(row).getByRole('button', { name: 'Satış sayıları dosyasını indir' })).toBeDisabled();
  });
});

describe('Dosyaya erişim değiştiyse', () => {
  it('eski dosya bir daha sunulmaz, aynı rapora gidilir; öbür dosyalar indirilebilir', async () => {
    const { api } = renderApp(link(FILE, ACCOUNT_ID), {
      ...signedIn,
      routes: routes({ 'GET /report-files': listOf(file(), other), [`GET /report-files/${FILE}/download`]: changed, [`GET /report-files/${OLDER}/download`]: 'dosya' }),
    });
    const row = (await screen.findByText('Bildirimdeki dosya')).closest('li')!;
    await userEvent.click(within(row).getByRole('button', { name: 'Satış sayıları dosyasını indir' }));
    expect(await within(row).findByRole('alert')).toHaveTextContent('Bu dosya artık erişiminiz olmayan bilgiler içeriyor. Raporu yeniden hazırlayın.');
    expect(within(row).queryByRole('button', { name: /dosyasını indir/ })).toBeNull();
    expect(within(row).queryByText('Hazır')).toBeNull();
    const target = new URL(within(row).getByRole('link', { name: 'Raporu aç' }).getAttribute('href')!, 'http://test.local');
    expect(target.host + target.pathname).toBe('test.local/panel/satis-raporlari/sell-counts');
    expect(saved).toEqual([]);

    await userEvent.click(screen.getByRole('button', { name: 'Gün defteri dosyasını indir' }));
    await waitFor(() => expect(saved).toEqual(['ledger.xlsx']));
    expect(api.find('GET', `/report-files/${FILE}/download`)).toHaveLength(1);
  });

  it('rapor artık kişinin kataloğunda yoksa satış raporlarına yönlendirir', async () => {
    renderApp(PAGE, { ...signedIn, routes: routes({ [`GET /report-files/${OLDER}/download`]: changed }) });
    await userEvent.click(await screen.findByRole('button', { name: 'Gün defteri dosyasını indir' }));
    await screen.findByText(/artık erişiminiz olmayan bilgiler/);
    const row = screen.getByText('Gün defteri').closest('li')!;
    expect(within(row).queryByRole('link', { name: 'Raporu aç' })).toBeNull();
    expect(within(row).getByRole('link', { name: 'Satış raporlarına git' })).toHaveAttribute('href', '/panel/satis-raporlari');
  });

  it('kodu olmayan 403 (eski sunucu) olağan hatadır: ileti satırda çıkar, yeniden denenir', async () => {
    let n = 0;
    renderApp(PAGE, { ...signedIn, routes: routes({ [`GET /report-files/${OLDER}/download`]: () => (n++ ? 'dosya' : reply(403, { message: 'Şu an indirilemiyor.' })) }) });
    await userEvent.click(await screen.findByRole('button', { name: 'Gün defteri dosyasını indir' }));
    const row = screen.getByText('Gün defteri').closest('li')!;
    expect(await within(row).findByText('Şu an indirilemiyor.')).toBeInTheDocument();
    expect(within(row).getByRole('button', { name: 'Gün defteri dosyasını indir' })).toBeEnabled();
    await userEvent.click(within(row).getByRole('button', { name: 'Tekrar dene' }));
    await waitFor(() => expect(saved).toEqual(['ledger.xlsx']));
  });
});

describe('Rapor dosyaları bildirim tercihi', () => {
  const sales = { code: 'SALES', label: 'Satış ve ciro uyarıları', description: 'Hedef uyarıları.', locked: false, inApp: true, push: false, email: true };
  const complaints = { code: 'COMPLAINTS', label: 'Müşteri şikâyetleri', description: 'Devredilenler.', locked: false, inApp: false, push: true, email: true };
  const reports = { code: 'REPORTS', label: 'Rapor dosyaları', description: 'Arka planda hazırlattığınız rapor dosyası hazır olduğunda ya da hazırlanamadığında.', locked: false, inApp: true, push: true, email: false };
  const prefs = (...categories: object[]) => ({ devices: 1, pushEnabled: true, emailEnabled: true, quietHours: { enabled: false, start: '22:00', end: '08:00', timeZone: 'Europe/Istanbul', mode: 'DIGEST' }, categories });
  const open = async (data: object, button: string, language = 'tr') => {
    const { api } = renderApp('/panel/bildirimler', { ...signedIn, routes: routes({ 'GET /me/access': { ...ownerAccess(), language }, 'GET /notifications': { unread: 0, total: 0, items: [] }, 'GET /notifications/preferences': data, 'PUT /notifications/preferences': data }) });
    await userEvent.click(await screen.findByRole('button', { name: button }));
    return { api, dialog: await screen.findByRole('dialog') };
  };

  it('Türkçe gelen kategori ekranın dilinde yazılır; kaydedince öbür kategoriler aynen gider', async () => {
    const en = await loadDictionary('en');
    const { api, dialog } = await open(prefs(sales, reports, complaints), en['Bildirim ayarları'], 'en');
    expect(await within(dialog).findByText('Get notified when your report is ready or could not be prepared.')).toBeInTheDocument();
    expect(within(dialog).queryByText(/Rapor dosya|Arka planda/)).toBeNull();
    const boxes = within(dialog).getAllByRole('checkbox', { name: new RegExp(`^${en['Rapor dosyaları']}: `) });
    expect(boxes).toHaveLength(3);
    await userEvent.click(boxes[1]);
    await userEvent.click(within(dialog).getByRole('button', { name: en['Kaydet'] }));
    await waitFor(() => expect(api.find('PUT', '/notifications/preferences')).toHaveLength(1));
    expect(api.find('PUT', '/notifications/preferences')[0].body.categories).toEqual([
      { code: 'SALES', inApp: true, push: false, email: true },
      { code: 'REPORTS', inApp: true, push: false, email: false },
      { code: 'COMPLAINTS', inApp: false, push: true, email: true },
    ]);
  });

  it('eski sunucu kategoriyi göndermezse satır çıkmaz ve kayda eklenmez', async () => {
    const { api, dialog } = await open(prefs(sales), 'Bildirim ayarları');
    expect(await within(dialog).findByText('Satış ve ciro uyarıları')).toBeInTheDocument();
    expect(within(dialog).queryByText('Rapor dosyaları')).toBeNull();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PUT', '/notifications/preferences')).toHaveLength(1));
    expect(api.find('PUT', '/notifications/preferences')[0].body.categories.map((c: { code: string }) => c.code)).toEqual(['SALES']);
  });
});

it.each(['en', 'de', 'fr', 'es', 'ru', 'ar'] as const)('yeni metinlerin %s çevirisi vardır, hesap adının yeri korunur', async (lang) => {
  const dict = await loadDictionary(lang);
  for (const text of [
    'Rapor dosyaları',
    'Rapor dosyanız hazır olduğunda veya hazırlanamadığında haber alın.',
    'Bu rapor {hesap} hesabına ait. Dosyayı görmek için o hesaba geçin.',
    UNREACHABLE,
    'Bu hesabın raporlarını göster',
    'Bu dosya artık erişiminiz olmayan bilgiler içeriyor. Raporu yeniden hazırlayın.',
    '{hesap} hesabına geç',
    'Bildirimdeki dosya',
    'Raporu aç',
    'Satış raporlarına git',
  ]) {
    expect(dict[text], text).toBeTruthy();
    expect(dict[text], text).not.toBe(text);
    expect(dict[text].includes('{hesap}'), text).toBe(text.includes('{hesap}'));
  }
});
