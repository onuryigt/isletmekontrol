import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { AccountOverride, MemberOverrides, PermissionOverride } from '../../../api/phase54';
import type { PermissionDef, Role } from '../../../api/types';
import { ownerAccess, OWNER_ROLE, STAFF_ROLE } from '../../../test/fakeApi';
import { detailRoutes, ID, member, signedIn } from '../../../test/personnelFixtures';
import { renderApp } from '../../../test/render';
import { grantScopes, overridablePermissions, overrideText } from './PermissionOverridesTab';

const catalog: PermissionDef[] = [
  { key: 'SHIFT_MANAGE', label: 'Vardiya yönetimi', group: 'Vardiya', scopes: ['ACCOUNT', 'BUSINESS', 'BRANCH'] },
  { key: 'PAYROLL_VIEW', label: 'Ücretleri görme', group: 'Ücret', scopes: ['ACCOUNT', 'BUSINESS', 'BRANCH'] },
  { key: 'ATTENDANCE_SELF', label: 'Kendi giriş-çıkışı', group: 'Mesai', scopes: ['OWN'] },
];

function override(over: Partial<PermissionOverride> = {}): PermissionOverride {
  return {
    id: 'o1',
    permission: 'SHIFT_MANAGE',
    label: 'Vardiya yönetimi',
    group: 'Vardiya',
    effect: 'GRANT',
    scope: 'BRANCH',
    expiresAt: null,
    expired: false,
    note: null,
    sensitive: false,
    createdByName: 'Ayşe Yılmaz',
    createdAt: '2026-12-01T00:00:00Z',
    ...over,
  };
}

function memberOverrides(over: Partial<MemberOverrides> = {}): MemberOverrides {
  return {
    membershipId: ID,
    fullName: 'Mehmet Demir',
    role: { id: STAFF_ROLE, name: 'Personel', isOwner: false },
    rolePermissions: { SHIFT_VIEW: 'OWN' },
    effectivePermissions: { SHIFT_VIEW: 'OWN' },
    overrides: [],
    canManage: true,
    sensitivePermissions: ['PAYROLL_VIEW'],
    ...over,
  };
}

function routes(data: MemberOverrides) {
  return {
    ...detailRoutes(ownerAccess()),
    'GET /permissions': catalog,
    [`GET /members/${ID}/permission-overrides`]: data,
    [`PUT /members/${ID}/permission-overrides/PAYROLL_VIEW`]: override({ permission: 'PAYROLL_VIEW', sensitive: true }),
    [`DELETE /members/${ID}/permission-overrides/SHIFT_MANAGE`]: {},
  };
}

async function pick(label: string, option: string | RegExp) {
  await userEvent.click(screen.getByRole('combobox', { name: label }));
  await userEvent.click(await screen.findByRole('option', { name: option }));
}

