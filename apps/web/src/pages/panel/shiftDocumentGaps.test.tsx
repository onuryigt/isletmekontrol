import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { addDays, dayKey, startOfWeek } from '../../lib/format';
import { ACCOUNT_ID, BRANCH_ID, ownerAccess, signedInRoutes } from '../../test/fakeApi';
import '../../test/gunOrtasi';
import { renderApp } from '../../test/render';

const monday = dayKey(startOfWeek(new Date()));
const thursday = dayKey(addDays(startOfWeek(new Date()), 3));
const row = (i: number, expiresOn: string | null) => ({ membershipId: `m-${i}`, personName: `Kişi ${i}`, typeId: 't1', typeName: 'Hijyen belgesi', expiresOn, days: [thursday] });
const open = (rows: unknown[], access = ownerAccess()) =>
  renderApp('/panel/vardiya', {
    token: 'tok',
    accountId: ACCOUNT_ID,
    routes: {
      ...signedInRoutes(access),
      'GET /shifts': [],
      [`GET /branches/${BRANCH_ID}/staff`]: [{ membershipId: 'm-1', fullName: 'Kişi 1', roleName: 'Personel' }],
      'GET /personnel/documents/shift-gaps': { branchId: BRANCH_ID, weekStart: monday, rows },
    },
  });

describe('vardiya haftasında belgesi geçerli olmayanlar', () => {
  it('kişi, belge ve ilk vardiya yazılır; kişinin belgelerine götürür; uzun liste açılır', async () => {
    const { api } = open([row(1, '2026-01-05'), row(2, null), ...[3, 4, 5, 6].map((i) => row(i, null))]);
    const list = await screen.findByRole('list', { name: 'Belgesi geçerli olmayanlar' });
    expect(screen.getByText(/Bu hafta 6 kişi zorunlu belgesi geçerli olmadan çalışacak/)).toBeInTheDocument();
    const items = within(list).getAllByRole('listitem');
    expect(items).toHaveLength(5);
    expect(items[0]).toHaveTextContent(/Kişi 1Hijyen belgesi son günü .*2026; belgesiz ilk vardiyası .*Perşembe/);
    expect(items[1]).toHaveTextContent(/Hijyen belgesi kayıtlı değil; ilk vardiyası/);
    expect(within(items[0]).getByRole('link', { name: 'Kişi 1' })).toHaveAttribute('href', '/panel/kisiler/m-1?sekme=belgeler');
    await userEvent.click(screen.getByRole('button', { name: '1 satır daha' }));
    expect(within(list).getAllByRole('listitem')).toHaveLength(6);
    const q = api.find('GET', '/personnel/documents/shift-gaps')[0].query;
    expect([q.get('branchId'), q.get('weekStart')]).toEqual([BRANCH_ID, monday]);
  });

  it('özlük dosyasını göremeyen için sorulmaz', async () => {
    const access = ownerAccess();
    access.role.isOwner = false;
    delete access.permissions.PERSONNEL_VIEW;
    const { api } = open([row(1, null)], access);
    await screen.findByRole('button', { name: 'Sonraki hafta' });
    expect(api.find('GET', '/personnel/documents/shift-gaps')).toHaveLength(0);
    expect(screen.queryByRole('list', { name: 'Belgesi geçerli olmayanlar' })).not.toBeInTheDocument();
  });
});
