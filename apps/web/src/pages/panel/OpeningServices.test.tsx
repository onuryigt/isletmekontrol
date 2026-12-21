import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';

import type { MyAccess, OnboardingState } from '../../api/types';
import { POS_PATHS } from '../../lib/posPanel';
import { SessionProvider, useAccess, VIEW_KEY } from '../../lib/session';
import { ACCOUNT_ID, BRANCH_ID, branch, BUSINESS_ID, business, fakeApi, ownerAccess, signedInRoutes, user } from '../../test/fakeApi';
import { renderApp } from '../../test/render';
import { BusinessIntake } from './BusinessIntake';
import { OpeningGuide } from './OpeningGuide';
import { type OpeningService, ServicePicker, useOpeningServices } from './OpeningServices';
import { wallet } from './pos/SetupWallet.fixture';
import { SetupWizard } from './SetupWizard';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const OTHER_BRANCH = '66666666-6666-4666-8666-666666666666';
const OTHER_BUSINESS = '77777777-7777-4777-8777-777777777777';
const NAMES: Record<OpeningService, string> = { tables: 'Masalar ve salonlar', counter: 'Hızlı satış', delivery: 'Paket servis', qr: 'QR menü' };
const aiPath = '/pos/onboarding/' + BRANCH_ID + '/ai';
const readinessPath = (id: string) => '/pos/onboarding/' + id + '/readiness';

const onboarded: OnboardingState = {
  email: user.email, emailVerified: true, branch, business, team: { invitations: 0, members: 2 },
  complete: true, finished: true, autoOpen: false, dismissed: true, doneCount: 3, total: 3, nextStep: null,
  steps: [
    { key: 'BUSINESS', title: 'İşletme bilgileri', status: 'DONE' },
    { key: 'TEAM', title: 'Ekip', status: 'DONE' },
    { key: 'EMAIL', title: 'E-posta', status: 'DONE' },
  ],
};
const otherOnboarded: OnboardingState = {
  ...onboarded,
  business: { ...business, id: OTHER_BUSINESS, name: 'Kıyı Fırın', sector: 'Fırın', taxOffice: 'Konak' },
  branch: { id: OTHER_BRANCH, name: 'Alsancak' },
};

type Check = { key: string; title: string; detail: string; required: boolean; status: string; marketPaused?: boolean };
const floor: Check = { key: 'floor', title: 'Salon ve masalar', detail: '4 etkin masa var.', required: false, status: 'configured' };
const qr: Check = { key: 'qr', title: 'QR menü', detail: 'Yayın açık.', required: false, status: 'configured' };

function readiness(extra: Check[] = [floor, qr], missing = '', branchId = BRANCH_ID, businessId = BUSINESS_ID) {
  return {
    branchId, businessId, checkedAt: '2026-12-03T00:00:00Z', readyForLive: false, readyForTrial: !missing,
    checks: [...['business', 'catalog', 'staff', 'terminals', 'payments'].map(key => ({
      key, title: key, detail: key + ' details', required: true, status: key === missing ? 'missing' : 'configured',
    })), ...extra],
  };
}

function owner(): MyAccess {
  const access = ownerAccess();
  access.modules = { AI: true, POS: true, SALES: true };
  access.permissions.AI_USE = 'ACCOUNT';
  access.permissions.POS_MANAGE = 'ACCOUNT';
  return access;
}

/** Rehberi açar; `cache` sunucudan gelen yeni durumu açık ekrana yansıtmak içindir. */
async function openGuide(routes: Record<string, unknown> = {}) {
  const mount = vi.spyOn(QueryClient.prototype, 'mount');
  const { api, unmount } = renderApp('/panel?kurulum=1', {
    ...signedIn,
    routes: {
      ...signedInRoutes(owner()), 'GET /onboarding': onboarded, 'PUT /onboarding/business': onboarded,
      ['GET ' + readinessPath(BRANCH_ID)]: readiness(), ['GET ' + aiPath]: wallet, ...routes,
    },
  });
  const cache = mount.mock.instances[0] as unknown as QueryClient;
  mount.mockRestore();
  const guide = within(await screen.findByRole('dialog', { name: 'Kurulum asistanı' }));
  return { api, cache, guide, unmount };
}
type Guide = Awaited<ReturnType<typeof openGuide>>['guide'];

