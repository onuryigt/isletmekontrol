import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { OnboardingSavedStep, OnboardingState } from '../../api/types';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, ownerAccess, reply, signedInRoutes, STAFF_ROLE, user } from '../../test/fakeApi';
import { renderApp } from '../../test/render';
import { hoursText, stepAfter } from './SetupWizard';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const TITLES = { EMAIL: 'E-posta adresinizi doğrulayın', BUSINESS: 'İşletme bilgileri', BRANCH: 'İlk şube, konum ve çalışma saatleri', TEAM: 'Ekibinizi davet edin', SALES: 'Satışlarınızı nasıl alacağımızı seçin' };

function state(done: string[] = [], skipped: string[] = [], over: Partial<OnboardingState> = {}): OnboardingState {
  const emailVerified = over.emailVerified ?? true;
  const keys = ['BUSINESS', 'BRANCH', 'TEAM', 'SALES'] as OnboardingSavedStep[];
  const st = (k: string) => (done.includes(k) ? 'DONE' : skipped.includes(k) ? 'SKIPPED' : 'TODO') as 'DONE' | 'SKIPPED' | 'TODO';
  const steps = [{ key: 'EMAIL' as const, title: TITLES.EMAIL, status: emailVerified ? ('DONE' as const) : ('TODO' as const) }, ...keys.map((k) => ({ key: k, title: TITLES[k], status: st(k) }))];
  const next = keys.find((k) => st(k) === 'TODO') ?? keys.find((k) => st(k) === 'SKIPPED') ?? null;
  return {
    steps,
    nextStep: next,
    doneCount: steps.filter((s) => s.status === 'DONE').length,
    total: 5,
    finished: keys.every((k) => st(k) !== 'TODO'),
    complete: steps.every((s) => s.status === 'DONE'),
    autoOpen: done.length + skipped.length === 0 && !over.dismissed,
    dismissed: false,
    email: user.email,
    emailVerified,
    salesMethod: null,
    business: { id: BUSINESS_ID, name: 'Yılmaz Kafe', sector: null, legalName: null, taxNumber: null, taxOffice: null, timezone: 'Europe/Istanbul', currency: 'TRY' },
    branch: { id: BRANCH_ID, name: 'Merkez', address: null, latitude: null, longitude: null, geofenceRadiusM: null, openHour: null, closeHour: null },
    team: { invitations: 0, members: 1 },
    sales: { sources: [] },
    ...over,
  };
}

const roles = [
  { id: 'r-owner', name: 'Hesap Sahibi', description: null, isOwner: true, templateKey: 'OWNER', permissions: [] },
  { id: STAFF_ROLE, name: 'Personel', description: null, isOwner: false, templateKey: 'STAFF', permissions: [] },
];

describe('kurulum yardımcıları', () => {
  it('çalışma saatleri ve sıradaki adım', () => {
    expect(hoursText(9, 22)).toBe('09:00–22:00');
    expect(hoursText(18, 2)).toBe('18:00–02:00 (gece yarısından sonra kapanır)');
    expect(hoursText(0, 24)).toBe('00:00–24:00');
    expect(hoursText(9, 9)).toMatch(/aynı olamaz/);
    expect(stepAfter(state(['BUSINESS']), 'BUSINESS')).toBe('BRANCH');
    expect(stepAfter(state(['BUSINESS', 'BRANCH', 'TEAM'], []), 'TEAM')).toBe('SALES');
    expect(stepAfter(state(['BRANCH', 'TEAM', 'SALES'], ['BUSINESS']), 'SALES')).toBe('BUSINESS');
    expect(stepAfter(state(['BUSINESS', 'BRANCH', 'TEAM', 'SALES']), 'SALES')).toBeNull();
  });
});

