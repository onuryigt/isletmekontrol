import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { ACCOUNT_ID, ownerAccess, signedInRoutes, staffAccess } from '../../test/fakeApi';
import { renderApp } from '../../test/render';
import { visibleCards } from './StaffHome';

describe('personel mobil görünümü (V1)', () => {
  it('kartlar rolün izinlerine göre gösterilir', () => {
    expect(visibleCards(staffAccess()).map((c) => c.key)).toEqual(['attendance', 'shift', 'openShifts', 'availability', 'tasks', 'handover', 'leave']);
    const access = staffAccess();
    delete access.permissions.TASK_VIEW;
    delete access.permissions.LEAVE_REQUEST;
    expect(visibleCards(access).map((c) => c.key)).toEqual(['attendance', 'shift', 'openShifts', 'availability']);
  });

  it('personele selam, çalıştığı şube ve kartlarını gösterir', async () => {
    renderApp('/m', { token: 'tok', accountId: ACCOUNT_ID, routes: signedInRoutes(staffAccess()) });
    expect(await screen.findByRole('heading', { name: /Ayşe$/ })).toBeInTheDocument();
    expect(await screen.findByText('Yılmaz Kafe Kadıköy')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Vardiyam' })).toBeInTheDocument();
    expect(screen.queryByText('Yönetim paneli')).not.toBeInTheDocument();
  });

  it('yöneticiye panele dönüş kartı da gösterilir', async () => {
    renderApp('/m', { token: 'tok', accountId: ACCOUNT_ID, routes: signedInRoutes(ownerAccess()) });
    expect(await screen.findByText('Yönetim paneli')).toBeInTheDocument();
  });
});
