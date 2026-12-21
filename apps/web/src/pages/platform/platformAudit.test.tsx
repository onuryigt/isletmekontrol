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
const NAME = 'Kahve Durağı';
function setup(search = '', role = 'ADMIN') {
  sessionStorage.setItem(PLATFORM_SESSION_KEY, JSON.stringify({ token: 'platform', expiresAt: new Date(Date.now() + 600000).toISOString() }));
  return renderApp('/yonetim/kayit' + search, { token: 'tok', routes: {
    'GET /me': { user, accounts: [accountSummary(ownerAccess())] },
    'GET /platform/me': { isPlatformAdmin: true, role, twoFactorEnabled: true, sessionMinutes: 120 },
    'GET /platform/audit': ({ query }: FakeRequest) => query.has('before')
      ? { items: [{ ...row, id: BUSINESS_ID, reason: 'Diğer çağrı', accountName: NAME }], nextBefore: null, nextBeforeId: null }
      : {
        items: [{ ...row, accountName: NAME }], actions: { 'view.started': row.label }, nextBefore: row.createdAt, nextBeforeId: row.id,
        account: query.get('accountId') ? { id: query.get('accountId'), name: NAME } : null,
      },
    'GET /platform/accounts': { items: [{ id: ACCOUNT_ID, name: NAME, status: 'ACTIVE' }], total: 1, limit: 10, offset: 0 },
    ['GET /platform/accounts/' + ACCOUNT_ID + '/audit-trail']: ({ query }: FakeRequest) => ({
      items: [{
        id: BRANCH_ID, action: 'member.updated', label: 'Kişinin rolü değişti', entityType: 'member', entityId: null,
        meta: { name: 'Ayşe Kasiyer' }, actor: { id: BUSINESS_ID, fullName: 'Mert Sahip', email: null },
        branch: null, ip: null, createdAt: '2026-02-10T09:00:00Z',
      }],
      nextBefore: null, actions: query.has('before') ? undefined : { 'member.updated': 'Kişinin rolü değişti' },
    }),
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

it('müşteri seçince kayıt o müşteriye süzülür, adı görünür, tek tıkla tüm sisteme dönülür', async () => {
  const { api } = setup();
  // Tüm sistem görünümünde satırda işletme adı görünür.
  expect(await screen.findByText(NAME)).toBeInTheDocument();
  expect(screen.getByTestId('audit-scope')).toHaveTextContent('Tüm sistem');
  expect(api.find('GET', '/platform/audit')[0].query.has('accountId')).toBe(false);
  await userEvent.type(screen.getByLabelText('Müşteri seç'), 'Kahve');
  await userEvent.click(await screen.findByRole('option', { name: NAME }));
  await waitFor(() => expect(api.find('GET', '/platform/audit').at(-1)?.query.get('accountId')).toBe(ACCOUNT_ID));
  expect(api.find('GET', '/platform/accounts').at(-1)?.query.get('q')).toBe('Kahve');
  expect(screen.getByTestId('audit-scope')).toHaveTextContent(NAME);
  expect(screen.queryByLabelText('Hesap kimliği')).toBeNull();
  await userEvent.click(screen.getByRole('button', { name: 'Tüm sisteme dön' }));
  await waitFor(() => expect(screen.getByTestId('audit-scope')).toHaveTextContent('Tüm sistem'));
  expect(api.find('GET', '/platform/audit').at(-1)?.query.has('accountId')).toBe(false);
});

it('adresteki müşteriyi okur; çalışanlar sekmesi müşterinin kendi kaydını yönetim ucundan ister', async () => {
  const { api } = setup('?accountId=' + ACCOUNT_ID);
  await waitFor(() => expect(screen.getByTestId('audit-scope')).toHaveTextContent(NAME));
  expect(api.find('GET', '/platform/audit')[0].query.get('accountId')).toBe(ACCOUNT_ID);
  const trail = '/platform/accounts/' + ACCOUNT_ID + '/audit-trail';
  expect(api.find('GET', trail)).toHaveLength(0);
  await userEvent.click(screen.getByRole('tab', { name: 'Müşterinin çalışanları' }));
  expect(await screen.findByText('Ayşe Kasiyer')).toBeInTheDocument();
  expect(screen.getByText('Mert Sahip')).toBeInTheDocument();
  expect(api.find('GET', trail)).toHaveLength(1);
  const audits = api.find('GET', '/platform/audit').length;
  await userEvent.click(screen.getByRole('tab', { name: 'Ekibimizin işlemleri' }));
  expect(await screen.findByText('Bağlantı sorunu')).toBeInTheDocument();
  expect(api.find('GET', trail)).toHaveLength(1);
  expect(api.find('GET', '/platform/audit').length).toBeGreaterThanOrEqual(audits);
});

it('tüm sistem görünümünde sekme yoktur', async () => {
  setup();
  await screen.findByText('Bağlantı sorunu');
  expect(screen.queryByRole('tab')).toBeNull();
});
