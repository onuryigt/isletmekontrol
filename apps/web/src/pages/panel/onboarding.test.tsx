import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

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
  afterEach(() => { Reflect.deleteProperty(navigator, 'clipboard'); });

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
    // E-postayla gitmeyen bağlantı kopyalanınca devam ederken soru sorulmaz.
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Bağlantı' }));
    expect(await within(dialog).findByRole('button', { name: 'Kopyalandı' })).toBeInTheDocument();
    expect(writeText).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('tkn'));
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

  it('şirket türü ve iletişim bilgileri kurulumda girilir; eski sunucuda sorulmaz, gönderilmez', async () => {
    const first = state();
    const withContact = { ...first, business: { ...first.business!, companyType: null, address: null, city: null, district: null, phone: null, contactEmail: null } };
    const routes = { ...signedInRoutes(ownerAccess()), 'GET /roles': roles, 'PUT /onboarding/business': state(['BUSINESS']) };
    const { api, unmount } = renderApp('/panel', { ...signedIn, routes: { ...routes, 'GET /onboarding': withContact } });
    const dialog = await screen.findByRole('dialog', { name: 'Kurulum' });
    await userEvent.click(await within(dialog).findByRole('combobox', { name: 'Şirket türü' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Limited şirket' }));
    await userEvent.type(within(dialog).getByLabelText('Telefon'), '0216 555');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Kaydet ve devam et' }));
    expect(await within(dialog).findByText('Telefonu alan koduyla yazın (en az 10 rakam).')).toBeInTheDocument();
    expect(api.find('PUT', '/onboarding/business')).toHaveLength(0);
    await userEvent.type(within(dialog).getByLabelText('Telefon'), ' 00 11');
    await userEvent.type(within(dialog).getByLabelText('İl'), 'İstanbul');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Kaydet ve devam et' }));
    await waitFor(() => expect(api.find('PUT', '/onboarding/business')).toHaveLength(1));
    expect(api.find('PUT', '/onboarding/business')[0].body).toMatchObject({ companyType: 'LIMITED', phone: '0216 555 00 11', city: 'İstanbul', contactEmail: '' });
    unmount();

    const old = renderApp('/panel', { ...signedIn, routes: { ...routes, 'GET /onboarding': first } });
    const oldDialog = await screen.findByRole('dialog', { name: 'Kurulum' });
    await within(oldDialog).findByLabelText('Vergi dairesi');
    expect(within(oldDialog).queryByLabelText('Telefon')).not.toBeInTheDocument();
    await userEvent.click(within(oldDialog).getByRole('button', { name: 'Kaydet ve devam et' }));
    await waitFor(() => expect(old.api.find('PUT', '/onboarding/business')).toHaveLength(1));
    expect(old.api.find('PUT', '/onboarding/business')[0].body).not.toHaveProperty('phone');
  });

  it('hesap sahibi olmayan yöneticiye kurulum sorulmaz', async () => {
    const access = ownerAccess();
    access.role.isOwner = false;
    const { api } = renderApp('/panel', { ...signedIn, routes: { ...signedInRoutes(access), 'GET /onboarding': state() } });
    await screen.findByText('Başlarken');
    expect(api.find('GET', '/onboarding')).toHaveLength(0);
  });
});

describe('kurulumda kaydedilmemiş bilgi ve süren davet', () => {
  const ASK = 'Kaydedilmemiş değişiklikler';
  const LEAVE = 'Değişiklikleri at';
  const invitation = (email: string, id = email) => ({ id, email, expiresAt: '2026-12-28T00:00:00Z', token: 'tkn', emailed: true });

  function gate() {
    let release!: () => void;
    const done = new Promise<void>((resolve) => { release = resolve; });
    return { done, release };
  }

  function open(first: OnboardingState, routes: Record<string, unknown> = {}) {
    return renderApp('/panel', {
      ...signedIn,
      routes: { ...signedInRoutes(ownerAccess()), 'GET /roles': roles, 'GET /onboarding': first, ...routes },
    });
  }

  async function business(routes: Record<string, unknown> = {}) {
    const { api } = open(state(), routes);
    const dialog = await screen.findByRole('dialog', { name: 'Kurulum' });
    return { api, dialog, office: await within(dialog).findByLabelText('Vergi dairesi') };
  }

  async function team(routes: Record<string, unknown> = {}) {
    const { api } = open(state(['BUSINESS']), routes);
    await userEvent.click(await screen.findByRole('button', { name: 'Kuruluma devam et' }));
    const dialog = await screen.findByRole('dialog', { name: 'Kurulum' });
    return { api, dialog, list: await within(dialog).findByLabelText('Çalışan listesi') };
  }

  async function approve(dialog: HTMLElement, text: string) {
    fireEvent.change(within(dialog).getByLabelText('Çalışan listesi'), { target: { value: text } });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Önizle' }));
    const confirm = within(dialog).getByRole('checkbox', { name: /şubesi için adresleri/ });
    await waitFor(() => expect(confirm).toBeEnabled());
    await userEvent.click(confirm);
  }

  /** Tarayıcı sekmesi kapatılırken uyarı istenir mi? */
  const leavingWarns = () => !window.dispatchEvent(new Event('beforeunload', { cancelable: true }));

  it('kaydedilmemiş işletme bilgisi varken kapatma ve adım atlama önce sorar, vazgeçince yazılan kalır', async () => {
    const { api, dialog, office } = await business({ 'POST /onboarding/steps/BUSINESS/skip': state([], ['BUSINESS']) });
    await userEvent.type(office, 'Kadıköy');
    expect(leavingWarns()).toBe(true);
    for (const leave of [
      () => userEvent.keyboard('{Escape}'),
      () => userEvent.click(within(dialog).getByRole('button', { name: 'Sonra devam ederim' })),
      () => userEvent.click(within(dialog).getByRole('button', { name: 'Bu adımı atla' })),
    ]) {
      await leave();
      const ask = await screen.findByRole('dialog', { name: 'Kaydedilmemiş değişiklikler' });
      await userEvent.click(within(ask).getByRole('button', { name: 'Vazgeç' }));
      await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Kaydedilmemiş değişiklikler' })).not.toBeInTheDocument());
      expect(within(dialog).getByLabelText('Vergi dairesi')).toHaveValue('Kadıköy');
    }
    expect(api.calls.some((c) => c.method !== 'GET')).toBe(false);

    await userEvent.click(within(dialog).getByRole('button', { name: 'Bu adımı atla' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Değişiklikleri at' }));
    expect(await within(dialog).findByLabelText('Çalışan listesi')).toBeInTheDocument();
    expect(api.find('POST', '/onboarding/steps/BUSINESS/skip')).toHaveLength(1);
    expect(api.find('PUT', '/onboarding/business')).toHaveLength(0);
  });

  it('bilgi eski hâline dönünce ya da kaydedilince kapatırken yeniden sormaz', async () => {
    const { dialog, office } = await business({ 'PUT /onboarding/business': state(['BUSINESS']) });
    await userEvent.type(office, 'K');
    expect(leavingWarns()).toBe(true);
    await userEvent.clear(office);
    expect(leavingWarns()).toBe(false);
    await userEvent.type(office, 'Kadıköy');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Kaydet ve devam et' }));
    await within(dialog).findByLabelText('Çalışan listesi');
    expect(leavingWarns()).toBe(false);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Sonra devam ederim' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('işletme kaydı sürerken pencere kapanmaz ve adım atlanmaz, hata sonrası bilgiler korunur', async () => {
    const wait = gate();
    const { api, dialog, office } = await business({
      'PUT /onboarding/business': async () => { await wait.done; return reply(503, { message: 'Kayıt şu anda yapılamıyor.' }); },
    });
    await userEvent.type(office, 'Kadıköy');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Kaydet ve devam et' }));
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Sonra devam ederim' })).toBeDisabled());
    expect(within(dialog).getByRole('button', { name: 'Bu adımı atla' })).toBeDisabled();
    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(dialog).toBeVisible();
    fireEvent.submit(office.closest('form')!);
    expect(screen.queryByRole('dialog', { name: 'Kaydedilmemiş değişiklikler' })).not.toBeInTheDocument();
    wait.release();
    expect(await within(dialog).findByText('Kayıt şu anda yapılamıyor.')).toBeInTheDocument();
    expect(api.find('PUT', '/onboarding/business')).toHaveLength(1);
    expect(office).toHaveValue('Kadıköy');
    expect(within(dialog).getByRole('button', { name: 'Sonra devam ederim' })).toBeEnabled();
  });

  it('tekli davet sürerken toplu daveti, adım geçişini ve kapatmayı bekletir', async () => {
    const wait = gate();
    const invited: { email: string }[] = [];
    const { api, dialog } = await team({
      'GET /invitations': () => invited,
      'POST /invitations': async ({ body }: { body: { email: string } }) => {
        await wait.done;
        invited.push({ email: body.email });
        return invitation(body.email);
      },
    });
    await approve(dialog, 'Ali ali@ornek.com');
    const bulk = within(dialog).getByRole('button', { name: '1 daveti gönder' });
    expect(bulk).toBeEnabled();
    const email = within(dialog).getAllByLabelText('E-posta').at(-1)!;
    await userEvent.type(email, 'ali@ornek.com');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Davet et' }));

    await waitFor(() => expect(bulk).toBeDisabled());
    for (const name of ['Davet et', 'Kaldır', 'Sonra devam ederim', 'Bu adımı atla', 'Devam et'])
      expect(within(dialog).getByRole('button', { name })).toBeDisabled();
    expect(email).toBeDisabled();
    expect(leavingWarns()).toBe(true);
    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(dialog).toBeVisible();
    fireEvent.submit(email.closest('form')!);

    wait.release();
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Devam et' })).toBeEnabled());
    // Az önce tek tek davet edilen adres, daha önce onaylanmış listeden ikinci kez gönderilemez.
    expect(within(dialog).getByText('Bu adres zaten üye veya davetli.')).toBeInTheDocument();
    expect(bulk).toBeDisabled();
    expect(api.find('POST', '/invitations')).toHaveLength(1);
  });

  it('tekli davet başarısız olursa kilit açılır ve adres düzeltilebilir', async () => {
    const { dialog } = await team({ 'POST /invitations': reply(400, { message: 'Adres kabul edilmedi.' }) });
    const email = within(dialog).getByLabelText('E-posta');
    await userEvent.type(email, 'ali@ornek.com');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Davet et' }));
    expect(await within(dialog).findByText('Adres kabul edilmedi.')).toBeInTheDocument();
    await waitFor(() => expect(email).toBeEnabled());
    expect(email).toHaveValue('ali@ornek.com');
    expect(leavingWarns()).toBe(true);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Sonra devam ederim' }));
    await userEvent.click(await screen.findByRole('button', { name: LEAVE }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('tekli davette bekleyen davet çıkınca ikinci kez göndermez, iptal edilince liste taslağı ve adres kalır', async () => {
    const pending = { ...invitation('ali@ornek.com', 'i-ali'), roleId: STAFF_ROLE, units: [{ branchId: BRANCH_ID }], createdAt: '2026-12-21T08:00:00Z', expired: false };
    let list: unknown[] = [];
    const { api, dialog } = await team({
      'GET /invitations': () => list,
      'POST /invitations': () => {
        // Aynı adresi bu sırada başka bir oturum davet etti.
        list = [pending, { ...pending, id: 'i-veli', email: 'veli@ornek.com' }];
        return reply(409, { statusCode: 409, code: 'INVITATION_PENDING', message: 'Bu e-posta adresi için yanıt bekleyen bir davet var.' });
      },
      'DELETE /invitations/i-ali': () => { list = []; return { revoked: true }; },
    });
    await approve(dialog, 'Ece ece@ornek.com, Can can@ornek.com');
    const emails = () => within(dialog).getAllByLabelText('E-posta').map((el) => (el as HTMLInputElement).value);
    const email = within(dialog).getAllByLabelText('E-posta').at(-1)!;
    await userEvent.type(email, 'ali@ornek.com');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Davet et' }));
    expect(await within(dialog).findByText(/yanıt bekleyen bir davet var/)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Davet et' })).toBeDisabled();
    fireEvent.submit(email.closest('form')!);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Bekleyen daveti yönet' }));
    await userEvent.click(await within(dialog).findByRole('button', { name: 'İptal et' }));
    await waitFor(() => expect(within(dialog).queryByText(/yanıt bekleyen bir davet var/)).not.toBeInTheDocument());
    expect(emails()).toEqual(['ece@ornek.com', 'can@ornek.com', 'ali@ornek.com']);
    expect(within(dialog).getByRole('button', { name: 'Davet et' })).toBeEnabled();
    expect(dialog).not.toHaveTextContent('veli@ornek.com');
    expect(api.calls.filter((c) => c.method !== 'GET').map((c) => `${c.method} ${c.path}`)).toEqual(['POST /invitations', 'DELETE /invitations/i-ali']);
  });

  it('toplu davette bağlantı kopunca durur; denenmeyenler başarısız değil, bekliyor sayılır', async () => {
    const { api, dialog } = await team({ 'POST /invitations': () => { throw new TypeError('Failed to fetch'); } });
    await approve(dialog, 'Ali ali@ornek.com ve Ece ece@ornek.com');
    await userEvent.click(within(dialog).getByRole('button', { name: '2 daveti gönder' }));
    expect(await within(dialog).findByText(/Tamamlandı · 0 \/ 2.*Başarısız · 1.*Bekliyor · 1/)).toBeInTheDocument();
    expect(api.find('POST', '/invitations')).toHaveLength(1);
  });

  it('toplu davet bitene kadar pencereyi ve tekli daveti kilitler, sonunda kaçının gittiğini söyler', async () => {
    const waits = [gate(), gate()];
    let sent = 0;
    const { api, dialog } = await team({
      'POST /invitations': async ({ body }: { body: { email: string } }) => {
        const turn = sent++;
        await waits[turn].done;
        return turn ? reply(400, { message: 'Adres kabul edilmedi.' }) : invitation(body.email);
      },
    });
    const single = within(dialog).getByLabelText('E-posta');
    await userEvent.type(single, 'veli@ornek.com');
    await approve(dialog, 'Ali ali@ornek.com ve Ece ece@ornek.com');
    await userEvent.click(within(dialog).getByRole('button', { name: '2 daveti gönder' }));

    const locked = () => {
      for (const name of ['Davet et', 'Sonra devam ederim', 'Bu adımı atla', 'Devam et'])
        expect(within(dialog).getByRole('button', { name })).toBeDisabled();
      expect(single).toBeDisabled();
      expect(leavingWarns()).toBe(true);
      fireEvent.submit(single.closest('form')!);
      fireEvent.keyDown(dialog, { key: 'Escape' });
      expect(dialog).toBeVisible();
    };
    await waitFor(() => expect(single).toBeDisabled());
    locked();
    waits[0].release();
    await waitFor(() => expect(api.find('POST', '/invitations')).toHaveLength(2));
    locked();
    waits[1].release();

    expect(await within(dialog).findByText(/Tamamlandı · 1 \/ 2.*Başarısız · 1/)).toBeInTheDocument();
    expect(api.find('POST', '/invitations').map((c) => c.body.email)).toEqual(['ali@ornek.com', 'ece@ornek.com']);
    expect(single).toBeEnabled();
    expect(single).toHaveValue('veli@ornek.com');
    expect(within(dialog).getByRole('button', { name: 'Davet et' })).toBeEnabled();
    // Gönderilemeyen kişi ve yazılı adres durduğu için çıkışta sorulur.
    expect(leavingWarns()).toBe(true);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Sonra devam ederim' }));
    await userEvent.click(await screen.findByRole('button', { name: LEAVE }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('gönderilmemiş liste varken bütün çıkışlar önce sorar, vazgeçince liste kalır', async () => {
    const { api, dialog, list } = await team({ 'GET /onboarding': state(['BUSINESS'], [], { team: { invitations: 1, members: 1 } }) });
    const text = 'Ali ali@ornek.com ve Ece ece@ornek.com';
    fireEvent.change(list, { target: { value: text } });
    expect(leavingWarns()).toBe(true);
    for (const name of ['Sonra devam ederim', 'Bu adımı atla', 'Devam et']) {
      await userEvent.click(within(dialog).getByRole('button', { name }));
      const ask = await screen.findByRole('dialog', { name: ASK });
      expect(ask).not.toHaveTextContent('İşletme ayarlarında');
      await userEvent.click(within(ask).getByRole('button', { name: 'Vazgeç' }));
      await waitFor(() => expect(screen.queryByRole('dialog', { name: ASK })).not.toBeInTheDocument());
      expect(list).toHaveValue(text);
    }
    expect(api.calls.some((c) => c.method !== 'GET')).toBe(false);
    fireEvent.change(list, { target: { value: '' } });
    expect(leavingWarns()).toBe(false);
  });

  it('elden iletilecek bağlantı kopyalanmadan devam edilirse sorar, onaylanınca geçer', async () => {
    const { api, dialog } = await team({
      'POST /invitations': { ...invitation('ali@ornek.com'), emailed: false },
      'POST /onboarding/team/complete': state(['BUSINESS', 'TEAM'], [], { team: { invitations: 1, members: 1 } }),
    });
    await userEvent.type(within(dialog).getByLabelText('E-posta'), 'ali@ornek.com');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Davet et' }));
    await within(dialog).findByText('ali@ornek.com');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Devam et' }));
    const ask = await screen.findByRole('dialog', { name: ASK });
    expect(api.find('POST', '/onboarding/team/complete')).toHaveLength(0);
    await userEvent.click(within(ask).getByRole('button', { name: LEAVE }));
    expect(await within(dialog).findByText('Kurulum tamamlandı. İşletmeniz kullanıma hazır.')).toBeInTheDocument();
    expect(api.find('POST', '/onboarding/team/complete')).toHaveLength(1);
  });

  it('e-postayla giden davetten sonra soru sormadan devam eder', async () => {
    const { dialog } = await team({
      'POST /invitations': invitation('ali@ornek.com'),
      'POST /onboarding/team/complete': state(['BUSINESS', 'TEAM'], [], { team: { invitations: 1, members: 1 } }),
    });
    await userEvent.type(within(dialog).getByLabelText('E-posta'), 'ali@ornek.com');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Davet et' }));
    await within(dialog).findByText('ali@ornek.com');
    expect(leavingWarns()).toBe(false);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Devam et' }));
    expect(await within(dialog).findByText('Kurulum tamamlandı. İşletmeniz kullanıma hazır.')).toBeInTheDocument();
  });

  it('adım atlanırken yeni davet başlatılamaz', async () => {
    const wait = gate();
    const { api, dialog, list } = await team({
      'POST /onboarding/steps/TEAM/skip': async () => { await wait.done; return state(['BUSINESS'], ['TEAM']); },
    });
    const email = within(dialog).getByLabelText('E-posta');
    await userEvent.type(email, 'ali@ornek.com');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Bu adımı atla' }));
    await userEvent.click(await screen.findByRole('button', { name: LEAVE }));
    await waitFor(() => expect(email).toBeDisabled());
    expect(list).toBeDisabled();
    fireEvent.submit(email.closest('form')!);
    wait.release();
    expect(await within(dialog).findByText(/Temel kurulum bitti/)).toBeInTheDocument();
    expect(api.find('POST', '/invitations')).toHaveLength(0);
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
