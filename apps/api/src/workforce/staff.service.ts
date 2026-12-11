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
        .map((m) => ({ membershipId: m.id, fullName: m.user.fullName, roleName: m.role.name }))
        .sort((a, b) => a.fullName.localeCompare(b.fullName, 'tr'));
    });
  }
}
