import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { MyAccountOverview } from '../../../api/phase54';
import type { MyAccess } from '../../../api/types';
import { ACCOUNT_ID, ownerAccess, signedInRoutes, user } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';
import type { TwoFactorStatus } from './TwoFactorCard';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const overview: MyAccountOverview = {
  user: { id: user.id, email: user.email, fullName: user.fullName, phone: null, emailVerified: true, phoneVerified: false, createdAt: '2026-01-01T00:00:00Z' },
  memberships: [],
  pendingEmailChange: null,
  security: { passwordChangedAt: null, openSessions: 1, currentSession: null, previousLoginAt: null },
};
const off: TwoFactorStatus = { enabled: false, enabledAt: null, setupPending: false, backupCodesLeft: 0, trustedDevices: [], requiredBy: [] };
const on: TwoFactorStatus = {
  enabled: true,
  enabledAt: '2026-12-20T10:00:00Z',
  setupPending: false,
  backupCodesLeft: 2,
  trustedDevices: [{ id: 'd1', label: 'Chrome · macOS', ip: '10.0.0.1', createdAt: '2026-12-20T10:00:00Z', lastUsedAt: '2026-12-21T10:00:00Z', expiresAt: '2027-01-19T10:00:00Z' }],
  requiredBy: [],
};

function routes(access: MyAccess, over: Record<string, unknown> = {}) {
  return {
    ...signedInRoutes(access),
    'GET /me/account': overview,
    'GET /me/sessions': { currentSessionId: null, legacyToken: false, items: [] },
    'GET /me/security-events': { items: [] },
    ...over,
  };
}

describe('Hesabım: iki adımlı doğrulama (G10)', () => {
  it('kurulum: parola → QR ve anahtar → kod → yedek kodlar bir kez gösterilir', async () => {
    let status = off;
    const { api } = renderApp('/panel/hesabim?sekme=guvenlik', {
      ...signedIn,
      routes: routes(ownerAccess(), {
        'GET /me/two-factor': () => status,
        'POST /me/two-factor/setup': { secret: 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP', otpauthUri: 'otpauth://totp/x', qrSvg: '<svg></svg>' },
        'POST /me/two-factor/confirm': () => {
          status = { ...on, trustedDevices: [], backupCodesLeft: 10 };
          return { enabled: true, backupCodes: ['abcd-efgh', 'jkmn-pqrs'] };
        },
      }),
    });
    await userEvent.click(await screen.findByRole('button', { name: 'İki adımlı doğrulamayı aç' }));
    let dialog = screen.getByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText('Parola'), 'gizli');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Devam' }));
    expect(await within(dialog).findByRole('img', { name: 'Doğrulayıcı uygulama için QR kod' })).toBeInTheDocument();
    expect(within(dialog).getByTestId('totp-secret')).toHaveTextContent('JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP');
    const confirm = within(dialog).getByRole('button', { name: 'Aç' });
    expect(confirm).toBeDisabled();
    await userEvent.type(within(dialog).getByLabelText('Doğrulama kodu'), '123 456');
    await userEvent.click(confirm);
    dialog = await screen.findByRole('dialog', { name: 'Yedek kodlarınız' });
    expect(within(dialog).getByText('abcd-efgh')).toBeInTheDocument();
    expect(api.find('POST', '/me/two-factor/setup')[0].body).toEqual({ password: 'gizli' });
    expect(api.find('POST', '/me/two-factor/confirm')[0].body).toEqual({ code: '123456' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Yazdım, kapat' }));
    expect(await screen.findByText(/Kalan yedek kod: 10/)).toBeInTheDocument();
  });

  it('açıkken: az yedek kod uyarısı, hatırlanan cihazı kaldırma, kapatma parola ve kod ister', async () => {
    const { api } = renderApp('/panel/hesabim?sekme=guvenlik', {
      ...signedIn,
      routes: routes(ownerAccess(), { 'GET /me/two-factor': on, 'DELETE /me/two-factor/devices/d1': { ok: true }, 'POST /me/two-factor/disable': { enabled: false, blockedAccounts: 0 } }),
    });
    expect(await screen.findByText(/Yedek kodunuz azaldı/)).toBeInTheDocument();
    const devices = screen.getByRole('list', { name: 'Hatırlanan cihazlar' });
    expect(within(devices).getByText('Chrome · macOS')).toBeInTheDocument();
    await userEvent.click(within(devices).getByRole('button', { name: 'Kaldır' }));
    await waitFor(() => expect(api.find('DELETE', '/me/two-factor/devices/d1')).toHaveLength(1));
    await userEvent.click(screen.getByRole('button', { name: 'Kapat' }));
    const dialog = screen.getByRole('dialog');
    const submit = within(dialog).getByRole('button', { name: 'Kapat' });
    expect(submit).toBeDisabled();
    await userEvent.type(within(dialog).getByLabelText('Parola'), 'gizli');
    await userEvent.type(within(dialog).getByLabelText('Doğrulama kodu ya da yedek kod'), '654321');
    await userEvent.click(submit);
    await waitFor(() => expect(api.find('POST', '/me/two-factor/disable')[0]?.body).toEqual({ password: 'gizli', code: '654321' }));
  });

  it('rolü zorunlu kılan kişi panelde uyarı görür', async () => {
    const access: MyAccess = { ...ownerAccess(), twoFactor: { required: true, enabled: false } };
    renderApp('/panel/hesabim', { ...signedIn, routes: routes(access, { 'GET /me/two-factor': { ...off, requiredBy: [{ accountId: ACCOUNT_ID, accountName: 'Yılmaz Gıda', roleName: 'Müdür' }] } }) });
    expect(await screen.findByText(/için iki adımlı doğrulama zorunlu\. Açana kadar/)).toBeInTheDocument();
  });
});

describe('Roller: iki adımlı doğrulama zorunluluğu (G10)', () => {
  it('yalnız sahip görür; anahtar rolü zorunlu kılar ve kaç kişinin giremediğini gösterir', async () => {
    let required = false;
    const { api } = renderApp('/panel/roller', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /roles': [],
        'GET /permissions': [],
        'GET /roles/two-factor': () => [{ roleId: 'r2', name: 'Kasiyer', isOwner: false, required, members: 3, enabled: 1 }],
        'PUT /roles/r2/two-factor': (r: { body: { required: boolean } }) => {
          required = r.body.required;
          return { roleId: 'r2', name: 'Kasiyer', isOwner: false, required, members: 3, enabled: 1 };
        },
      },
    });
    const table = await screen.findByRole('table', { name: 'Rollere göre iki adımlı doğrulama' });
    expect(within(table).getByText('1/3 kişi açtı')).toBeInTheDocument();
    await userEvent.click(within(table).getByRole('switch', { name: 'Kasiyer için zorunlu' }));
    await waitFor(() => expect(api.find('PUT', '/roles/r2/two-factor')[0]?.body).toEqual({ required: true }));
    expect(await within(table).findByText('1/3 açtı, 2 kişi giremiyor')).toBeInTheDocument();
  });
});