const option = (guide: Guide, id: OpeningService) => within(guide.getByRole('group', { name: 'Hangi hizmetleri sunuyorsunuz?' })).getByRole('button', { name: NAMES[id] });
const pressed = (guide: Guide) => (Object.keys(NAMES) as OpeningService[]).filter(id => option(guide, id).getAttribute('aria-pressed') === 'true');
const writes = (api: { calls: { method: string; path: string }[] }) => api.calls.filter(c => c.method !== 'GET').map(c => c.method + ' ' + c.path);
const toBusiness = (guide: Guide) => userEvent.click(guide.getByText('İşletme'));

/** Asistandan öneri ister; öneri henüz onaylanmaz. */
async function ask(guide: Guide, description = 'Pastane, paket servis var.') {
  await userEvent.click(guide.getByRole('button', { name: 'İşletmemi asistana anlat' }));
  fireEvent.change(await guide.findByLabelText('İşletmenizi kısaca anlatın'), { target: { value: description } });
  await userEvent.click(guide.getByRole('checkbox'));
  await userEvent.click(guide.getByRole('button', { name: 'Öneri al' }));
  return guide.findByRole('button', { name: 'Formu doldur ve kontrol et' });
}
const suggestion = (...services: OpeningService[]) => ({ ['POST ' + aiPath + '/business']: { sector: 'Pastane', services } });

afterEach(() => sessionStorage.removeItem(VIEW_KEY));

