/**
 * Yanıt bekleyen davet: aynı adrese ikinci davet 409 `INVITATION_PENDING`
 * alınca ekran yeni davet açmaz, yetkili kişiye eldeki daveti yönettirir.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState, type ReactElement } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, onTestFinished, vi } from 'vitest';

import type { MyAccess, Role } from '../../api/types';
import { setLanguage, t } from '../../i18n';
import { COMPLETE_LANGUAGES } from '../../i18n/languages';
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

  it.each(COMPLETE_LANGUAGES.filter((code) => code !== 'tr'))('%s dilinde yönetim düğmesinin adı çevrilidir', async (code) => {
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

describe('yeniden gönderilen davetin yeni bağlantısı', () => {
  it('liste yenilenemezse kaybolmaz, tekrar deneme başarılı olunca da durur', async () => {
    let broken = false;
    const { api, writes } = mount(<Holder />, {
      'GET /invitations': () => (broken ? down : [...others, ali]),
      [RESEND]: () => { broken = true; return resent('yeni'); },
    });
    await resendAli();
    expect(await screen.findByText('Sunucu şu an yanıt vermiyor.')).toBeInTheDocument();
    expect(screen.getByLabelText(LINK)).toHaveValue(linkOf('yeni'));
    const before = listCalls(api);
    await press('Tekrar dene');
    await waitFor(() => expect(listCalls(api)).toBe(before + 1));
    expect(screen.getByLabelText(LINK)).toHaveValue(linkOf('yeni'));
    broken = false;
    await press('Tekrar dene');
    await waitFor(() => expect(screen.queryByText('Sunucu şu an yanıt vermiyor.')).not.toBeInTheDocument());
    expect(await resendButton()).toBeEnabled();
    expect(screen.getByLabelText(LINK)).toHaveValue(linkOf('yeni'));
    expect(writes()).toEqual([RESEND]);
  });

  it('form kısa süre kilitlenip açılınca durur, kilitliyken davet işlemi sunulmaz', async () => {
    const { writes } = mount(<Holder />, { [RESEND]: resent('yeni') });
    await resendAli();
    await press('kilit');
    expect(screen.getByLabelText(LINK)).toHaveValue(linkOf('yeni'));
    expect(screen.queryByRole('button', { name: 'İptal et' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Kapat' })).toBeDisabled();
    await press('kilit');
    expect(await resendButton()).toBeEnabled();
    expect(screen.getByLabelText(LINK)).toHaveValue(linkOf('yeni'));
    expect(writes()).toEqual([RESEND]);
  });

  it('liste arkada yenilenirken satır yerinde kalır, klavye odağı düğmeden düşmez', async () => {
    const list = held();
    let slow = false;
    const { api } = mount(<Holder />, {
      'GET /invitations': () => (slow ? list.route() : [...others, ali]),
      [RESEND]: () => { slow = true; return resent('yeni'); },
    });
    await openWithKeyboard();
    const button = await resendButton();
    act(() => button.focus());
    await userEvent.keyboard('{Enter}');
    expect(await screen.findByLabelText(LINK)).toHaveValue(linkOf('yeni'));
    await waitFor(() => expect(list.count()).toBe(1));
    expect(button).toBeInTheDocument();
    expect(button).toHaveFocus();
    expect(screen.queryByRole('status', { name: 'Yükleniyor' })).not.toBeInTheDocument();
    await list.answer([...others, { ...ali, sendCount: 2 }]);
    expect(await screen.findByText(/2 kez gönderildi/)).toBeInTheDocument();
    expect(button).toHaveFocus();
    expect(listCalls(api)).toBe(2);
  });

  it('yavaş yanıtta çift tıklama bir istek gönderir, sonuç ekran okuyucuya bildirilir', async () => {
    const slow = held();
    const { writes } = mount(<Holder />, { [RESEND]: slow.route });
    await openWithKeyboard();
    const button = await resendButton();
    await userEvent.dblClick(button);
    await waitFor(() => expect(button).toBeDisabled());
    expect(screen.getByRole('button', { name: 'İptal et' })).toBeDisabled();
    fireEvent.click(button);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    await slow.answer(resent('yeni'));
    expect(screen.getByRole('alert')).toHaveTextContent('ali@ornek.com için yeni bağlantı hazır; kişiye siz iletin. Eski bağlantı artık çalışmaz.');
    expect(screen.getByLabelText(LINK)).toHaveValue(linkOf('yeni'));
    expect(writes()).toEqual([RESEND]);
  });

  it('adres değişince ve eski adrese dönünce gösterilmez', async () => {
    mount(<Holder />, { 'GET /invitations': [...others, ali], [RESEND]: resent('yeni') });
    await resendAli();
    await press('adres');
    expect(screen.queryByLabelText(LINK)).not.toBeInTheDocument();
    await openWithKeyboard();
    expect(await screen.findByRole('button', { name: 'veli@ornek.com davetini yeniden gönder' })).toBeInTheDocument();
    expect(screen.queryByLabelText(LINK)).not.toBeInTheDocument();
    await press('adres');
    await openWithKeyboard();
    await resendButton();
    expect(screen.queryByLabelText(LINK)).not.toBeInTheDocument();
  });

  it('eski adresin geç gelen yanıtı yeni adresin altında görünmez', async () => {
    const slow = held();
    mount(<Holder />, { [RESEND]: slow.route });
    await openWithKeyboard();
    await userEvent.click(await resendButton());
    await waitFor(() => expect(slow.count()).toBe(1));
    await press('adres');
    await openWithKeyboard();
    const other = await screen.findByRole('button', { name: 'veli@ornek.com davetini yeniden gönder' });
    await slow.answer(resent('yeni'));
    expect(other).toBeEnabled();
    expect(screen.queryByLabelText(LINK)).not.toBeInTheDocument();
    expect(document.body).not.toHaveTextContent('ali@ornek.com');
  });

  it('yetki kalkınca silinir, yetki geri gelince yeniden görünmez', async () => {
    const { client } = mount(<Holder />, { [RESEND]: resent('yeni') });
    await resendAli();
    act(() => client.setQueryData(['access', ACCOUNT_ID], staffAccess()));
    await waitFor(() => expect(screen.queryByLabelText(LINK)).not.toBeInTheDocument());
    act(() => client.setQueryData(['access', ACCOUNT_ID], ownerAccess()));
    await openWithKeyboard();
    await resendButton();
    expect(screen.queryByLabelText(LINK)).not.toBeInTheDocument();
  });

  it('liste yetki hatası dönerse gösterilmez', async () => {
    let denied = false;
    mount(<Holder />, {
      'GET /invitations': () => (denied ? reply(403, { statusCode: 403, message: 'Bu işlem için yetkiniz yok.' }) : [ali]),
      [RESEND]: () => { denied = true; return resent('yeni'); },
    });
    await openWithKeyboard();
    await userEvent.click(await resendButton());
    expect(await screen.findByText('Bu işlem için yetkiniz yok.')).toBeInTheDocument();
    expect(screen.queryByLabelText(LINK)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'İptal et' })).not.toBeInTheDocument();
  });

  it('pencere kapanıp açılınca, çıkışta ve başka kişi girince kalmaz', async () => {
    function Person() {
      const { logout, adoptToken } = useSession();
      return <><button onClick={logout}>çık</button><button onClick={() => void adoptToken('tok2', ACCOUNT_ID)}>öbür kişi</button></>;
    }
    const accounts = [{ ...ownerAccess().account, role: ownerAccess().role }];
    mount(<><Holder /><Person /></>, {
      'GET /me': ({ headers }: FakeRequest) => ({ user: headers.Authorization === 'Bearer tok2' ? { ...user, id: 'u2', email: 'fatma@ornek.com' } : user, accounts }),
      'POST /auth/logout': {},
      [RESEND]: resent('yeni'),
    });
    await resendAli();
    await press('pencere');
    await press('pencere');
    await openWithKeyboard();
    await resendButton();
    expect(screen.queryByLabelText(LINK)).not.toBeInTheDocument();

    await userEvent.click(await resendButton());
    await screen.findByLabelText(LINK);
    // Oturum doğrudan başka kişiye geçer.
    await press('öbür kişi');
    await openWithKeyboard();
    await resendButton();
    expect(screen.queryByLabelText(LINK)).not.toBeInTheDocument();

    await userEvent.click(await resendButton());
    await screen.findByLabelText(LINK);
    await press('çık');
    expect(screen.queryByLabelText(LINK)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: MANAGE })).not.toBeInTheDocument();
    await press('öbür kişi');
    await openWithKeyboard();
    await resendButton();
    expect(screen.queryByLabelText(LINK)).not.toBeInTheDocument();
  });

  it('tarayıcı deposuna, adrese ve sorgu önbelleğine yazılmaz', async () => {
    const { client } = mount(<Holder />, { [RESEND]: resent('cok-gizli-jeton') });
    await openWithKeyboard();
    await userEvent.click(await resendButton());
    expect(await screen.findByLabelText(LINK)).toHaveValue(linkOf('cok-gizli-jeton'));
    const kept = JSON.stringify([
      { ...localStorage }, { ...sessionStorage }, document.cookie, window.location.href,
      client.getQueryCache().getAll().map((q) => [q.queryKey, q.state.data]),
    ]);
    expect(kept).toContain('i-ali');
    expect(kept).not.toContain('cok-gizli-jeton');
  });

  it('davet iptal edilince silinir, iptal başarısızsa durur', async () => {
    let fail = true;
    let list = [...others, ali];
    const { writes } = mount(<Holder />, {
      'GET /invitations': () => list,
      [RESEND]: resent('yeni'),
      'DELETE /invitations/i-ali': () => { if (fail) return down; list = others; return { revoked: true }; },
    });
    await resendAli();
    await press('İptal et');
    expect(await screen.findByText('Sunucu şu an yanıt vermiyor.')).toBeInTheDocument();
    expect(screen.getByLabelText(LINK)).toHaveValue(linkOf('yeni'));
    fail = false;
    await press('İptal et');
    await waitFor(() => expect(screen.queryByLabelText(LINK)).not.toBeInTheDocument());
    expect(await screen.findByText(GONE)).toBeInTheDocument();
    expect(writes()).toEqual([RESEND, 'DELETE /invitations/i-ali', 'DELETE /invitations/i-ali']);
  });

  it.each([
    [409, true, true], [404, false, true], [403, false, true], [429, true, false],
  ])('ikinci yeniden gönderme %i dönerse bağlantı kalır: %s, liste yenilenir: %s', async (status, stays, refreshed) => {
    let answer: unknown = resent('yeni');
    const { api } = mount(<Holder />, { [RESEND]: () => answer });
    await resendAli();
    await waitFor(() => expect(listCalls(api)).toBe(2));
    answer = reply(status, { statusCode: status, message: `Neden ${status}` });
    await userEvent.click(await resendButton());
    expect(await screen.findByText(`Neden ${status}`)).toBeInTheDocument();
    if (refreshed) await waitFor(() => expect(listCalls(api)).toBe(3));
    else { await act(() => new Promise((r) => setTimeout(r, 50))); expect(listCalls(api)).toBe(2); }
    if (stays) expect(screen.getByLabelText(LINK)).toHaveValue(linkOf('yeni'));
    else expect(screen.queryByLabelText(LINK)).not.toBeInTheDocument();
  });

  it.each(['davet penceresinde', 'Kişiler sayfasında'])('%s kişi bilgisi arada boş kalmadan değişse de eski kişinin bağlantısı kalmaz', async (place) => {
    const inDialog = place === 'davet penceresinde';
    const { client } = mount(inDialog ? <Holder /> : <People />, { [RESEND]: resent('yeni') });
    if (inDialog) await openWithKeyboard();
    await userEvent.click(await resendButton());
    await screen.findByLabelText(LINK);
    act(() => { client.setQueryData(['me', 'tok'], (old: object) => ({ ...old, user: { ...user, id: 'u2' } })); });
    await waitFor(() => expect(screen.queryByLabelText(LINK)).not.toBeInTheDocument());
    if (inDialog) await openWithKeyboard();
    expect(await resendButton()).toBeEnabled();
    expect(screen.queryByLabelText(LINK)).not.toBeInTheDocument();
  });
});

describe('bekleyen davet listesi güncel değilse', () => {
  it.each([
    ['yeniden gönderme', RESEND, 404], ['yeniden gönderme', RESEND, 409],
    ['iptal', 'DELETE /invitations/i-ali', 404], ['iptal', 'DELETE /invitations/i-ali', 409],
  ])('%s (%s) %i dönünce listeyi yeniler ve davetin kalktığını söyler', async (_name, route, status) => {
    let list = [...others, ali];
    const { api, writes } = mount(<Holder />, {
      'GET /invitations': () => list,
      [route]: () => { list = others; return reply(status, { statusCode: status, message: 'Davet bulunamadı.' }); },
    });
    await openWithKeyboard();
    await userEvent.click(route === RESEND ? await resendButton() : await screen.findByRole('button', { name: 'İptal et' }));
    expect(await screen.findByRole('status')).toHaveTextContent(GONE);
    expect(screen.queryByText('Bekleyen davet yok')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'İptal et' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText(LINK)).not.toBeInTheDocument();
    expect(listCalls(api)).toBe(2);
    expect(writes()).toEqual([route]);
  });

  it('409 gelince ekranda zaten açık olan davet listesi de yenilenir', async () => {
    function Open() {
      const { data } = useInvitations();
      return <p>açık liste: {data?.length ?? '-'}</p>;
    }
    let list: unknown[] = others;
    await inviteBeside(<Open />, () => list, () => { list = [...others, ali]; });
    expect(await screen.findByText(PENDING)).toBeInTheDocument();
    expect(await screen.findByText('açık liste: 4')).toBeInTheDocument();
  });

  it.each(COMPLETE_LANGUAGES.filter((code) => code !== 'tr'))('%s dilinde davetin listede olmadığını anlatan metin çevrilidir', async (code) => {
    await setLanguage(code, { remember: false });
    expect(t(GONE)).not.toBe(GONE);
  });
});

async function inviteBeside(beside: ReactElement, list: () => unknown, onConflict: () => void) {
  const { api } = mount(<>{beside}<InviteDialog roles={[staff]} onClose={() => undefined} /></>, {
    'GET /invitations': list, 'POST /invitations': () => { onConflict(); return conflict; },
  });
  await screen.findByText('açık liste: 3');
  await waitFor(() => expect(api.find('GET', '/branches').length).toBeGreaterThan(0));
  const field = screen.getByLabelText('E-posta');
  await userEvent.type(field, 'ali@ornek.com');
  await waitFor(() => expect(screen.getByRole('button', { name: 'Davet oluştur', hidden: true })).toBeEnabled());
  await userEvent.type(field, '{Enter}');
}

describe('Kişiler sayfasındaki bekleyen davetler', () => {
  it('liste yenilenemese de yeni bağlantı durur, başka kişi girince kalmaz', async () => {
    function Person() {
      const { adoptToken } = useSession();
      return <button onClick={() => void adoptToken('tok2', ACCOUNT_ID)}>öbür kişi</button>;
    }
    const accounts = [{ ...ownerAccess().account, role: ownerAccess().role }];
    let broken = false;
    const { api } = mount(<><People /><Person /></>, {
      'GET /me': ({ headers }: FakeRequest) => ({ user: headers.Authorization === 'Bearer tok2' ? { ...user, id: 'u2' } : user, accounts }),
      'GET /invitations': () => (broken ? down : [...others, ali]),
      [RESEND]: () => { broken = true; return resent('yeni'); },
    });
    await userEvent.click(await resendButton());
    expect(await screen.findByLabelText(LINK)).toHaveValue(linkOf('yeni'));
    await waitFor(() => expect(listCalls(api)).toBeGreaterThan(1));
    await act(() => new Promise((r) => setTimeout(r, 30)));
    expect(screen.getByLabelText(LINK)).toHaveValue(linkOf('yeni'));
    expect(await resendButton()).toBeEnabled();
    broken = false;
    await press('öbür kişi');
    await resendButton();
    expect(screen.queryByLabelText(LINK)).not.toBeInTheDocument();
  });

  it('davet kalmayınca boş liste metni gösterir, tekrar deneme sunmaz', async () => {
    let list = [ali];
    mount(<People />, { 'GET /invitations': () => list, 'DELETE /invitations/i-ali': () => { list = []; return { revoked: true }; } });
    await userEvent.click(await screen.findByRole('button', { name: 'İptal et' }));
    expect(await screen.findByText('Bekleyen davet yok')).toBeInTheDocument();
    expect(screen.queryByText(GONE)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Tekrar dene' })).not.toBeInTheDocument();
  });
});

describe('davet işlemi, bağlantı ve liste birbirini bozmaz', () => {
  it.each(['iptal', 'yeniden gönderme'])('%s sürerken pencere kapanırsa açık davet listesi yine de yenilenir', async (kind) => {
    const slow = held();
    let list: unknown[] = [...others, ali];
    function Open() { const { data } = useInvitations(); return <p>açık liste: {data?.length ?? '-'} {JSON.stringify(data?.map((d) => d.sendCount))}</p>; }
    const { api } = mount(<><Open /><Holder /></>, { 'GET /invitations': () => list, 'DELETE /invitations/i-ali': slow.route, [RESEND]: slow.route });
    await openWithKeyboard();
    await userEvent.click(kind === 'iptal' ? await screen.findByRole('button', { name: 'İptal et' }) : await resendButton());
    await waitFor(() => expect(slow.count()).toBe(1));
    await press('pencere');
    const before = listCalls(api);
    list = kind === 'iptal' ? others : [...others, { ...ali, sendCount: 2 }];
    await slow.answer(kind === 'iptal' ? { revoked: true } : resent('yeni'));
    await waitFor(() => expect(listCalls(api)).toBe(before + 1));
  });
  it('ekip listesinde iptal sürerken adres değişip geri yazılınca satır takılı kalmaz', async () => {
    const slow = held();
    let list: unknown[] = [ali];
    mount(<TeamIntake />, { 'GET /invitations': () => list, 'DELETE /invitations/i-ali': slow.route });
    await userEvent.type(await screen.findByLabelText('Çalışan listesi'), 'Ali ali@ornek.com');
    await userEvent.click(screen.getByRole('button', { name: 'Önizle' }));
    await openWithKeyboard();
    await userEvent.click(await screen.findByRole('button', { name: 'İptal et' }));
    await waitFor(() => expect(slow.count()).toBe(1));
    const f = screen.getByLabelText('E-posta');
    await userEvent.type(f, 'x');
    list = [];
    await slow.answer({ revoked: true });
    await userEvent.type(f, '{Backspace}');
    await waitFor(() => expect(screen.queryByText('Bu adres zaten üye veya davetli.')).not.toBeInTheDocument());
  });
  it('liste yenilenemeyince satır ve iptal düğmesi yerinde kalır, odak düşmez', async () => {
    let broken = false;
    mount(<Holder />, { 'GET /invitations': () => (broken ? down : [...others, ali]), [RESEND]: () => { broken = true; return resent('yeni'); } });
    await openWithKeyboard();
    const b = await resendButton();
    act(() => b.focus());
    await userEvent.keyboard('{Enter}');
    await screen.findByText('Sunucu şu an yanıt vermiyor.');
    expect(document.activeElement).not.toBe(document.body);
    expect(screen.getByRole('button', { name: 'İptal et' })).toBeInTheDocument();
  });
  it('yetki hatasından sonra gelen 503 bağlantıyı geri getirmez', async () => {
    let answer: unknown = [ali];
    mount(<Holder />, { 'GET /invitations': () => answer, [RESEND]: () => { answer = reply(403, { message: 'Yetki yok.' }); return resent('yeni'); } });
    await openWithKeyboard();
    await userEvent.click(await resendButton());
    await screen.findByText('Yetki yok.');
    expect(screen.queryByLabelText(LINK)).not.toBeInTheDocument();
    answer = down;
    await press('Tekrar dene');
    await screen.findByText('Sunucu şu an yanıt vermiyor.');
    expect(screen.queryByLabelText(LINK)).not.toBeInTheDocument();
  });
  it('iki kişiye yeniden gönderince ilk bağlantı kaybolmaz', async () => {
    mount(<People />, { [RESEND]: resent('yeni'), 'POST /invitations/i-veli/resend': resent('veli-yeni', { id: 'i-veli', email: 'veli@ornek.com' }) });
    await userEvent.click(await resendButton());
    await screen.findByDisplayValue(linkOf('yeni'));
    await userEvent.click(screen.getByRole('button', { name: 'veli@ornek.com davetini yeniden gönder' }));
    await screen.findByDisplayValue(linkOf('veli-yeni'));
    expect(screen.getByDisplayValue(linkOf('yeni'))).toBeInTheDocument();
  });
  it('zaten davetli 10 kişilik liste önizlenince davet listesi en çok iki kez istenir', async () => {
    const ten = Array.from({ length: 10 }, (_, i) => invitation(`i${i}`, `k${i}@ornek.com`));
    const { api } = mount(<TeamIntake />, { 'GET /invitations': ten });
    fireEvent.change(await screen.findByLabelText('Çalışan listesi'), { target: { value: ten.map((x) => x.email).join(', ') } });
    await userEvent.click(screen.getByRole('button', { name: 'Önizle' }));
    await waitFor(() => expect(screen.getAllByRole('button', { name: MANAGE })).toHaveLength(10));
    await act(() => new Promise((r) => setTimeout(r, 200)));
    expect(listCalls(api)).toBeLessThanOrEqual(2);
  });
  it('yeniden gönderme reddi, liste de yenilenemezse görünür kalır', async () => {
    let broken = false;
    mount(<Holder />, { 'GET /invitations': () => (broken ? down : [ali]), [RESEND]: () => { broken = true; return reply(409, { code: 'INVITATION_RESEND_TOO_SOON', message: 'Az önce gönderildi.' }); } });
    await openWithKeyboard();
    await userEvent.click(await resendButton());
    await screen.findByText('Sunucu şu an yanıt vermiyor.');
    expect(screen.getByText('Az önce gönderildi.')).toBeInTheDocument();
  });
  it('aynı anda iki tıklama tek istek gönderir, bağlantı görünür', async () => {
    let n = 0;
    const { writes } = mount(<Holder />, { [RESEND]: () => (n++ ? reply(409, { message: 'Az önce gönderildi.' }) : resent('yeni')) });
    await openWithKeyboard();
    const b = await resendButton();
    act(() => { b.click(); b.click(); });
    await act(() => new Promise((r) => setTimeout(r, 100)));
    expect(writes()).toEqual([RESEND]);
    expect(screen.getByLabelText(LINK)).toBeInTheDocument();
  });
});

describe('şube yöneticisinin göremediği davet', () => {
  const HINT = 'Bu davet yetkiniz dışındaki bir şubeye ait olabilir. Hesap sahibine danışın.';
  const manager = (scope: 'BRANCH' | 'BUSINESS'): MyAccess => {
    const access = staffAccess();
    return { ...access, role: { id: 'r-mudur', name: 'Müdür', isOwner: false }, permissions: { ...access.permissions, MEMBER_MANAGE: scope } };
  };

  it.each(['BRANCH', 'BUSINESS'] as const)('%s yetkilisine hesap sahibini söyler, aynı hataya götüren düğmeyi sunmaz', async (scope) => {
    const { writes } = mount(<Holder />, { 'GET /invitations': others }, manager(scope));
    await openWithKeyboard();
    expect(await screen.findByRole('status')).toHaveTextContent(GONE);
    expect(screen.getByText(HINT)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Tekrar dene' })).not.toBeInTheDocument();
    for (const other of others) expect(document.body).not.toHaveTextContent(other.email);
    expect(writes()).toEqual([]);
  });

  it('hesap sahibine yetki metnini göstermez', async () => {
    await invite({ 'GET /invitations': others });
    await openWithKeyboard();
    expect(await screen.findByRole('button', { name: 'Tekrar dene' })).toBeInTheDocument();
    expect(screen.queryByText(HINT)).not.toBeInTheDocument();
  });

  it.each(COMPLETE_LANGUAGES.filter((code) => code !== 'tr'))('%s dilinde yetki metni çevrilidir', async (code) => {
    await setLanguage(code, { remember: false });
    expect(t(HINT)).not.toBe(HINT);
  });
});

describe('Kişiler sayfasında birden çok yeni bağlantı', () => {
  const two = {
    [RESEND]: resent('yeni'),
    'POST /invitations/i-veli/resend': resent('veli-yeni', { id: 'i-veli', email: 'veli@ornek.com' }),
  };
  async function resendBoth() {
    await userEvent.click(await resendButton());
    await screen.findByDisplayValue(linkOf('yeni'));
    await userEvent.click(screen.getByRole('button', { name: 'veli@ornek.com davetini yeniden gönder' }));
    await screen.findByDisplayValue(linkOf('veli-yeni'));
  }

  it('bir davet iptal edilince yalnız onun bağlantısı kalkar', async () => {
    let list = [ali, others[0]];
    mount(<People />, { ...two, 'GET /invitations': () => list, 'DELETE /invitations/i-ali': () => { list = [others[0]]; return { revoked: true }; } });
    await resendBoth();
    await userEvent.click(screen.getAllByRole('button', { name: 'İptal et' })[0]);
    await waitFor(() => expect(screen.queryByDisplayValue(linkOf('yeni'))).not.toBeInTheDocument());
    expect(screen.getByDisplayValue(linkOf('veli-yeni'))).toBeInTheDocument();
  });

  it('davet başka oturumda kabul edilince bağlantısı listeyle birlikte kalkar', async () => {
    const { client } = mount(<People />, { ...two, 'GET /invitations': [ali, others[0]] });
    await resendBoth();
    act(() => client.setQueryData(['invitations', ACCOUNT_ID], [others[0]]));
    await waitFor(() => expect(screen.queryByDisplayValue(linkOf('yeni'))).not.toBeInTheDocument());
    expect(screen.getByDisplayValue(linkOf('veli-yeni'))).toBeInTheDocument();
  });

  it('süresi dolmuş davet yeniden gönderilip liste yenilenemezse yeni bağlantı durur', async () => {
    let broken = false;
    mount(<People />, {
      'GET /invitations': () => (broken ? down : [{ ...ali, expired: true }]),
      [RESEND]: () => { broken = true; return resent('yeni', { wasExpired: true }); },
    });
    await userEvent.click(await resendButton());
    expect(await screen.findByText('Sunucu şu an yanıt vermiyor.')).toBeInTheDocument();
    expect(screen.getByDisplayValue(linkOf('yeni'))).toBeInTheDocument();
    expect(await resendButton()).toBeEnabled();
  });

  it('listede yeni alanları olmayan sunucuda da bağlantı durur', async () => {
    const old = { id: ali.id, email: ali.email, roleId: ali.roleId, units: ali.units, createdAt: ali.createdAt, expiresAt: ali.expiresAt };
    const { api } = mount(<People />, { 'GET /invitations': [old], [RESEND]: resent('yeni') });
    await userEvent.click(await resendButton());
    await waitFor(() => expect(listCalls(api)).toBe(2));
    expect(await screen.findByDisplayValue(linkOf('yeni'))).toBeInTheDocument();
  });

  it('403 alan işlem nedenini söyler, öbür kişinin bağlantısını silmez', async () => {
    mount(<People />, { ...two, 'GET /invitations': [ali, others[0]], 'POST /invitations/i-veli/resend': reply(403, { message: 'Bu daveti yeniden gönderme yetkiniz yok.' }) });
    await userEvent.click(await resendButton());
    await screen.findByDisplayValue(linkOf('yeni'));
    await userEvent.click(screen.getByRole('button', { name: 'veli@ornek.com davetini yeniden gönder' }));
    expect(await screen.findByText('Bu daveti yeniden gönderme yetkiniz yok.')).toBeInTheDocument();
    expect(screen.getByDisplayValue(linkOf('yeni'))).toBeInTheDocument();
    expect(await resendButton()).toBeEnabled();
  });

  it('sonuç beklenirken düşen klavye odağı düğmeye döner', async () => {
    const slow = held();
    mount(<People />, { [RESEND]: slow.route });
    const button = await resendButton();
    act(() => button.focus());
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(button).toBeDisabled());
    act(() => button.blur()); // Chrome devre dışı kalan düğmeden odağı kendisi düşürür.
    expect(document.body).toHaveFocus();
    await slow.answer(resent('yeni'));
    expect(button).toHaveFocus();
  });
});

describe('davet ekranında kalan dört durum', () => {
  const manager = (scope: 'BRANCH' | 'ACCOUNT'): MyAccess => ({ ...ownerAccess(), role: { id: 'r-m', name: 'Müdür', isOwner: false }, permissions: { ...ownerAccess().permissions, MEMBER_MANAGE: scope } });
  it('pencerede yeniden gönderince düşen odak düğmeye döner', async () => {
    // jsdom false döndürür; pencere odak koruması gerçek tarayıcıdaki gibi çalışsın.
    const focus = vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    onTestFinished(() => focus.mockRestore());
    const slow = held();
    await invite({ [RESEND]: slow.route });
    await openWithKeyboard();
    const button = await resendButton();
    act(() => button.focus());
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(button).toBeDisabled());
    act(() => button.blur());
    await act(() => new Promise((r) => setTimeout(r, 200)));
    await slow.answer(resent('yeni'));
    expect(button).toHaveFocus();
  });
  it('hesap genelinde yetkili kişi, kabul edilen davetten sonra tekrar deneyebilir', async () => {
    await invite({ 'GET /invitations': others }, 'ali@ornek.com', manager('ACCOUNT'));
    await openWithKeyboard();
    await screen.findByText(GONE);
    expect(screen.queryByText(/yetkiniz dışındaki/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Tekrar dene' })).toBeInTheDocument();
  });
  it('şube müdürü listede gördüğü daveti iptal ederken 404 alınca yetki uyarısı değil tekrar deneme görür', async () => {
    let list: unknown[] = [ali];
    mount(<Holder />, { 'GET /invitations': () => list, 'DELETE /invitations/i-ali': () => { list = []; return reply(404, { message: 'Davet bulunamadı.' }); } }, manager('BRANCH'));
    await openWithKeyboard();
    await userEvent.click(await screen.findByRole('button', { name: 'İptal et' }));
    await screen.findByText(GONE);
    expect(screen.queryByText(/yetkiniz dışındaki/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Tekrar dene' })).toBeInTheDocument();
  });
  it('başka oturum yeniden gönderince ölü bağlantı kalkar', async () => {
    const { client } = mount(<People />, { 'GET /invitations': [{ ...ali, sendCount: 2 }], [RESEND]: resent('yeni') });
    await userEvent.click(await resendButton());
    await screen.findByDisplayValue(linkOf('yeni'));
    act(() => client.setQueryData(['invitations', ACCOUNT_ID], [{ ...ali, sendCount: 3, lastSentAt: '2026-12-22T09:00:00Z' }]));
    await act(() => new Promise((r) => setTimeout(r, 50)));
    expect(screen.queryByDisplayValue(linkOf('yeni'))).not.toBeInTheDocument();
  });
  it('liste daha yeni gönderimi bildirmişken geç gelen eski yanıt bağlantıyı göstermez', async () => {
    const slow = held();
    const { client } = mount(<People />, { 'GET /invitations': [{ ...ali, sendCount: 3 }], [RESEND]: slow.route });
    await userEvent.click(await resendButton());
    await waitFor(() => expect(slow.count()).toBe(1));
    act(() => client.setQueryData(['invitations', ACCOUNT_ID], [{ ...ali, sendCount: 3 }]));
    await slow.answer(resent('yeni'));
    await waitFor(() => expect(screen.getByRole('button', { name: 'ali@ornek.com davetini yeniden gönder' })).toBeEnabled());
    expect(screen.queryByDisplayValue(linkOf('yeni'))).not.toBeInTheDocument();
  });
  it('gönderim sayısı vermeyen eski sunucuda liste yenilense de yeni bağlantı kalır', async () => {
    const old = { ...ali, sendCount: undefined };
    const { client } = mount(<People />, { 'GET /invitations': [old], [RESEND]: resent('yeni', { sendCount: undefined }) });
    await userEvent.click(await resendButton());
    await screen.findByDisplayValue(linkOf('yeni'));
    act(() => client.setQueryData(['invitations', ACCOUNT_ID], [{ ...old, lastSentAt: '2026-12-22T09:00:00Z' }]));
    await act(() => new Promise((r) => setTimeout(r, 50)));
    expect(screen.getByDisplayValue(linkOf('yeni'))).toBeInTheDocument();
  });
  it('pencerede beklerken başka alana geçen kişinin odağı elinden alınmaz', async () => {
    const slow = held();
    await invite({ [RESEND]: slow.route });
    await openWithKeyboard();
    await userEvent.click(await resendButton());
    await waitFor(() => expect(slow.count()).toBe(1));
    const other = screen.getByRole('button', { name: 'Vazgeç' });
    act(() => other.focus());
    expect(other).toHaveFocus();
    await slow.answer(resent('yeni'));
    expect(other).toHaveFocus();
  });
});
