import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { PermissionDef, Role } from '../../api/types';
import { ACCOUNT_ID, BRANCH_ID, ownerAccess, signedInRoutes, staffAccess, STAFF_ROLE } from '../../test/fakeApi';
import { renderApp } from '../../test/render';
import { branchBody, parseCoord, validateBranch } from './BranchesPage';
import { breakTypeBody } from './BreaksPanel';
import { businessBody } from './BusinessesPage';
import { inviteLink } from './PeoplePage';
import { scopeOptions } from './RolesPage';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };

const staffRole: Role = {
  id: STAFF_ROLE,
  name: 'Personel',
  description: 'Kendi vardiyasını, görevlerini ve mesaisini görür.',
  isOwner: false,
  templateKey: 'STAFF',
  permissions: [{ permission: 'SHIFT_VIEW', scope: 'OWN' }],
  _count: { memberships: 0 },
};

describe('yönetim paneli', () => {
  it('menüde yalnızca yetkili olunan bölümler görünür', async () => {
    const access = ownerAccess();
    delete access.permissions.ROLE_VIEW;
    access.role.isOwner = false;
    renderApp('/panel', { ...signedIn, routes: signedInRoutes(access) });
    // Dar ekranda menü çekmecesi düğmeyle açılır.
    await userEvent.click(await screen.findByRole('button', { name: 'Menüyü aç' }));
    const nav = await screen.findByRole('navigation', { name: 'Ana menü' });
    expect(within(nav).getByText('Kişiler')).toBeInTheDocument();
    expect(within(nav).queryByText('Roller ve izinler')).not.toBeInTheDocument();
  });

  it('yönetim yetkisi olmayan personel panele giremez, mobil görünüme gider', async () => {
    renderApp('/panel/kisiler', { ...signedIn, routes: signedInRoutes(staffAccess()) });
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/m'));
  });

  it('yeni işletme ekler', async () => {
    const { api } = renderApp('/panel/isletmeler', {
      ...signedIn,
      routes: { ...signedInRoutes(ownerAccess()), 'POST /businesses': { id: 'yeni' } },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'İşletme ekle' }));
    await userEvent.type(screen.getByLabelText('İşletme adı'), 'Yılmaz Pastane');
    await userEvent.click(screen.getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('POST', '/businesses')).toHaveLength(1));
    expect(api.find('POST', '/businesses')[0].body).toEqual({ name: 'Yılmaz Pastane', currency: 'TRY' });
    expect(api.find('POST', '/businesses')[0].headers['X-Account-Id']).toBe(ACCOUNT_ID);
  });

  it('işletme ve şube formlarındaki boş alanları düzenlemede temizler, eklemede göndermez', () => {
    const f = { name: ' Kafe ', legalName: '', taxNumber: '', taxOffice: '', sector: '', currency: 'TRY' };
    expect(businessBody(f, false)).toEqual({ name: 'Kafe', legalName: undefined, taxNumber: undefined, taxOffice: undefined, sector: undefined, currency: 'TRY' });
    expect(businessBody(f, true).legalName).toBeNull();
  });

  it('şube konumunu doğrular', () => {
    expect(parseCoord('40,99')).toBe(40.99);
    expect(parseCoord('')).toBeNull();
    expect(parseCoord('abc')).toBe('invalid');
    const base = { businessId: 'b', name: 'Moda', address: '', latitude: '', longitude: '', geofenceRadiusM: '100' };
    expect(validateBranch(base)).toEqual({});
    expect(validateBranch({ ...base, latitude: '40.9' }).longitude).toBeDefined();
    expect(validateBranch({ ...base, latitude: '95', longitude: '29' }).latitude).toBeDefined();
    expect(validateBranch({ ...base, geofenceRadiusM: '5' }).geofenceRadiusM).toBeDefined();
    expect(branchBody(base, true)).not.toHaveProperty('city');
    expect(branchBody({ ...base, city: ' İzmir ', district: '' }, true)).toMatchObject({ city: 'İzmir', district: null });
    expect(branchBody({ ...base, latitude: '40.98', longitude: '29.03' }, false)).toMatchObject({ businessId: 'b', latitude: 40.98, longitude: 29.03, geofenceRadiusM: 100 });
  });

  it('kişi davet eder ve paylaşılacak bağlantıyı gösterir', async () => {
    const { api } = renderApp('/panel/kisiler', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /roles': [staffRole],
        'POST /invitations': { id: 'i1', email: 'mehmet@ornek.com', expiresAt: '2026-12-18T00:00:00Z', token: `${ACCOUNT_ID}.i1.gizli` },
      },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Kişi davet et' }));
    await userEvent.type(screen.getByLabelText('E-posta'), 'mehmet@ornek.com');
    await userEvent.click(screen.getByRole('button', { name: 'Davet oluştur' }));
    const link = await screen.findByLabelText('Davet bağlantısı');
    expect(link).toHaveValue(`${window.location.origin}/davet#${ACCOUNT_ID}.i1.gizli`);
    expect(api.find('POST', '/invitations')[0].body).toEqual({ email: 'mehmet@ornek.com', roleId: STAFF_ROLE, units: [{ branchId: BRANCH_ID }] });
  });

  it('davet e-postayla gittiyse bunu söyler', async () => {
    renderApp('/panel/kisiler', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        'GET /roles': [staffRole],
        'POST /invitations': { id: 'i1', email: 'mehmet@ornek.com', expiresAt: '2026-12-18T00:00:00Z', token: `${ACCOUNT_ID}.i1.gizli`, emailed: true },
      },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Kişi davet et' }));
    await userEvent.type(screen.getByLabelText('E-posta'), 'mehmet@ornek.com');
    await userEvent.click(screen.getByRole('button', { name: 'Davet oluştur' }));
    expect(await screen.findByText(/Davet e-postası/)).toBeInTheDocument();
  });

  it('şubenin sessiz saatlerini çalışma saatlerine göre kaydeder', async () => {
    const path = `/notifications/branch-quiet-hours/${BRANCH_ID}`;
    const { api } = renderApp('/panel/subeler', {
      ...signedIn,
      routes: {
        ...signedInRoutes(ownerAccess()),
        [`GET ${path}`]: {
          branchId: BRANCH_ID,
          timeZone: 'Europe/Istanbul',
          enabled: false,
          useOpenHours: false,
          start: '23:00',
          end: '08:00',
          mode: 'DIGEST',
          openHours: { open: '18:00', close: '02:00', crossesMidnight: true },
          closedWindow: { start: '02:00', end: '18:00' },
        },
        [`PUT ${path}`]: {},
      },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Kadıköy sessiz saatler' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(await within(dialog).findByLabelText('Şubede sessiz saatler'));
    expect(within(dialog).getByLabelText('Sessiz saat başlangıcı')).toBeInTheDocument();
    await userEvent.click(within(dialog).getByLabelText(/Şube kapalıyken \(çalışma saatleri 18:00 – 02:00 \(ertesi gün\)\)/));
    expect(within(dialog).getByText('Sessiz: 02:00 – 18:00')).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PUT', path)).toHaveLength(1));
    expect(api.find('PUT', path)[0].body).toEqual({ enabled: true, useOpenHours: true, start: '23:00', end: '08:00', mode: 'DIGEST' });
  });

  it('davet bağlantısı jetonu sunucuya gitmeyen # kısmında taşır', () => {
    expect(inviteLink('a.b.c', 'https://ornek.app')).toBe('https://ornek.app/davet#a.b.c');
  });
});

