/**
 * POS-3 geriye dönük (D3-8): panelde şubenin tükendi listesi. Satış
 * ekranında işaretlenen ürün ve seçenekler kim/ne zaman bilgisiyle listelenir;
 * yönetici panelden işareti kaldırabilir. Kaldırma bütün terminallere `menu`
 * olayıyla anında yansır ve işlem kaydına yazılır.
 */
import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { PrismaService, Tx } from '../db/prisma.service';
import { actorName } from '../stock/stock-common';
import { branchTimeZone, loadBranch } from '../workforce/workplace';
import { PosEventsService } from './events.service';

const PERM = 'POS_MANAGE';

@Injectable()
export class PosStockOutAdminService {
  constructor(
    private readonly db: PrismaService,
    private readonly events: PosEventsService,
  ) {}

  private async branch(tx: Tx, access: Access, branchId: string) {
    const b = await loadBranch(tx, branchId, { active: true });
    if (!access.coversBranch(PERM, b)) throw new ForbiddenException('Bu şubenin satış ekranını yönetme yetkiniz yok.');
    return b;
  }

  list(access: Access, branchId: string) {
    return this.db.run(access, async (tx) => {
      const b = await this.branch(tx, access, branchId);
      const rows = await tx.posStockOut.findMany({ where: { branchId: b.id }, orderBy: [{ createdAt: 'desc' }, { name: 'asc' }] });
      return {
        branch: { id: b.id, name: b.name, timezone: branchTimeZone(b) },
        items: rows.map((s) => ({
          id: s.id,
          kind: s.menuItemId ? ('ITEM' as const) : ('OPTION' as const),
          menuItemId: s.menuItemId,
          optionId: s.optionId,
          name: s.name,
          remaining: s.remaining,
          soldOut: s.remaining === null || s.remaining <= 0,
          setByName: s.setByName,
          createdAt: s.createdAt,
        })),
      };
    });
  }

  async remove(access: Access, id: string) {
    const res = await this.db.run(access, async (tx) => {
      const row = await tx.posStockOut.findUnique({ where: { id } });
      if (!row) throw new NotFoundException('Tükendi işareti bulunamadı; başka biri kaldırmış olabilir.');
      await this.branch(tx, access, row.branchId);
      const removed = await tx.posStockOut.deleteMany({ where: { id, branchId: row.branchId } });
      if (!removed.count) throw new NotFoundException('Tükendi işareti zaten kaldırıldı.');
      await audit(tx, access, {
        action: 'pos.stock_back',
        entityType: row.menuItemId ? 'PosMenuItem' : 'PosOption',
        entityId: row.menuItemId ?? row.optionId!,
        meta: { branchId: row.branchId, name: row.name, by: await actorName(tx, access), from: 'panel' },
      });
      return row.branchId;
    });
    this.events.publish(res, { type: 'menu' });
    return { ok: true };
  }
}
