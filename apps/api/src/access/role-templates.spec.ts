import { isScopeAllowed, PERMISSIONS } from './permissions';
import { ROLE_TEMPLATES } from './role-templates';

describe('hazır roller', () => {
  it('her izin kayıtlı ve kapsamı izin verilenlerden', () => {
    for (const t of ROLE_TEMPLATES) {
      for (const [perm, scope] of t.permissions) {
        expect([t.key, perm, isScopeAllowed(perm, scope)]).toEqual([t.key, perm, true]);
      }
    }
  });

  it('hesap sahibi bütün izinleri hesap kapsamında taşır', () => {
    const owner = ROLE_TEMPLATES.find((t) => t.isOwner)!;
    expect(owner.permissions.map(([p]) => p).sort()).toEqual(PERMISSIONS.map((p) => p.key).sort());
    for (const [, scope] of owner.permissions.filter(([p]) => !['ATTENDANCE_SELF', 'LEAVE_REQUEST', 'COUNT_SUBMIT', 'BONUS_SELF'].includes(p))) {
      expect(scope).toBe('ACCOUNT');
    }
  });

  it('yalnızca bir sahip şablonu var ve adlar benzersiz', () => {
    expect(ROLE_TEMPLATES.filter((t) => t.isOwner)).toHaveLength(1);
    expect(new Set(ROLE_TEMPLATES.map((t) => t.name)).size).toBe(ROLE_TEMPLATES.length);
  });

  it('personel hesap düzeyinde hiçbir şey göremez', () => {
    const staff = ROLE_TEMPLATES.find((t) => t.key === 'STAFF')!;
    expect(staff.permissions.some(([, s]) => s === 'ACCOUNT' || s === 'BUSINESS')).toBe(false);
  });
});
