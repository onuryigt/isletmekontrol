import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it } from 'vitest';

import { ACCOUNT_ID, BUSINESS_ID, BRANCH_ID, FakeRequest, accountSummary, ownerAccess, user } from '../../test/fakeApi';
import { renderApp } from '../../test/render';
import { PLATFORM_SESSION_KEY } from './platformApi';

const row = {
  id: BRANCH_ID, label: 'Destek görüntülemesi', action: 'view.started', createdAt: '2026-02-11T11:55:00Z',
  actor: { id: BUSINESS_ID, email: 'teknik@example.org', fullName: 'Beril Kaya' }, reason: 'Bağlantı sorunu',
  accountId: ACCOUNT_ID, targetType: 'view_session', targetId: BRANCH_ID,
  meta: { minutes: 15, sensitive: { accessToken: 'secret-value' } },
};
function setup(search = '', role = 'ADMIN') {
  sessionStorage.setItem(PLATFORM_SESSION_KEY, JSON.stringify({ token: 'platform', expiresAt: new Date(Date.now() + 600000).toISOString() }));
  return renderApp('/yonetim/kayit' + search, { token: 'tok', routes: {
    'GET /me': { user, accounts: [accountSummary(ownerAccess())] },
    'GET /platform/me': { isPlatformAdmin: true, role, twoFactorEnabled: true, sessionMinutes: 120 },
    'GET /platform/audit': ({ query }: FakeRequest) => query.has('before')
      ? { items: [{ ...row, id: BUSINESS_ID, reason: 'Diğer çağrı' }], nextBefore: null, nextBeforeId: null }
      : { items: [row], actions: { 'view.started': row.label }, nextBefore: row.createdAt, nextBeforeId: row.id },
  } });
}
afterEach(() => sessionStorage.clear());

it('hesap süzgecini korur, aynı zamandaki olaylarda ikinci imleci gönderir ve personel geçmişine geçer', async () => {
  const { api } = setup('?accountId=' + ACCOUNT_ID);
  const more = await screen.findByRole('button', { name: 'Daha eski kayıtlar' });
  await userEvent.click(more);
  await screen.findByText('Diğer çağrı');
  const calls = api.find('GET', '/platform/audit');
  expect(Object.fromEntries(calls[1].query)).toMatchObject({ before: row.createdAt, beforeId: row.id, accountId: ACCOUNT_ID });
  await userEvent.click(screen.getByText('Bağlantı sorunu'));
  const dialog = within(await screen.findByRole('dialog'));
  expect(dialog.getByRole('link', { name: 'Hesabı aç' })).toHaveAttribute('href', '/yonetim/hesaplar/' + ACCOUNT_ID);
  expect(dialog.queryByText(/secret-value/)).toBeNull();
  await userEvent.click(dialog.getByText('Bu personelin işlemleri'));
  await waitFor(() => expect(api.find('GET', '/platform/audit').at(-1)?.query.get('actorId')).toBe(BUSINESS_ID));
});

it('geçersiz hedefi API’ye göndermez, yerel bitiş gününün tamamını kapsar', async () => {
  const { api } = setup('?targetId=bad');
  await screen.findByText(/geçerli bir UUID/);
  expect(api.find('GET', '/platform/audit')).toHaveLength(0);
  fireEvent.change(screen.getByLabelText('Hedef kimliği'), { target: { value: BRANCH_ID } });
  fireEvent.change(screen.getByLabelText('Bitiş (dahil)'), { target: { value: '2026-02-11' } });
  await userEvent.click(screen.getByText('Filtrele'));
  await screen.findByText('Bağlantı sorunu');
  expect(Object.fromEntries(api.find('GET', '/platform/audit')[0].query)).toMatchObject({
    targetId: BRANCH_ID, until: new Date(2026, 1, 12).toISOString(),
  });
});

it('teknik destek doğrudan adresle bile kayıtları istemez', async () => {
  const { api } = setup('', 'SUPPORT');
  await screen.findByText(/Bu sayfa için yetkiniz yok/);
  expect(api.find('GET', '/platform/audit')).toHaveLength(0);
});
