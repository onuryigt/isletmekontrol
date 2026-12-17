import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { accountSummary, ownerAccess, reply, type Route, user } from '../../test/fakeApi';
import { renderApp } from '../../test/render';
import { PLATFORM_SESSION_KEY, type PlatformRole } from './platformApi';

const path = '/platform/staff';
const member = { userId: 'member1', email: 'destek@example.com', role: 'SUPPORT', disabled: false, twoFactorEnabled: true, lastSessionAt: null };
const admin = { ...member, userId: 'owner', email: 'admin@example.com', role: 'ADMIN' };
const disabled = { ...member, userId: 'member2', email: 'ekip@example.com', role: 'OPERATIONS', disabled: true, twoFactorEnabled: false };

function show(role: PlatformRole, extra: Record<string, Route> = {}) {
  return renderApp('/yonetim/ekip', { token: 'tok', routes: {
    'GET /me': { user, accounts: [accountSummary(ownerAccess())] },
    'GET /platform/me': { isPlatformAdmin: true, role, twoFactorEnabled: true, sessionMinutes: 120 },
    ['GET ' + path]: { items: [member, admin, disabled] },
    ['POST ' + path]: { ok: true },
    ['PATCH ' + path + '/member1']: { ok: true },
    ['PATCH ' + path + '/member2']: { ok: true },
    ...extra,
  } });
}
beforeEach(() => sessionStorage.setItem(PLATFORM_SESSION_KEY, JSON.stringify({ token: 'psess', expiresAt: new Date(Date.now() + 60000).toISOString() })));
afterEach(() => sessionStorage.clear());

it.each(['SUPPORT', 'OPERATIONS'] as const)('ekip listesi %s rolüne kapalı', async role => {
  const { api } = show(role);
  await screen.findByText('Bu sayfa için yetkiniz yok.');
  expect(screen.queryByRole('link', { name: 'Ekip' })).toBeNull();
  expect(api.find('GET', path)).toHaveLength(0);
  expect(screen.queryByText(member.email)).toBeNull();
});

it('yönetici değiştirilemez, iki alt rol sunulur ve e-posta onaydan sonra gönderilir', async () => {
  const { api } = show('ADMIN');
  const owner = await screen.findByRole('article', { name: admin.email });
  expect(within(owner).queryByRole('button')).toBeNull();
  const selector = screen.getByRole('combobox');
  expect(within(selector).queryByText('Yönetici')).toBeNull();
  fireEvent.change(selector, { target: { value: 'OPERATIONS' } });
  const email = screen.getByRole('textbox');
  fireEvent.change(email, { target: { value: member.email } });
  expect(screen.getByText('Yetkiyi incele')).toBeDisabled();
  fireEvent.change(email, { target: { value: 'Can@example.com' } });
  fireEvent.click(screen.getByText('Yetkiyi incele'));
  expect(api.find('POST', path)).toHaveLength(0);
  const dialog = within(await screen.findByRole('dialog'));
  expect(dialog.getByText(/can@example.com/)).toHaveTextContent('Müşteri operasyonları');
  fireEvent.click(dialog.getByText('Üyeyi ekle'));
  await screen.findByText('Ekip erişimi güncellendi.');
  const request = api.find('POST', path)[0];
  expect(request.body).toEqual({ email: 'can@example.com', role: 'OPERATIONS' });
  expect(request.headers['X-Platform-Session']).toBe('psess');
  expect(request.headers['X-Account-Id']).toBeUndefined();
  await waitFor(() => expect(api.find('GET', path).length).toBeGreaterThan(1));
});

it.each([
  ['Görevi değiştir', member, { role: 'OPERATIONS' }],
  ['Erişimi kapat', member, { disabled: true }],
  ['Erişimi aç', disabled, { disabled: false }],
  ['Oturumları kapat', member, { revokeSessions: true }],
] as const)('%s işlemi onay ve seçilen kullanıcı ile sınırlı', async (action, target, expected) => {
  const { api } = show('ADMIN');
  const row = within(await screen.findByRole('article', { name: target.email }));
  fireEvent.click(row.getByText(action));
  const url = path + '/' + target.userId;
  expect(api.find('PATCH', url)).toHaveLength(0);
  const dialog = await screen.findByRole('dialog');
  expect(dialog).toHaveTextContent(target.email);
  fireEvent.click(within(dialog).getByText(action));
  await waitFor(() => expect(api.find('PATCH', url)).toHaveLength(1));
  const request = api.find('PATCH', url)[0];
  expect(request.body).toEqual(expected);
  expect(request.headers['X-Platform-Session']).toBe('psess');
});

it('başarısız güncellemede başarı göstermez, vazgeçince tekrar denemez', async () => {
  const url = path + '/member1';
  const { api } = show('ADMIN', { ['PATCH ' + url]: reply(409, { message: 'Ekip kaydı değişti.' }) });
  fireEvent.click(within(await screen.findByRole('article', { name: member.email })).getByText('Erişimi kapat'));
  fireEvent.click(within(await screen.findByRole('dialog')).getByText('Erişimi kapat'));
  await screen.findByText('Ekip kaydı değişti.');
  expect(screen.queryByText('Ekip erişimi güncellendi.')).toBeNull();
  fireEvent.click(screen.getByText('Vazgeç'));
  expect(api.find('PATCH', url)).toHaveLength(1);
});