describe('Açılışta hizmet seçimi', () => {
  it('elle açılan ve elle kapatılan hizmet onaylanan öneriyle değişmez', async () => {
    const { guide } = await openGuide(suggestion('delivery', 'tables'));
    await toBusiness(guide);
    await userEvent.click(option(guide, 'counter'));
    await userEvent.click(option(guide, 'delivery'));
    await userEvent.click(option(guide, 'delivery'));
    expect(pressed(guide)).toEqual(['counter']);
    await userEvent.click(await ask(guide));
    expect(option(guide, 'counter')).toHaveAttribute('aria-pressed', 'true');
    expect(option(guide, 'delivery')).toHaveAttribute('aria-pressed', 'false');
  });

  it('öneri onaylanana kadar seçimleri değiştirmez, onay yalnız dokunulmamış seçenekleri doldurur', async () => {
    const { guide } = await openGuide(suggestion('delivery', 'tables'));
    await toBusiness(guide);
    await userEvent.click(option(guide, 'delivery'));
    await userEvent.click(option(guide, 'delivery'));
    const approve = await ask(guide);
    expect(pressed(guide)).toEqual([]);
    await userEvent.click(approve);
    expect(pressed(guide)).toEqual(['tables']);
  });

  it('öneriyle dolan seçenek elle kapatılınca sonraki öneri onu geri açmaz', async () => {
    let services: OpeningService[] = ['qr'];
    const { guide } = await openGuide({ ['POST ' + aiPath + '/business']: () => ({ sector: 'Pastane', services }) });
    await toBusiness(guide);
    await userEvent.click(await ask(guide));
    expect(pressed(guide)).toEqual(['qr']);
    await userEvent.click(option(guide, 'qr'));
    services = ['qr', 'tables'];
    await userEvent.click(await ask(guide));
    expect(pressed(guide)).toEqual(['tables']);
  });

  it('hiçbir hizmet kendiliğinden seçilmez; seçim ve onay sunucuya bir şey yazmaz', async () => {
    const { api, guide } = await openGuide(suggestion('tables'));
    // Ayarı hazır olan salon ve QR menü de sahibi seçmeden rehbere girmez.
    expect(await guide.findByRole('button', { name: 'Hizmet seçin' })).toBeInTheDocument();
    for (const name of Object.values(NAMES)) expect(guide.queryByRole('link', { name })).toBeNull();
    await toBusiness(guide);
    expect(pressed(guide)).toEqual([]);
    for (const id of ['tables', 'counter', 'delivery', 'qr'] as const) await userEvent.click(option(guide, id));
    expect(pressed(guide)).toEqual(['tables', 'counter', 'delivery', 'qr']);
    expect(writes(api)).toEqual([]);
    await userEvent.click(await ask(guide));
    expect(writes(api)).toEqual(['POST ' + aiPath + '/business']);
  });

  it('kaydet yalnız işletme alanlarını gönderir, seçilen hizmetler rehberde aynı şubeye bağlanır', async () => {
    const { api, guide } = await openGuide();
    await toBusiness(guide);
    for (const id of ['tables', 'counter', 'delivery', 'qr'] as const) await userEvent.click(option(guide, id));
    await userEvent.click(guide.getByRole('button', { name: 'Kaydet ve devam et' }));
    expect(await guide.findByText('Önerilen kurulum adımları')).toBeInTheDocument();
    expect(writes(api)).toEqual(['PUT /onboarding/business']);
    expect(api.find('PUT', '/onboarding/business')[0].body).toEqual({ name: 'Yılmaz Kafe', sector: 'Kafe', legalName: '', taxNumber: '', taxOffice: '' });
    const scope = '?sube=' + BRANCH_ID + '&isletme=' + BUSINESS_ID + '&rehber=1';
    const links = Object.fromEntries(Object.entries(NAMES).map(([id, name]) => [id, guide.getByRole('link', { name }).getAttribute('href')]));
    expect(links).toEqual({
      tables: POS_PATHS.floor + scope,
      counter: POS_PATHS.setup + '?sube=' + BRANCH_ID + '&adim=ekip',
      delivery: POS_PATHS.setup + '?sube=' + BRANCH_ID + '&adim=paket',
      qr: '/panel/satis-ekrani/paket/menu' + scope,
    });
  });

  it('şube değişince adımlar, seçimler ve bağlantılar yeni şubenin olur; dönünce eski seçim durur', async () => {
    const { api, cache, guide } = await openGuide({
      ['GET ' + readinessPath(BRANCH_ID)]: readiness([floor, qr], 'staff'),
      ['GET ' + readinessPath(OTHER_BRANCH)]: readiness([{ ...floor, detail: '9 etkin masa var.' }], 'payments', OTHER_BRANCH, OTHER_BUSINESS),
    });
    expect(await guide.findByText('staff details')).toBeInTheDocument();
    await userEvent.click(guide.getByRole('button', { name: 'Hizmet seçin' }));
    await userEvent.click(option(guide, 'tables'));
    expect(guide.getByRole('link', { name: NAMES.tables })).toBeInTheDocument();
    expect(api.calls.some(c => c.path.includes(OTHER_BRANCH))).toBe(false);

    act(() => { cache.setQueryData(['onboarding', ACCOUNT_ID], otherOnboarded); });
    expect(await guide.findByText('payments details')).toBeInTheDocument();
    expect(guide.getByText('Kıyı Fırın · Alsancak')).toBeInTheDocument();
    expect(guide.queryByRole('link', { name: NAMES.tables })).toBeNull();
    await userEvent.click(guide.getByRole('button', { name: 'Hizmet seçin' }));
    expect(pressed(guide)).toEqual([]);
    await userEvent.click(option(guide, 'tables'));
    expect(guide.getByText('9 etkin masa var.')).toBeInTheDocument();
    const branchLinks = guide.getAllByRole('link').map(a => a.getAttribute('href')!).filter(href => href.includes('sube='));
    expect(branchLinks.length).toBeGreaterThan(1);
    for (const href of branchLinks) expect(new URL(href, 'http://test.local').searchParams.get('sube')).toBe(OTHER_BRANCH);
    expect(guide.getByRole('link', { name: NAMES.tables })).toHaveAttribute('href', POS_PATHS.floor + '?sube=' + OTHER_BRANCH + '&isletme=' + OTHER_BUSINESS + '&rehber=1');
    await userEvent.click(option(guide, 'tables'));

    act(() => { cache.setQueryData(['onboarding', ACCOUNT_ID], onboarded); });
    expect(await guide.findByText('staff details')).toBeInTheDocument();
    expect(guide.getByRole('link', { name: NAMES.tables })).toHaveAttribute('href', POS_PATHS.floor + '?sube=' + BRANCH_ID + '&isletme=' + BUSINESS_ID + '&rehber=1');
  });

  it('açık formdaki taslak başka işletmeye taşınmaz ve onun adına kaydedilmez', async () => {
    const { api, cache, guide } = await openGuide();
    await toBusiness(guide);
    fireEvent.change(guide.getByLabelText(/İşletme adı/), { target: { value: 'Yarım Taslak' } });
    act(() => { cache.setQueryData(['onboarding', ACCOUNT_ID], otherOnboarded); });
    await waitFor(() => expect(guide.getByLabelText(/İşletme adı/)).toHaveValue('Kıyı Fırın'));
    await userEvent.click(guide.getByRole('button', { name: 'Kaydet ve devam et' }));
    await waitFor(() => expect(api.find('PUT', '/onboarding/business')).toHaveLength(1));
    expect(api.find('PUT', '/onboarding/business')[0].body).toMatchObject({ name: 'Kıyı Fırın', sector: 'Fırın', taxOffice: 'Konak' });
  });

  it.each([
    { reason: 'duraklatılmış', check: { ...qr, status: 'blocked', detail: 'Market üzerinden duraklatıldı.', marketPaused: true }, text: 'Market üzerinden duraklatıldı.' },
    { reason: 'duraklatılmış ama hazır görünen', check: { ...qr, detail: 'Market üzerinden duraklatıldı.', marketPaused: true }, text: 'Market üzerinden duraklatıldı.' },
    { reason: 'engelli', check: { ...qr, status: 'blocked', detail: 'QR menü engelli.' }, text: 'QR menü engelli.' },
    { reason: 'durumu bilinmeyen', check: undefined, text: 'Şube bilgileri doğrulanamadı. Bağlantıyı ve yetkinizi kontrol edin.' },
  ])('$reason QR menü hazır gösterilmez, yayın bağlantısı sunulmaz', async ({ check, text }) => {
    const { guide } = await openGuide({ ['GET ' + readinessPath(BRANCH_ID)]: readiness(check ? [floor, check] : [floor]) });
    await userEvent.click(await guide.findByRole('button', { name: 'Hizmet seçin' }));
    await userEvent.click(option(guide, 'qr'));
    await userEvent.click(option(guide, 'tables'));
    expect(guide.getByText(text)).toBeInTheDocument();
    expect(guide.queryByRole('link', { name: NAMES.qr })).toBeNull();
    expect(guide.getByRole('link', { name: NAMES.tables })).toBeInTheDocument();
  });

  it('seçimler rehber kapanıp açılınca durur, panel yeniden yüklenince silinir', async () => {
    const { guide, unmount } = await openGuide();
    await userEvent.click(await guide.findByRole('button', { name: 'Hizmet seçin' }));
    const stored = () => JSON.stringify([{ ...localStorage }, { ...sessionStorage }]);
    const before = stored();
    await userEvent.click(option(guide, 'delivery'));
    expect(stored()).toBe(before);
    await userEvent.click(guide.getByRole('button', { name: 'Panele geç' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Kurulum asistanı' })).toBeNull());
    await userEvent.click(screen.getByRole('button', { name: 'Kurulum asistanı' }));
    const again = within(await screen.findByRole('dialog', { name: 'Kurulum asistanı' }));
    expect(await again.findByRole('link', { name: NAMES.delivery })).toBeInTheDocument();

    unmount();
    cleanup();
    const { guide: fresh } = await openGuide();
    expect(await fresh.findByRole('button', { name: 'Hizmet seçin' })).toBeInTheDocument();
    expect(fresh.queryByRole('link', { name: NAMES.delivery })).toBeNull();
  });
});

describe('Tarayıcı sekmesine dönüş', () => {
  it('açık hizmet seçici denetim yenilenince açık, kapatılan seçici kapalı kalır', async () => {
    let answer: (() => void) | undefined;
    let wait = false;
    const { api, guide } = await openGuide({
      ['GET ' + readinessPath(BRANCH_ID)]: () => wait ? new Promise(resolve => { answer = () => resolve(readiness()); }) : readiness(),
    });
    await userEvent.click(await guide.findByRole('button', { name: 'Hizmet seçin' }));
    await userEvent.click(option(guide, 'delivery'));

    /** Denetim sürerken rehberin yerini yükleniyor çubuğu alır; seçici yeniden kurulur. */
    async function comeBack() {
      const before = api.find('GET', readinessPath(BRANCH_ID)).length;
      wait = true;
      act(() => { window.dispatchEvent(new Event('visibilitychange')); });
      expect(await guide.findByRole('progressbar', { name: 'Şube ayarları kontrol ediliyor' })).toBeInTheDocument();
      expect(guide.queryByRole('link', { name: NAMES.delivery })).toBeNull();
      expect(api.find('GET', readinessPath(BRANCH_ID))).toHaveLength(before + 1);
      await act(async () => { answer!(); });
      expect(await guide.findByRole('link', { name: NAMES.delivery })).toBeInTheDocument();
    }

    await comeBack();
    expect(guide.getByRole('button', { name: 'Kapat' })).toHaveAttribute('aria-expanded', 'true');
    expect(pressed(guide)).toEqual(['delivery']);
    await userEvent.click(guide.getByRole('button', { name: 'Kapat' }));
    await comeBack();
    expect(guide.getByRole('button', { name: 'Hizmetleri düzenle' })).toHaveAttribute('aria-expanded', 'false');
    expect(guide.queryByRole('group', { name: 'Hangi hizmetleri sunuyorsunuz?' })).toBeNull();
  });
});

describe('Önerilen işletme adı', () => {
  const text = 'Kıyı Kahve bir Pastane, masaya servis var.';
  const named = { ['POST ' + aiPath + '/business']: { name: 'Kıyı Kahve', sector: 'Pastane', services: ['tables'] } };
  const nameField = (guide: Guide) => guide.getByLabelText(/İşletme adı/);
  const typeName = (guide: Guide, value: string) => fireEvent.change(nameField(guide), { target: { value } });
  const saved = async (api: Awaited<ReturnType<typeof openGuide>>['api'], guide: Guide) => {
    await userEvent.click(guide.getByRole('button', { name: 'Kaydet ve devam et' }));
    await waitFor(() => expect(api.find('PUT', '/onboarding/business')).toHaveLength(1));
    return api.find('PUT', '/onboarding/business')[0].body;
  };

  it('elle yazılan adın yerine geçmez, önerinin kalanı uygulanır', async () => {
    const { api, guide } = await openGuide(named);
    await toBusiness(guide);
    typeName(guide, 'Elle Yazılan');
    await userEvent.click(await ask(guide, text));
    expect(nameField(guide)).toHaveValue('Elle Yazılan');
    expect(guide.getByLabelText('Sektör')).toHaveValue('Pastane');
    expect(pressed(guide)).toEqual(['tables']);
    expect(guide.getByText('Öneri · Kıyı Kahve')).toBeInTheDocument();
    expect(await saved(api, guide)).toMatchObject({ name: 'Elle Yazılan', sector: 'Pastane' });
  });

  it('elle yazılıp kaydedilen ad, adım yeniden açılınca da öneriyle değişmez', async () => {
    const { api, guide } = await openGuide(named);
    await toBusiness(guide);
    typeName(guide, 'Elle Yazılan');
    await saved(api, guide);
    await toBusiness(guide);
    const shown = (nameField(guide) as HTMLInputElement).value;
    await userEvent.click(await ask(guide, text));
    expect(shown).not.toBe('Kıyı Kahve');
    expect(nameField(guide)).toHaveValue(shown);
    expect(guide.getByText('Öneri · Kıyı Kahve')).toBeInTheDocument();
  });

  it('önerilen ad ayrıca uygulanabilir; uygulamak kaydetmez', async () => {
    const { api, guide } = await openGuide(named);
    await toBusiness(guide);
    typeName(guide, 'Elle Yazılan');
    await userEvent.click(await ask(guide, text));
    await userEvent.click(guide.getByRole('button', { name: 'Uygula' }));
    expect(nameField(guide)).toHaveValue('Kıyı Kahve');
    expect(guide.queryByRole('button', { name: 'Uygula' })).toBeNull();
    expect(guide.queryByText('Öneri · Kıyı Kahve')).toBeNull();
    expect(writes(api)).toEqual(['POST ' + aiPath + '/business']);
    expect(await saved(api, guide)).toMatchObject({ name: 'Kıyı Kahve', sector: 'Pastane' });
  });

  it('dokunulmamış ad onaylanan öneriyle dolar, ayrıca uygulama istenmez', async () => {
    const { guide } = await openGuide(named);
    await toBusiness(guide);
    const approve = await ask(guide, text);
    expect(nameField(guide)).toHaveValue('Yılmaz Kafe');
    await userEvent.click(approve);
    expect(nameField(guide)).toHaveValue('Kıyı Kahve');
    expect(guide.queryByRole('button', { name: 'Uygula' })).toBeNull();
  });
});

describe('Salt okunur destek oturumunda açılış', () => {
  const view = () => sessionStorage.setItem(VIEW_KEY, JSON.stringify({
    token: 'view', accountId: ACCOUNT_ID, accountName: 'Örnek', expiresAt: new Date(Date.now() + 60_000).toISOString(), sessionId: 'v',
  }));

  it('kurulum adresi rehberi açmaz ve kurulum sorgusu göndermez', async () => {
    view();
    const { api } = renderApp('/panel?kurulum=1', { routes: { ...signedInRoutes(owner()), 'GET /onboarding': onboarded, ['GET ' + readinessPath(BRANCH_ID)]: readiness() } });
    await screen.findByText('Merhaba Ayşe');
    expect(screen.queryByRole('dialog', { name: 'Kurulum asistanı' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Kurulum asistanı' })).toBeNull();
    expect(api.calls.filter(c => c.path.includes('/onboarding'))).toEqual([]);
    expect(writes(api)).toEqual([]);
  });

  function Parts() {
    const { data: access } = useAccess();
    const plan = useOpeningServices(BUSINESS_ID, BRANCH_ID);
    if (!access) return null;
    return <>
      <p>Hazır</p>
      <SetupWizard open onClose={() => undefined} start="BUSINESS" />
      <OpeningGuide state={onboarded} access={access} />
      <BusinessIntake branchId={BRANCH_ID} onApply={() => undefined} />
      <ServicePicker plan={plan} />
      <button onClick={() => plan.suggest(['qr'])}>Öneriyi uygula</button>
    </>;
  }

  it('sihirbaz, rehber ve öneri görünmez; hizmet seçimi ve öneri uygulanmaz', async () => {
    view();
    const api = fakeApi({ ...signedInRoutes(owner()), 'GET /onboarding': onboarded, ['GET ' + readinessPath(BRANCH_ID)]: readiness() });
    render(<MemoryRouter><QueryClientProvider client={new QueryClient()}><SessionProvider fetchImpl={api.fetchImpl}><Parts /></SessionProvider></QueryClientProvider></MemoryRouter>);
    await screen.findByText('Hazır');
    await userEvent.click(screen.getByRole('button', { name: NAMES.tables }));
    await userEvent.click(screen.getByRole('button', { name: 'Öneriyi uygula' }));
    for (const name of Object.values(NAMES)) expect(screen.getByRole('button', { name })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.queryByRole('button', { name: 'İşletmemi asistana anlat' })).toBeNull();
    expect(api.calls.filter(c => c.path.includes('/onboarding'))).toEqual([]);
    expect(writes(api)).toEqual([]);
  });
});
