import { Injectable } from '@nestjs/common';

import { Access } from '../access/access';
import type { PermissionKey } from '../access/permissions';
import { PrismaService } from '../db/prisma.service';
import { OPEN_ORDER } from '../purchasing/purchasing';
import { dbDay, iso, requireAny, StockBranch, visibleBranches, workDay } from './stock-common';
import { ScopeQueryDto } from './stock.dto';

/** Bekleyen iş türleri; ekranda bu sırayla durur. */
export const STOCK_TASKS = ['INCOMING', 'ORDERS', 'REQUESTS', 'PREPARING', 'COUNT_OPEN', 'COUNT_APPROVE'] as const;
export type StockTaskKey = (typeof STOCK_TASKS)[number];
export interface StockTask {
  key: StockTaskKey;
  count: number;
  /** Günü geçenler. */
  late: number;
  /** En eskisi: belge numarası ya da depo ve karşı tarafın adı. */
  first: { no: string | null; who: string | null } | null;
  /** En eski kaydın liste günü: ekran listeyi buradan açar, eski iş tarih süzgecinde kaybolmaz. */
  since: string | null;
  /** Kayıtların hepsi aynı durumdaysa o durum. */
  status: string | null;
}

/** Her iş, onu yapabilen yetkiyle gelir; yapamayacağı iş kişiye gösterilmez. */
const NEEDS: Record<StockTaskKey, PermissionKey> = {
  INCOMING: 'STOCK_TRANSFER', ORDERS: 'STOCK_ENTRY', REQUESTS: 'STOCK_TRANSFER', PREPARING: 'STOCK_TRANSFER', COUNT_OPEN: 'STOCK_COUNT', COUNT_APPROVE: 'STOCK_ADJUST',
};
/** Listeler en çok iki yıl geriye açılır. */
const LIST_DAYS = 700;
const PERMS = [...new Set(Object.values(NEEDS))];

@Injectable()
export class StockTodayService {
  constructor(private readonly db: PrismaService) {}

  /** Depoda bekleyen işler: teslim alınacak, hazırlanacak, sayılacak. Kayıt yazmaz. */
  async today(access: Access, q: ScopeQueryDto): Promise<{ items: StockTask[] }> {
    requireAny(access, PERMS);
    return this.db.run(access, async (tx) => {
      const branches = await visibleBranches(tx, access, PERMS, { businessId: q.businessId, branchId: q.branchId });
      const may = (key: StockTaskKey) => branches.filter((b) => access.coversBranch(NEEDS[key], b));
      const ids = (key: StockTaskKey) => may(key).map((b) => b.id);
      const day = new Map(branches.map((b: StockBranch) => [b.id, dbDay(workDay(b))]));

      const transferSelect = { documentNo: true, sourceBranchId: true, targetBranchId: true, transferDate: true, plannedAt: true, sourceWarehouse: { select: { name: true } }, targetWarehouse: { select: { name: true } } } as const;
      const incoming = await tx.stockTransfer.findMany({ where: { status: 'IN_TRANSIT', targetBranchId: { in: ids('INCOMING') } }, select: transferSelect, orderBy: [{ transferDate: 'asc' }, { createdAt: 'asc' }] });
      const preparing = await tx.stockTransfer.findMany({ where: { status: 'PREPARING', sourceBranchId: { in: ids('PREPARING') } }, select: transferSelect, orderBy: [{ transferDate: 'asc' }, { createdAt: 'asc' }] });
      const requests = await tx.stockProductRequest.findMany({
        where: { supplyBranchId: { in: ids('REQUESTS') }, status: { in: ['PENDING', 'APPROVED', 'PARTIAL'] }, archivedAt: null },
        select: { documentNo: true, status: true, createdAt: true, supplyBranchId: true, neededDate: true, requestedByName: true }, orderBy: { createdAt: 'asc' },
      });
      const orders = await tx.purchaseOrder.findMany({
        where: { branchId: { in: ids('ORDERS') }, status: { in: [...OPEN_ORDER] } },
        select: { branchId: true, status: true, createdAt: true, expectedDate: true, supplierId: true }, orderBy: [{ expectedDate: { sort: 'asc', nulls: 'last' } }, { createdAt: 'asc' }],
      });
      const supplier = orders[0] ? await tx.ledgerParty.findFirst({ where: { id: orders[0].supplierId }, select: { name: true } }) : null;
      const counts = async (key: 'COUNT_OPEN' | 'COUNT_APPROVE', status: 'OPEN' | 'SUBMITTED') => tx.stockCount.findMany({
        where: { branchId: { in: ids(key) }, status, archivedAt: null }, select: { branchId: true, countDate: true, warehouse: { select: { name: true } } }, orderBy: { createdAt: 'asc' },
      });
      const open = await counts('COUNT_OPEN', 'OPEN');
      const submitted = await counts('COUNT_APPROVE', 'SUBMITTED');

      type Row = { branchId: string; due: Date | null; day: Date; status: string; no?: string; who: string | null };
      const task = (key: StockTaskKey, rows: Row[]): StockTask[] => {
        if (!rows.length) return [];
        const late = rows.filter((r) => r.due && r.due < (day.get(r.branchId) ?? r.due)).length;
        const since = new Date(Math.max(Math.min(...rows.map((r) => r.day.getTime())), Date.now() - LIST_DAYS * 86_400_000));
        return [{ key, count: rows.length, late, first: { no: rows[0].no ?? null, who: rows[0].who }, since: iso(since), status: rows.every((r) => r.status === rows[0].status) ? rows[0].status : null }];
      };
      const countRows = (rows: typeof open, status: string): Row[] => rows.map((r) => ({ branchId: r.branchId, due: r.countDate, day: r.countDate, status, who: r.warehouse.name }));
      return {
        items: [
          ...task('INCOMING', incoming.map((r) => ({ branchId: r.targetBranchId, due: r.transferDate, day: r.transferDate, status: 'IN_TRANSIT', no: r.documentNo, who: r.sourceWarehouse.name }))),
          ...task('ORDERS', orders.map((r) => ({ branchId: r.branchId, due: r.expectedDate, day: r.createdAt, status: r.status, who: r === orders[0] ? (supplier?.name ?? null) : null }))),
          // Talep listesinin günü şubenin saatiyledir; bir gün pay gece açılan talebi de içeride tutar.
          ...task('REQUESTS', requests.map((r) => ({ branchId: r.supplyBranchId, due: r.neededDate, day: new Date(r.createdAt.getTime() - 86_400_000), status: r.status, no: r.documentNo, who: r.requestedByName }))),
          ...task('PREPARING', preparing.map((r) => ({ branchId: r.sourceBranchId, due: r.plannedAt, day: r.transferDate, status: 'PREPARING', no: r.documentNo, who: r.targetWarehouse.name }))),
          ...task('COUNT_OPEN', countRows(open, 'OPEN')),
          ...task('COUNT_APPROVE', countRows(submitted, 'SUBMITTED')),
        ],
      };
    });
  }
}