describe('kurulum sihirbazı', () => {
  it('ilk girişte açılır; adımlar kaydedilir, atlanır ve sonunda panele dönülür', async () => {
    let current = state();
    const { api } = renderApp('/panel', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /roles': roles,
        'GET /onboarding': () => current,
        'PUT /onboarding/business': () => (current = state(['BUSINESS'])),
        'POST /onboarding/steps/BRANCH/skip': () => (current = state(['BUSINESS'], ['BRANCH'])),
        'POST /invitations': { id: 'i1', email: 'ali@ornek.com', expiresAt: '2026-12-18T00:00:00Z', token: 'tkn', emailed: false },
        'POST /onboarding/team/complete': () => (current = state(['BUSINESS', 'TEAM'], ['BRANCH'], { team: { invitations: 1, members: 1 } })),
        'PUT /onboarding/sales': () => (current = state(['BUSINESS', 'TEAM', 'SALES'], ['BRANCH'], { salesMethod: 'FILE' })),
      },
    });
    const dialog = await screen.findByRole('dialog', { name: 'Kurulum' });
    expect(within(dialog).getByLabelText(/İşletme adı/)).toHaveValue('Yılmaz Kafe');
    await userEvent.type(within(dialog).getByLabelText('Vergi dairesi'), 'Kadıköy');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Kaydet ve devam et' }));
    expect(api.find('PUT', '/onboarding/business')[0].body).toMatchObject({ name: 'Yılmaz Kafe', taxOffice: 'Kadıköy' });

    expect(await within(dialog).findByLabelText(/Şube adı/)).toHaveValue('Merkez');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Bu adımı atla' }));

    await within(dialog).findByLabelText('E-posta');
    expect(within(dialog).getByRole('button', { name: 'Devam et' })).toBeDisabled();
    await userEvent.type(within(dialog).getByLabelText('E-posta'), 'ali@ornek.com');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Davet et' }));
    expect(await within(dialog).findByText('ali@ornek.com')).toBeInTheDocument();
    expect(api.find('POST', '/invitations')[0].body).toEqual({ email: 'ali@ornek.com', roleId: STAFF_ROLE, units: [{ branchId: BRANCH_ID }] });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Devam et' }));

    await userEvent.click(await within(dialog).findByLabelText(/Excel ya da CSV/));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Kaydet ve devam et' }));
    expect(api.find('PUT', '/onboarding/sales')[0].body).toEqual({ method: 'FILE' });

    // Atlanan şube adımına geri döner.
    expect(await within(dialog).findByLabelText(/Şube adı/)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Sonra devam ederim' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Kurulum' })).not.toBeInTheDocument());

    const card = await screen.findByRole('region', { name: 'Kurulum' });
    expect(within(card).getByText('4/5 adım')).toBeInTheDocument();
    expect(within(card).getByText('Atlandı')).toBeInTheDocument();
  });

  it('şube adımı konum ve saatleri gönderir; aynı saat reddedilir', async () => {
    let current = state(['BUSINESS']);
    const { api } = renderApp('/panel', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /onboarding': () => current,
        'PUT /onboarding/branch': () => (current = state(['BUSINESS', 'BRANCH'])),
      },
    });
    const card = await screen.findByRole('region', { name: 'Kurulum' });
    await userEvent.click(within(card).getByRole('button', { name: 'Kuruluma devam et' }));
    const dialog = await screen.findByRole('dialog', { name: 'Kurulum' });
    await within(dialog).findByLabelText(/Şube adı/);
    await userEvent.type(within(dialog).getByLabelText('Enlem'), '40,98');
    expect(within(dialog).getByText('Enlem ve boylamı birlikte girin.')).toBeInTheDocument();
    await userEvent.type(within(dialog).getByLabelText('Boylam'), '29.02');
    await userEvent.click(within(dialog).getByLabelText('Kapanış'));
    await userEvent.click(await screen.findByRole('option', { name: '02:00' }));
    expect(within(dialog).getByText('09:00–02:00 (gece yarısından sonra kapanır)')).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Kaydet ve devam et' }));
    await waitFor(() => expect(api.find('PUT', '/onboarding/branch')).toHaveLength(1));
    expect(api.find('PUT', '/onboarding/branch')[0].body).toEqual({ name: 'Merkez', latitude: 40.98, longitude: 29.02, geofenceRadiusM: 100, openHour: 9, closeHour: 2 });
  });

  it('kasa bağlantısı seçilince anahtar bir kez gösterilir', async () => {
    let current = state(['BUSINESS', 'BRANCH', 'TEAM']);
    renderApp('/panel', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /onboarding': () => current,
        'PUT /onboarding/sales': () => {
          current = state(['BUSINESS', 'BRANCH', 'TEAM', 'SALES'], [], { salesMethod: 'API' });
          return { ...current, apiKey: { name: 'Merkez kasası', prefix: 'ikp_abcdef', key: 'ikp_abcdef123456' } };
        },
      },
    });
    await userEvent.click(within(await screen.findByRole('region', { name: 'Kurulum' })).getByRole('button', { name: 'Kuruluma devam et' }));
    const dialog = await screen.findByRole('dialog', { name: 'Kurulum' });
    await userEvent.click(await within(dialog).findByRole('button', { name: 'Kaydet ve devam et' }));
    expect(await within(dialog).findByDisplayValue('ikp_abcdef123456')).toBeInTheDocument();
    expect(within(dialog).getByText(/yalnızca şimdi gösterilir/)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Devam et' }));
    expect(await within(dialog).findByText('Kurulum tamamlandı. İşletmeniz kullanıma hazır.')).toBeInTheDocument();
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
