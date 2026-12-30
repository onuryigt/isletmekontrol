import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { MyAccountOverview, UserSessionList } from '../../../api/phase54';
import { ACCOUNT_ID, ownerAccess, reply, signedInRoutes, staffAccess, user } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';

const signedIn = { token: 'eski-jeton', accountId: ACCOUNT_ID };
const device = (label: string) => ({ browser: 'Chrome', os: 'Windows', kind: 'desktop', label });

function overview(over: Partial<MyAccountOverview> = {}): MyAccountOverview {
  return {
    user: { id: user.id, email: user.email, fullName: user.fullName, phone: null, emailVerified: true, phoneVerified: false, createdAt: '2026-01-01T00:00:00Z' },
    memberships: [{ accountId: ACCOUNT_ID, accountName: 'Yılmaz Gıda', roleName: 'Hesap Sahibi', isOwner: true, since: '2026-01-01T00:00:00Z' }],
    pendingEmailChange: null,
    security: { passwordChangedAt: null, openSessions: 2, currentSession: null, previousLoginAt: null },
    ...over,
  };
}

const sessions: UserSessionList = {
  currentSessionId: 's1',
  legacyToken: false,
  items: [
    { id: 's1', current: true, device: device('Chrome, Windows'), userAgent: null, ip: '10.0.0.1', lastIp: null, createdAt: '2026-12-01T08:00:00Z', lastSeenAt: '2026-12-13T08:00:00Z', expiresAt: '2027-01-01T00:00:00Z' },
    { id: 's2', current: false, device: device('Safari, iPhone'), userAgent: null, ip: '10.0.0.2', lastIp: null, createdAt: '2026-12-02T08:00:00Z', lastSeenAt: '2026-12-12T08:00:00Z', expiresAt: '2027-01-01T00:00:00Z' },
  ],
};

function routes(over: Record<string, unknown> = {}) {
  return {
    ...signedInRoutes(ownerAccess()),
    'GET /me/account': overview(),
    'GET /me/sessions': sessions,
    'GET /me/security-events': { items: [{ id: 'e1', kind: 'LOGIN', label: 'Giriş yapıldı', meta: null, ip: '10.0.0.1', device: device('Chrome, Windows'), createdAt: '2026-12-13T08:00:00Z' }] },
    ...over,
  };
}

