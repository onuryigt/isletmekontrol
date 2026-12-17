import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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
    expect(await screen.findByRole('button', { name: 'Salt okunur görüntüle' })).toBeInTheDocument();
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

  it('salt okunur görüntülemeyi yeni sekmede açar; jeton adrese yazılmaz', async () => {
    withPlatformSession();
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    const { api } = renderApp(`/yonetim/hesaplar/${ACCOUNT_ID}`, {
      ...signedIn,
      routes: routes({
        [`POST /platform/accounts/${ACCOUNT_ID}/view`]: { viewToken: 'view-jwt', viewSessionId: 'vs1', accountId: ACCOUNT_ID, accountName: 'Yılmaz Gıda', expiresAt: future(30) },
      }),
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Salt okunur görüntüle' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText(/Neden/), 'Müşteri vardiya ekranını soruyor');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Hesabı salt okunur görüntüle' }));
    await within(dialog).findByText(/yeni sekmede açıldı/);
    expect(api.find('POST', `/platform/accounts/${ACCOUNT_ID}/view`)[0].body).toEqual({ reason: 'Müşteri vardiya ekranını soruyor', minutes: 30 });
    const url = open.mock.calls[0][0] as string;
    expect(url).toMatch(/^\/goruntule\?k=[a-z0-9]+$/);
    expect(url).not.toContain('view-jwt');
    const key = new URLSearchParams(url.split('?')[1]).get('k')!;
    expect(JSON.parse(localStorage.getItem(VIEW_HANDOFF_PREFIX + key)!).token).toBe('view-jwt');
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
    await userEvent.click(within(banner).getByRole('button', { name: 'Görüntülemeyi bitir' }));
    await waitFor(() => expect(api.find('POST', '/platform-view/end')).toHaveLength(1));
    expect(sessionStorage.getItem(VIEW_KEY)).toBeNull();
    // Kişinin kendi oturumu yerinde kalır.
    expect(localStorage.getItem('ik.token')).toBe('admin-own-token');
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
    for (const name of ['Yapay zekâ', 'Ekip', 'İşlem kaydı', 'Yenilikler']) {
      expect(!!menu.queryByRole('link', { name })).toBe(role === 'ADMIN');
    }
    expect(!!menu.queryByRole('link', { name: 'Faturalar' })).toBe(billing);
    expect(!!menu.queryByRole('link', { name: 'Kasa güncellemeleri' })).toBe(technical);
    expect(!!screen.queryByText('Elle bakılacak fatura')).toBe(billing);
    expect(!!screen.queryByText('Açık görüntüleme')).toBe(technical);
  });

  it.each([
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
    expect(!!screen.queryByRole('button', { name: 'Salt okunur görüntüle' })).toBe(role === 'SUPPORT');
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
