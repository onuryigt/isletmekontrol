/** Kişiler listesinde toplu işlem: docs/sozlesme/yonetici-oturum-yonetimi.md 2. */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';

import type { Member } from '../../api/types';
import { ACCOUNT_ID, BRANCH_ID, ownerAccess, signedInRoutes, STAFF_ROLE } from '../../test/fakeApi';
import { renderApp } from '../../test/render';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const member = (id: string, fullName: string, over: Partial<Member> = {}): Member => ({
  id, status: 'ACTIVE', version: `v-${id}`, user: { id: `u-${id}`, email: `${id}@ornek.com`, fullName, phone: null },
  role: { id: STAFF_ROLE, name: 'Personel', isOwner: false }, units: [{ businessId: null, branchId: BRANCH_ID }], ...over,
});
const list = [member('m-1', 'Ayşe Yılmaz'), member('m-2', 'Can Demir'), member('m-3', 'Sahip Kişi', { role: { id: 'r-o', name: 'Hesap sahibi', isOwner: true } })];

it('seçilenler sürümleriyle gider; atlanan kişi nedeniyle yazılır', async () => {
  const user = userEvent.setup();
  const { api } = renderApp('/panel/kisiler', { ...signedIn, routes: {
    ...signedInRoutes(ownerAccess()), 'GET /members': list,
    'POST /members/bulk': { done: 1, unchanged: 0, skipped: 1, items: [{ id: 'm-1', result: 'DONE', version: 'v2' }, { id: 'm-2', result: 'SKIPPED', code: 'MEMBER_CHANGED', message: 'Kişi başka bir ekranda değişti.' }] },
  } });
  await user.click(await screen.findByRole('button', { name: 'Toplu işlem' }));
  const bar = screen.getByRole('group', { name: 'Toplu işlem' });
  expect(within(bar).getByRole('button', { name: 'Pasife al' })).toBeDisabled();
  await user.click(screen.getByRole('checkbox', { name: 'Ayşe Yılmaz' }));
  expect(within(bar).getByText('1 kişi seçildi')).toBeInTheDocument();
  // Hesap sahibi "Listedekileri seç" ile de seçilmez.
  await user.click(within(bar).getByRole('button', { name: 'Listedekileri seç' }));
  expect(within(bar).getByText('2 kişi seçildi')).toBeInTheDocument();
  await user.click(within(bar).getByRole('button', { name: 'Pasife al' }));
  await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Pasife al' }));
  await waitFor(() => expect(api.find('POST', '/members/bulk')).toHaveLength(1));
  expect(api.find('POST', '/members/bulk')[0].body).toEqual({ action: 'DISABLE', members: [{ id: 'm-1', expectedVersion: 'v-m-1' }, { id: 'm-2', expectedVersion: 'v-m-2' }] });
  const skipped = await screen.findByRole('list', { name: 'Atlananlar' });
  expect(skipped).toHaveTextContent('Can Demir: Kişi başka bir ekranda değişti.');
  await user.click(screen.getByRole('button', { name: 'Tamam' }));
  expect(await screen.findByRole('button', { name: 'Toplu işlem' })).toBeInTheDocument();
});

it('sürüm göndermeyen eski sunucuda toplu işlem görünmez', async () => {
  renderApp('/panel/kisiler', { ...signedIn, routes: { ...signedInRoutes(ownerAccess()), 'GET /members': list.map((m) => ({ ...m, version: undefined })) } });
  await screen.findByText('Ayşe Yılmaz');
  expect(screen.queryByRole('button', { name: 'Toplu işlem' })).not.toBeInTheDocument();
});
