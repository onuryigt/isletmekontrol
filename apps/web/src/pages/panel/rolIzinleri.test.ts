import { describe, expect, it } from 'vitest';

// Listeler ekrandaki kopyayla değil, sunucunun kendi dosyalarıyla karşılaştırılır.
import { PERMISSIONS } from '../../../../api/src/access/permissions';
import { ROLE_TEMPLATES } from '../../../../api/src/access/role-templates';
import { TILL_PERMISSIONS } from '../../../../api/src/access/till-permissions';
import type { MyAccess, PermissionDef, Role } from '../../api/types';
import { posRolePresets } from '../pos/rolePresets';
import { tillPermissions } from './person/PermissionOverridesTab';
import { initialMoves } from './RolesPage';
import { isTeamRole } from './teamDraft';

describe('rol ekranı sunucunun izinleriyle aynıdır', () => {
  it('hazır seçeneklerdeki izinler katalogda vardır; satış yapan her rol bütün adisyonları görür', () => {
    const catalog = new Map(PERMISSIONS.map((p) => [p.key as string, p.scopes as readonly string[]]));
    for (const role of posRolePresets) {
      for (const p of role.permissions) expect(catalog.get(p.permission), `${role.name}: ${p.permission}`).toContain(p.scope);
      const keys = role.permissions.map((p) => p.permission as string);
      expect(keys.includes('POS_VIEW_ALL_TICKETS'), role.name).toBe(keys.includes('POS_SELL'));
    }
  });

  it('kişiye özel izin sayfası kasa izinlerinin tamamını sunar', () => {
    expect([...tillPermissions].sort()).toEqual([...TILL_PERMISSIONS].sort());
  });

  it('yeni rolün ilk seçimleri bölümler arası birleştirmeyi de içerir', () => {
    const access = { role: { isOwner: true } } as unknown as MyAccess;
    expect(Object.keys(initialMoves(PERMISSIONS as unknown as PermissionDef[], access)).sort()).toEqual(['POS_MERGE_AREAS', 'POS_MERGE_TABLE', 'POS_MOVE_LINES', 'POS_MOVE_TABLE']);
  });

  it('hazır Personel rolü toplu davette seçilebilir', () => {
    const staff = ROLE_TEMPLATES.find((r) => r.key === 'STAFF')!;
    const role: Role = { id: 'r', name: staff.name, description: null, isOwner: false, templateKey: 'STAFF', permissions: staff.permissions.map(([permission, scope]) => ({ permission, scope })) };
    expect(isTeamRole(role)).toBe(true);
  });
});
