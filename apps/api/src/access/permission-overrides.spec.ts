import { Access, AccessInput } from './access';
import { overridable } from './permission-overrides';

const base: AccessInput = {
  userId: 'u',
  accountId: 'a',
  membershipId: 'm',
  roleId: 'r',
  isOwner: false,
  permissions: [
    { permission: 'SHIFT_VIEW', scope: 'BRANCH' },
    { permission: 'TASK_MANAGE', scope: 'BRANCH' },
  ],
  unitBusinessIds: [],
  unitBranches: [{ branchId: 'b1', businessId: 'biz' }],
};

describe('kişiye özel izin istisnaları (Access)', () => {
  it('GRANT rolde olmayan izni verir, kapsamı genişletir; REVOKE kaldırır', () => {
    const a = new Access({
      ...base,
      overrides: [
        { permission: 'REPORT_VIEW', effect: 'GRANT', scope: 'BRANCH' },
        { permission: 'SHIFT_VIEW', effect: 'GRANT', scope: 'BUSINESS' },
        { permission: 'TASK_MANAGE', effect: 'REVOKE' },
      ],
    });
    expect(a.scopeOf('REPORT_VIEW')).toBe('BRANCH');
    expect(a.scopeOf('SHIFT_VIEW')).toBe('BUSINESS');
    expect(a.has('TASK_MANAGE')).toBe(false);
    expect(a.overrideMap()).toEqual({ REPORT_VIEW: 'GRANT', SHIFT_VIEW: 'GRANT', TASK_MANAGE: 'REVOKE' });
    // Devretme denetimi de etkin izinlere bakar.
    expect(a.canGrant([{ permission: 'TASK_MANAGE', scope: 'BRANCH' }])).toBe(false);
    expect(a.canGrant([{ permission: 'REPORT_VIEW', scope: 'BRANCH' }])).toBe(true);
  });

  it('dar kapsamlı GRANT rolün geniş kapsamını daraltmaz', () => {
    const a = new Access({ ...base, overrides: [{ permission: 'SHIFT_VIEW', effect: 'GRANT', scope: 'OWN' }] });
    expect(a.scopeOf('SHIFT_VIEW')).toBe('BRANCH');
    expect(a.overrideMap()).toEqual({});
  });

  it('modül kapalıysa istisna da etkisiz', () => {
    const a = new Access({ ...base, modules: [], overrides: [{ permission: 'SALES_VIEW', effect: 'GRANT', scope: 'BRANCH' }] });
    expect(a.has('SALES_VIEW')).toBe(false);
  });

  it('hesap sahibinde istisna yok sayılır', () => {
    const a = new Access({ ...base, isOwner: true, overrides: [{ permission: 'TASK_MANAGE', effect: 'REVOKE' }] });
    expect(a.has('TASK_MANAGE')).toBe(true);
  });

  it('yalnız "kendisi" kapsamındaki izinler istisnaya konu olmaz', () => {
    expect(overridable('ATTENDANCE_SELF')).toBe(false);
    expect(overridable('LEAVE_REQUEST')).toBe(false);
    expect(overridable('SHIFT_VIEW')).toBe(true);
    expect(overridable('YOK_BOYLE')).toBe(false);
  });
});
