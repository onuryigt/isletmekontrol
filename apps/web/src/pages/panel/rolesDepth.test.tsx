import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { setLanguage } from '../../i18n';
import type { Member, PermissionDef, Role } from '../../api/types';
import { ACCOUNT_ID, ownerAccess, reply, signedInRoutes, staffAccess } from '../../test/fakeApi';
import { renderApp } from '../../test/render';
import { roleIsWider, scopeOptions } from './RolesPage';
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

describe('kişininkinden geniş rol', () => {
  const me = (over = {}) => ({ ...staffAccess(), permissions: { ROLE_VIEW: 'ACCOUNT', ROLE_MANAGE: 'ACCOUNT', MEMBER_MANAGE: 'BRANCH', SHIFT_VIEW: 'BRANCH' } as never, ...over });

  it('daha dar kapsam kesin kilittir; kapalı modül varken eksik izin kanıt sayılmaz', () => {
    expect(roleIsWider(manager, me())).toBe(true);
    expect(roleIsWider(staff, me())).toBe(false);
    const payroll = { permissions: [{ permission: 'PAYROLL_VIEW', scope: 'BRANCH' as const }] };
    expect(roleIsWider(payroll, me({ modules: { PAYROLL: true } }))).toBe(true);
    expect(roleIsWider(payroll, me({ modules: { PAYROLL: false } }))).toBe(false);
    expect(roleIsWider(manager, ownerAccess())).toBe(false);
  });

  it('sunucu kararı bildirirse o geçerlidir', async () => {
    const closed = me({ modules: { PAYROLL: false } });
    renderApp('/panel/roller', { ...signedIn, routes: { ...signedInRoutes(closed), 'GET /roles': [owner, { ...staff, canEdit: false }, { ...manager, canEdit: true }], 'GET /permissions': catalog, 'GET /members': [] } });
    expect(await screen.findByRole('button', { name: 'Garson rolünün izinlerini gör' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Şube Müdürü rolünün izinlerini gör' })).not.toBeInTheDocument();
  });

  it('kart baştan kilitlidir: nedeni yazar, izinler yalnız okunur açılır', async () => {
    renderApp('/panel/roller', { ...signedIn, routes: { ...signedInRoutes(me()), 'GET /roles': [owner, manager, staff], 'GET /permissions': catalog, 'GET /members': [] } });
    expect(await screen.findByText('Bu rolün izinleri sizinkinden geniş; daha yetkili bir yönetici değiştirebilir.')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Düzenle' })).toHaveLength(1);
    await userEvent.click(screen.getByRole('button', { name: 'Şube Müdürü rolünün izinlerini gör' }));
    const dialog = await screen.findByRole('dialog', { name: 'Şube Müdürü rolünün izinleri' });
    expect(within(dialog).getAllByRole('listitem').map((li) => li.textContent)).toHaveLength(3);
    expect(within(dialog).queryByRole('textbox')).not.toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: 'Kaydet' })).not.toBeInTheDocument();
  });
});

describe('rol kartı başka dilde', () => {
  it('hassas izin uyarısı seçili dilde yazılır', async () => {
    renderApp('/panel/roller', { ...signedIn, routes: { ...signedInRoutes(ownerAccess()), 'GET /roles': [owner, manager, staff], 'GET /permissions': catalog, 'GET /members': [] } });
    await screen.findByText(/^Dikkat: /);
    await act(() => setLanguage('en', { remember: false }));
    expect(await screen.findByText(/adds and removes people/)).toBeInTheDocument();
    expect(screen.queryByText(/kişi ekler/)).not.toBeInTheDocument();
    await act(() => setLanguage('tr', { remember: false }));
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

  it('kartta hassas izin uyarısı ve kişiler; karşılaştırma tablosu', async () => {
    renderApp('/panel/roller', { ...signedIn, routes: routes() });
    const people = await screen.findByLabelText('Şube Müdürü rolündeki kişiler');
    expect(screen.getByText('Dikkat: kişi ekler ve çıkarır, ücretleri görür.')).toBeInTheDocument();
    await userEvent.click(within(people).getByRole('button', { name: 'Zeynep Ak' }));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/panel/kisiler/a'));
  });

  it('rol formunda verilmemiş izin "Yok" yazar, adı bölünmeden kutusunun yanında durur', async () => {
    renderApp('/panel/roller', { ...signedIn, routes: routes() });
    await userEvent.click((await screen.findAllByRole('button', { name: 'Düzenle' })).at(-1)!);
    const dialog = await screen.findByRole('dialog');
    const box = await within(dialog).findByRole('combobox', { name: 'Kişileri yönet' });
    expect(box).toHaveTextContent(/^Yok$/);
    const field = box.closest('.MuiTextField-root')!;
    const css = [...document.styleSheets].flatMap((s) => [...s.cssRules]).map((r) => r.cssText).filter((c) => [...field.classList].some((k) => c.includes(`.${k} {`) || c.includes(`.${k}{`))).join('\n');
    expect(css).toMatch(/width: ?240px/);
    expect(css).toMatch(/flex-shrink: ?0/);
  });

  it('karşılaştır sekmesi ve rolü kopyalama', async () => {
    const { api } = renderApp('/panel/roller', { ...signedIn, routes: routes({ 'POST /roles': { id: 'new' } }) });
    await userEvent.click(await screen.findByRole('tab', { name: 'Karşılaştır' }));
    const table = screen.getByRole('table', { name: 'İzin karşılaştırması' });
    const row = within(table).getByText('Kişileri yönet').closest('tr')!;
    expect(row).toHaveTextContent('Kişileri yönetHesapİşletme—');
    expect(within(table).getAllByRole('columnheader')[0]).toHaveStyle({ minWidth: '160px' });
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

  it('kendi kapsamından geniş rolü kopyalayan, daralan ve alınmayan izin sayısını görür', async () => {
    const me = ownerAccess();
    me.role = { ...me.role, id: 'rolum', name: 'Bölge Sorumlusu', isOwner: false };
    me.permissions = { ...me.permissions, ROLE_VIEW: 'ACCOUNT', ROLE_MANAGE: 'ACCOUNT', MEMBER_MANAGE: 'BRANCH', SHIFT_VIEW: 'BRANCH' };
    delete me.permissions.PAYROLL_VIEW;
    const { api } = renderApp('/panel/roller', { ...signedIn, routes: routes({ 'GET /me/access': me, 'POST /roles': { id: 'new' } }) });
    await userEvent.click(await screen.findByRole('button', { name: 'Şube Müdürü rolünü kopyala' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('1 izin sizin kapsamınıza daraltıldı; 1 izin sizde olmadığı için alınmadı.')).toBeVisible();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('POST', '/roles')).toHaveLength(1));
    expect(api.find('POST', '/roles')[0].body.permissions).toEqual([{ permission: 'MEMBER_MANAGE', scope: 'BRANCH' }, { permission: 'SHIFT_VIEW', scope: 'BRANCH' }]);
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
