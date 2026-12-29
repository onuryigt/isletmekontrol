import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { OnboardingSavedStep, OnboardingState } from '../../api/types';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, ownerAccess, reply, signedInRoutes, STAFF_ROLE, user } from '../../test/fakeApi';
import { renderApp } from '../../test/render';
import { stepAfter } from './SetupWizard';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const TITLES = { EMAIL: 'E-posta adresinizi doğrulayın', BUSINESS: 'İşletme bilgileri', TEAM: 'Ekibinizi davet edin' };

function state(done: string[] = [], skipped: string[] = [], over: Partial<OnboardingState> = {}): OnboardingState {
  const emailVerified = over.emailVerified ?? true;
  const keys = ['BUSINESS', 'TEAM'] as OnboardingSavedStep[];
  const st = (k: string) => (done.includes(k) ? 'DONE' : skipped.includes(k) ? 'SKIPPED' : 'TODO') as 'DONE' | 'SKIPPED' | 'TODO';
  const steps = [{ key: 'EMAIL' as const, title: TITLES.EMAIL, status: emailVerified ? ('DONE' as const) : ('TODO' as const) }, ...keys.map((k) => ({ key: k, title: TITLES[k], status: st(k) }))];
  const next = keys.find((k) => st(k) === 'TODO') ?? keys.find((k) => st(k) === 'SKIPPED') ?? null;
  return {
    steps,
    nextStep: next,
    doneCount: steps.filter((s) => s.status === 'DONE').length,
    total: 3,
    finished: keys.every((k) => st(k) !== 'TODO'),
    complete: steps.every((s) => s.status === 'DONE'),
    autoOpen: done.length + skipped.length === 0 && !over.dismissed,
    dismissed: false,
    email: user.email,
    emailVerified,
    business: { id: BUSINESS_ID, name: 'Yılmaz Kafe', sector: null, legalName: null, taxNumber: null, taxOffice: null, timezone: 'Europe/Istanbul', currency: 'TRY' },
    branch: { id: BRANCH_ID, name: 'Yılmaz Kafe' },
    team: { invitations: 0, members: 1 },
    ...over,
  };
}

const roles = [
  { id: 'r-owner', name: 'Hesap Sahibi', description: null, isOwner: true, templateKey: 'OWNER', permissions: [] },
  { id: STAFF_ROLE, name: 'Personel', description: null, isOwner: false, templateKey: 'STAFF', permissions: [] },
];

describe('kurulum yardımcıları', () => {
  it('sıradaki adım: sonraki yapılmamış, yoksa önceki yapılmamış; atlanan adıma dönülmez', () => {
    expect(stepAfter(state(['BUSINESS']), 'BUSINESS')).toBe('TEAM');
    expect(stepAfter(state([], ['BUSINESS']), 'BUSINESS')).toBe('TEAM');
    expect(stepAfter(state(['TEAM']), 'TEAM')).toBe('BUSINESS');
    expect(stepAfter(state(['BUSINESS', 'TEAM']), 'TEAM')).toBeNull();
    // Son adım atlanınca aynı adım sıradaki sayılmaz (eski hata): kurulum biter.
    expect(stepAfter(state(['BUSINESS'], ['TEAM']), 'TEAM')).toBeNull();
    expect(stepAfter(state([], ['BUSINESS', 'TEAM']), 'TEAM')).toBeNull();
  });
});

