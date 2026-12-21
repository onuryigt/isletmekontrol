import { ForbiddenException } from '@nestjs/common';
import { ROLE_TEMPLATES } from '../access/role-templates';
import type { Tx } from '../db/prisma.service';
import { checkOnboardingInvitation, isOnboardingStaff } from './onboarding-invitation';

const staff = {
  templateKey: 'STAFF', isOwner: false,
  permissions: ROLE_TEMPLATES.find((r) => r.key === 'STAFF')!.permissions.map(([permission, scope]) => ({ permission, scope })),
};

describe('kurulumda en az yetki', () => {
  it('sadece personel yetkilerinin alt kümesini kabul eder', () => {
    expect(isOnboardingStaff(staff)).toBe(true);
    expect(isOnboardingStaff({ ...staff, templateKey: null, permissions: staff.permissions.slice(0, 2) })).toBe(true);
    expect(isOnboardingStaff({ ...staff, templateKey: 'BUSINESS_MANAGER' })).toBe(false);
    expect(isOnboardingStaff({ ...staff, isOwner: true })).toBe(false);
    for (const p of [{ permission: 'MEMBER_MANAGE', scope: 'BRANCH' }, { permission: 'POS_SELL', scope: 'ACCOUNT' }]) {
      expect(isOnboardingStaff({ ...staff, permissions: [p] })).toBe(false);
    }
  });

  it('hesap sahibi olmayan bir davetçiyi ilk sorgudan önce reddeder', async () => {
    const access = { accountId: 'account', isOwner: false };
    const dto = { roleId: 'role', email: 'test@ornek.com', units: [{ branchId: 'branch' }], onboardingStaffOnly: true };
    await expect(checkOnboardingInvitation({} as Tx, access, dto, staff)).rejects.toBeInstanceOf(ForbiddenException);
  });
});
