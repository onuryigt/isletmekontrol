import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { timeOf } from '../../lib/format';
import { VIEW_KEY } from '../../lib/session';
import { ACCOUNT_ID, accountSummary, ownerAccess, reply, Route, user } from '../../test/fakeApi';
import { renderApp } from '../../test/render';
import { openViewTab, PLATFORM_SESSION_KEY, VIEW_HANDOFF_PREFIX } from './platformApi';
import { takeHandoff, viewNavigation } from './ViewHandoffPage';

const signedIn = { token: 'tok' };
const future = (min: number) => new Date(Date.now() + min * 60_000).toISOString();

const overview = {
  accounts: 12, trials: 5, trials_ending_3d: 2, trials_ended: 1, active: 4, past_due: 1, read_only: 2, suspended: 1,
  closing: 0, new_7d: 3, branches: 20, failed_payments_7d: 2, invoices_attention: 1, notices_failed: 0, active_views: 0,
};

const accountRow = {
  id: ACCOUNT_ID, name: 'Yılmaz Gıda', status: 'TRIAL', trial_ends_at: future(60 * 24 * 5), access_ends_at: null, trial_denied_reason: null,
  deletion_scheduled_for: null, suspended_at: null, created_at: '2026-12-01T10:00:00Z', subscription_status: null, subscription_period: null,
  branch_limit: null, current_period_end: null, business_count: 1, branch_count: 2, member_count: 3, owner_name: 'Ayşe Yılmaz',
  owner_email: 'ayse@ornek.com', effective: { status: 'TRIAL' },
};

function detail(over: Record<string, unknown> = {}) {
  return {
    account: {
      id: ACCOUNT_ID, name: 'Yılmaz Gıda', status: 'TRIAL', trialEndsAt: future(60 * 24 * 5), accessEndsAt: null, trialDeniedReason: null,
      deletionScheduledFor: null, suspendedAt: null, suspendedReason: null, createdAt: '2026-12-01T10:00:00Z', effective: { status: 'TRIAL' },
    },
    businesses: [{ id: 'b1', name: 'Yılmaz Kafe', archivedAt: null, createdAt: '2026-12-01T10:00:00Z' }],
    branches: [{ id: 'br1', name: 'Kadıköy', businessId: 'b1', archivedAt: null, createdAt: '2026-12-01T10:00:00Z' }],
    members: [{ id: 'm1', userId: 'u2', fullName: 'Ayşe Yılmaz', email: 'ayse@ornek.com', phone: null, emailVerified: true, role: 'Hesap Sahibi', isOwner: true, createdAt: '2026-12-01T10:00:00Z' }],
    subscription: null,
    billingProfile: null,
    payments: [],
    invoices: [{ id: 'inv1', status: 'MANUAL', number: null, documentType: null, totalKurus: 118800, attempts: 0, nextAttemptAt: null, lastError: null, createdAt: '2026-12-02T10:00:00Z' }],
    notices: [{ id: 'n1', kind: 'PAYMENT_FAILED', sentAt: '2026-12-03T10:00:00Z', recipientCount: 0, attempts: 5, lastError: 'SMTP kapalı', createdAt: '2026-12-03T09:00:00Z' }],
    audits: [],
    views: [],
    providerEnabled: false,
    ...over,
  };
}

function me(role: 'ADMIN' | 'SUPPORT' | 'OPERATIONS' = 'ADMIN', twoFactorEnabled = true) {
  return { isPlatformAdmin: true, role, twoFactorEnabled, sessionMinutes: 120 };
}

function routes(extra: Record<string, Route> = {}): Record<string, Route> {
  return {
    'GET /me': { user, accounts: [accountSummary(ownerAccess())] },
    'GET /platform/me': me(),
    'GET /platform/overview': overview,
    'GET /platform/support/tickets': {items:[],openCount:0,urgentOpenCount:0},
    'GET /platform/accounts': { items: [accountRow], total: 1, limit: 25, offset: 0 },
    [`GET /platform/accounts/${ACCOUNT_ID}`]: detail(),
    ...extra,
  };
}

function withPlatformSession() {
  sessionStorage.setItem(PLATFORM_SESSION_KEY, JSON.stringify({ token: 'psess', expiresAt: future(60) }));
}

beforeEach(() => sessionStorage.clear());
afterEach(() => {
  sessionStorage.clear();
  vi.restoreAllMocks();
});

describe('yönetici paneli girişi', () => {
  it('platform yöneticisi olmayan kişiye alanı kapatır', async () => {
    renderApp('/yonetim', { ...signedIn, routes: routes({ 'GET /platform/me': { isPlatformAdmin: false } }) });
    expect(await screen.findByText('Bu alan yalnızca platform yöneticileri içindir.')).toBeInTheDocument();
  });

  it('oturum açmamış kişiyi girişe gönderir', async () => {
    renderApp('/yonetim', { routes: routes() });
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/giris'));
  });

  it('2FA kurulumu: parola, anahtar, kod; sonra özet yönetici oturumuyla yüklenir', async () => {
    let enabled = false;
    const { api } = renderApp('/yonetim', {
      ...signedIn,
      routes: routes({
        'GET /platform/me': () => me('ADMIN', enabled),
        'POST /platform/2fa/setup': { secret: 'JBSWY3DPEHPK3PXP', otpauthUri: 'otpauth://totp/x?secret=JBSWY3DPEHPK3PXP' },
        'POST /platform/2fa/confirm': () => {
          enabled = true;
          return { platformSession: 'psess-new', expiresAt: future(120) };
        },
      }),
    });
    await userEvent.type(await screen.findByLabelText(/Parola/), 'gizli-parola');
    await userEvent.click(screen.getByRole('button', { name: 'Devam' }));
    expect(await screen.findByTestId('totp-secret')).toHaveTextContent('JBSW Y3DP EHPK 3PXP');
    await userEvent.type(screen.getByLabelText(/Doğrulama kodu/), '12345678');
    expect(screen.getByLabelText(/Doğrulama kodu/)).toHaveValue('123456');
    await userEvent.click(screen.getByRole('button', { name: 'Doğrulamayı aç' }));
    expect(await screen.findByText('Ödemesi gecikmiş')).toBeInTheDocument();
    expect(api.find('POST', '/platform/2fa/setup')[0].body).toEqual({ password: 'gizli-parola' });
    expect(api.find('POST', '/platform/2fa/confirm')[0].body).toEqual({ code: '123456' });
    const ov = api.find('GET', '/platform/overview')[0];
    expect(ov.headers['X-Platform-Session']).toBe('psess-new');
    expect(ov.headers['X-Account-Id']).toBeUndefined();
    expect(JSON.parse(sessionStorage.getItem(PLATFORM_SESSION_KEY)!).token).toBe('psess-new');
  });

  it('2FA kurulu: kodla oturum açar', async () => {
    const { api } = renderApp('/yonetim', {
      ...signedIn,
      routes: routes({ 'POST /platform/session': { platformSession: 'psess2', expiresAt: future(120) } }),
    });
    expect(await screen.findByText(/120 dakika/)).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText(/Doğrulama kodu/), '654321');
    await userEvent.click(screen.getByRole('button', { name: 'Giriş' }));
    expect(await screen.findByText('Elle bakılacak fatura')).toBeInTheDocument();
    expect(api.find('POST', '/platform/session')[0].body).toEqual({ code: '654321' });
  });

  it('yönetici oturumu düşerse kişinin oturumu kapanmaz, kod ekranına döner', async () => {
    withPlatformSession();
    renderApp('/yonetim', {
      ...signedIn,
      routes: routes({ 'GET /platform/overview': reply(401, { message: 'Yönetici oturumu gerekli.', code: 'PLATFORM_SESSION_REQUIRED' }) }),
    });
    expect(await screen.findByRole('button', { name: 'Giriş' })).toBeInTheDocument();
    expect(localStorage.getItem('ik.token')).toBe('tok');
    expect(sessionStorage.getItem(PLATFORM_SESSION_KEY)).toBeNull();
  });
});