describe('kurulum sihirbazı', () => {
  it('ilk girişte açılır; şube ve satış sorulmaz, adımlar kaydedilir ve panele dönülür', async () => {
    let current = state();
    const { api } = renderApp('/panel', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /roles': roles,
        'GET /onboarding': () => current,
        'PUT /onboarding/business': () => (current = state(['BUSINESS'])),
        'POST /invitations': { id: 'i1', email: 'ali@ornek.com', expiresAt: '2026-12-18T00:00:00Z', token: 'tkn', emailed: false },
        'POST /onboarding/team/complete': () => (current = state(['BUSINESS', 'TEAM'], [], { team: { invitations: 1, members: 1 } })),
      },
    });
    const dialog = await screen.findByRole('dialog', { name: 'Kurulum' });
    expect(within(dialog).queryByText('Şube')).not.toBeInTheDocument();
    expect(within(dialog).queryByText('Satışlar')).not.toBeInTheDocument();
    expect(within(dialog).getByText(/Şube açmanız gerekmez/)).toBeInTheDocument();
    expect(within(dialog).getByLabelText(/İşletme adı/)).toHaveValue('Yılmaz Kafe');
    await userEvent.type(within(dialog).getByLabelText('Vergi dairesi'), 'Kadıköy');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Kaydet ve devam et' }));
    expect(api.find('PUT', '/onboarding/business')[0].body).toMatchObject({ name: 'Yılmaz Kafe', taxOffice: 'Kadıköy' });

    await within(dialog).findByLabelText('E-posta');
    expect(within(dialog).getByRole('button', { name: 'Devam et' })).toBeDisabled();
    await userEvent.type(within(dialog).getByLabelText('E-posta'), 'ali@ornek.com');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Davet et' }));
    expect(await within(dialog).findByText('ali@ornek.com')).toBeInTheDocument();
    expect(api.find('POST', '/invitations')[0].body).toEqual({ email: 'ali@ornek.com', roleId: STAFF_ROLE, units: [{ branchId: BRANCH_ID }] });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Devam et' }));

    expect(await within(dialog).findByText('Kurulum tamamlandı. İşletmeniz kullanıma hazır.')).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Panele geç' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Kurulum' })).not.toBeInTheDocument());
    expect(api.find('PUT', '/onboarding/branch')).toHaveLength(0);
    expect(api.find('PUT', '/onboarding/sales')).toHaveLength(0);
  });

  describe('yapay zekâ sorusu', () => {
    const ai = (over = {}) => ({ key: 'AI', label: 'Yapay zekâ asistanı', category: 'connections', description: '', enabled: false, switchedOn: false, available: true, basis: 'TRIAL', monthlyPerBranchKurus: 30_000, updatedAt: null, ...over });
    const open = async (module: object, extra = {}) => {
      const r = renderApp('/panel', { ...signedIn, routes: { ...signedInRoutes(ownerAccess()), 'GET /roles': roles, 'GET /onboarding': state(), 'GET /modules': [module], ...extra } });
      return { ...r, dialog: within(await screen.findByRole('dialog', { name: 'Kurulum' })) };
    };
    const question = 'Yapay zekâ kullanmak ister misiniz?';

    it('kendiliğinden açılmaz; istenirse açılır ve yazılan bilgi silinmez', async () => {
      let current = ai();
      const { api, dialog } = await open(ai(), { 'GET /modules': () => [current], 'PUT /modules/AI': () => [(current = ai({ enabled: true, switchedOn: true, updatedAt: '2026-12-28T10:00:00Z' }))] });
      await dialog.findByText(question);
      expect(dialog.getByText(/Deneme süresince ücretsizdir/)).toHaveTextContent('300');
      expect(api.find('PUT', '/modules/AI')).toHaveLength(0);
      await userEvent.type(dialog.getByLabelText('Vergi dairesi'), 'Kadıköy');
      await userEvent.click(dialog.getByRole('button', { name: 'Yapay zekâyı aç' }));
      expect(await dialog.findByText('Yapay zekâ açıldı.')).toBeVisible();
      expect(api.find('PUT', '/modules/AI')[0].body).toEqual({ enabled: true });
      expect(dialog.getByLabelText('Vergi dairesi')).toHaveValue('Kadıköy');
    });

    it('istenmezse kapalı kalır ve kurulum sürer', async () => {
      const { api, dialog } = await open(ai());
      await userEvent.click(await dialog.findByRole('button', { name: 'Şimdilik istemiyorum' }));
      expect(dialog.queryByText(question)).toBeNull();
      expect(dialog.getByText('Yapay zekâ kapalı kaldı. İsterseniz Modüller sayfasından açarsınız.')).toBeVisible();
      expect(api.find('PUT', '/modules/AI')).toHaveLength(0);
      expect(dialog.getByRole('button', { name: 'Kaydet ve devam et' })).toBeEnabled();
    });

    it('daha önce kapatılmışsa ya da hesapta yoksa sorulmaz', async () => {
      const first = await open(ai({ updatedAt: '2026-12-20T10:00:00Z' }));
      await waitFor(() => expect(first.api.find('GET', '/modules').length).toBeGreaterThan(0));
      expect(first.dialog.queryByText(question)).toBeNull();
      first.unmount();
      const second = await open(ai({ available: false, basis: null }));
      await waitFor(() => expect(second.api.find('GET', '/modules').length).toBeGreaterThan(0));
      expect(second.dialog.queryByText(question)).toBeNull();
    });
  });

  it('son adım atlanınca sihirbaz takılmaz: bitti ekranı ve panele geçiş', async () => {
    let current = state(['BUSINESS']);
    const { api } = renderApp('/panel', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /roles': roles,
        'GET /onboarding': () => current,
        'POST /onboarding/steps/TEAM/skip': () => (current = state(['BUSINESS'], ['TEAM'])),
      },
    });
    await userEvent.click(within(await screen.findByRole('region', { name: 'Kurulum' })).getByRole('button', { name: 'Kuruluma devam et' }));
    const dialog = await screen.findByRole('dialog', { name: 'Kurulum' });
    await within(dialog).findByLabelText('E-posta');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Bu adımı atla' }));
    expect(await within(dialog).findByText(/Temel kurulum bitti/)).toBeInTheDocument();
    expect(within(dialog).queryByLabelText('E-posta')).not.toBeInTheDocument();
    expect(api.find('POST', '/onboarding/steps/TEAM/skip')).toHaveLength(1);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Panele geç' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Kurulum' })).not.toBeInTheDocument());

    const card = await screen.findByRole('region', { name: 'Kurulum' });
    expect(within(card).getByText('2/3 adım')).toBeInTheDocument();
    expect(within(card).getByText('Atlandı')).toBeInTheDocument();
    expect(within(card).queryByText(/şube/i)).not.toBeInTheDocument();
  });

  it('bütün adımlar atlanınca da kurulum biter', async () => {
    let current = state();
    renderApp('/panel', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /roles': roles,
        'GET /onboarding': () => current,
        'POST /onboarding/steps/BUSINESS/skip': () => (current = state([], ['BUSINESS'])),
        'POST /onboarding/steps/TEAM/skip': () => (current = state([], ['BUSINESS', 'TEAM'])),
      },
    });
    const dialog = await screen.findByRole('dialog', { name: 'Kurulum' });
    await within(dialog).findByLabelText(/İşletme adı/);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Bu adımı atla' }));
    await within(dialog).findByLabelText('E-posta');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Bu adımı atla' }));
    expect(await within(dialog).findByText(/Temel kurulum bitti/)).toBeInTheDocument();
  });

  it('kart gizlenebilir; kurulum tamamsa kart görünmez', async () => {
    let current = state(['BUSINESS'], ['TEAM']);
    const { api } = renderApp('/panel', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /onboarding': () => current,
        'POST /onboarding/dismiss': () => (current = { ...current, dismissed: true }),
      },
    });
    const card = await screen.findByRole('region', { name: 'Kurulum' });
    expect(screen.queryByRole('dialog', { name: 'Kurulum' })).not.toBeInTheDocument();
    expect(screen.queryByText('Başlarken')).not.toBeInTheDocument();
    await userEvent.click(within(card).getByRole('button', { name: 'Kartı gizle' }));
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Kurulum' })).not.toBeInTheDocument());
    expect(api.find('POST', '/onboarding/dismiss')).toHaveLength(1);
  });

  it('hesap sahibi olmayan yöneticiye kurulum sorulmaz', async () => {
    const access = ownerAccess();
    access.role.isOwner = false;
    const { api } = renderApp('/panel', { ...signedIn, routes: { ...signedInRoutes(access), 'GET /onboarding': state() } });
    await screen.findByText('Başlarken');
    expect(api.find('GET', '/onboarding')).toHaveLength(0);
  });
});

