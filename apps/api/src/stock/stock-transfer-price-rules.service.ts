/**
 * Transfer fiyat kuralları: bir depodan ötekine giden malın fiyatı, kaynağın
 * maliyetine oran eklenerek önerilir (franchise'a kâr payıyla mal gönderme).
 * Kuralı yalnız kaynak deponun şubesi görür ve yazar; alan taraf oranı görmez.
 */
import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, type StockTransferPriceRule } from '@prisma/client';

import { Access } from '../access/access';
import type { PermissionKey } from '../access/permissions';
import { audit } from '../audit/audit';
import { changed } from '../audit/changes';
import { PrismaService, Tx } from '../db/prisma.service';
import { seesRecipeCost } from './cost-access';
import { actorName, coveredWarehouse, requireAny, visibleBranches } from './stock-common';
import type { TransferPriceRuleDto } from './stock2.dto';

const MANAGERS = ['STOCK_MANAGE'] as const satisfies readonly PermissionKey[];
const READERS = ['STOCK_MANAGE', 'STOCK_TRANSFER'] as const satisfies readonly PermissionKey[];

@Injectable()
export class StockTransferPriceRulesService {
  constructor(private readonly db: PrismaService) {}

  private async views(tx: Tx, access: Access, rows: StockTransferPriceRule[]) {
    const ids = [...new Set(rows.flatMap((r) => [r.sourceWarehouseId, r.targetWarehouseId]))];
    const warehouses = new Map(
      (await tx.stockWarehouse.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, branchId: true, businessId: true, archivedAt: true, branch: { select: { name: true, business: { select: { name: true } } } } } })).map((w) => [w.id, w]),
    );
    return rows.map((r) => {
      const s = warehouses.get(r.sourceWarehouseId)!;
      const t = warehouses.get(r.targetWarehouseId)!;
      const source = { id: s.branchId, businessId: s.businessId };
      return {
        id: r.id,
        sourceWarehouseId: s.id,
        sourceWarehouseName: s.name,
        sourceBranchName: s.branch.name,
        targetWarehouseId: t.id,
        targetWarehouseName: t.name,
        targetBranchName: t.branch.name,
        targetBusinessName: t.branch.business.name,
        crossBusiness: s.businessId !== t.businessId,
        targetArchived: !!t.archivedAt,
        /** Oran maliyeti ele verir: kaynağın maliyetini görmeyene boş. */
        markupBp: seesRecipeCost(access, [source]) ? r.markupBp : null,
        note: r.note,
        updatedByName: r.updatedByName,
        updatedAt: r.updatedAt,
        canEdit: MANAGERS.some((p) => access.coversBranch(p, source)),
      };
    });
  }

  list(access: Access) {
    requireAny(access, READERS);
    return this.db.run(access, async (tx) => {
      const branches = await visibleBranches(tx, access, READERS);
      const warehouses = await tx.stockWarehouse.findMany({ where: { branchId: { in: branches.map((b) => b.id) }, archivedAt: null }, select: { id: true } });
      const rows = await tx.stockTransferPriceRule.findMany({ where: { sourceWarehouseId: { in: warehouses.map((w) => w.id) } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
      return { items: await this.views(tx, access, rows) };
    });
  }

  save(access: Access, dto: TransferPriceRuleDto) {
    requireAny(access, MANAGERS);
    return this.db.run(access, async (tx) => {
      const { warehouse: source } = await coveredWarehouse(tx, access, dto.sourceWarehouseId, MANAGERS, { active: true });
      const ids = [...new Set(dto.targetWarehouseIds)].sort();
      if (ids.includes(source.id)) throw new BadRequestException('Kaynak ve hedef depo aynı olamaz.');
      const targets = await tx.stockWarehouse.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, branchId: true, businessId: true, archivedAt: true } });
      if (targets.length !== ids.length) throw new NotFoundException('Hedef depo bulunamadı.');
      for (const t of targets) {
        if (t.archivedAt) throw new BadRequestException('Arşivlenmiş depoya transfer yapılamaz.');
        if (t.businessId !== source.businessId && !access.coversBranch('STOCK_TRANSFER', { id: t.branchId, businessId: t.businessId })) throw new ForbiddenException('Başka işletmeye transfer için o şubede de transfer yetkiniz olmalı.');
      }
      const updatedByName = await actorName(tx, access);
      const note = dto.note?.trim() || null;
      // Aynı çifti aynı anda ilk kez yazan iki kişi: ikincisi birincinin satırını günceller.
      await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`stock-transfer-price-rule:${source.id}`}, 0))`);
      const old = new Map((await tx.stockTransferPriceRule.findMany({ where: { sourceWarehouseId: source.id, targetWarehouseId: { in: ids } } })).map((r) => [r.targetWarehouseId, r]));
      const rows: StockTransferPriceRule[] = [];
      for (const target of targets) {
        const before = old.get(target.id);
        const data = { markupBp: dto.markupBp, note, updatedByName };
        const row = before
          ? await tx.stockTransferPriceRule.update({ where: { id: before.id }, data })
          : await tx.stockTransferPriceRule.create({ data: { ...data, accountId: access.accountId, sourceWarehouseId: source.id, targetWarehouseId: target.id } });
        await audit(tx, access, { action: 'stock.transfer_price_rule_saved', entityType: 'STOCK_TRANSFER_PRICE_RULE', entityId: row.id, meta: { source: source.name, target: target.name, before: before ? before.markupBp : null, markupBp: row.markupBp, note, ...changed({ markupBp: before?.markupBp ?? null }, { markupBp: row.markupBp }) } });
        rows.push(row);
      }
      return { items: await this.views(tx, access, rows) };
    });
  }

  async remove(access: Access, id: string) {
    requireAny(access, MANAGERS);
    await this.db.run(access, async (tx) => {
      const row = await tx.stockTransferPriceRule.findUnique({ where: { id } });
      if (!row) throw new NotFoundException('Fiyat kuralı bulunamadı.');
      const { warehouse: source } = await coveredWarehouse(tx, access, row.sourceWarehouseId, MANAGERS);
      const target = await tx.stockWarehouse.findUnique({ where: { id: row.targetWarehouseId }, select: { name: true } });
      await tx.stockTransferPriceRule.delete({ where: { id } });
      await audit(tx, access, { action: 'stock.transfer_price_rule_removed', entityType: 'STOCK_TRANSFER_PRICE_RULE', entityId: id, meta: { source: source.name, target: target?.name ?? null, before: row.markupBp, ...changed({ markupBp: row.markupBp }, { markupBp: null }) } });
    });
  }
}
