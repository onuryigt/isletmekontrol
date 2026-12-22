import { QueryClient } from '@tanstack/react-query';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import type { Member, PermissionDef, Role } from '../../api/types';
import { ACCOUNT_ID, ownerAccess, reply, signedInRoutes, staffAccess } from '../../test/fakeApi';
import { renderApp } from '../../test/render';
import { scopeOptions } from './RolesPage';
import { copyPermissions, membersOfRole, permissionMatrix, sensitiveOf } from './roleInsights';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };

const catalog: PermissionDef[] = [
  { key: 'MEMBER_MANAGE', label: 'Kişileri yönet', group: 'Ekip', scopes: ['ACCOUNT', 'BUSINESS', 'BRANCH'] },
  { key: 'PAYROLL_VIEW', label: 'Ücretleri gör', group: 'Ekip', scopes: ['ACCOUNT', 'BUSINESS', 'BRANCH'] },
  { key: 'SHIFT_VIEW', label: 'Vardiyaları gör', group: 'Vardiya', scopes: ['ACCOUNT', 'BUSINESS', 'BRANCH', 'OWN'] },
];

const owner: Role = { id: 'ro', name: 'Hesap Sahibi', description: null, isOwner: true, templateKey: 'OWNER', permissions: [], _count: { memberships: 1 } };
const manager: Role = {
  id: 'rm', name: 'Şube Müdürü', description: 'Şubeyi yönetir', isOwner: false, templateKey: null, _count: { memberships: 2 },
  permissions: [{ permission: 'MEMBER_MANAGE', scope: 'BUSINESS' }, { permission: 'PAYROLL_VIEW', scope: 'BRANCH' }, { permission: 'SHIFT_VIEW', scope: 'BRANCH' }],
};
const staff: Role = { id: 'rs', name: 'Garson', description: null, isOwner: false, templateKey: null, _count: { memberships: 0 }, permissions: [{ permission: 'SHIFT_VIEW', scope: 'OWN' }] };

const member = (id: string, name: string, roleId: string): Member => ({
  id, status: 'ACTIVE', user: { id: `u-${id}`, email: `${id}@ornek.com`, fullName: name, phone: null }, role: { id: roleId, name: '', isOwner: false }, units: [],
});

describe('rol yardımcıları', () => {
  it('hassas izinler, karşılaştırma tablosu, roldeki kişiler', () => {
    expect(sensitiveOf(manager)).toEqual(['kişi ekler ve çıkarır', 'ücretleri görür']);
    expect(sensitiveOf(owner)).toEqual([]);
    const m = permissionMatrix([owner, manager, staff], catalog);
    expect(m.map((r) => [r.key, r.cells, r.differs])).toEqual([
      ['MEMBER_MANAGE', ['ACCOUNT', 'BUSINESS', null], true],
      ['PAYROLL_VIEW', ['ACCOUNT', 'BRANCH', null], true],
      ['SHIFT_VIEW', ['ACCOUNT', 'BRANCH', 'OWN'], true],
    ]);
    expect(membersOfRole([member('a', 'Zeynep', 'rm'), member('b', 'Ali', 'rm'), member('c', 'Can', 'rs')], 'rm').map((p) => p.name)).toEqual(['Ali', 'Zeynep']);
  });

  it('kopyalarken veremediği kapsam daralır, hiç veremediği izin alınmaz', () => {
    const me = staffAccess();
    me.permissions.MEMBER_MANAGE = 'BRANCH';
    me.permissions.SHIFT_VIEW = 'BRANCH';
    delete me.permissions.PAYROLL_VIEW;
    const c = copyPermissions(manager, catalog, (def) => scopeOptions(def, me));
    expect(c).toEqual({ perms: { MEMBER_MANAGE: 'BRANCH', SHIFT_VIEW: 'BRANCH' }, dropped: 1, narrowed: 1 });
  });
});

