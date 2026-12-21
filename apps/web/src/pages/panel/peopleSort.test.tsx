import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { Member } from '../../api/types';
import { ACCOUNT_ID, BRANCH_ID, ownerAccess, signedInRoutes, STAFF_ROLE } from '../../test/fakeApi';
import { renderApp } from '../../test/render';
import { sortMembers } from './PeoplePage';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };

const member = (id: string, fullName: string, over: Partial<Member> = {}): Member => ({
  id,
  status: 'ACTIVE',
  user: { id: `u-${id}`, email: `${id}@ornek.com`, fullName, phone: null },
  role: { id: STAFF_ROLE, name: 'Personel', isOwner: false },
  units: [{ businessId: null, branchId: BRANCH_ID }],
  ...over,
});

const members: Member[] = [
  member('m-1', 'Zeynep Ak', { hiredOn: '2024-05-01' }),
  member('m-2', 'Çağla Er', { hiredOn: '2026-01-10', role: { id: 'r-k', name: 'Kasiyer', isOwner: false } }),
  member('m-3', 'Ali Can', { hiredOn: null }),
];
const names = (list: Member[]) => list.map((m) => m.user.fullName);

describe('kişi sıralaması', () => {
  it('ada, role ve işe giriş tarihine göre; tarihsizler sonda; varsayılan sırayı korur', () => {
    expect(names(sortMembers(members, 'default'))).toEqual(['Zeynep Ak', 'Çağla Er', 'Ali Can']);
    expect(names(sortMembers(members, 'name'))).toEqual(['Ali Can', 'Çağla Er', 'Zeynep Ak']);
    expect(names(sortMembers(members, 'nameDesc'))).toEqual(['Zeynep Ak', 'Çağla Er', 'Ali Can']);
    expect(names(sortMembers(members, 'role'))).toEqual(['Çağla Er', 'Ali Can', 'Zeynep Ak']);
    expect(names(sortMembers(members, 'hiredNew'))).toEqual(['Çağla Er', 'Zeynep Ak', 'Ali Can']);
    expect(names(sortMembers(members, 'hiredOld'))).toEqual(['Zeynep Ak', 'Çağla Er', 'Ali Can']);
  });

  it('listede "Sırala" seçimi kartların sırasını değiştirir', async () => {
    renderApp('/panel/kisiler', { ...signedIn, routes: { ...signedInRoutes(ownerAccess()), 'GET /members': members } });
    const order = () =>
      within(screen.getByRole('list', { name: 'Ekip' }))
        .getAllByRole('button', { name: /kartını aç/ })
        .map((b) => b.getAttribute('aria-label')?.replace(/ kartını aç.*/, ''));
    await screen.findByRole('list', { name: 'Ekip' });
    expect(order()).toEqual(['Zeynep Ak', 'Çağla Er', 'Ali Can']);
    await userEvent.click(screen.getByRole('combobox', { name: 'Sırala' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Ad (A–Z)' }));
    expect(order()).toEqual(['Ali Can', 'Çağla Er', 'Zeynep Ak']);
  });
});