describe('Hesabım (54. aşama)', () => {
  it('ad soyadı kaydeder ve üyelikleri listeler', async () => {
    const { api } = renderApp('/panel/hesabim', { ...signedIn, routes: routes({ 'PUT /me/profile': { fullName: 'Ayşe Kaya' } }) });
    const name = await screen.findByLabelText('Ad soyad');
    expect(screen.getByText(/Yılmaz Gıda/)).toBeInTheDocument();
    await userEvent.clear(name);
    await userEvent.type(name, 'Ayşe Kaya');
    await userEvent.click(screen.getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PUT', '/me/profile')).toHaveLength(1));
    expect(api.find('PUT', '/me/profile')[0].body).toEqual({ fullName: 'Ayşe Kaya' });
  });

  it('tanıtım e-postası izni açılıp kapanır; eski sunucuda bölüm yoktur', async () => {
    const on = overview();
    on.user.marketingEmails = true;
    const { api, unmount } = renderApp('/panel/hesabim', { ...signedIn, routes: routes({ 'GET /me/account': on, 'PUT /me/marketing-emails': { marketingEmails: false } }) });
    const box = await screen.findByRole('switch', { name: 'E-posta ile haber verin' });
    expect(box).toBeChecked();
    await userEvent.click(box);
    await waitFor(() => expect(api.find('PUT', '/me/marketing-emails')[0]?.body).toEqual({ enabled: false }));
    unmount();
    renderApp('/panel/hesabim', { ...signedIn, routes: routes() });
    await screen.findByLabelText('Ad soyad');
    expect(screen.queryByText('Yenilik ve kampanya e-postaları')).toBeNull();
  });

  it('parola değişince mevcut parolayı ister, yeni jetonu benimser ve kapanan oturumları söyler', async () => {
    const { api } = renderApp('/panel/hesabim?sekme=guvenlik', {
      ...signedIn,
      routes: routes({ 'POST /me/password': { accessToken: 'yeni-jeton', sessionId: 's9', closedSessions: 1 } }),
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Parolayı değiştir' }));
    const dialog = await screen.findByRole('dialog', { name: 'Parolayı değiştir' });
    await userEvent.type(within(dialog).getByLabelText('Yeni parola'), 'cokgizli123');
    await userEvent.type(within(dialog).getByLabelText('Yeni parola (tekrar)'), 'cokgizli123');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Parolayı değiştir' }));
    expect(within(dialog).getByText('Mevcut parolanızı yazın.')).toBeInTheDocument();
    expect(api.find('POST', '/me/password')).toHaveLength(0);

    await userEvent.type(within(dialog).getByLabelText('Mevcut parola'), 'eskiparola1');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Parolayı değiştir' }));
    await waitFor(() => expect(api.find('POST', '/me/password')).toHaveLength(1));
    expect(api.find('POST', '/me/password')[0].body).toEqual({ currentPassword: 'eskiparola1', newPassword: 'cokgizli123' });
    expect(await screen.findByText('Parolanız değişti. Diğer cihazlardaki 1 oturum kapatıldı.')).toBeInTheDocument();
    expect(localStorage.getItem('ik.token')).toBe('yeni-jeton');
  });

  it('yanlış mevcut parolada sunucunun iletisini gösterir, jeton değişmez', async () => {
    renderApp('/panel/hesabim?sekme=guvenlik', {
      ...signedIn,
      routes: routes({ 'POST /me/password': reply(400, { message: 'Mevcut parola yanlış.' }) }),
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Parolayı değiştir' }));
    const dialog = await screen.findByRole('dialog', { name: 'Parolayı değiştir' });
    await userEvent.type(within(dialog).getByLabelText('Mevcut parola'), 'yanlis-parola');
    await userEvent.type(within(dialog).getByLabelText('Yeni parola'), 'cokgizli123');
    await userEvent.type(within(dialog).getByLabelText('Yeni parola (tekrar)'), 'cokgizli123');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Parolayı değiştir' }));
    expect(await within(dialog).findByText('Mevcut parola yanlış.')).toBeInTheDocument();
    expect(localStorage.getItem('ik.token')).toBe('eski-jeton');
  });

  it('başka cihazdaki oturumu onayla kapatır; bu cihaz kapatılamaz', async () => {
    const { api } = renderApp('/panel/hesabim?sekme=guvenlik', {
      ...signedIn,
      routes: routes({ 'DELETE /me/sessions/s2': {}, 'POST /me/sessions/revoke-others': { revoked: 1 } }),
    });
    const list = await screen.findByRole('list', { name: 'Açık oturumlar' });
    expect(within(list).getByText('Bu cihaz')).toBeInTheDocument();
    expect(within(list).getAllByRole('button', { name: 'Kapat' })).toHaveLength(1);
    await userEvent.click(within(list).getByRole('button', { name: 'Kapat' }));
    const dialog = await screen.findByRole('dialog', { name: 'Oturum kapatılsın mı?' });
    expect(dialog).toHaveTextContent('Safari, iPhone');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Oturumu kapat' }));
    await waitFor(() => expect(api.find('DELETE', '/me/sessions/s2')).toHaveLength(1));

    expect(await screen.findByText(/Oturum kapatıldı/)).toBeInTheDocument();
    await userEvent.click(await screen.findByRole('button', { name: 'Diğer oturumları kapat' }));
    const all = await screen.findByRole('dialog', { name: 'Diğer oturumlar kapatılsın mı?' });
    await userEvent.click(within(all).getByRole('button', { name: 'Hepsini kapat' }));
    await waitFor(() => expect(api.find('POST', '/me/sessions/revoke-others')).toHaveLength(1));
    expect(await screen.findByText('1 oturum kapatıldı.')).toBeInTheDocument();
  });

  it('e-posta değişikliği parola ister; bekleyen değişiklikten vazgeçilebilir', async () => {
    const pending = { newEmail: 'yeni@ornek.com', requestedAt: '2026-12-13T08:00:00Z', expiresAt: '2026-12-14T08:00:00Z' };
    const { api } = renderApp('/panel/hesabim?sekme=guvenlik', {
      ...signedIn,
      routes: routes({ 'GET /me/account': overview({ pendingEmailChange: pending }), 'DELETE /me/email-change': {}, 'POST /me/email-change': { pendingEmail: 'diger@ornek.com' } }),
    });
    expect(await screen.findByText(/yeni@ornek.com adresine onay bağlantısı gönderildi/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Vazgeç' }));
    await waitFor(() => expect(api.find('DELETE', '/me/email-change')).toHaveLength(1));

    await userEvent.click(screen.getByRole('button', { name: 'Başka bir adres gir' }));
    const dialog = await screen.findByRole('dialog', { name: 'E-postayı değiştir' });
    await userEvent.type(within(dialog).getByLabelText('Yeni e-posta'), 'diger@ornek.com');
    await userEvent.type(within(dialog).getByLabelText('Mevcut parola'), 'parolam123');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Onay bağlantısı gönder' }));
    await waitFor(() => expect(api.find('POST', '/me/email-change')).toHaveLength(1));
    expect(api.find('POST', '/me/email-change')[0].body).toEqual({ newEmail: 'diger@ornek.com', currentPassword: 'parolam123' });
  });

  it('personel ekranında da açılır ve karneye bağlantı verir', async () => {
    renderApp('/m/hesabim', { ...signedIn, routes: { ...routes(), ...signedInRoutes(staffAccess()) } });
    expect(await screen.findByLabelText('Ad soyad')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Karnem/ })).toHaveAttribute('href', '/m/karnem');
  });

  it('çıkışta sunucudaki oturum da kapatılır', async () => {
    const { api } = renderApp('/panel/hesabim', { ...signedIn, routes: { ...routes(), 'POST /auth/logout': {} } });
    await screen.findByLabelText('Ad soyad');
    await userEvent.click(screen.getByRole('button', { name: 'Kullanıcı menüsü' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Çıkış yap' }));
    await waitFor(() => expect(api.find('POST', '/auth/logout')).toHaveLength(1));
    expect(api.find('POST', '/auth/logout')[0].headers.Authorization).toBe('Bearer eski-jeton');
    expect(localStorage.getItem('ik.token')).toBeNull();
  });
  it('Hesabım profil sekmesinde fotoğraf yüklenir ve onayla kaldırılır (53. aşamanın ucu)', async () => {
    let avatarUpdatedAt: string | null = null;
    const base = routes();
    const me = (base as Record<string, unknown>)['GET /me'] as { user: Record<string, unknown>; accounts: unknown[] };
    const { api } = renderApp('/panel/hesabim', {
      ...signedIn,
      routes: {
        ...base,
        'GET /me': () => ({ ...me, user: { ...me.user, avatarUpdatedAt } }),
        'POST /me/avatar': () => {
          avatarUpdatedAt = '2026-12-13T10:00:00.000Z';
          return { hasAvatar: true, avatarUpdatedAt };
        },
        'DELETE /me/avatar': () => {
          avatarUpdatedAt = null;
          return { hasAvatar: false, avatarUpdatedAt: null };
        },
        'GET /me/avatar': { status: 404, body: { message: 'yok' } },
      },
    });
    const section = await screen.findByRole('region', { name: 'Profil fotoğrafı' });
    await userEvent.upload(within(section).getByTestId('profil-foto'), new File(['x'], 'ben.webp', { type: 'image/webp' }));
    await userEvent.click(await within(section).findByRole('button', { name: 'Fotoğrafı kaldır' }));
    expect(api.find('POST', '/me/avatar')).toHaveLength(1);
    const dialog = await screen.findByRole('dialog', { name: 'Fotoğraf kaldırılsın mı?' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Kaldır' }));
    expect(await within(section).findByRole('button', { name: 'Fotoğraf yükle' })).toBeInTheDocument();
    expect(api.find('DELETE', '/me/avatar')).toHaveLength(1);
  });

  it('desteklenmeyen dosya türü gönderilmez', async () => {
    const { api } = renderApp('/panel/hesabim', { ...signedIn, routes: routes() });
    const section = await screen.findByRole('region', { name: 'Profil fotoğrafı' });
    await userEvent.upload(within(section).getByTestId('profil-foto'), new File(['x'], 'belge.gif', { type: 'image/gif' }), { applyAccept: false });
    expect(await within(section).findByText('Yalnız JPEG, PNG ya da WebP fotoğraf yüklenebilir.')).toBeInTheDocument();
    expect(api.find('POST', '/me/avatar')).toHaveLength(0);
  });
});

describe('e-posta değişikliği onay sayfası', () => {
  it('bağlantıyı açmak tek başına değiştirmez; düğmeye basınca onaylar', async () => {
    const { api } = renderApp('/eposta-degistir#anahtar-123', { routes: { 'POST /auth/email-change/confirm': { email: 'yeni@ornek.com' } } });
    const button = await screen.findByRole('button', { name: 'Adresimi değiştir' });
    expect(api.find('POST', '/auth/email-change/confirm')).toHaveLength(0);
    await userEvent.click(button);
    expect(await screen.findByText(/E-posta adresiniz yeni@ornek.com olarak değişti/)).toBeInTheDocument();
    expect(api.find('POST', '/auth/email-change/confirm')[0].body).toEqual({ token: 'anahtar-123' });
  });

  it('süresi dolmuş bağlantıda sunucunun iletisini gösterir', async () => {
    renderApp('/eposta-degistir#eski', { routes: { 'POST /auth/email-change/confirm': reply(400, { message: 'Bağlantının süresi dolmuş.' }) } });
    await userEvent.click(await screen.findByRole('button', { name: 'Adresimi değiştir' }));
    expect(await screen.findByText('Bağlantının süresi dolmuş.')).toBeInTheDocument();
  });
});
