import { BadRequestException, Controller, ForbiddenException, Get, Header, Query, Req, SetMetadata, UseGuards, UseInterceptors } from '@nestjs/common';
import { IsUUID, Matches } from 'class-validator';
import type { Request } from 'express';

import { Public } from '../common/decorators';
import { branchTaxRate } from '../pos/catalog.service';
import { openItems } from '../pos/open-items';
import { PrismaService, Tx } from '../db/prisma.service';
import { branchBlocks } from '../modules/branch-policy';
import { moduleDisabled } from '../modules/errors';
import { loadModuleState } from '../modules/module-state';
import { V1PageQueryDto } from './api-access.dto';
import { ApiKeyContext, ApiKeyGuard, ApiReasonInterceptor, assertBranchInScope, POS_READ_ROUTE } from './api-key.guard';
import { decodeCursor, page, range, tl, V1_DEFAULT_LIMIT } from './v1.service';

class CatalogQuery extends V1PageQueryDto {
  @IsUUID() branchId!: string;
}
class ReportQuery extends CatalogQuery {
  @Matches(/^\d{4}-\d{2}-\d{2}$/) from!: string;
  @Matches(/^\d{4}-\d{2}-\d{2}$/) to!: string;
}

type ReadRequest = Request & { apiKey: ApiKeyContext };
type Site = { businessId: string; business: { currency: string } };
type Paging = { id?: { gt: string }; take: number; limit: number };
const day = (value: Date | null) => value?.toISOString().slice(0, 10);
const saleContext = { branchId: true, businessDate: true, type: true, status: true, currency: true } as const;
const saleFilter = (q: ReportQuery) => {
  const { from, to } = range(q);
  return { branchId: q.branchId, businessDate: { gte: from, lte: to }, source: { kind: 'POS' as const } };
};

@Controller('v1/pos')
@Public()
@SetMetadata(POS_READ_ROUTE, true)
@UseGuards(ApiKeyGuard)
@UseInterceptors(ApiReasonInterceptor)
export class PosReadController {
  constructor(private readonly db: PrismaService) {}

  private read<T>(key: ApiKeyContext, q: CatalogQuery, query: (tx: Tx, site: Site, paging: Paging) => Promise<T>) {
    if (key.scope !== 'POS_READ' || !key.branchIds.length) throw new ForbiddenException();
    assertBranchInScope(key, q.branchId);
    const limit = q.limit ?? V1_DEFAULT_LIMIT;
    const cursor = decodeCursor(q.cursor);
    if (cursor?.at) throw new BadRequestException('Geçersiz sayfa imleci.');
    return this.db.run({ accountId: key.accountId }, async tx => {
      const state = await loadModuleState(tx, key.accountId);
      for (const m of ['SALES', 'POS'] as const) if (!state.active.includes(m)) throw moduleDisabled(m);
      const exceptions = (await branchBlocks(tx, key.accountId)).find(row => row.branchId === q.branchId.toLowerCase());
      for (const m of ['API_ACCESS', 'POS'] as const) if (exceptions?.blocked.includes(m)) throw moduleDisabled(m);
      const site = await tx.branch.findFirst({
        where: { id: q.branchId, accountId: key.accountId, archivedAt: null, business: { archivedAt: null } },
        select: { businessId: true, business: { select: { currency: true } } },
      });
      if (!site) throw new ForbiddenException({ statusCode: 403, code: 'BRANCH_SCOPE', message: 'Şube kullanılamıyor.' });
      return query(tx, site, { id: cursor ? { gt: cursor.id } : undefined, limit, take: limit + 1 });
    });
  }

  @Get('catalog')
  @Header('Cache-Control', 'no-store')
  catalog(@Req() req: ReadRequest, @Query() q: CatalogQuery) {
    return this.read(req.apiKey, q, async (tx, site, { id, take, limit }) => {
      const rows = await openItems((after, size) => tx.posMenuItem.findMany({
        where: { id: after ? { gt: after } : undefined, businessId: site.businessId, active: true, archivedAt: null },
        select: { id: true, productKey: true, code: true, name: true, saleUnit: true, openPrice: true, price: true, prepMinutes: true,
          taxRateBp: true, menuCategory: { select: { name: true } },
          prices: { where: { branchId: q.branchId }, select: { price: true, available: true, taxRateBp: true }, take: 1 } },
        orderBy: { id: 'asc' }, take: size,
      }), id?.gt, take);
      const { items, nextCursor } = page(rows, limit);
      return { items: items.map(({ menuCategory, price, prices, taxRateBp, ...item }) => ({
        ...item, branchId: q.branchId, currency: site.business.currency, category: menuCategory?.name ?? null,
        listPrice: tl(prices[0]?.price ?? price), taxRate: branchTaxRate({ taxRateBp }, prices[0]) / 100,
      })), nextCursor };
    });
  }

  @Get('sales')
  @Header('Cache-Control', 'no-store')
  sales(@Req() req: ReadRequest, @Query() q: ReportQuery) {
    return this.read(req.apiKey, q, async (tx, _, { id, take, limit }) => {
      const rows = await tx.sale.findMany({
        where: { id, ...saleFilter(q) }, orderBy: { id: 'asc' }, take,
        select: { id: true, ...saleContext, soldAt: true, orderType: true, total: true, discountTotal: true,
          tipTotal: true, taxTotal: true, nonRevenueTotal: true },
      });
      const { items, nextCursor } = page(rows, limit);
      return { items: items.map(s => ({
        ...s, businessDate: day(s.businessDate), total: tl(s.total), discountTotal: tl(s.discountTotal),
        tipTotal: tl(s.tipTotal), taxTotal: tl(s.taxTotal), nonRevenueTotal: tl(s.nonRevenueTotal),
      })), nextCursor };
    });
  }

  @Get('payments')
  @Header('Cache-Control', 'no-store')
  payments(@Req() req: ReadRequest, @Query() q: ReportQuery) {
    return this.read(req.apiKey, q, async (tx, _, { id, take, limit }) => {
      const rows = await tx.salePayment.findMany({
        where: { id, sale: saleFilter(q) }, orderBy: { id: 'asc' }, take,
        select: { id: true, saleId: true, method: true, amount: true, paidAt: true, sale: { select: saleContext } },
      });
      const { items, nextCursor } = page(rows, limit);
      return { items: items.map(({ sale, ...p }) => ({
        ...p, ...sale, businessDate: day(sale.businessDate), amount: tl(p.amount),
      })), nextCursor };
    });
  }

  @Get('products')
  @Header('Cache-Control', 'no-store')
  products(@Req() req: ReadRequest, @Query() q: ReportQuery) {
    return this.read(req.apiKey, q, async (tx, _, { id, take, limit }) => {
      const rows = await tx.saleItem.findMany({
        where: { id, sale: saleFilter(q) }, orderBy: { id: 'asc' }, take,
        select: { id: true, saleId: true, productKey: true, name: true, quantity: true, unitPrice: true, total: true,
          treat: true, nonRevenue: true, sale: { select: saleContext } },
      });
      const { items, nextCursor } = page(rows, limit);
      return { items: items.map(({ sale, ...p }) => ({
        ...p, ...sale, businessDate: day(sale.businessDate), quantity: Number(p.quantity), unitPrice: tl(p.unitPrice), total: tl(p.total),
      })), nextCursor };
    });
  }
}
