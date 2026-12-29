import { describe, expect, it, vi } from 'vitest';

import type { MyAccess, PermissionDef, Role, Scope } from '../../api/types';
import { posRolePresets } from '../pos/rolePresets';
import { tillPermissions } from './person/PermissionOverridesTab';
import { initialMoves } from './RolesPage';
import { isTeamRole } from './teamDraft';

// Listeler ekrandaki kopyayla değil, sunucunun kendi dosyalarıyla karşılaştırılır. Yol değişkendedir:
// web'in tip denetimi veritabanı istemcisi üretilmeden de çalışır, o dosyalar ise türlerini oradan alır.
vi.mock('@prisma/client', () => ({}));
const server = <T,>(file: string): Promise<T> => import(/* @vite-ignore */ `../../../../api/src/access/${file}.ts`) as Promise<T>;
const { PERMISSIONS } = await server<{ PERMISSIONS: PermissionDef[] }>('permissions');
const { ROLE_TEMPLATES } = await server<{ ROLE_TEMPLATES: { key: string; name: string; permissions: [string, Scope][] }[] }>('role-templates');
const { TILL_PERMISSIONS } = await server<{ TILL_PERMISSIONS: string[] }>('till-permissions');

describe('rol ekranı sunucunun izinleriyle aynıdır', () => {
  it('hazır seçeneklerdeki izinler katalogda vardır; satış yapan her rol bütün adisyonları görür', () => {
    const catalog = new Map(PERMISSIONS.map((p) => [p.key, p.scopes]));
    for (const role of posRolePresets) {
      for (const p of role.permissions) expect(catalog.get(p.permission), `${role.name}: ${p.permission}`).toContain(p.scope);
      const keys = role.permissions.map((p) => p.permission);
      for (const view of ['POS_VIEW_ALL_TICKETS', 'POS_VIEW_CLOSED_TICKETS', 'POS_VIEW_PAST_TICKETS']) expect(keys.includes(view), `${role.name} ${view}`).toBe(keys.includes('POS_SELL'));
    }
  });

  it('kişiye özel izin sayfası kasa izinlerinin tamamını sunar', () => {
    expect([...tillPermissions].sort()).toEqual([...TILL_PERMISSIONS].sort());
  });

  it('yeni rolün ilk seçimleri bölümler arası birleştirmeyi de içerir', () => {
    const access = { role: { isOwner: true } } as unknown as MyAccess;
    expect(Object.keys(initialMoves(PERMISSIONS, access)).sort()).toEqual(['POS_MERGE_AREAS', 'POS_MERGE_TABLE', 'POS_MOVE_LINES', 'POS_MOVE_TABLE']);
  });

  it('hazır Personel rolü toplu davette seçilebilir', () => {
    const staff = ROLE_TEMPLATES.find((r) => r.key === 'STAFF')!;
    const role: Role = { id: 'r', name: staff.name, description: null, isOwner: false, templateKey: 'STAFF', permissions: staff.permissions.map(([permission, scope]) => ({ permission, scope })) };
    expect(isTeamRole(role)).toBe(true);
  });
});
