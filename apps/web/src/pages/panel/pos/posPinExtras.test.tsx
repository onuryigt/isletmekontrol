/** D1b (A·P-129, §7.1): davette satış ekranı PIN'i ve kişinin kendi PIN'ini Hesabım'dan değiştirmesi. */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { MyAccess, Role } from '../../../api/types';
import { ACCOUNT_ID, BRANCH_ID, ownerAccess, signedInRoutes, staffAccess, STAFF_ROLE, user } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const role = (sell: boolean): Role => ({
  id: STAFF_ROLE,
  name: 'Personel',
  description: null,
  isOwner: false,
  templateKey: 'STAFF',
  permissions: [{ permission: 'SHIFT_VIEW', scope: 'OWN' }, ...(sell ? [{ permission: 'POS_SELL', scope: 'BRANCH' as const }] : [])],
  _count: { memberships: 0 },
});
const posOwner = (): MyAccess => ({ ...ownerAccess(), permissions: { ...ownerAccess().permissions, POS_MANAGE: 'ACCOUNT', POS_SELL: 'ACCOUNT' }, modules: { POS: true } }) as MyAccess;
const created = { id: 'i1', email: 'ayse@ornek.com', expiresAt: '2026-12-20T00:00:00Z', token: `${ACCOUNT_ID}.i1.gizli` };

describe('davette satış ekranı PIN\'i', () => {
  it('satış yetkili rolde isteğe bağlı PIN gizli alanla gönderilir; kolay PIN reddedilir', async () => {
    const { api } = renderApp('/panel/kisiler', { ...signedIn, routes: { ...signedInRoutes(posOwner()), 'GET /roles': [role(true)], 'POST /invitations': created } });
    await userEvent.click(await screen.findByRole('button', { name: 'Kişi davet et' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText('E-posta'), 'ayse@ornek.com');
    const pin = within(dialog).getByLabelText(/Satış ekranı PIN'i/);
    expect(pin).toHaveAttribute('type', 'password');
    await userEvent.type(pin, '1234');
    expect(within(dialog).getByText(/ardışık/)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Davet oluştur' })).toBeDisabled();
    await userEvent.clear(pin);
    await userEvent.type(pin, '3691');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Davet oluştur' }));
    await waitFor(() => expect(api.find('POST', '/invitations')).toHaveLength(1));
    expect(api.find('POST', '/invitations')[0].body).toEqual({ email: 'ayse@ornek.com', roleId: STAFF_ROLE, units: [{ branchId: BRANCH_ID }], posPin: '3691' });
    await screen.findByLabelText('Davet bağlantısı');
    expect(document.body.textContent).not.toContain('3691');
  });

  it('rolde satış yetkisi yoksa PIN alanı çıkmaz ve gönderilmez', async () => {
    const { api } = renderApp('/panel/kisiler', { ...signedIn, routes: { ...signedInRoutes(posOwner()), 'GET /roles': [role(false)], 'POST /invitations': created } });
    await userEvent.click(await screen.findByRole('button', { name: 'Kişi davet et' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).queryByLabelText(/Satış ekranı PIN'i/)).not.toBeInTheDocument();
    await userEvent.type(within(dialog).getByLabelText('E-posta'), 'ayse@ornek.com');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Davet oluştur' }));
    await waitFor(() => expect(api.find('POST', '/invitations')).toHaveLength(1));
    expect(api.find('POST', '/invitations')[0].body).not.toHaveProperty('posPin');
  });

  it.each(['POS_APPROVE', 'POS_MANAGE'])('%s taşıyan rolde PIN alanı yerine açıklama çıkar; önce yazılan PIN gönderilmez', async (permission) => {
    const manager: Role = { ...role(true), id: 'r-mudur', name: 'Müdür', templateKey: null, permissions: [...role(true).permissions, { permission, scope: 'BRANCH' }] };
    const { api } = renderApp('/panel/kisiler', { ...signedIn, routes: { ...signedInRoutes(posOwner()), 'GET /roles': [role(true), manager], 'POST /invitations': created } });
    await userEvent.click(await screen.findByRole('button', { name: 'Kişi davet et' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText('E-posta'), 'ayse@ornek.com');
    await userEvent.type(within(dialog).getByLabelText(/Satış ekranı PIN'i/), '3691');
    await userEvent.click(within(dialog).getByRole('combobox', { name: 'Rol' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Müdür' }));
    expect(within(dialog).queryByLabelText(/Satış ekranı PIN'i/)).not.toBeInTheDocument();
    expect(within(dialog).getByText("Bu roldeki kişi satış ekranı PIN'ini kendisi belirler (Hesabım sayfasından).")).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Davet oluştur' }));
    await waitFor(() => expect(api.find('POST', '/invitations')).toHaveLength(1));
    expect(api.find('POST', '/invitations')[0].body).not.toHaveProperty('posPin');
  });
});

describe('Hesabım: kendi PIN\'im', () => {
  const overview = {
    user: { id: user.id, email: user.email, fullName: user.fullName, phone: null, emailVerified: true, phoneVerified: false, createdAt: '2026-01-01T00:00:00Z' },
    memberships: [],
    pendingEmailChange: null,
    security: { passwordChangedAt: null, openSessions: 1, currentSession: null, previousLoginAt: null },
  };
  it('personel kendi profilinden PIN\'ini değiştirir; PIN gösterilmez', async () => {
    const access = { ...staffAccess(), permissions: { ...staffAccess().permissions, POS_SELL: 'OWN' }, modules: { POS: true } } as MyAccess;
    const { api } = renderApp('/m/hesabim', {
      ...signedIn,
      routes: { ...signedInRoutes(access), 'GET /me/account': overview, 'GET /pos/me/pin': { hasPin: true, pinSetAt: '2026-12-01T09:00:00Z', lastUsedAt: null, locked: false }, 'PUT /pos/me/pin': { ok: true } },
    });
    const card = await screen.findByRole('region', { name: "Satış ekranı PIN'i" });
    expect(await within(card).findByText('PIN belirlendi')).toBeInTheDocument();
    await userEvent.click(within(card).getByRole('button', { name: "PIN'imi değiştir" }));
    const dialog = await screen.findByRole('dialog');
    const inputs = dialog.querySelectorAll('input');
    inputs.forEach((i) => expect(i).toHaveAttribute('type', 'password'));
    await userEvent.type(inputs[0], '4826');
    await userEvent.type(inputs[1], '4826');
    await userEvent.click(within(dialog).getByRole('button', { name: "PIN'i kaydet" }));
    await waitFor(() => expect(api.find('PUT', '/pos/me/pin')).toHaveLength(1));
    expect(api.find('PUT', '/pos/me/pin')[0].body).toEqual({ pin: '4826' });
    expect(await screen.findByText(/PIN'iniz kaydedildi/)).toBeInTheDocument();
    expect(document.body.textContent).not.toContain('4826');
  });

  it('satış ekranı yetkisi yoksa kart görünmez', async () => {
    const { api } = renderApp('/m/hesabim', { ...signedIn, routes: { ...signedInRoutes({ ...staffAccess(), modules: { POS: true } } as MyAccess), 'GET /me/account': overview } });
    expect(await screen.findByRole('tab', { name: /Profil/ })).toBeInTheDocument();
    await screen.findByDisplayValue(user.fullName);
    expect(screen.queryByRole('region', { name: "Satış ekranı PIN'i" })).not.toBeInTheDocument();
    expect(api.find('GET', '/pos/me/pin')).toHaveLength(0);
  });
});