describe('e-posta doğrulama', () => {
  const unverified = { ...user, emailVerified: false, emailVerifiedAt: null };

  it('panelde uyarı görünür; kod girilince doğrulanır', async () => {
    let verified = false;
    const { api } = renderApp('/panel/isletmeler', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /me': () => ({ user: verified ? { ...user, emailVerified: true } : unverified, accounts: [{ ...ownerAccess().account, role: ownerAccess().role }] }),
        'GET /auth/email/verification': { email: user.email, verified: false, verifiedAt: null, pending: { expiresAt: '2026-12-11T13:00:00Z', attemptsLeft: 5 }, retryAfterSec: 0, emailed: true },
        'POST /auth/email/verify': (req: any) =>
          req.body.code.replace(/\s/g, '') === '123456' ? ((verified = true), { verified: true }) : reply(400, { message: 'Kod hatalı. 4 deneme hakkınız kaldı.', code: 'VERIFICATION_CODE_INVALID' }),
        'POST /auth/email/verification': { sent: true, retryAfterSec: 60, expiresAt: '2026-12-11T13:00:00Z', emailed: true },
      },
    });
    const banner = await screen.findByText(/E-posta adresinizi doğrulayın. Doğrulamadan ekip davet edemez/);
    await userEvent.click(within(banner.closest('[role="alert"]') as HTMLElement).getByRole('button', { name: 'Kodu gir' }));
    const dialog = await screen.findByRole('dialog', { name: 'E-posta adresinizi doğrulayın' });
    expect(await within(dialog).findByText(user.email)).toBeInTheDocument();

    await userEvent.click(within(dialog).getByRole('button', { name: 'Yeni kod gönder' }));
    expect(await within(dialog).findByRole('button', { name: /Yeni kod gönder \(\d+ sn\)/ })).toBeDisabled();

    await userEvent.type(within(dialog).getByLabelText('Doğrulama kodu'), '111111');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Doğrula' }));
    expect(await within(dialog).findByText('Kod hatalı. 4 deneme hakkınız kaldı.')).toBeInTheDocument();
    await userEvent.clear(within(dialog).getByLabelText('Doğrulama kodu'));
    await userEvent.type(within(dialog).getByLabelText('Doğrulama kodu'), '123 456');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Doğrula' }));
    await waitFor(() => expect(screen.queryByText(/Doğrulamadan ekip davet edemez/)).not.toBeInTheDocument());
    expect(api.find('POST', '/auth/email/verify').at(-1)!.body).toEqual({ code: '123 456' });
  });

  const verification = (over = {}) => ({ email: user.email, verified: false, verifiedAt: null, pending: null, retryAfterSec: 0, emailed: true, ...over });
  const openDialog = async (status: object) => {
    const view = renderApp('/panel/isletmeler', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /me': { user: unverified, accounts: [{ ...ownerAccess().account, role: ownerAccess().role }] },
        'GET /auth/email/verification': status,
        'POST /auth/email/verification': { sent: true, retryAfterSec: 60, expiresAt: '2026-12-11T13:00:00Z', emailed: true },
        'POST /auth/email/verify': { verified: false },
        'POST /me/email-change': { pendingEmailChange: { newEmail: 'dogru@ornek.com' } },
      },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Kodu gir' }));
    return { ...view, dialog: await screen.findByRole('dialog', { name: 'E-posta adresinizi doğrulayın' }) };
  };

  it('pencere açılınca geçerli kod yoksa kod kendiliğinden bir kez gider', async () => {
    const { api, dialog } = await openDialog(verification());
    expect(await within(dialog).findByRole('button', { name: /Yeni kod gönder \(\d+ sn\)/ })).toBeDisabled();
    expect(api.find('POST', '/auth/email/verification')).toHaveLength(1);
  });

  it('geçerli kod varken ya da bekleme sürerken kendiliğinden gitmez', async () => {
    const first = await openDialog(verification({ pending: { expiresAt: '2026-12-11T13:00:00Z', attemptsLeft: 5 } }));
    await within(first.dialog).findByText(user.email);
    expect(first.api.find('POST', '/auth/email/verification')).toHaveLength(0);
    first.unmount();
    const second = await openDialog(verification({ retryAfterSec: 40 }));
    await within(second.dialog).findByText(user.email);
    expect(second.api.find('POST', '/auth/email/verification')).toHaveLength(0);
  });

  it('yanlış yazılan adres aynı pencereden düzeltilir; kod formu gönderilmez', async () => {
    const { api, dialog } = await openDialog(verification({ pending: { expiresAt: '2026-12-11T13:00:00Z', attemptsLeft: 5 } }));
    await userEvent.type(within(dialog).getByLabelText('Doğrulama kodu'), '123456');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Adres yanlış mı? Değiştir' }));
    const change = await screen.findByRole('dialog', { name: 'E-postayı değiştir' }, { timeout: 20_000 });
    await userEvent.type(within(change).getByLabelText('Yeni e-posta'), 'dogru@ornek.com');
    await userEvent.type(within(change).getByLabelText('Mevcut parola'), 'parolam123');
    await userEvent.click(within(change).getByRole('button', { name: 'Onay bağlantısı gönder' }));
    expect(await screen.findByText(/dogru@ornek.com adresine onay bağlantısı gönderdik/)).toBeInTheDocument();
    expect(api.find('POST', '/me/email-change')[0]!.body).toEqual({ newEmail: 'dogru@ornek.com', currentPassword: 'parolam123' });
    expect(api.find('POST', '/auth/email/verify')).toHaveLength(0);
  }, 40_000);

  it('e-postadaki bağlantı girişsiz doğrular', async () => {
    const { api } = renderApp('/eposta-dogrula#abc.def', { routes: { 'POST /auth/email/verify-link': { verified: true, email: 'ayse@ornek.com' } } });
    expect(await screen.findByText('ayse@ornek.com adresi doğrulandı.')).toBeInTheDocument();
    expect(api.find('POST', '/auth/email/verify-link')[0].body).toEqual({ token: 'abc.def' });
    expect(screen.getByRole('link', { name: 'Giriş yap' })).toHaveAttribute('href', '/giris');
  });

  it('geçersiz bağlantıda nedeni söylenir', async () => {
    renderApp('/eposta-dogrula#bozuk', {
      routes: { 'POST /auth/email/verify-link': reply(404, { message: 'Bağlantı geçersiz veya süresi dolmuş. Uygulamaya girip yeni kod isteyin.' }) },
    });
    expect(await screen.findByText(/Bağlantı geçersiz veya süresi dolmuş/)).toBeInTheDocument();
  });
});
