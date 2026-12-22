/**
 * Yanıt bekleyen davet: aynı adrese ikinci davet 409 `INVITATION_PENDING`
 * alınca ekran yeni davet açmaz, yetkili kişiye eldeki daveti yönettirir.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactElement } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';

import type { MyAccess, Role } from '../../api/types';
import { setLanguage, t } from '../../i18n';
import { PANEL_LANGUAGES } from '../../i18n/languages';
import { SessionProvider, VIEW_KEY } from '../../lib/session';
import { ACCOUNT_ID, BRANCH_ID, fakeApi, ownerAccess, reply, signedInRoutes, staffAccess, STAFF_ROLE, type FakeRequest } from '../../test/fakeApi';
import { InviteDialog, PendingInviteAction } from './PeopleDialogs';
import { TeamIntake } from './TeamIntake';

const MANAGE = 'Bekleyen daveti yönet';
const PENDING = 'Bu e-posta adresi için yanıt bekleyen bir davet var.';
const conflict = reply(409, { statusCode: 409, code: 'INVITATION_PENDING', message: PENDING });
const staff: Role = {
  id: STAFF_ROLE, name: 'Personel', isOwner: false, templateKey: 'STAFF', description: null,
  permissions: [{ permission: 'POS_SELL', scope: 'BRANCH' }],
};
const invitation = (id: string, email: string, over: object = {}) => ({
  id, email, roleId: STAFF_ROLE, units: [{ branchId: BRANCH_ID }], createdAt: '2026-12-21T08:00:00Z', expiresAt: '2026-12-28T08:00:00Z',
  lastSentAt: '2026-12-21T08:00:00Z', sendCount: 1, expired: false, hasPosPin: false, firstOpenedAt: null, lastOpenedAt: null, openCount: 0, ...over,
});
const ali = invitation('i-ali', 'ali@ornek.com');
const others = [invitation('i-veli', 'veli@ornek.com'), invitation('i-ali2', 'ali@ornek.com.tr'), invitation('i-xali', 'xali@ornek.com')];

function mount(ui: ReactElement, routes: Record<string, unknown> = {}, access: MyAccess = ownerAccess()) {
  localStorage.setItem('ik.token', 'tok');
  localStorage.setItem('ik.account', ACCOUNT_ID);
  const api = fakeApi({
    ...signedInRoutes(access),
    'GET /roles': [staff],
    'GET /onboarding': { emailVerified: true, branch: { id: BRANCH_ID, name: 'Kıyı' } },
    'GET /invitations': [...others, ali],
    'POST /invitations': conflict,
    ...routes,
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 60_000 } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter><SessionProvider fetchImpl={api.fetchImpl}>{ui}</SessionProvider></MemoryRouter>
    </QueryClientProvider>,
  );
  const writes = () => api.calls.filter((c) => c.method !== 'GET').map((c) => `${c.method} ${c.path}`);
  return { api, client, writes };
}

/** Kişi davet penceresinde adresi yazıp gönderir. Her adım klavyeyle yapılır. */
async function invite(routes: Record<string, unknown> = {}, email = 'ali@ornek.com', access?: MyAccess) {
  const onClose = vi.fn();
  const view = mount(<InviteDialog roles={[staff]} onClose={onClose} />, routes, access);
  const field = await screen.findByLabelText('E-posta');
  // Tek şube kendiliğinden seçilsin diye yetki ve şube listesi beklenir.
  await waitFor(() => expect(view.api.find('GET', '/branches').length).toBeGreaterThan(0));
  await userEvent.type(field, email);
  await waitFor(() => expect(screen.getByRole('button', { name: 'Davet oluştur' })).toBeEnabled());
  await userEvent.type(field, '{Enter}');
  return { ...view, field, onClose };
}

async function openWithKeyboard() {
  const button = await screen.findByRole('button', { name: MANAGE });
  expect(button).toHaveAttribute('aria-expanded', 'false');
  act(() => button.focus());
  await userEvent.keyboard('{Enter}');
}

