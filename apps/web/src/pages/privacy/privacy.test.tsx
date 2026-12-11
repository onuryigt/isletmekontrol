import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { ACCOUNT_ID, ownerAccess, reply, signedInRoutes, staffAccess } from '../../test/fakeApi';
import { renderApp } from '../../test/render';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const notRequested = { requested: false, requestedAt: null, requestedBy: null, deletionScheduledFor: null, graceDays: 30 };

describe('verilerim ve gizlilik', () => {
  it('personel kendi verisini indirebilir, hesap bölümlerini görmez', async () => {
    const { api } = renderApp('/m/verilerim', {
      ...signedIn,
      routes: { ...signedInRoutes(staffAccess()), 'GET /me/export': { user: {} } },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Verilerimi indir' }));
    await waitFor(() => expect(api.find('GET', '/me/export')).toHaveLength(1));
    expect(screen.queryByText('Hesabı kapat')).not.toBeInTheDocument();
  });

  it('kullanıcı hesabını parolayla siler ve girişe döner', async () => {
    const { api } = renderApp('/m/verilerim', {
      ...signedIn,
      routes: { ...signedInRoutes(staffAccess()), 'POST /me/delete': { deleted: true } },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Hesabımı sil' }));
    await userEvent.type(screen.getByLabelText(/Parola/), 'gizli-parola');
    await userEvent.click(screen.getByRole('button', { name: 'Kalıcı olarak sil' }));
    await waitFor(() => expect(api.find('POST', '/me/delete')[0]?.body).toEqual({ password: 'gizli-parola' }));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/giris'));
  });

  it('sahibi olduğu hesap varken silme hatasını gösterir', async () => {
    renderApp('/m/verilerim', {
      ...signedIn,
      routes: { ...signedInRoutes(staffAccess()), 'POST /me/delete': reply(403, { message: 'Sahibi olduğunuz bir hesap var.' }) },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Hesabımı sil' }));
    await userEvent.type(screen.getByLabelText(/Parola/), 'x');
    await userEvent.click(screen.getByRole('button', { name: 'Kalıcı olarak sil' }));
    expect(await screen.findByText('Sahibi olduğunuz bir hesap var.')).toBeInTheDocument();
  });

  it('sahip hesabı kapatma talebi verir', async () => {
    const { api } = renderApp('/panel/gizlilik', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /account/closure': notRequested,
        'GET /account/audit-logs': {
          items: [{ id: 'a1', action: 'role.updated', label: 'Rol değişti', entityType: 'ROLE', entityId: 'r', meta: null, actor: { id: 'u1', fullName: 'Ayşe Yılmaz', email: null }, ip: null, createdAt: '2026-12-10T09:00:00Z' }],
          nextBefore: null,
        },
        'POST /account/closure': { requested: true },
      },
    });
    expect(await screen.findByText('Rol değişti')).toBeInTheDocument();
    await userEvent.click(await screen.findByRole('button', { name: 'Hesabı kapat' }));
    await userEvent.type(screen.getByLabelText(/Hesabın adı/), 'Yılmaz Gıda');
    await userEvent.type(screen.getByLabelText(/^Parola/), 'parola123');
    await userEvent.click(screen.getByRole('button', { name: 'Kapatma talebi ver' }));
    await waitFor(() => expect(api.find('POST', '/account/closure')[0]?.body).toEqual({ password: 'parola123', confirmName: 'Yılmaz Gıda' }));
  });

  it('kapanmakta olan hesapta uyarı ve geri alma düğmesi görünür', async () => {
    const access = ownerAccess();
    access.account = { ...access.account, status: 'READ_ONLY', statusReason: 'CLOSING' };
    const { api } = renderApp('/panel/gizlilik', {
      ...signedIn,
      routes: {
        ...signedInRoutes(access),
        'GET /account/closure': { requested: true, requestedAt: '2026-12-10T09:00:00Z', requestedBy: 'Ayşe Yılmaz', deletionScheduledFor: '2027-01-09T09:00:00Z', graceDays: 30 },
        'GET /account/audit-logs': { items: [], nextBefore: null },
        'POST /account/closure/cancel': { requested: false },
      },
    });
    expect(await screen.findByText(/Kapatma talebini Gizlilik sayfasından geri alabilirsiniz/)).toBeInTheDocument();
    await userEvent.click(await screen.findByRole('button', { name: 'Kapatma talebini geri al' }));
    await waitFor(() => expect(api.find('POST', '/account/closure/cancel')).toHaveLength(1));
  });
});
