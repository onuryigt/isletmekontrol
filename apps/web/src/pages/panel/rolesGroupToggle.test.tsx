import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { PermissionDef, Role } from '../../api/types';
import { ACCOUNT_ID, ownerAccess, signedInRoutes, staffAccess } from '../../test/fakeApi';
import { renderApp } from '../../test/render';
import { scopeOptions } from './RolesPage';
import { groupState, matchesPermission, toggleGroup } from './roleInsights';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };

const catalog: PermissionDef[] = [
  { key: 'MEMBER_MANAGE', label: 'Kişileri yönet', group: 'Ekip', scopes: ['ACCOUNT', 'BUSINESS', 'BRANCH'] },
  { key: 'PAYROLL_VIEW', label: 'Ücretleri gör', group: 'Ekip', scopes: ['ACCOUNT', 'BUSINESS', 'BRANCH'] },
  { key: 'SHIFT_VIEW', label: 'Vardiyaları gör', group: 'Vardiya', scopes: ['ACCOUNT', 'BUSINESS', 'BRANCH', 'OWN'] },
  { key: 'SHIFT_MANAGE', label: 'Vardiya planla', group: 'Vardiya', scopes: ['ACCOUNT', 'BUSINESS', 'BRANCH'] },
];
const ekip = catalog.slice(0, 2);

const owner: Role = { id: 'ro', name: 'Hesap Sahibi', description: null, isOwner: true, templateKey: 'OWNER', permissions: [], _count: { memberships: 1 } };
const staff: Role = { id: 'rs', name: 'Garson', description: null, isOwner: false, templateKey: null, _count: { memberships: 0 }, permissions: [{ permission: 'SHIFT_VIEW', scope: 'OWN' }] };

describe('grup izin yardımcıları', () => {
  it('tümünü aç: seçili kapsam korunur, boşlara en geniş verilebilen kapsam yazılır', () => {
    const me = staffAccess();
    me.permissions.MEMBER_MANAGE = 'BRANCH';
    me.permissions.PAYROLL_VIEW = 'BUSINESS';
    const opts = (d: PermissionDef) => scopeOptions(d, me);
    const next = toggleGroup(ekip, { PAYROLL_VIEW: 'BRANCH' }, opts, true);
    expect(next).toEqual({ MEMBER_MANAGE: 'BRANCH', PAYROLL_VIEW: 'BRANCH' });
    expect(groupState(ekip, next, opts)).toMatchObject({ on: 2, total: 2, all: true });
    const off = toggleGroup(ekip, next, opts, false);
    expect(groupState(ekip, off, opts)).toMatchObject({ on: 0, all: false, some: false });
  });

  it('veremediği izne dokunmaz; grup durumu yalnız verilebilenlere bakar', () => {
    const me = staffAccess();
    me.permissions.MEMBER_MANAGE = 'BRANCH';
    delete me.permissions.PAYROLL_VIEW;
    const opts = (d: PermissionDef) => scopeOptions(d, me);
    const start = { PAYROLL_VIEW: 'ACCOUNT' as const };
    const on = toggleGroup(ekip, start, opts, true);
    expect(on).toEqual({ PAYROLL_VIEW: 'ACCOUNT', MEMBER_MANAGE: 'BRANCH' });
    expect(groupState(ekip, on, opts)).toMatchObject({ all: true, editable: 1 });
    expect(toggleGroup(ekip, on, opts, false)).toEqual({ PAYROLL_VIEW: 'ACCOUNT', MEMBER_MANAGE: '' });
  });

  it('izin araması Türkçe harf farkı gözetmez', () => {
    expect(matchesPermission(catalog[1], 'ucret')).toBe(true);
    expect(matchesPermission(catalog[2], 'VARDİYA')).toBe(true);
    expect(matchesPermission(catalog[0], 'stok')).toBe(false);
  });
});

describe('rol penceresi: tümünü seç ve canlı sayaç', () => {
  const routes = (extra: Record<string, unknown> = {}) => ({
    ...signedInRoutes(ownerAccess()),
    'GET /roles': [owner, staff],
    'GET /permissions': catalog,
    'GET /members': [],
    ...extra,
  });

  it('kartta açık izin / toplam; grup kutusu sayaç ve kaydedilen izinleri değiştirir', async () => {
    const { api } = renderApp('/panel/roller', { ...signedIn, routes: routes({ 'POST /roles': { id: 'new' } }) });
    expect(await screen.findByText('1/4 izin')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Yeni rol' }));
    const dialog = await screen.findByRole('dialog');
    const counter = within(dialog).getByTestId('role-perm-counter');
    expect(counter).toHaveTextContent('0/4 izin açık');
    await userEvent.type(within(dialog).getByLabelText('Rol adı'), 'Vardiya sorumlusu');
    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Vardiya: tümünü seç' }));
    expect(counter).toHaveTextContent('2/4 izin açık');
    expect(within(dialog).getByRole('progressbar', { name: 'Açık izin oranı: 2/4' })).toHaveAttribute('aria-valuenow', '50');
    expect(within(dialog).getByRole('checkbox', { name: 'Vardiya: tümünü seç' })).toBeChecked();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('POST', '/roles')).toHaveLength(1));
    expect(api.find('POST', '/roles')[0].body).toEqual({
      name: 'Vardiya sorumlusu',
      permissions: [
        { permission: 'SHIFT_VIEW', scope: 'ACCOUNT' },
        { permission: 'SHIFT_MANAGE', scope: 'ACCOUNT' },
      ],
    });
  });

  it('izin araması grupları süzer, uyan yoksa bildirir', async () => {
    renderApp('/panel/roller', { ...signedIn, routes: routes() });
    await userEvent.click(await screen.findByRole('button', { name: 'Yeni rol' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText('İzin ara'), 'ücret');
    expect(within(dialog).getByRole('region', { name: 'Ekip izinleri' })).toBeInTheDocument();
    expect(within(dialog).queryByRole('region', { name: 'Vardiya izinleri' })).not.toBeInTheDocument();
    expect(within(dialog).queryByLabelText('Kişileri yönet')).not.toBeInTheDocument();
    await userEvent.clear(within(dialog).getByLabelText('İzin ara'));
    await userEvent.type(within(dialog).getByLabelText('İzin ara'), 'zzz');
    expect(within(dialog).getByRole('status')).toHaveTextContent('Aramaya uyan izin yok.');
  });
});