describe('kişi davetinde bekleyen davet', () => {
  it('ikinci daveti göndermez, yönetim açılınca listeyi yeniler ve yalnız tam aynı adresi gösterir', async () => {
    const { api, writes, field } = await invite({}, 'ALI@ornek.com');
    expect(await screen.findByText(PENDING)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Davet oluştur' })).toBeDisabled();
    fireEvent.submit(field.closest('form')!);
    await act(async () => undefined);
    expect(writes()).toEqual(['POST /invitations']);
    expect(api.find('GET', '/invitations')).toHaveLength(0);

    await openWithKeyboard();
    expect(await screen.findByRole('button', { name: 'ali@ornek.com davetini yeniden gönder' })).toBeEnabled();
    expect(api.find('GET', '/invitations')).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: 'İptal et' })).toHaveLength(1);
    for (const other of others) expect(document.body).not.toHaveTextContent(other.email);
    expect(writes()).toEqual(['POST /invitations']);
  });

  it('liste daha önce boş yüklendiyse öbür oturumun açtığı daveti yönetim açılınca bulur', async () => {
    let list: unknown[] = [];
    const { api, client } = await invite({ 'GET /invitations': () => list });
    await screen.findByText(PENDING);
    act(() => client.setQueryData(['invitations', ACCOUNT_ID], []));
    list = [ali];
    await openWithKeyboard();
    expect(await screen.findByRole('button', { name: /ali@ornek.com davetini/ })).toBeInTheDocument();
    expect(api.find('GET', '/invitations')).toHaveLength(1);
  });

  it('yeniden gönderince yeni bağlantıyı verir ve yalnız o davete yazar', async () => {
    const { writes } = await invite({
      'POST /invitations/i-ali/resend': { id: 'i-ali', email: 'ali@ornek.com', token: 'yeni', expiresAt: ali.expiresAt, sendCount: 2, lastSentAt: ali.lastSentAt, wasExpired: false, emailed: false },
    });
    await openWithKeyboard();
    const resend = await screen.findByRole('button', { name: /davetini yeniden gönder/ });
    act(() => resend.focus());
    await userEvent.keyboard('{Enter}');
    expect(await screen.findByLabelText('Yeni davet bağlantısı')).toHaveValue(`${window.location.origin}/davet#yeni`);
    expect(writes()).toEqual(['POST /invitations', 'POST /invitations/i-ali/resend']);
  });

  it('iptalden sonra adres ve rol kalır, yeni davet ancak kişi yeniden gönderince gider', async () => {
    let list: unknown[] = [...others, ali];
    const { writes, field } = await invite({
      'GET /invitations': () => list,
      'POST /invitations': ({ body }: FakeRequest) => (list.includes(ali) ? conflict : { id: 'yeni', email: body.email, token: 'tkn', expiresAt: ali.expiresAt, emailed: true }),
      'DELETE /invitations/i-ali': () => { list = others; return { revoked: true }; },
    });
    await openWithKeyboard();
    await userEvent.click(await screen.findByRole('button', { name: 'İptal et' }));
    await waitFor(() => expect(screen.queryByText(PENDING)).not.toBeInTheDocument());
    expect(field).toHaveValue('ali@ornek.com');
    expect(screen.getByRole('combobox', { name: 'Rol' })).toHaveTextContent('Personel');
    expect(writes()).toEqual(['POST /invitations', 'DELETE /invitations/i-ali']);
    await userEvent.click(screen.getByRole('button', { name: 'Davet oluştur' }));
    expect(await screen.findByText(/Davet e-postası/)).toBeInTheDocument();
    expect(writes()).toEqual(['POST /invitations', 'DELETE /invitations/i-ali', 'POST /invitations']);
  });

  it.each([
    ['INVITATION_RESEND_TOO_SOON', 'Davet az önce gönderildi. Birkaç dakika sonra tekrar deneyin.'],
    ['INVITATION_RESEND_LIMIT', 'Bu davet 10 kez gönderildi. Daveti iptal edip yenisini oluşturun.'],
  ])('%s yanıtının nedenini söyler, bağlantı uydurmaz ve iptali açık bırakır', async (code, message) => {
    const { writes } = await invite({ 'POST /invitations/i-ali/resend': reply(409, { statusCode: 409, code, message }) });
    await openWithKeyboard();
    await userEvent.click(await screen.findByRole('button', { name: /davetini yeniden gönder/ }));
    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(screen.queryByLabelText('Yeni davet bağlantısı')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'İptal et' })).toBeEnabled();
    expect(writes()).toEqual(['POST /invitations', 'POST /invitations/i-ali/resend']);
  });

  it('kodsuz 409 üyeliği anlatır, bekleyen davet işlemi sunmaz', async () => {
    const { api } = await invite({ 'POST /invitations': reply(409, { statusCode: 409, message: 'Bu kişi zaten hesapta.' }) });
    expect(await screen.findByText('Bu kişi zaten hesapta.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: MANAGE })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Davet oluştur' })).toBeEnabled();
    expect(api.find('GET', '/invitations')).toHaveLength(0);
  });

  it('adres değişince eski uyarı ve açık yönetim kalmaz, yeni adres gönderilebilir', async () => {
    const { field } = await invite();
    await openWithKeyboard();
    await screen.findByRole('button', { name: 'İptal et' });
    await userEvent.type(field, '.tr');
    expect(screen.queryByText(PENDING)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'İptal et' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Davet oluştur' })).toBeEnabled();
  });

  it('davet listede yoksa başkasını göstermez, tekrar denemeyi kişiye bırakır', async () => {
    const { writes } = await invite({ 'GET /invitations': [...others, { ...ali, expired: true }] });
    await openWithKeyboard();
    const again = await screen.findByRole('button', { name: 'Tekrar dene' });
    for (const other of others) expect(document.body).not.toHaveTextContent(other.email);
    expect(screen.queryByRole('button', { name: 'İptal et' })).not.toBeInTheDocument();
    await userEvent.click(again);
    expect(screen.queryByText(PENDING)).not.toBeInTheDocument();
    expect(writes()).toEqual(['POST /invitations']);
  });
});

