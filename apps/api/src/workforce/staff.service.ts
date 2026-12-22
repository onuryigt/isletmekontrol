import { ForbiddenException, Injectable } from '@nestjs/common';

import { Access } from '../access/access';
import { PrismaService } from '../db/prisma.service';
import { activeBranches, expandUnits, loadBranch } from './workplace';

const PLANNING_PERMISSIONS = ['SHIFT_MANAGE', 'TASK_MANAGE', 'ATTENDANCE_MANAGE'] as const;

/** Bir şubede çalışan aktif kişiler: vardiya, görev ve kayıt formlarındaki kişi seçimi için. */
@Injectable()
export class StaffService {
  constructor(private readonly db: PrismaService) {}

  async branchStaff(access: Access, branchId: string) {
    return this.db.run(access, async (tx) => {
      const branch = await loadBranch(tx, branchId, { active: true });
      if (!PLANNING_PERMISSIONS.some((p) => access.coversBranch(p, branch))) {
        throw new ForbiddenException('Bu şubenin personelini görme yetkiniz yok.');
      }
      const members = await tx.membership.findMany({
        where: { status: 'ACTIVE' },
        include: {
          user: { select: { fullName: true } },
          role: { select: { name: true } },
          units: { select: { businessId: true, branchId: true } },
        },
      });
      const branches = await activeBranches(tx);
      return members
        .filter((m) => expandUnits(m.units, branches).branches.some((b) => b.id === branch.id))
        // `shiftEnabled`: kartında mesaisi kapalı kişiye yeni vardiya yazılamaz (39. aşama).
        .map((m) => ({ membershipId: m.id, fullName: m.user.fullName, roleId: m.roleId, roleName: m.role.name, shiftEnabled: m.shiftEnabled }))
        .sort((a, b) => a.fullName.localeCompare(b.fullName, 'tr'));
    });
  }

  /**
   * Kişinin verilen izinle iş yapabildiği aktif şubeler (ör. TASK_MANAGE:
   * görev açabileceği şubeler). Telefon uygulamasındaki yönetici ekranları
   * şube seçimini buna göre çizer; BRANCH_VIEW istemez. İzin yoksa ya da
   * yalnızca "kendisi" kapsamındaysa boş liste döner.
   */
  async myBranches(access: Access, permission: string) {
    return this.db.run(access, async (tx) => {
      const branches = await activeBranches(tx);
      return branches
        .filter((b) => access.coversBranch(permission, b))
        .map((b) => ({ id: b.id, name: b.name, businessId: b.businessId, businessName: b.businessName, timezone: b.timezone }))
        .sort((a, b) => a.businessName.localeCompare(b.businessName, 'tr') || a.name.localeCompare(b.name, 'tr'));
    });
  }
}