describe('roller', () => {
  const def: PermissionDef = { key: 'MEMBER_MANAGE', label: 'Kişileri yönet', group: 'Ekip', scopes: ['ACCOUNT', 'BUSINESS', 'BRANCH'] };

  it('hesap sahibi bütün kapsamları seçebilir', () => {
    expect(scopeOptions(def, ownerAccess())).toEqual(['ACCOUNT', 'BUSINESS', 'BRANCH']);
  });

  it('yönetici kendi kapsamından geniş izin veremez, sahip olmadığı izni hiç veremez', () => {
    const manager = staffAccess();
    manager.permissions.MEMBER_MANAGE = 'BUSINESS';
    expect(scopeOptions(def, manager)).toEqual(['BUSINESS', 'BRANCH']);
    delete manager.permissions.MEMBER_MANAGE;
    expect(scopeOptions(def, manager)).toEqual([]);
  });

  it('yeni rol oluşturur', async () => {
    const { api } = renderApp('/panel/roller', {
      ...signedIn,
      routes: { ...signedInRoutes(ownerAccess()), 'GET /roles': [staffRole], 'GET /permissions': [def], 'POST /roles': { id: 'r' } },
    });
    expect(await screen.findByText('Personel')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Yeni rol' }));
    await userEvent.type(screen.getByLabelText('Rol adı'), 'Kasiyer');
    await userEvent.click(screen.getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('POST', '/roles')).toHaveLength(1));
    expect(api.find('POST', '/roles')[0].body).toEqual({ name: 'Kasiyer', permissions: [] });
  });

  it('işletmeye ücretsiz mola türü ekler', async () => {
    const { api } = renderApp('/panel/isletmeler', {
      ...signedIn,
      routes: { ...signedInRoutes(ownerAccess()), 'GET /break-types': [], 'POST /break-types': { id: 'ty1' } },
    });
    const buttons = await screen.findAllByRole('button', { name: /mola türleri$/ });
    await userEvent.click(buttons[0]);
    await userEvent.click(await screen.findByRole('button', { name: 'Tür ekle' }));
    await userEvent.type(screen.getByLabelText(/Tür adı/), 'Yemek');
    await userEvent.type(screen.getByLabelText('Uzun mola sınırı (dk)'), '45');
    await userEvent.click(screen.getByRole('button', { name: 'Türü kaydet' }));
    await waitFor(() => expect(api.find('POST', '/break-types')).toHaveLength(1));
    expect(api.find('POST', '/break-types')[0].body).toMatchObject({ name: 'Yemek', paid: false, maxMinutes: 45 });
  });

  it('mola türü formunda boş sınır düzenlemede temizlenir', () => {
    expect(breakTypeBody({ name: ' Çay ', paid: true, maxMinutes: '' }, false)).toEqual({ name: 'Çay', paid: true, maxMinutes: undefined });
    expect(breakTypeBody({ name: 'Çay', paid: true, maxMinutes: '' }, true).maxMinutes).toBeNull();
    expect(breakTypeBody({ name: 'Çay', paid: false, maxMinutes: '15' }, true).maxMinutes).toBe(15);
  });
});