describe('bekleyen daveti yönetme yetkisi', () => {
  const action = <PendingInviteAction email="ali@ornek.com" onResolved={() => undefined} />;

  it('pencere açıkken yetki daralırsa düğmeleri ve adresi kaldırır', async () => {
    const { client, writes } = mount(action);
    await openWithKeyboard();
    await screen.findByRole('button', { name: 'İptal et' });
    act(() => client.setQueryData(['access', ACCOUNT_ID], staffAccess()));
    await waitFor(() => expect(screen.queryByRole('button')).not.toBeInTheDocument());
    expect(document.body).not.toHaveTextContent('ali@ornek.com');
    expect(writes()).toEqual([]);
  });

  it('yetkisi olmayana sunmaz ve davet listesini istemez', async () => {
    const { api, client } = mount(action, {}, staffAccess());
    await waitFor(() => expect(client.getQueryData(['access', ACCOUNT_ID])).toBeTruthy());
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(api.find('GET', '/invitations')).toHaveLength(0);
  });

  it('salt okunur destek oturumunda sunmaz', async () => {
    sessionStorage.setItem(VIEW_KEY, JSON.stringify({
      token: 'view', accountId: ACCOUNT_ID, accountName: 'Örnek', sessionId: 'v', expiresAt: new Date(Date.now() + 60_000).toISOString(),
    }));
    try {
      const { client } = mount(action);
      await waitFor(() => expect(client.getQueryData(['access', ACCOUNT_ID])).toBeTruthy());
      expect(screen.queryByRole('button')).not.toBeInTheDocument();
    } finally {
      sessionStorage.removeItem(VIEW_KEY);
    }
  });

  it.each(PANEL_LANGUAGES.filter((code) => code !== 'tr'))('%s dilinde yönetim düğmesinin adı çevrilidir', async (code) => {
    await setLanguage(code, { remember: false });
    const name = t(MANAGE);
    expect(name).not.toBe(MANAGE);
    mount(action);
    expect(await screen.findByRole('button', { name })).toBeInTheDocument();
  });
});