describe('kişiye özel izin istisnası', () => {
  it('yardımcılar: yalnız kendisi kapsamlı izin istisnaya konmaz; verilecek kapsam rolden geniş olur', () => {
    expect(overridablePermissions(catalog).map((p) => p.key)).toEqual(['SHIFT_MANAGE', 'PAYROLL_VIEW']);
    expect(grantScopes(catalog[0], 'BRANCH')).toEqual(['ACCOUNT', 'BUSINESS']);
    expect(grantScopes(catalog[0], undefined)).toEqual(['ACCOUNT', 'BUSINESS', 'BRANCH']);
    expect(grantScopes(catalog[0], 'ACCOUNT')).toEqual([]);
    expect(overrideText({ effect: 'REVOKE', scope: null, expiresAt: null, expired: false })).toBe('Geri alındı');
    expect(overrideText({ effect: 'GRANT', scope: 'BRANCH', expiresAt: '2026-12-31T20:59:59Z', expired: false })).toBe('Verildi: Bağlı şubeleri (31 Ara 2026 tarihine kadar)');
  });

  it('hassas izni ancak onay kutusuyla verir; bitiş tarihini ve notu gönderir', async () => {
    const { api } = renderApp(`/panel/kisiler/${ID}?sekme=izin-istisnalari`, { ...signedIn, routes: routes(memberOverrides()) });
    expect(await screen.findByText('İstisna yok')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'İstisna ekle' }));
    const dialog = await screen.findByRole('dialog', { name: 'İzin istisnası: Mehmet Demir' });
    // Yalnız "kendisi" kapsamlı izin listede yok.
    await userEvent.click(within(dialog).getByRole('combobox', { name: 'İzin' }));
    expect(screen.queryByRole('option', { name: /Kendi giriş-çıkışı/ })).not.toBeInTheDocument();
    await userEvent.click(await screen.findByRole('option', { name: 'Ücretleri görme' }));
    await pick('Kapsam', 'Bağlı şubeleri');
    await userEvent.type(within(dialog).getByLabelText('Bitiş tarihi (isteğe bağlı)'), '2099-01-31');
    await userEvent.type(within(dialog).getByLabelText('Not (isteğe bağlı)'), 'Ay sonu kapanışı için');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    expect(await within(dialog).findByText('Hassas izni vermek için onay kutusunu işaretleyin.')).toBeInTheDocument();
    expect(api.find('PUT', `/members/${ID}/permission-overrides/PAYROLL_VIEW`)).toHaveLength(0);

    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Bu kişinin bu izne ihtiyacı olduğunu onaylıyorum' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PUT', `/members/${ID}/permission-overrides/PAYROLL_VIEW`)).toHaveLength(1));
    const body = api.find('PUT', `/members/${ID}/permission-overrides/PAYROLL_VIEW`)[0].body as Record<string, unknown>;
    expect(body).toMatchObject({ effect: 'GRANT', scope: 'BRANCH', note: 'Ay sonu kapanışı için', confirmSensitive: true });
    expect(new Date(body.expiresAt as string).getFullYear()).toBe(2099);
  });

  it('istisnayı onayla kaldırır; yönetemeyen kişi yalnız görür', async () => {
    const { api, unmount } = renderApp(`/panel/kisiler/${ID}?sekme=izin-istisnalari`, { ...signedIn, routes: routes(memberOverrides({ overrides: [override()] })) });
    const table = await screen.findByRole('table', { name: 'İzin istisnaları' });
    expect(within(table).getByText('Vardiya yönetimi')).toBeInTheDocument();
    await userEvent.click(within(table).getByRole('button', { name: 'Kaldır' }));
    const confirm = await screen.findByRole('dialog', { name: 'İstisna kaldırılsın mı?' });
    await userEvent.click(within(confirm).getByRole('button', { name: 'Kaldır' }));
    await waitFor(() => expect(api.find('DELETE', `/members/${ID}/permission-overrides/SHIFT_MANAGE`)).toHaveLength(1));
    unmount();

    renderApp(`/panel/kisiler/${ID}?sekme=izin-istisnalari`, { ...signedIn, routes: routes(memberOverrides({ overrides: [override()], canManage: false })) });
    await screen.findByRole('table', { name: 'İzin istisnaları' });
    expect(screen.queryByRole('button', { name: 'İstisna ekle' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Kaldır' })).not.toBeInTheDocument();
  });

  it('roller sayfası istisnası olan kişileri işaretler', async () => {
    const roles: Role[] = [
      { id: OWNER_ROLE, name: 'Hesap Sahibi', description: null, isOwner: true, templateKey: null, permissions: [], _count: { memberships: 1 } },
      { id: STAFF_ROLE, name: 'Personel', description: null, isOwner: false, templateKey: null, permissions: [{ permission: 'SHIFT_MANAGE', scope: 'BRANCH' }], _count: { memberships: 2 } },
    ];
    const accountOverride: AccountOverride = { ...override(), membershipId: ID, roleId: STAFF_ROLE, fullName: 'Mehmet Demir' };
    renderApp('/panel/roller', {
      ...signedIn,
      routes: {
        ...detailRoutes(ownerAccess()),
        'GET /roles': roles,
        'GET /permissions': catalog,
        'GET /members': [member(ID, 'Mehmet Demir', { role: { id: STAFF_ROLE, name: 'Personel', isOwner: false } }), member('m2', 'Zeynep Kaya', { role: { id: STAFF_ROLE, name: 'Personel', isOwner: false } })],
        'GET /permission-overrides': [accountOverride, { ...accountOverride, id: 'o-old', membershipId: 'm2', fullName: 'Zeynep Kaya', expired: true }],
      },
    });
    const people = await screen.findByLabelText('Personel rolündeki kişiler');
    await waitFor(() => expect(people).toHaveTextContent('Mehmet Demir (istisna), Zeynep Kaya. 1 kişinin kişiye özel izin istisnası var.'));

    await userEvent.click(screen.getByRole('tab', { name: 'Karşılaştır' }));
    const table = await screen.findByRole('table', { name: 'İzin karşılaştırması' });
    expect(within(table).getByText('1 kişide istisna')).toBeInTheDocument();
    const list = screen.getByRole('list', { name: 'İstisnası olan kişiler' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(1);
    expect(list).toHaveTextContent('Mehmet Demir (Personel): Vardiya yönetimi verildi');
  });
});