describe('hesaplar', () => {
  it('arar ve durum süzgeciyle listeler', async () => {
    withPlatformSession();
    const { api } = renderApp('/yonetim/hesaplar', { ...signedIn, routes: routes() });
    expect(await screen.findByText('Yılmaz Gıda')).toBeInTheDocument();
    expect(screen.getByText('Deneme')).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Ara'), 'ayse');
    await waitFor(() => expect(api.calls.some((c) => c.path === '/platform/accounts' && c.query.get('q') === 'ayse')).toBe(true));
    await userEvent.click(screen.getByLabelText('Durum'));
    await userEvent.click(await screen.findByRole('option', { name: 'Askıda' }));
    await waitFor(() => expect(api.calls.some((c) => c.path === '/platform/accounts' && c.query.get('filter') === 'suspended')).toBe(true));
  });

  it('denemeyi nedenle uzatır', async () => {
    withPlatformSession();
    const { api } = renderApp(`/yonetim/hesaplar/${ACCOUNT_ID}`, {
      ...signedIn,
      routes: routes({ [`POST /platform/accounts/${ACCOUNT_ID}/extend-trial`]: { trialEndsAt: future(60 * 24 * 12) } }),
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Denemeyi uzat' }));
    const dialog = await screen.findByRole('dialog');
    const submit = within(dialog).getByRole('button', { name: 'Deneme süresini uzat' });
    expect(submit).toBeDisabled();
    await userEvent.type(within(dialog).getByLabelText(/Neden/), 'Destek talebi 42');
    await userEvent.click(submit);
    expect(await within(dialog).findByText(/tarihine uzatıldı/)).toBeInTheDocument();
    expect(api.find('POST', `/platform/accounts/${ACCOUNT_ID}/extend-trial`)[0].body).toEqual({ reason: 'Destek talebi 42', days: 7 });
  });

  it('askıya alma yalnızca yöneticiye görünür', async () => {
    withPlatformSession();
    renderApp(`/yonetim/hesaplar/${ACCOUNT_ID}`, { ...signedIn, routes: routes({ 'GET /platform/me': me('SUPPORT') }) });
    expect(await screen.findByRole('button', { name: 'Destek koduyla bağlan' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Askıya al' })).toBeNull();
  });

  it('yönetici hesabı askıya alır; elle kesilen faturayı işaretler, e-postayı yeniden gönderir', async () => {
    withPlatformSession();
    const { api } = renderApp(`/yonetim/hesaplar/${ACCOUNT_ID}`, {
      ...signedIn,
      routes: routes({
        [`POST /platform/accounts/${ACCOUNT_ID}/suspend`]: { status: 'SUSPENDED' },
        [`POST /platform/accounts/${ACCOUNT_ID}/invoices/inv1/mark-issued`]: { status: 'ISSUED' },
        [`POST /platform/accounts/${ACCOUNT_ID}/notices/n1/resend`]: { delivered: true },
      }),
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Askıya al' }));
    let dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText(/Neden/), 'Ödeme itirazı');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Hesabı askıya al' }));
    await within(dialog).findByText('Hesap askıya alındı.');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Kapat' }));

    // Entegratör bağlı değil: yalnızca elle işaretleme görünür.
    expect(screen.queryByRole('button', { name: 'Yeniden dene' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Kesildi olarak işaretle' }));
    dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText(/Fatura numarası/), 'abc2026000000001');
    await userEvent.type(within(dialog).getByLabelText(/Neden/), 'Entegratörden elle kesildi');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Faturayı kesildi olarak işaretle' }));
    await within(dialog).findByText('Fatura kesildi olarak işaretlendi.');
    expect(api.find('POST', `/platform/accounts/${ACCOUNT_ID}/invoices/inv1/mark-issued`)[0].body).toEqual({
      reason: 'Entegratörden elle kesildi',
      number: 'ABC2026000000001',
      documentType: 'E_ARSIV',
    });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Kapat' }));

    await userEvent.click(screen.getByRole('button', { name: 'Yeniden gönder' }));
    dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText(/Neden/), 'Müşteri e-posta adresini düzeltti');
    await userEvent.click(within(dialog).getByRole('button', { name: 'E-postayı yeniden gönder' }));
    expect(await within(dialog).findByText('E-posta gönderildi.')).toBeInTheDocument();
    expect(api.find('POST', `/platform/accounts/${ACCOUNT_ID}/suspend`)[0].headers['X-Platform-Session']).toBe('psess');
  });

  it('kodla açılan panelin jetonu yalnızca yeni sekmede tutulur, doğru hesaba bağlanır', async () => {
    withPlatformSession();
    const tab = {
      opener: window, document: { body: { textContent: '' } }, sessionStorage: { clear: vi.fn(), setItem: vi.fn() },
      location: { href: 'about:blank', replace: vi.fn() }, close: vi.fn(),
    };
    const open = vi.spyOn(window, 'open').mockReturnValue(tab as unknown as Window);
    const { api } = renderApp(`/yonetim/hesaplar/${ACCOUNT_ID}`, {
      ...signedIn,
      routes: routes({
        'POST /platform/support/access': { viewToken: 'view-jwt', viewSessionId: 'vs1', accountId: ACCOUNT_ID, accountName: 'Yılmaz Gıda', expiresAt: future(30) },
      }),
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Destek koduyla bağlan' }));
    const dialog = within(await screen.findByRole('dialog'));
    const submit = dialog.getByRole('button', { name: 'Paneli görüntüle' });
    expect(submit).toBeDisabled();
    await userEvent.type(dialog.getByLabelText('Destek kodu'), 'abcd-efgh 2345');
    expect(submit).toBeDisabled();
    await userEvent.type(dialog.getByLabelText('Bağlantı nedeni'), 'Müşteri vardiya ekranını soruyor');
    await userEvent.click(submit);
    await dialog.findByText(/görüntüleme başladı/);
    const call = api.find('POST', '/platform/support/access')[0];
    expect(call.body).toEqual({ code: 'ABCDEFGH2345', reason: 'Müşteri vardiya ekranını soruyor', expectedAccountId: ACCOUNT_ID });
    expect(call.headers['X-Platform-Session']).toBe('psess');
    expect(open).toHaveBeenCalledWith('about:blank', '_blank');
    expect(tab.opener).toBeNull();
    expect(tab.location.replace).toHaveBeenCalledWith('/panel');
    expect(tab.sessionStorage.clear).toHaveBeenCalled();
    expect(tab.sessionStorage.setItem).toHaveBeenCalledWith(VIEW_KEY, expect.stringContaining('view-jwt'));
    expect(JSON.stringify(localStorage)).not.toContain('view-jwt');
    expect(sessionStorage.getItem(VIEW_KEY)).toBeNull();
  });
});

describe('görüntüleme sekmesi', () => {
  it('tek kullanımlık anahtarı alır, siler ve bir daha kullanılamaz', () => {
    openViewTab({ viewToken: 'view-jwt', viewSessionId: 'vs1', accountId: ACCOUNT_ID, accountName: 'Yılmaz Gıda', expiresAt: future(30) }, (url) => {
      const search = url.split('?')[1];
      expect(takeHandoff(`?${search}`)).toBe(true);
      expect(JSON.parse(sessionStorage.getItem(VIEW_KEY)!).token).toBe('view-jwt');
      expect(Object.keys(localStorage).some((k) => k.startsWith(VIEW_HANDOFF_PREFIX))).toBe(false);
      sessionStorage.clear();
      expect(takeHandoff(`?${search}`)).toBe(false);
    });
  });

  it('süresi geçmiş görüntüleme alınmaz', () => {
    localStorage.setItem(`${VIEW_HANDOFF_PREFIX}abcdefgh12`, JSON.stringify({ token: 't', accountId: ACCOUNT_ID, expiresAt: future(-1) }));
    expect(takeHandoff('?k=abcdefgh12')).toBe(false);
    expect(sessionStorage.getItem(VIEW_KEY)).toBeNull();
  });

  it('açılış sayfası görüntülemeyi sekmeye taşıyıp panele geçer', async () => {
    const go = vi.spyOn(viewNavigation, 'go').mockImplementation(() => undefined);
    localStorage.setItem(`${VIEW_HANDOFF_PREFIX}abcdefgh12`, JSON.stringify({ token: 'view-jwt', accountId: ACCOUNT_ID, accountName: 'Yılmaz Gıda', expiresAt: future(30), sessionId: 'vs1' }));
    window.history.replaceState(null, '', '/goruntule?k=abcdefgh12');
    renderApp('/goruntule', { routes: routes() });
    await waitFor(() => expect(go).toHaveBeenCalledWith('/panel'));
    expect(sessionStorage.getItem(VIEW_KEY)).not.toBeNull();
    window.history.replaceState(null, '', '/');
  });

  it('görüntüleme şeridi görünür, istekler görüntüleme jetonuyla gider, bitirince sunucuya bildirir', async () => {
    localStorage.setItem('ik.token', 'admin-own-token');
    sessionStorage.setItem(
      VIEW_KEY,
      JSON.stringify({ token: 'view-jwt', accountId: ACCOUNT_ID, accountName: 'Yılmaz Gıda', expiresAt: future(30), sessionId: 'vs1' }),
    );
    const { api } = renderApp('/hesaplar', { routes: routes({ 'POST /platform-view/end': { ended: true } }) });
    const banner = await screen.findByRole('region', { name: 'Salt okunur görüntüleme' });
    expect(banner).toHaveTextContent('Yılmaz Gıda hesabını salt okunur görüntülüyorsunuz');
    await waitFor(() => expect(api.find('GET', '/me').length).toBeGreaterThan(0));
    expect(api.find('GET', '/me')[0].headers.Authorization).toBe('Bearer view-jwt');
    expect(api.find('GET', '/me')[0].headers['X-Account-Id']).toBe(ACCOUNT_ID);
    await userEvent.click(within(banner).getByRole('button', { name: 'Görüntülemeyi bitir' }));
    await waitFor(() => expect(api.find('POST', '/platform-view/end')).toHaveLength(1));
    expect(sessionStorage.getItem(VIEW_KEY)).toBeNull();
    // Kişinin kendi oturumu yerinde kalır.
    expect(localStorage.getItem('ik.token')).toBe('admin-own-token');
  });

  it('tek işletmeyle sınırlı görüntülemede şerit o işletmeyi söyler', async () => {
    sessionStorage.setItem(VIEW_KEY, JSON.stringify({ token: 'view-jwt', accountId: ACCOUNT_ID, accountName: 'Yılmaz Gıda', businessName: 'Kafe', expiresAt: future(30), sessionId: 'vs1' }));
    renderApp('/hesaplar', { routes: routes() });
    expect(await screen.findByRole('region', { name: 'Salt okunur görüntüleme' })).toHaveTextContent('Yılmaz Gıda hesabının yalnız Kafe işletmesini salt okunur görüntülüyorsunuz');
  });

  it('şerit bitiş saatini yazar; müşteri erişimi kesince sekme 15 saniyelik yoklamada kapanır', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const expiresAt = future(30);
      sessionStorage.setItem(VIEW_KEY, JSON.stringify({ token: 'view-jwt', accountId: ACCOUNT_ID, accountName: 'Yılmaz Gıda', expiresAt, sessionId: 'vs1' }));
      let revoked = false;
      const base = routes();
      const { api } = renderApp('/hesaplar', { routes: { ...base, 'GET /me': () => revoked ? reply(401, { message: 'Görüntüleme bitti.', code: 'PLATFORM_VIEW_ENDED' }) : base['GET /me'] } });
      const banner = await screen.findByRole('region', { name: 'Salt okunur görüntüleme' });
      expect(banner).toHaveTextContent(`Oturum ${timeOf(expiresAt)} saatinde kapanır.`);
      expect(banner).toHaveStyle({ position: 'fixed', bottom: '0px' });
      // En kötü an: erişim, bir yoklamanın hemen ardından kesilir.
      const polls = () => api.find('GET', '/me').length;
      const before = polls();
      for (let i = 0; i < 80 && polls() === before; i++) await act(() => vi.advanceTimersByTimeAsync(200));
      expect(polls()).toBe(before + 1);
      expect(sessionStorage.getItem(VIEW_KEY)).not.toBeNull();
      revoked = true;
      await act(() => vi.advanceTimersByTimeAsync(15_100));
      expect(sessionStorage.getItem(VIEW_KEY)).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('görüntüleme sekmesinde yönetici paneli açılmaz', async () => {
    sessionStorage.setItem(
      VIEW_KEY,
      JSON.stringify({ token: 'view-jwt', accountId: ACCOUNT_ID, accountName: 'Yılmaz Gıda', expiresAt: future(30), sessionId: 'vs1' }),
    );
    const { api } = renderApp('/yonetim', { routes: routes() });
    await waitFor(() => expect(screen.getByTestId('location')).not.toHaveTextContent('/yonetim'));
    expect(api.find('GET', '/platform/me')).toHaveLength(0);
  });
});

describe('yönetim çalışma alanları', () => {
  it('yönetim adresinden giriş yapıldığında yönetici doğrulamasına döner', async () => {
    renderApp('/yonetim', { routes: routes({
      'POST /auth/login': { accessToken: 'tok', user, accounts: [accountSummary(ownerAccess())] },
    }) });
    await userEvent.type(await screen.findByLabelText(/E-posta/), 'ayse@ornek.com');
    await userEvent.type(screen.getByLabelText(/Parola/), 'gizli-parola');
    await userEvent.click(screen.getByRole('button', { name: 'Giriş yap' }));
    expect(await screen.findByLabelText(/Doğrulama kodu/)).toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent('/yonetim');
  });

  it('yeni doğrulamada değişen rolü yeniden okur', async () => {
    let updated = false;
    const { api } = renderApp('/yonetim/ekip', {
      ...signedIn,
      routes: routes({
        'GET /platform/me': () => me(updated ? 'SUPPORT' : 'ADMIN'),
        'POST /platform/session': () => {
          updated = true;
          return { platformSession: 'new', expiresAt: future(120) };
        },
      }),
    });
    await userEvent.type(await screen.findByLabelText(/Doğrulama kodu/), '123456');
    await userEvent.click(screen.getByRole('button', { name: 'Giriş' }));
    expect(await screen.findByText('Bu sayfa için yetkiniz yok.')).toBeInTheDocument();
    expect(api.find('GET', '/platform/staff')).toHaveLength(0);
  });

  it('hızlı arama müşteri bilgisini adres çubuğuna yazmadan arar', async () => {
    withPlatformSession();
    const { api } = renderApp('/yonetim', { ...signedIn, routes: routes() });
    await userEvent.click(await screen.findByRole('button', { name: 'Hızlı ara' }));
    await userEvent.type(screen.getByLabelText('Sayfa, müşteri veya talep'), 'ornek@firma.test{Enter}');
    await waitFor(() => expect(api.calls.some(c => c.path === '/platform/accounts' && c.query.get('q') === 'ornek@firma.test')).toBe(true));
    expect(screen.getByTestId('location')).toHaveAttribute('data-search', '');
  });

  it.each([
    ['ADMIN', 'Platform özeti', true, true],
    ['OPERATIONS', 'Müşteri takibi', true, false],
    ['SUPPORT', 'Teknik destek masası', false, true],
  ] as const)('%s menüsünde yalnızca yetkili alanları açar', async (role, heading, billing, technical) => {
    withPlatformSession();
    renderApp('/yonetim', { ...signedIn, routes: routes({ 'GET /platform/me': me(role) }) });
    await screen.findByText(heading);
    await screen.findByText('Askıda');
    const menu = within(screen.getByRole('navigation', { name: 'Yönetici menüsü' }));
    expect(menu.getByRole('link', { current: 'page' })).toHaveAttribute('href', '/yonetim');
    for (const name of ['Yapay zekâ', 'Ekip', 'İşlem kaydı', 'Yenilikler', 'SMS ve e-posta', 'Genel ayarlar']) {
      expect(!!menu.queryByRole('link', { name })).toBe(role === 'ADMIN');
    }
    expect(!!menu.queryByRole('link', { name: 'Faturalar' })).toBe(billing);
    expect(!!menu.queryByRole('link', { name: 'Kasa güncellemeleri' })).toBe(technical);
    expect(!!screen.queryByText('Elle bakılacak fatura')).toBe(billing);
    expect(!!screen.queryByText('Açık görüntüleme')).toBe(technical);
  });

  it.each([
    ['SUPPORT', 'market', '/platform/market'],
    ['SUPPORT', 'iletisim', '/platform/channels'],
    ['OPERATIONS', 'ayarlar', '/platform/settings'],
    ['OPERATIONS', 'tanilama', '/platform/diagnostics'],
    ['OPERATIONS', 'ekip', '/platform/staff'],
    ['SUPPORT', 'yapay-zeka', '/platform/ai-settings'],
    ['SUPPORT', 'yenilikler', '/platform/release-notes'],
    ['SUPPORT', 'faturalar', '/platform/invoices'],
    ['OPERATIONS', 'destek', '/platform/support/tickets'],
    ['OPERATIONS', 'guncellemeler', '/platform/pos-rollout'],
  ] as const)('%s doğrudan %s adresinde veri isteği yapmaz', async (role, path, endpoint) => {
    withPlatformSession();
    const { api } = renderApp('/yonetim/' + path, { ...signedIn, routes: routes({ 'GET /platform/me': me(role) }) });
    expect(await screen.findByText('Bu sayfa için yetkiniz yok.')).toBeInTheDocument();
    expect(api.find('GET', endpoint)).toHaveLength(0);
  });

  it.each(['SUPPORT', 'OPERATIONS'] as const)('%s müşteri ekranını rolüyle sınırlar', async (role) => {
    withPlatformSession();
    renderApp('/yonetim/hesaplar/' + ACCOUNT_ID, { ...signedIn, routes: routes({ 'GET /platform/me': me(role) }) });
    await screen.findByText('Yılmaz Gıda');
    expect(!!screen.queryByRole('button', { name: 'Destek koduyla bağlan' })).toBe(role === 'SUPPORT');
    expect(!!screen.queryByRole('button', { name: 'Denemeyi uzat' })).toBe(role === 'OPERATIONS');
    expect(!!screen.queryByText('Son ödemeler')).toBe(role === 'OPERATIONS');
    expect(screen.queryByText('Bu hesapta yönetici işlemleri')).toBeNull();
  });
});

describe('uzaktan paket servis ayarı', () => {
  const path = '/platform/accounts/' + ACCOUNT_ID + '/delivery-settings';
  const settings = { phone: true, assign: false, printOnAccept: true, requireMinutes: false, scheduledOrders: false };
  const branch = { branchId: 'br1', name: 'Kadıköy', businessName: 'Yılmaz Kafe', revision: 'v1', settings, expiresAt: future(15) };
  const denied = { ...branch, name: 'Merkez', branchId: 'br2', settings: null, revision: null, expiresAt: null };
  const expired = { ...branch, name: 'Sahil', branchId: 'br3', expiresAt: future(-1) };
  function show(role: 'ADMIN' | 'OPERATIONS' | 'SUPPORT', response: Route = { ok: true }) {
    withPlatformSession();
    return renderApp('/yonetim/hesaplar/' + ACCOUNT_ID, { ...signedIn, routes: routes({
      'GET /platform/me': me(role),
      ['GET ' + path]: { branches: [branch, denied, expired] },
      ['PUT ' + path + '/br1']: response,
    }) }).api;
  }
  async function prepare() {
    await userEvent.click(await screen.findByText('Şube izinlerini kontrol et'));
    await userEvent.selectOptions(await screen.findByLabelText('Paket servis şubesi'), 'br1');
    await userEvent.click(screen.getByLabelText('Onayda hazırlama süresini sor'));
    const check = screen.getByText('Değişiklikleri incele');
    expect(check).toBeDisabled();
    await userEvent.type(screen.getByLabelText('Değişiklik nedeni'), 'Müşteri talebi');
    await userEvent.click(check);
    return within(await screen.findByRole('dialog'));
  }

  it('destek ekibi şube ayarlarını okuyamaz', async () => {
    const api = show('SUPPORT');
    await screen.findByText('Yılmaz Gıda');
    expect(screen.queryByText('Şube izinlerini kontrol et')).toBeNull();
    expect(api.find('GET', path)).toHaveLength(0);
  });

  it('izin yoksa veya izin bittiyse ayarları açmaz', async () => {
    const api = show('ADMIN');
    await userEvent.click(await screen.findByText('Şube izinlerini kontrol et'));
    const select = await screen.findByLabelText('Paket servis şubesi');
    await userEvent.selectOptions(select, 'br2');
    expect(screen.getByText(/aktif müşteri izni yok/)).toBeVisible();
    await userEvent.selectOptions(select, 'br3');
    expect(screen.getByText(/Şube izni geçerli değil/)).toBeVisible();
    expect(screen.queryByLabelText('Telefon siparişi')).toBeNull();
    expect(api.find('PUT', path + '/br1')).toHaveLength(0);
  });

  it('operasyon yalnızca seçilen şubenin beş ayarını onayla kaydeder', async () => {
    const api = show('OPERATIONS');
    const dialog = await prepare();
    expect(api.find('PUT', path + '/br1')).toHaveLength(0);
    expect(dialog.getByText(/Onayda hazırlama süresini sor açılacak/)).toBeVisible();
    await userEvent.click(dialog.getByText('Şubeye uygula'));
    await screen.findByText(/paket servis ayarları kaydedildi/);
    const [call] = api.find('PUT', path + '/br1');
    expect(call.headers['X-Platform-Session']).toBe('psess');
    expect(call.body).toEqual({ revision: 'v1', reason: 'Müşteri talebi', settings: { ...settings, requireMinutes: true } });
    expect(api.find('GET', path)).toHaveLength(2);
  });

  it.each([[403, /Şube izni geçerli değil/], [409, /Şube ayarları değişti/]] as const)(
    '%s yanıtında eski taslağı tekrar göndermeyi engeller', async (status, message) => {
      const api = show('ADMIN', reply(status, { message: 'Değişiklik uygulanamadı' }));
      const dialog = await prepare();
      await userEvent.click(dialog.getByText('Şubeye uygula'));
      expect(await screen.findByText(message)).toBeVisible();
      expect(screen.queryByText('Şubeye uygula')).toBeNull();
      expect(api.find('PUT', path + '/br1')).toHaveLength(1);
    },
  );
});

describe('şube bazında kasa tanılama', () => {
  const path = '/platform/accounts/' + ACCOUNT_ID + '/pos-health';
  const checkedAt = '2026-05-01T12:00:00Z';
  const terminal = {
    id: 't1', pairedAt: checkedAt, lastSeenAt: checkedAt, lastSyncAt: null, bridgeSeenAt: null,
    releaseVersion: 'pilot-1', releaseHealth: 'ok', releaseSeenAt: '2026-05-01T11:44:59Z',
  };
  const base = {
    branchId: 'br1', name: 'Kadıköy', businessName: 'Yılmaz Kafe',
    paymentPending: 0, voidPending: 0, refundPending: 0, printBacklog: 0, printFailed: 0,
    terminals: [], printers: [], phoneOrders: false, callers: [], delivery: [],
  };
  const busy = {
    ...base, terminals: [terminal], printFailed: 2, printBacklog: 1, refundPending: 1, phoneOrders: true,
    printers: [{ id: 'p1', failed: 2, backlog: 1, lastPrintedAt: null, lastErrorAt: checkedAt }],
    delivery: [{ platform: 'GETIR', mode: 'demo', lastOrderAt: null, apiKey: 'gizli-kod' }],
    callers: [{ id: 'c1', lastSeenAt: null, pairedAt: checkedAt, phone: '05051111111' }],
    field: [
      { key: 'p', title: 'Yazıcı testi', required: true, revision: 2, checkedAt, status: 'failed' },
      { key: 'c', title: 'Telefon', required: false, revision: 1, checkedAt, status: 'unused' },
    ],
  };
  function show(role: 'ADMIN' | 'SUPPORT' | 'OPERATIONS', response: Route) {
    withPlatformSession();
    return renderApp('/yonetim/hesaplar/' + ACCOUNT_ID, { ...signedIn, routes: routes({
      'GET /platform/me': me(role), ['GET ' + path]: response,
    }) }).api;
  }
  it('müşteri operasyonları raporu okuyamaz', async () => {
    const api = show('OPERATIONS', { checkedAt, branches: [busy] });
    await screen.findByText('Yılmaz Gıda');
    expect(screen.queryByText('Kasa tanılama')).toBeNull();
    expect(api.find('GET', path)).toHaveLength(0);
  });
  it('destek istekte bulununca rapor zamanına göre eski kayıtları, başarısız testleri ve işlem önerilerini gösterir', async () => {
    const api = show('SUPPORT', { checkedAt, branches: [busy] });
    const load = await screen.findByText('Kasa raporunu getir');
    expect(api.find('GET', path)).toHaveLength(0);
    await userEvent.click(load);
    expect(await screen.findByText('Eski sürüm raporu')).toBeVisible();
    expect(screen.getByText(/tekrar tahsilat/)).toBeVisible();
    expect(screen.getByText(/Çift baskıyı önlemek/)).toBeVisible();
    expect(screen.getByText(/Yazıcı testi \(zorunlu\)/)).toBeVisible();
    expect(screen.getByText('Kullanılmıyor · 1')).toBeVisible();
    expect(screen.queryByText(/05051111111|gizli-kod|Çevrimiçi/)).toBeNull();
    expect(api.find('GET', path)[0].headers['X-Platform-Session']).toBe('psess');
  });
  it('şube değişikliğinde yalnızca seçili şubeyi gösterir ve yenilemede hata olursa eski raporu kaldırır', async () => {
    let count = 0;
    const second = { ...base, branchId: 'br2', name: 'Merkez', terminals: [{ ...terminal, releaseSeenAt: '2026-05-01T11:46:00Z' }] };
    const api = show('ADMIN', () => ++count === 1 ? { checkedAt, branches: [busy, second] } : reply(403, { message: 'gizli-kod' }));
    await userEvent.click(await screen.findByText('Kasa raporunu getir'));
    const select = await screen.findByLabelText('Tanılama şubesi');
    await userEvent.selectOptions(select, 'br1');
    expect(screen.getByText('Eski sürüm raporu')).toBeVisible();
    await userEvent.selectOptions(select, 'br2');
    expect(screen.queryByText('Eski sürüm raporu')).toBeNull();
    expect(screen.getByText('Son raporda hata bildirilmedi')).toBeVisible();
    expect(screen.getByText('Saha testi kaydı yok.')).toBeVisible();
    await userEvent.click(screen.getByText('Raporu yenile'));
    expect(await screen.findByText(/Kasa raporu alınamadı/)).toBeVisible();
    expect(screen.queryByText(/Son raporda hata bildirilmedi|gizli-kod/)).toBeNull();
    expect(api.find('GET', path)).toHaveLength(2);
  });
});

describe('hesap bazında yapay zekâ kredisi', () => {
  const path = '/platform/accounts/' + ACCOUNT_ID + '/ai-credits';
  const wallet = {
    active: true, period: '2026-10', monthlyCredits: 100, balance: 87, reserved: 5,
    grants: [{ amount: 12, createdAt: '2026-10-01T11:45:00Z' }],
    usage: [{ feature: 'guide', model: 'gpt-4.1-mini', credits: 25, operations: 5 }],
  };
  function show(role: 'ADMIN' | 'OPERATIONS' | 'SUPPORT', post: Route, current = wallet) {
    withPlatformSession();
    return renderApp('/yonetim/hesaplar/' + ACCOUNT_ID, { ...signedIn, routes: routes({
      'GET /platform/me': me(role), ['GET ' + path]: current, ['POST ' + path]: post,
    }) }).api;
  }

  it.each(['SUPPORT', 'OPERATIONS'] as const)('%s müşteri bakiyesini alamaz', async role => {
    const api = show(role, wallet);
    await screen.findByText('Yılmaz Gıda');
    expect(screen.queryByText('Yapay zekâ kredileri')).toBeNull();
    expect(api.find('GET', path)).toHaveLength(0);
  });

  it('kapalı hesapta kredi eklemeyi gizler', async () => {
    show('ADMIN', wallet, { ...wallet, active: false });
    await userEvent.click(await screen.findByText('Bakiye ve kullanımı göster'));
    expect(await screen.findByText(/Bu hesapta kredi ekleme kapalı/)).toBeVisible();
    expect(screen.queryByText('Kredi ekle')).toBeNull();
  });

  it('aynı modelin farklı şube ve sağlayıcılardaki kullanımını ayırır, yalnızca listelenen kapsamı toplar', async () => {
    const model = { ...wallet.usage[0], model: 'vendor/menu:v1', provider: 'custom1' };
    const usage = [
      { ...model, branchId: 'a', branchName: 'Moda', providerName: 'Eski servis', providerRevision: 1 },
      { ...model, branchId: 'b', branchName: 'Balat', providerName: 'Yeni servis', providerRevision: 2, credits: 10, operations: 2 },
      { ...model, branchId: 'a', branchName: 'Moda', providerName: 'Yeni servis', providerRevision: 2, credits: 15, operations: 3 },
      ...wallet.usage,
    ];
    show('ADMIN', wallet, { ...wallet, usage });
    const actor = userEvent.setup();
    await actor.click(await screen.findByText('Bakiye ve kullanımı göster'));
    expect(await screen.findByText('Dönem toplamı · 75 kredi · 15 işlem')).toBeVisible();
    expect(screen.getByText('Şube bilgisi yok · Sağlayıcı bilgisi yok')).toBeVisible();
    expect(screen.getByText('Moda · Eski servis · Ayar sürümü 1')).toBeVisible();
    const branch = screen.getByLabelText('Kullanım şubesi');
    const service = screen.getByLabelText('Kullanım sağlayıcısı');
    await actor.selectOptions(branch, 'Moda');
    expect(screen.getByText('Seçilen kayıtlar · 40 kredi · 8 işlem')).toBeVisible();
    await actor.selectOptions(service, 'Eski servis');
    expect(screen.getByText('Seçilen kayıtlar · 25 kredi · 5 işlem')).toBeVisible();
    expect(screen.getAllByText('Kurulum rehberi · vendor/menu:v1')).toHaveLength(1);
    await actor.selectOptions(branch, 'Balat');
    expect(screen.getByText('Bu seçim için kullanım kaydı yok.')).toBeVisible();
    await actor.selectOptions(service, 'Tüm sağlayıcılar');
    expect(screen.getByText('Seçilen kayıtlar · 10 kredi · 2 işlem')).toBeVisible();
  });

  it('adı değişen şubenin iki kayıt adını da korur ve aynı şube kimliği altında toplar', async () => {
    const item = { ...wallet.usage[0], provider: 'openai', branchId: 'a' };
    const usage = [
      { ...item, branchName: 'Rıhtım' }, { ...item, branchName: 'İskele' },
      { ...item, branchId: 'b', branchName: 'Sahil' },
    ];
    show('ADMIN', wallet, { ...wallet, usage });
    const actor = userEvent.setup();
    await actor.click(await screen.findByText('Bakiye ve kullanımı göster'));
    await actor.selectOptions(await screen.findByLabelText('Kullanım şubesi'), 'a');
    expect(screen.getByText('Rıhtım · OpenAI')).toBeVisible();
    expect(screen.getByText('İskele · OpenAI')).toBeVisible();
    expect(screen.queryByText('Sahil · OpenAI')).toBeNull();
    expect(screen.getByText('Seçilen kayıtlar · 50 kredi · 10 işlem')).toBeVisible();
  });

  it('gerekçeli onay ister ve kesilen yanıt sonrası aynı işlem numarasını kullanır', async () => {
    const actor = userEvent.setup();
    let attempt = 0;
    const api = show('ADMIN', () => ++attempt === 1 ? reply(503, { message: 'Hata' }) : { ...wallet, balance: 337 });
    await actor.click(await screen.findByText('Bakiye ve kullanımı göster'));
    expect(await screen.findByText(/5 işlem · 25 kredi/)).toBeVisible();
    const amount = screen.getByLabelText('Eklenecek kredi');
    await actor.type(amount, '100001');
    const submit = screen.getByText('Kredi ekle');
    await actor.type(screen.getByLabelText('Kredi ekleme nedeni'), 'Kurulum desteği');
    expect(submit).toBeDisabled();
    await actor.clear(amount);
    await actor.type(amount, '250');
    await actor.click(submit);
    expect(api.find('POST', path)).toHaveLength(0);
    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByText(/Yılmaz Gıda hesabına 250 kredi/)).toBeVisible();
    await actor.click(dialog.getByText('Onayla ve kredi ekle'));
    await screen.findByText(/işlemin sonucu doğrulanamadı/);
    expect(amount).toBeDisabled();
    expect(JSON.stringify(sessionStorage)).not.toContain('Kurulum desteği');
    await actor.click(screen.getByText('Aynı işlemi tekrar dene'));
    await actor.click(within(await screen.findByRole('dialog')).getByText('Onayla ve kredi ekle'));
    expect(await screen.findByText('337')).toBeVisible();
    const requests = api.find('POST', path);
    expect(requests).toHaveLength(2);
    expect(requests[0].body).toEqual({ amount: 250, requestId: expect.stringMatching(/^[a-f0-9-]{36}$/), reason: 'Kurulum desteği' });
    expect(requests[0].headers['X-Platform-Session']).toBe('psess');
    expect(requests[1].body).toEqual(requests[0].body);
    expect(screen.getByLabelText('Eklenecek kredi')).toHaveValue('');
  });
});

describe('indirim kodları', () => {
  const path = '/platform/accounts/' + ACCOUNT_ID + '/coupons';
  const item = { id: 'c1', code: 'GENEL', accountId: null, module: null, branchId: null, disabledAt: null, expiresAt: future(1440), percent: 25 };
  function setup(role: 'ADMIN' | 'OPERATIONS' | 'SUPPORT' = 'ADMIN') {
    withPlatformSession();
    const { api } = renderApp('/yonetim/hesaplar/' + ACCOUNT_ID, { ...signedIn, routes: routes({
      'GET /platform/me': me(role),
      ['GET ' + path]: {
        items: [item], branches: [{ id: 'br1', businessName: 'Kafe', name: 'Kadıköy' }], modules: [{ key: 'POS', label: 'Kasa' }],
      },
      ['POST ' + path]: { item },
      ['DELETE ' + path + '/c1']: { ok: true },
    }) });
    return { api, u: userEvent.setup() };
  }

  it.each(['SUPPORT', 'OPERATIONS'] as const)('%s kod yönetimini görmez', async role => {
    const { api } = setup(role);
    await screen.findByText('Yılmaz Gıda');
    expect(screen.queryByText('İndirim kodları')).toBeNull();
    expect(api.find('GET', path)).toHaveLength(0);
  });

  it.each([false, true])('onay, tek şube ve genel kod kapsamını korur (genel %s)', async global => {
    const { api, u } = setup();
    await u.click(await screen.findByText('İndirim kodlarını göster'));
    await u.type(await screen.findByLabelText('İndirim kodu'), 'pide');
    await u.type(screen.getByLabelText('Son geçerlilik günü'), '2099-05-01');
    const rate = screen.getByLabelText('İndirim oranı (%)');
    await u.type(rate, '100');
    const review = screen.getByText('Kodu gözden geçir');
    expect(review).toBeDisabled();
    await u.clear(rate);
    await u.type(rate, '15');
    const branch = screen.getByLabelText('Şube kapsamı');
    expect(branch).toBeDisabled();
    await u.selectOptions(screen.getByLabelText('İndirim modülü'), 'POS');
    await u.selectOptions(branch, 'br1');
    if (global) {
      await u.selectOptions(screen.getByLabelText('Hesap kapsamı'), 'all');
      expect(branch).toBeDisabled();
      expect(branch).toHaveValue('');
    }
    await u.click(review);
    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByText(global ? /PIDE.*Tüm hesaplar/ : /PIDE.*Kadıköy/)).toBeInTheDocument();
    expect(api.find('POST', path)).toHaveLength(0);
    await u.click(dialog.getByText('Kodu oluştur'));
    await screen.findByText('PIDE oluşturuldu.');
    expect(api.find('POST', path)[0].body).toEqual({
      code: 'PIDE', percent: 15, module: 'POS', allAccounts: global, expiresAt: '2099-05-01T20:59:59.999Z',
      ...(!global && { branchId: 'br1' }),
    });
  });

  it('genel kod kapatılmadan önce kapsamı gösterir', async () => {
    const { api, u } = setup();
    await u.click(await screen.findByText('İndirim kodlarını göster'));
    await u.click(await screen.findByLabelText('GENEL kodunu devre dışı bırak'));
    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByText(/GENEL.*Tüm hesaplar/)).toBeInTheDocument();
    expect(api.find('DELETE', path + '/c1')).toHaveLength(0);
    await u.click(dialog.getByText('Devre dışı bırak'));
    await screen.findByText('GENEL devre dışı bırakıldı.');
    expect(api.find('DELETE', path + '/c1')).toHaveLength(1);
  });
});

describe('müşteri portföyü', () => {
  it('destek talebindeki müşteri hesabından aynı talebe ve süzülmüş listeye döner', async () => {
    withPlatformSession();
    const ticket = {
      id:'abc', number:34, subject:'Kasa açılmıyor', status:'OPEN', category:'TECHNICAL', categoryLabel:'Teknik',
      createdByName:'Test', createdAt:'2027-01-01T12:00:00.000Z', messages:[], context:null, account:{ id:ACCOUNT_ID, name:'Destek hesabı' },
    };
    renderApp('/yonetim/destek?durum=open&sayfa=2', { ...signedIn, routes: routes({
      'GET /platform/support/tickets': { items:[{...ticket, account_name:'Destek hesabı', last_message_at:ticket.createdAt}], total:101, openCount:2 },
      'GET /platform/support/tickets/abc': ticket,
    }) });
    const u = userEvent.setup();
    await u.click(await screen.findByRole('link',{name:ticket.subject}));
    await u.click(await screen.findByRole('link',{name:'Destek hesabı'}));
    await u.click(await screen.findByRole('link',{name:/Destek talebine dön/}));
    expect(screen.getByTestId('location')).toHaveTextContent('/yonetim/destek/abc');
    await u.click(await screen.findByRole('link',{name:'Destek talepleri'}));
    expect(screen.getByTestId('location')).toHaveAttribute('data-search','?durum=open&sayfa=2');
  });

  it('süre filtresini sunucuya gönderir, hesap dönüşünde arama ve filtre korunur', async () => {
    withPlatformSession();
    const { api } = renderApp('/yonetim/hesaplar?filtre=trial_ending_3d', { ...signedIn, routes: routes() });
    await screen.findByText('Yılmaz Gıda');
    expect(api.find('GET', '/platform/accounts')[0].query.get('filter')).toBe('trial_ending_3d');
    await userEvent.type(screen.getByLabelText('Ara'), 'ayse{Enter}');
    await waitFor(() => expect(api.find('GET', '/platform/accounts').at(-1)?.query.get('q')).toBe('ayse'));
    expect(screen.getByTestId('location').dataset.search).not.toContain('ayse');
    await userEvent.click(await screen.findByRole('link', { name: 'Yılmaz Gıda' }));
    await userEvent.click(await screen.findByRole('button', { name: '1 açık fatura' }));
    expect(document.activeElement?.id).toBe('faturalar');
    expect(screen.getByRole('link', { name: 'Tüm yönetici işlemleri' })).toHaveAttribute('href', '/yonetim/kayit?accountId=' + ACCOUNT_ID);
    expect(screen.getByRole('link', { name: 'Tüm kaydı gör' })).toHaveAttribute('href', '/yonetim/kayit?accountId=' + ACCOUNT_ID);
    await userEvent.click(screen.getByText('← Hesaplar'));
    expect(await screen.findByLabelText('Ara')).toHaveValue('ayse');
    expect(screen.getByTestId('location').dataset.search).toBe('?filtre=trial_ending_3d');
    await userEvent.click(await screen.findByRole('button', { name: /Yeni · 7 gün/ }));
    await waitFor(() => expect(api.find('GET', '/platform/accounts').at(-1)?.query.get('filter')).toBe('new_7d'));
    expect(screen.getByLabelText('Ara')).toHaveValue('');
  });

  it('teknik destek mali listeyi seçemez, şube arşivini ve tanılamayı açabilir', async () => {
    withPlatformSession();
    const { api } = renderApp('/yonetim/hesaplar?filtre=at_capacity', { ...signedIn, routes: routes({
      'GET /platform/me': me('SUPPORT'),
      ['GET /platform/accounts/' + ACCOUNT_ID]: detail({
        branches: [{ id: 'br1', name: 'Yazlık', businessId: 'b1', archivedAt: future(-10) }],
      }),
    }) });
    await userEvent.click(await screen.findByText('Yılmaz Gıda'));
    expect(api.find('GET', '/platform/accounts')[0].query.get('filter')).toBe('all');
    await userEvent.click(await screen.findByRole('button', { name: 'Açık' }));
    expect(screen.queryByText('Yazlık')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Arşiv' }));
    expect(screen.getByText('Yazlık')).toBeVisible();
    expect(screen.queryByText('1 açık fatura')).toBeNull();
    expect(screen.getByRole('link', { name: 'Hata kayıtlarını aç' })).toHaveAttribute('href', '/yonetim/tanilama?hesap=' + ACCOUNT_ID);
  });
});