describe('ekip listesinde bekleyen davet', () => {
  it('tek satır çakışınca öbürlerini gönderir, taslakları korur ve iptalden sonra yalnız o satırı bekletir', async () => {
    let list: unknown[] = [...others];
    const { api, writes } = mount(<TeamIntake />, {
      'GET /invitations': () => list,
      'POST /invitations': ({ body }: FakeRequest) => {
        // Ali'yi bu sırada başka bir oturum davet etti. Can'ın kaydı ayrı bir nedenle düştü.
        if (body.email === 'ali@ornek.com') { list = [...others, ali]; return conflict; }
        if (body.email === 'can@ornek.com') return reply(400, { message: 'Adres kontrolü gerekli.' });
        return { id: body.email, email: body.email, token: 'tkn', expiresAt: ali.expiresAt, emailed: true };
      },
      'DELETE /invitations/i-ali': () => { list = others; return { revoked: true }; },
    });
    await userEvent.type(await screen.findByLabelText('Çalışan listesi'), 'Ali ali@ornek.com, Ece ece@ornek.com, Can can@ornek.com');
    await userEvent.click(screen.getByRole('button', { name: 'Önizle' }));
    const confirm = screen.getByRole('checkbox', { name: /Kıyı şubesi/ });
    await waitFor(() => expect(confirm).toBeEnabled());
    await userEvent.click(confirm);
    await userEvent.click(screen.getByRole('button', { name: '3 daveti gönder' }));

    expect(await screen.findByText(PENDING)).toBeInTheDocument();
    await waitFor(() => expect(api.find('POST', '/invitations')).toHaveLength(3));
    expect(await screen.findByText('Davet e-posta gönderimi için hazırlandı.')).toBeInTheDocument();
    const emails = () => screen.getAllByLabelText('E-posta').map((el) => (el as HTMLInputElement).value);
    expect(emails()).toEqual(['ali@ornek.com', 'can@ornek.com']);
    // Kod gelmeyen satıra yönetim düğmesi çıkmaz; çakışma çözülmeden onay verilemez.
    expect(await screen.findAllByRole('button', { name: MANAGE })).toHaveLength(1);
    expect(confirm).toBeDisabled();

    await openWithKeyboard();
    await userEvent.click(await screen.findByRole('button', { name: 'İptal et' }));
    await waitFor(() => expect(screen.queryByText(PENDING)).not.toBeInTheDocument());
    expect(emails()).toEqual(['ali@ornek.com', 'can@ornek.com']);
    expect(screen.getByText('Adres kontrolü gerekli.')).toBeInTheDocument();
    await waitFor(() => expect(confirm).toBeEnabled());
    expect(confirm).not.toBeChecked();
    expect(writes().filter((w) => w.startsWith('DELETE'))).toEqual(['DELETE /invitations/i-ali']);
    expect(api.find('POST', '/invitations')).toHaveLength(3);
  });

  it('listede zaten bekleyen adres için gönderim yapmadan yönetimi sunar, üyeye sunmaz', async () => {
    const { writes } = mount(<TeamIntake />, { 'GET /members': [{ user: { email: 'ece@ornek.com' } }] });
    await userEvent.type(await screen.findByLabelText('Çalışan listesi'), 'Ali ali@ornek.com, Ece ece@ornek.com');
    await userEvent.click(screen.getByRole('button', { name: 'Önizle' }));
    await waitFor(() => expect(screen.getAllByText('Bu adres zaten üye veya davetli.')).toHaveLength(2));
    expect(screen.getAllByRole('button', { name: MANAGE })).toHaveLength(1);
    expect(writes()).toEqual([]);
  });
});