describe('roller ekranı (derinlik)', () => {
  const routes = (extra: Record<string, unknown> = {}) => ({
    ...signedInRoutes(ownerAccess()),
    'GET /roles': [owner, manager, staff],
    'GET /permissions': catalog,
    'GET /members': [member('a', 'Zeynep Ak', 'rm'), member('b', 'Ali Can', 'rm')],
    ...extra,
  });

  it.each(['roles', 'permissions'])('%s yenilenemezse taslağı tutar, yetki kalkarsa kapatır', async (key) => {
    let status = 200;
    const mount = vi.spyOn(QueryClient.prototype, 'mount');
    const { api } = renderApp('/panel/roller', {
      ...signedIn,
      routes: routes({
        [`GET /${key}`]: () => status === 200 ? (key === 'roles' ? [owner, manager, staff] : catalog) : reply(status, { message: 'Yenilenemedi' }),
      }),
    });
    const cache = mount.mock.instances[0] as unknown as QueryClient;
    mount.mockRestore();
    await screen.findByText(manager.name);
    const add = screen.getByRole('button', { name: 'Yeni rol' });
    await waitFor(() => expect(add).toBeEnabled());
    await userEvent.click(add);
    const form = within(await screen.findByRole('dialog'));
    await userEvent.type(form.getByLabelText('Rol adı'), 'Akşam ekibi');
    const refresh = async (code: number) => {
      status = code;
      await act(async () => { await cache.refetchQueries({ queryKey: [key, ACCOUNT_ID] }); });
    };
    await refresh(503);
    await waitFor(() => expect(screen.getByRole('dialog')).toHaveTextContent('Yenilenemedi'));
    expect(form.getByLabelText('Rol adı')).toHaveValue('Akşam ekibi');
    expect(form.getByRole('button', { name: 'Kaydet' })).toBeDisabled();
    status = 200;
    await userEvent.click(form.getByRole('button', { name: 'Tekrar dene' }));
    await waitFor(() => expect(form.getByRole('button', { name: 'Kaydet' })).toBeEnabled());
    expect(form.getByLabelText('Rol adı')).toHaveValue('Akşam ekibi');
    await refresh(403);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.queryByText(manager.name)).toBeNull();
    await refresh(200);
    expect(await screen.findByText(manager.name)).toBeVisible();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(api.find('POST', '/roles')).toHaveLength(0);
  });

  it('kartta hassas izin uyarısı ve kişiler; karşılaştırma tablosu', async () => {
    renderApp('/panel/roller', { ...signedIn, routes: routes() });
    const people = await screen.findByLabelText('Şube Müdürü rolündeki kişiler');
    expect(screen.getByText('Dikkat: kişi ekler ve çıkarır, ücretleri görür.')).toBeInTheDocument();
    await userEvent.click(within(people).getByRole('button', { name: 'Zeynep Ak' }));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/panel/kisiler/a'));
  });

  it('karşılaştır sekmesi ve rolü kopyalama', async () => {
    const { api } = renderApp('/panel/roller', { ...signedIn, routes: routes({ 'POST /roles': { id: 'new' } }) });
    await userEvent.click(await screen.findByRole('tab', { name: 'Karşılaştır' }));
    const table = screen.getByRole('table', { name: 'İzin karşılaştırması' });
    const row = within(table).getByText('Kişileri yönet').closest('tr')!;
    expect(row).toHaveTextContent('Kişileri yönetHesapİşletme—');
    await userEvent.click(screen.getByRole('tab', { name: 'Roller' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Şube Müdürü rolünü kopyala' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByLabelText('Rol adı')).toHaveValue('Şube Müdürü (kopya)');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('POST', '/roles')).toHaveLength(1));
    expect(api.find('POST', '/roles')[0].body).toEqual({
      name: 'Şube Müdürü (kopya)',
      description: 'Şubeyi yönetir',
      permissions: [
        { permission: 'MEMBER_MANAGE', scope: 'BUSINESS' },
        { permission: 'PAYROLL_VIEW', scope: 'BRANCH' },
        { permission: 'SHIFT_VIEW', scope: 'BRANCH' },
      ],
    });
  });
});

it('doğrudan adres ile yetkisiz erişimde rol ve izin içeriğini istemez', async () => {
  const access = ownerAccess();
  access.role.isOwner = false;
  delete access.permissions.ROLE_VIEW;
  delete access.permissions.ROLE_MANAGE;
  const { api } = renderApp('/panel/roller', { ...signedIn, routes: {
    ...signedInRoutes(access), 'GET /roles': reply(403, {}), 'GET /permissions': reply(403, {}),
  } });
  expect(await screen.findByText('Bu işlem için yetkiniz yok.')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Yeni rol' })).toBeNull();
  expect(api.find('GET', '/roles')).toHaveLength(0);
  expect(api.find('GET', '/permissions')).toHaveLength(0);
});

it('rol listesi hatası sayfayı kapatmaz, yeniden deneme ile liste gelir', async () => {
  let fail = true;
  renderApp('/panel/roller', { ...signedIn, routes: {
    ...signedInRoutes(ownerAccess()), 'GET /permissions': catalog,
    'GET /roles': () => fail ? reply(503, { message: 'Liste alınamadı' }) : [manager],
  } });
  const retry = await screen.findByRole('button', { name: 'Tekrar dene' });
  expect(screen.queryByRole('button', { name: 'Yeni rol' })).toBeNull();
  fail = false;
  await userEvent.click(retry);
  expect(await screen.findByText(manager.name)).toBeVisible();
});

it('rol izni sunucuda kaldırıldığında listeden işlem başlatmaz', async () => {
  renderApp('/panel/roller', { ...signedIn, routes: {
    ...signedInRoutes(ownerAccess()), 'GET /permissions': reply(403, {}), 'GET /roles': [manager],
  } });
  expect(await screen.findByRole('button', { name: 'Tekrar dene' })).toBeVisible();
  expect(screen.queryByText(manager.name)).toBeNull();
  expect(screen.queryByRole('button', { name: 'Yeni rol' })).toBeNull();
});
