/** Yönetici kişi kartından oturum kapatır ve telefon bağlar: docs/sozlesme/yonetici-oturum-yonetimi.md 1 ve 3. */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { MyAccess } from '../../../api/types';
import { reply, ownerAccess } from '../../../test/fakeApi';
import { VIEW_KEY } from '../../../lib/session';
import { detailRoutes, ID, signedIn } from '../../../test/personnelFixtures';
import { renderApp } from '../../../test/render';

const access = () => ({ ...ownerAccess(), modules: { POS: false } }) as MyAccess;
const session = (id: string, label: string) => ({ id, device: { type: 'PHONE', browser: 'OTHER', os: 'ANDROID', label }, app: true, appVersion: '1.4.0', firstSeenAt: '2026-12-01T09:00:00Z', lastSeenAt: '2026-12-12T18:30:00Z' });
const PATH = `/members/${ID}`;
const open = (routes: Record<string, unknown>) => renderApp(`/panel/kisiler/${ID}?sekme=hesap`, { ...signedIn, routes: { ...detailRoutes(access()), ...routes } });

describe('kişi kartı: oturumlar ve telefona bağlama', () => {
  it('oturumlar listelenir; tek oturum ve hepsi onayla kapanır', async () => {
    const user = userEvent.setup();
    let items = [session('s1', 'Android telefon'), session('s2', 'Ofis bilgisayarı')];
    const { api } = open({
      [`GET ${PATH}/sessions`]: () => ({ items }),
      [`DELETE ${PATH}/sessions/s1`]: () => { items = [items[1]]; return { closed: 0 }; },
      [`POST ${PATH}/sessions/close-all`]: () => { items = []; return { closed: 1 }; },
    });
    const region = await screen.findByRole('region', { name: 'Açık oturumlar ve cihazlar' });
    const first = (await within(region).findByText('Android telefon')).closest('li')!;
    expect(within(first).getByText(/Uygulama 1\.4\.0/)).toBeInTheDocument();
    await user.click(within(first).getByRole('button', { name: 'Kapat' }));
    expect(api.find('DELETE', `${PATH}/sessions/s1`)).toHaveLength(0);
    await user.click(await screen.findByRole('button', { name: 'Oturumu kapat' }));
    // "0 oturum kapandı" hata değildir; liste yenilenir.
    expect(await within(region).findByText('Oturum kapatıldı.')).toBeInTheDocument();
    await waitFor(() => expect(within(region).queryByText('Android telefon')).not.toBeInTheDocument());
    await user.click(await within(region).findByRole('button', { name: 'Hepsini kapat' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Hepsini kapat' }));
    expect(await within(region).findByText('Bu hesapta açık oturumu yok.')).toBeInTheDocument();
  });

  it('telefon uygulamasından giriş onayla durdurulur, tek dokunuşla yeniden açılır; durdurulmuşken telefon bağlanmaz', async () => {
    const user = userEvent.setup();
    let appAccess = { allowed: true, stoppedAt: null as string | null, stoppedByName: null as string | null };
    const { api } = open({
      [`GET ${PATH}/sessions`]: () => ({ items: [session('s1', 'Android telefon')], appAccess }),
      [`GET ${PATH}/phone-link`]: { mode: 'LOGIN', link: null },
      [`PUT ${PATH}/app-access`]: ({ body }: { body: { allowed: boolean } }) => {
        appAccess = body.allowed ? { allowed: true, stoppedAt: null, stoppedByName: null } : { allowed: false, stoppedAt: '2026-12-29T18:30:00Z', stoppedByName: 'Ayşe' };
        return appAccess;
      },
    });
    const region = await screen.findByRole('region', { name: 'Telefon uygulaması' });
    await user.click(within(region).getByRole('button', { name: 'Girişi durdur' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Tarayıcıdan ve kasadan girmeyi sürdürür.');
    expect(api.find('PUT', `${PATH}/app-access`)).toHaveLength(0);
    await user.click(within(dialog).getByRole('button', { name: 'Girişi durdur' }));
    expect(await within(region).findByText(/Durduruldu/)).toHaveTextContent('Ayşe');
    expect(api.find('PUT', `${PATH}/app-access`)[0].body).toEqual({ allowed: false });
    const link = await screen.findByRole('region', { name: 'Telefonunu bağla' });
    await waitFor(() => expect(within(link).getByRole('button', { name: 'QR oluştur' })).toBeDisabled());
    await user.click(await within(region).findByRole('button', { name: 'Yeniden aç' }));
    expect(await within(region).findByRole('button', { name: 'Girişi durdur' })).toBeInTheDocument();
    expect(api.find('PUT', `${PATH}/app-access`)[1].body).toEqual({ allowed: true });
  });

  it('eski sunucuda telefon uygulaması bölümü çizilmez', async () => {
    open({ [`GET ${PATH}/sessions`]: { items: [] }, [`GET ${PATH}/phone-link`]: { mode: 'LOGIN', link: null } });
    await screen.findByText('Bu hesapta açık oturumu yok.');
    expect(screen.queryByRole('region', { name: 'Telefon uygulaması' })).not.toBeInTheDocument();
  });

  it('yönetilemeyen kişide ve eski sunucuda iki bölüm de çizilmez', async () => {
    open({
      [`GET ${PATH}/sessions`]: () => reply(403, { code: 'MEMBER_WIDER_RIGHTS', message: 'x' }),
      [`GET ${PATH}/phone-link`]: () => reply(404, { message: 'Cannot GET' }),
    });
    await screen.findByRole('region', { name: 'Hesap ve rol' });
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Açık oturumlar ve cihazlar' })).not.toBeInTheDocument());
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Telefonunu bağla' })).not.toBeInTheDocument());
  });

  it('QR bir kez gösterilir; kullanılınca "bağlandı" yazar', async () => {
    const user = userEvent.setup();
    const link = { status: 'WAITING', createdAt: new Date().toISOString(), createdByName: 'Ayşe', expiresAt: new Date(Date.now() + 9e5).toISOString(), usedAt: null as string | null };
    let now: typeof link | null = null;
    open({
      [`GET ${PATH}/sessions`]: { items: [] },
      [`GET ${PATH}/phone-link`]: () => ({ mode: 'LOGIN', link: now }),
      [`POST ${PATH}/phone-link`]: () => { now = link; return { mode: 'LOGIN', ...link, token: 'a.b.c', url: 'https://x/m/baglan#a.b.c', qrSvg: '<svg/>' }; },
    });
    const region = await screen.findByRole('region', { name: 'Telefonunu bağla' });
    await user.click(await within(region).findByRole('button', { name: 'QR oluştur' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('img', { name: 'Telefonu bağlama QR kodu' })).toBeInTheDocument();
    now = { ...link, status: 'USED', usedAt: new Date().toISOString() };
    expect(await within(dialog).findByText('Telefon bağlandı.', {}, { timeout: 6000 })).toBeInTheDocument();
    expect(within(dialog).queryByRole('img')).not.toBeInTheDocument();
  }, 12_000);
});

describe('personelin gözünden görme', () => {
  afterEach(() => { vi.restoreAllMocks(); sessionStorage.clear(); });
  const VIEW = { viewToken: 'bakis', viewSessionId: 'vs', accountId: 'a', membershipId: ID, fullName: 'Ali Garson', expiresAt: new Date(Date.now() + 9e5).toISOString() };

  it('jeton yalnız yeni sekmeye yazılır; sekme engellenirse görüntüleme başlatılmaz', async () => {
    const user = userEvent.setup();
    const tab = { opener: {}, sessionStorage: { clear: vi.fn(), setItem: vi.fn() }, document: { title: '' }, location: { replace: vi.fn() }, close: vi.fn() };
    const opened = vi.spyOn(window, 'open').mockReturnValueOnce(null).mockReturnValue(tab as unknown as Window);
    const { api } = open({ [`GET ${PATH}/sessions`]: { items: [] }, [`GET ${PATH}/phone-link`]: { mode: 'LOGIN', link: null }, [`POST ${PATH}/view`]: VIEW });
    const button = await within(await screen.findByRole('region', { name: 'Personelin gözünden gör' })).findByRole('button', { name: 'Yeni sekmede aç' });
    await user.click(button);
    expect(await screen.findByText(/Yeni sekme engellendi/)).toBeInTheDocument();
    expect(api.find('POST', `${PATH}/view`)).toHaveLength(0);
    await user.click(button);
    await waitFor(() => expect(tab.location.replace).toHaveBeenCalledWith('/panel'));
    expect(opened).toHaveBeenLastCalledWith('about:blank', '_blank');
    expect(JSON.parse(tab.sessionStorage.setItem.mock.calls[0][1])).toMatchObject({ token: 'bakis', memberName: 'Ali Garson' });
    expect(JSON.stringify(localStorage)).not.toContain('bakis');
    expect(localStorage.getItem('ik.token')).toBe('tok');
  });

  it('şerit kişinin adını yazar; bitirme kendi ucuna gider', async () => {
    sessionStorage.setItem(VIEW_KEY, JSON.stringify({ token: 'bakis', accountId: signedIn.accountId, accountName: 'Ali Garson', memberName: 'Ali Garson', expiresAt: VIEW.expiresAt, sessionId: 'vs' }));
    const { api } = open({ 'POST /member-view/end': { endedAt: '2026-12-28T00:00:00Z' } });
    const strip = await screen.findByRole('region', { name: 'Salt okunur görüntüleme' });
    expect(strip).toHaveTextContent('Paneli Ali Garson gözünden, salt okunur görüyorsunuz.');
    await userEvent.click(within(strip).getByRole('button', { name: 'Görüntülemeyi bitir' }));
    await waitFor(() => expect(api.find('POST', '/member-view/end')).toHaveLength(1));
    expect(api.find('POST', '/platform-view/end')).toHaveLength(0);
    await waitFor(() => expect(sessionStorage.getItem(VIEW_KEY)).toBeNull());
    expect(localStorage.getItem('ik.token')).toBe('tok');
  });

  it.each([
    ['süresi dolmuş', JSON.stringify({ token: 'bakis', accountId: 'a', accountName: 'Ali Garson', memberName: 'Ali Garson', expiresAt: new Date(Date.now() - 1000).toISOString(), sessionId: 'vs' })],
    ['tarihi bozuk', JSON.stringify({ token: 'bakis', accountId: 'a', accountName: 'Ali Garson', memberName: 'Ali Garson', expiresAt: 'bozuk', sessionId: 'vs' })],
    ['okunamayan', '{'],
  ])('%s görüntüleme sekmesi yenilenince yöneticinin yazılabilir oturumuna geçmez', async (_ad, kayit) => {
    sessionStorage.setItem(VIEW_KEY, kayit);
    const { api } = open({});
    expect(await screen.findByRole('heading', { name: 'Görüntüleme bitti' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Panele dön' })).toHaveAttribute('href', '/panel');
    expect(screen.queryByRole('region', { name: 'Hesap ve rol' })).not.toBeInTheDocument();
    expect(api.calls).toHaveLength(0);
    expect(sessionStorage.getItem(VIEW_KEY)).toBeNull();
    expect(localStorage.getItem('ik.token')).toBe(signedIn.token);
    expect(window.location.pathname).toBe('/goruntuleme-bitti');
    window.history.replaceState(null, '', '/');
  });
});
