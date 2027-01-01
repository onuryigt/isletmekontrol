/**
 * Şubenin personel maliyeti hedefi: planlanan maliyet beklenen cironun en çok
 * yüzde kaçı olsun (docs/sozlesme/personel-maliyeti-hedefi.md). Hedef, ücretleri
 * ve ciroyu birlikte gören kişiye döner ve onun tarafından yazılır.
 */
import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { PrismaService } from '../db/prisma.service';
import { SaveLaborTargetDto } from './dto';

@Injectable()
export class LaborTargetService {
  constructor(private readonly db: PrismaService) {}

  async save(access: Access, dto: SaveLaborTargetDto) {
    return this.db.run(access, async (tx) => {
      const branch = await tx.branch.findUnique({ where: { id: dto.branchId } });
      if (!branch || branch.archivedAt || !access.coversBranch('SHIFT_MANAGE', branch)) throw new NotFoundException('Şube bulunamadı.');
      if (!access.coversBranch('PAYROLL_VIEW', branch) || !access.coversBranch('SALES_VIEW', branch)) throw new ForbiddenException('Maliyet hedefini, ücretleri ve ciroyu görebilen kişi yazar.');
      const where = { branchId: branch.id };
      const before = (await tx.branchLaborTarget.findUnique({ where }))?.targetPct ?? null;
      if (before !== dto.targetPct) {
        if (dto.targetPct === null) await tx.branchLaborTarget.deleteMany({ where });
        else {
          const data = { targetPct: dto.targetPct, updatedById: access.userId };
          await tx.branchLaborTarget.upsert({ where, create: { ...data, ...where, accountId: access.accountId }, update: data });
        }
        await audit(tx, access, { action: 'shift.labor_target_saved', entityType: 'branch', entityId: branch.id, meta: { branch: branch.name, from: before, to: dto.targetPct } });
      }
      return { branchId: branch.id, targetPct: dto.targetPct };
    });
  }
}
