// Kırmızı testler, faf5f9b9 üzerinde. Bu metni apps/web/src/pages/panel/kirmiziDavet.test.tsx olarak kaydedip çalıştırın.
// A1: odak (Chromium'da da görüldü). A2, A3: yetki metni. A4: başka oturumun yenilediği bağlantı. Dördü de kırmızı.
/**
 * Yanıt bekleyen davet: aynı adrese ikinci davet 409 `INVITATION_PENDING`
 * alınca ekran yeni davet açmaz, yetkili kişiye eldeki daveti yönettirir.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState, type ReactElement } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';

import type { MyAccess, Role } from '../../api/types';
import { setLanguage, t } from '../../i18n';
import { PANEL_LANGUAGES } from '../../i18n/languages';
import { useInvitations } from '../../lib/queries';
import { SessionProvider, useSession, VIEW_KEY } from '../../lib/session';
import { ACCOUNT_ID, BRANCH_ID, fakeApi, ownerAccess, reply, signedInRoutes, staffAccess, STAFF_ROLE, user, type FakeRequest } from '../../test/fakeApi';
import { InviteDialog, PendingInvitations, PendingInviteAction } from './PeopleDialogs';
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

const LINK = 'Yeni davet bağlantısı';
const RESEND = 'POST /invitations/i-ali/resend';
const GONE = 'Davet az önce kabul veya iptal edilmiş olabilir.';
const linkOf = (token: string) => `${window.location.origin}/davet#${token}`;
const resent = (token: string, over: object = {}) => ({
  id: 'i-ali', email: 'ali@ornek.com', token, expiresAt: ali.expiresAt, sendCount: 2, lastSentAt: ali.lastSentAt, wasExpired: false, emailed: false, ...over,
});
const down = reply(503, { statusCode: 503, message: 'Sunucu şu an yanıt vermiyor.' });
const resendButton = () => screen.findByRole('button', { name: 'ali@ornek.com davetini yeniden gönder' });
const listCalls = (api: ReturnType<typeof fakeApi>) => api.find('GET', '/invitations').length;

/** Yanıtı testin istediği anda veren yol. */
function held() {
  const waiting: ((value: unknown) => void)[] = [];
  return {
    route: () => new Promise((resolve) => { waiting.push(resolve); }),
    count: () => waiting.length,
    answer: async (value: unknown) => { await act(async () => { waiting.splice(0).forEach((done) => done(value)); await new Promise((r) => setTimeout(r, 20)); }); },
  };
}

/** Adresi ve kilidi üst form gibi dışarıdan değiştirir. */
function Holder() {
  const [email, setEmail] = useState('ali@ornek.com');
  const [locked, setLocked] = useState(false);
  const [shown, setShown] = useState(true);
  return (
    <>
      {shown && <PendingInviteAction email={email} disabled={locked} onResolved={() => undefined} />}
      <button onClick={() => setLocked(!locked)}>kilit</button>
      <button onClick={() => setShown(!shown)}>pencere</button>
      <button onClick={() => setEmail(email === 'ali@ornek.com' ? 'veli@ornek.com' : 'ali@ornek.com')}>adres</button>
    </>
  );
}
/** Kişiler sayfasının bekleyen davetler sekmesi. */
function People() {
  // Panel, kişi bilgisi yüklenmeden sayfayı açmaz.
  const { user: signedIn } = useSession();
  const invitations = useInvitations();
  if (!signedIn) return null;
  return <PendingInvitations invitations={invitations.data} loading={invitations.isPending} roles={[staff]} label={() => 'Kıyı'} />;
}
const press = (name: string) => userEvent.click(screen.getByRole('button', { name }));

async function resendAli() {
  await openWithKeyboard();
  await userEvent.click(await resendButton());
  expect(await screen.findByLabelText(LINK)).toHaveValue(linkOf('yeni'));
}


describe('aday', () => {
  const acc = (scope: 'BRANCH' | 'ACCOUNT'): MyAccess => ({ ...ownerAccess(), role: { id: 'r-m', name: 'Müdür', isOwner: false }, permissions: { ...ownerAccess().permissions, MEMBER_MANAGE: scope } });
  it('A1 pencerede yeniden gönderince düşen odak düğmeye döner', async () => {
    vi.spyOn(document, 'hasFocus').mockReturnValue(true); // jsdom false döndürür; pencere odak koruması gerçek tarayıcıdaki gibi çalışsın.
    const slow = held();
    await invite({ [RESEND]: slow.route });
    await openWithKeyboard();
    const b = await resendButton();
    act(() => b.focus());
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(b).toBeDisabled());
    act(() => b.blur());
    await act(() => new Promise((r) => setTimeout(r, 200)));
    await slow.answer(resent('yeni'));
    expect(b).toHaveFocus();
  });
  it('A2 hesap genelinde yetkili kişi, kabul edilen davetten sonra tekrar deneyebilir', async () => {
    await invite({ 'GET /invitations': others }, 'ali@ornek.com', acc('ACCOUNT'));
    await openWithKeyboard();
    await screen.findByText(GONE);
    expect(screen.queryByText(/yetkiniz dışındaki/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Tekrar dene' })).toBeInTheDocument();
  });
  it('A3 şube müdürü listede gördüğü daveti iptal ederken 404 alınca yetki uyarısı değil tekrar deneme görür', async () => {
    let list: unknown[] = [ali];
    mount(<Holder />, { 'GET /invitations': () => list, 'DELETE /invitations/i-ali': () => { list = []; return reply(404, { message: 'Davet bulunamadı.' }); } }, acc('BRANCH'));
    await openWithKeyboard();
    await userEvent.click(await screen.findByRole('button', { name: 'İptal et' }));
    await screen.findByText(GONE);
    expect(screen.queryByText(/yetkiniz dışındaki/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Tekrar dene' })).toBeInTheDocument();
  });
  it('A4 başka oturum yeniden gönderince ölü bağlantı kalkar', async () => {
    const { client } = mount(<People />, { 'GET /invitations': [{ ...ali, sendCount: 2 }], [RESEND]: resent('yeni') });
    await userEvent.click(await resendButton());
    await screen.findByDisplayValue(linkOf('yeni'));
    act(() => client.setQueryData(['invitations', ACCOUNT_ID], [{ ...ali, sendCount: 3, lastSentAt: '2026-12-22T09:00:00Z' }]));
    await act(() => new Promise((r) => setTimeout(r, 50)));
    expect(screen.queryByDisplayValue(linkOf('yeni'))).not.toBeInTheDocument();
  });
});
