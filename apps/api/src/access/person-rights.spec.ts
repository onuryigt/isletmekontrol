import { Access, type AccessInput } from './access';
import { mayChangePerson, type PersonChange } from './person-rights';
import { PERMISSIONS } from './permissions';
import { ROLE_TEMPLATES } from './role-templates';

const M1 = { id: 'm1', businessId: 'M' };
const M2 = { id: 'm2', businessId: 'M' };
const BRANCHES = [M1, M2];
const ROLES = ['OWNER', 'BUSINESS_MANAGER', 'BRANCH_MANAGER', 'SHIFT_LEAD', 'STAFF', 'AUDITOR'];

function person(role: string, at: typeof BRANCHES, more: Partial<AccessInput> = {}) {
  const tpl = ROLE_TEMPLATES.find((r) => r.key === role);
  return new Access({
    userId: 'u', accountId: 'a', membershipId: 'm', roleId: role, isOwner: !!tpl?.isOwner,
    permissions: tpl?.permissions.map(([permission, scope]) => ({ permission, scope })) ?? [],
    unitBusinessIds: [], unitBranches: at.map((b) => ({ branchId: b.id, businessId: b.businessId })),
    ...more,
  });
}
const HR = () => person('HR', [M1], { permissions: ['MEMBER_VIEW', 'MEMBER_MANAGE', 'PERSONNEL_VIEW'].map((permission) => ({ permission, scope: 'ACCOUNT' as const })) });
const table = (actor: Access, change: PersonChange) => ROLES.filter((r) => mayChangePerson(actor, person(r, [M1]), change, BRANCHES));

describe('kim kimin yetkisini ve çalışma durumunu değiştirir', () => {
  it('hazır rollerin çizelgesi (aynı şube)', () => {
    const rows = Object.fromEntries((['OWNER', 'BUSINESS_MANAGER', 'BRANCH_MANAGER'] as const).map((r) => [r, { rights: table(person(r, [M1]), 'RIGHTS'), employment: table(person(r, [M1]), 'EMPLOYMENT') }]));
    const below = ['BRANCH_MANAGER', 'SHIFT_LEAD', 'STAFF', 'AUDITOR'];
    expect(rows).toEqual({
      OWNER: { rights: ROLES, employment: ROLES },
      BUSINESS_MANAGER: { rights: ['BUSINESS_MANAGER', ...below], employment: ['BUSINESS_MANAGER', ...below] },
      // Denetçinin denetim izinleri işletme kapsamındadır: müdür ayrılışını kaydeder, yetkisini değiştiremez.
      BRANCH_MANAGER: { rights: ['BRANCH_MANAGER', 'SHIFT_LEAD', 'STAFF'], employment: below },
    });
  });

  it('hesap genelindeki insan kaynakları rolü sıradan çalışanın ayrılışını kaydeder, yöneticininkini kaydedemez', () => {
    expect(table(HR(), 'EMPLOYMENT')).toEqual(['SHIFT_LEAD', 'STAFF', 'AUDITOR']);
    expect(table(HR(), 'RIGHTS')).toEqual(['STAFF']);
  });

  it('aynı izni daha çok şubede taşıyan kişi geniştir', () => {
    expect(mayChangePerson(person('BRANCH_MANAGER', [M1]), person('BRANCH_MANAGER', [M1, M2]), 'EMPLOYMENT', BRANCHES)).toBe(false);
    expect(mayChangePerson(person('BRANCH_MANAGER', [M1, M2]), person('BRANCH_MANAGER', [M1]), 'RIGHTS', BRANCHES)).toBe(true);
    expect(mayChangePerson(person('BRANCH_MANAGER', [M1]), person('STAFF', [M1, M2]), 'EMPLOYMENT', BRANCHES)).toBe(true);
  });

  it('kişiye özel izin sayılır; kasa personelinin tavanı aşan izni sayılmaz', () => {
    const grant = { overrides: [{ permission: 'PAYROLL_VIEW', effect: 'GRANT', scope: 'BRANCH' }] } satisfies Partial<AccessInput>;
    expect(mayChangePerson(person('BRANCH_MANAGER', [M1]), person('STAFF', [M1], grant), 'EMPLOYMENT', BRANCHES)).toBe(false);
    expect(mayChangePerson(person('BRANCH_MANAGER', [M1]), person('STAFF', [M1], { ...grant, tillOnly: true }), 'EMPLOYMENT', BRANCHES)).toBe(true);
  });

  it('onay, yönetim, kişi, ücret ve finans izinleri hiçbir değişiklikte sıradan sayılmaz', () => {
    const hr = HR();
    for (const permission of ['POS_APPROVE', 'POS_MANAGE', 'ROLE_MANAGE', 'PERSONNEL_MANAGE', 'PAYROLL_VIEW', 'FINANCE_VIEW', 'ACCOUNT_MANAGE', 'REPORT_VIEW']) {
      const scope = PERMISSIONS.find((p) => p.key === permission)!.scopes[0];
      const target = person('X', [M1], { permissions: [{ permission, scope }] });
      expect({ permission, employment: mayChangePerson(hr, target, 'EMPLOYMENT', BRANCHES), rights: mayChangePerson(hr, target, 'RIGHTS', BRANCHES) }).toEqual({ permission, employment: false, rights: false });
    }
  });
});
