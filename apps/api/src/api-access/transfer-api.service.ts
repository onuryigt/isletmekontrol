/**
 * Dış programın (lojistik, e-irsaliye) depo transferlerini okuması, teslim alması
 * ve e-irsaliye numarasını yazması (docs/sozlesme/dis-transfer.md). Teslim alma
 * panelle aynı kuralla, anahtarı açan kişinin yetkisiyle çalışır.
 */
import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { AccessService } from '../access/access.service';
import { audit } from '../audit/audit';
import { currentRequestMeta, requestMetaStorage } from '../db/request-context';
import type { Tx } from '../db/prisma.service';
import { validateBody } from '../pos-hub/source-events';
import { ReceiveTransferDto } from '../stock/stock-shipping.dto';
import { StockTransfersService } from '../stock/stock-transfers.service';
import { ApiKeyContext } from './api-key.guard';
import { TransferDespatchDto, TransfersQueryDto } from './transfer-api.dto';
import { DataApiService, decodeCursor, page, V1_DEFAULT_LIMIT } from './v1.service';

const INCLUDE = {
  sourceWarehouse: { select: { name: true } },
  targetWarehouse: { select: { name: true } },
  lines: { orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }], include: { product: { select: { code: true, name: true } }, unit: { select: { abbreviation: true } } } },
} satisfies Prisma.StockTransferInclude;
type Row = Prisma.StockTransferGetPayload<{ include: typeof INCLUDE }>;

const cancelled = () => new ConflictException({ statusCode: 409, code: 'TRANSFER_CANCELLED', message: 'Transfer iptal edilmiş.' });
const otherBranch = () => new ForbiddenException({ statusCode: 403, code: 'BRANCH_SCOPE', message: 'Bu işlem anahtarın şubelerinin dışında.' });

@Injectable()
export class TransferApiService {
  constructor(
    private readonly api: DataApiService,
    private readonly accesses: AccessService,
    private readonly transfers: StockTransfersService,
  ) {}

  list(key: ApiKeyContext, q: TransfersQueryDto) {
    const limit = q.limit ?? V1_DEFAULT_LIMIT;
    const cursor = decodeCursor(q.cursor);
    return this.api.run(key, ['STOCK'], async (tx) => {
      const scope = await this.api.branchFilter(tx, key, q.branchId, 'STOCK');
      const rows = await tx.stockTransfer.findMany({
        where: {
          ...(q.status ? { status: q.status } : {}),
          AND: [
            this.within(scope),
            q.updatedSince ? { updatedAt: { gte: new Date(q.updatedSince) } } : {},
            cursor?.at ? { OR: [{ updatedAt: { gt: cursor.at } }, { updatedAt: cursor.at, id: { gt: cursor.id } }] } : {},
          ],
        },
        orderBy: [{ updatedAt: 'asc' }, { id: 'asc' }],
        take: limit + 1,
        include: INCLUDE,
      });
      const p = page(rows, limit, (t) => t.updatedAt);
      return { items: p.items.map(view), nextCursor: p.nextCursor };
    });
  }

  one(key: ApiKeyContext, id: string) {
    return this.api.run(key, ['STOCK'], async (tx) => view((await this.find(tx, key, id)).row));
  }

  async receive(key: ApiKeyContext, id: string, body: unknown) {
    const dto = await validateBody(ReceiveTransferDto, body ?? {});
    const { row, name, createdById } = await this.api.run(key, ['STOCK'], async (tx) => {
      const { row, scope } = await this.find(tx, key, id);
      if (scope && !scope.includes(row.targetBranchId)) throw otherBranch();
      return { row, ...(await tx.apiKey.findUniqueOrThrow({ where: { id: key.keyId }, select: { name: true, createdById: true } })) };
    });
    if (row.status === 'CANCELLED') throw cancelled();
    if (row.status === 'RECEIVED') return { ...view(row), changed: false };
    // Anahtarı açan kişi ayrılmış ya da yetkisi alınmışsa anahtar da stok oynatamaz.
    const loaded = createdById ? await this.accesses.load(createdById, key.accountId) : null;
    if (!loaded?.ok || !loaded.access.coversBranch('STOCK_TRANSFER', { id: row.targetBranchId, businessId: row.targetBusinessId })) {
      throw new ForbiddenException({ statusCode: 403, code: 'KEY_OWNER_RIGHTS', message: 'Anahtarı açan kişinin bu şubede depo transferi yetkisi kalmamış. Yetkisi olan biri anahtarı yenilemeli.' });
    }
    await requestMetaStorage.run({ ...currentRequestMeta(), apiKey: { name, prefix: key.prefix } }, () => this.transfers.receive(loaded.access, id, dto, `Dış program: ${name}`));
    return { ...(await this.one(key, id)), changed: true };
  }

  async setDespatch(key: ApiKeyContext, id: string, body: unknown) {
    const dto = await validateBody(TransferDespatchDto, body);
    return this.api.run(key, ['STOCK'], async (tx) => {
      await tx.$queryRaw`SELECT id FROM stock_transfers WHERE account_id = ${key.accountId}::uuid AND id = ${id}::uuid FOR NO KEY UPDATE`;
      const { row, scope } = await this.find(tx, key, id);
      // İrsaliyeyi malı gönderen düzenler.
      if (scope && !scope.includes(row.sourceBranchId)) throw otherBranch();
      if (row.status === 'CANCELLED') throw cancelled();
      const at = dto.issuedAt ? new Date(dto.issuedAt) : null;
      if (row.despatchNo === dto.number && (!at || at.getTime() === row.despatchAt?.getTime())) return { ...view(row), changed: false };
      const { name } = await tx.apiKey.findUniqueOrThrow({ where: { id: key.keyId }, select: { name: true } });
      const saved = await tx.stockTransfer.update({ where: { id }, data: { despatchNo: dto.number, despatchAt: at ?? new Date(), despatchSource: name }, include: INCLUDE });
      await audit(tx, { accountId: key.accountId, userId: null }, {
        action: 'api.transfer_despatch', entityType: 'STOCK_TRANSFER', entityId: id,
        meta: { via: 'API', keyName: name, keyPrefix: key.prefix, documentNo: row.documentNo, before: row.despatchNo, after: dto.number },
      });
      return { ...view(saved), changed: true };
    });
  }

  private within(scope: string[] | null): Prisma.StockTransferWhereInput {
    return scope ? { OR: [{ sourceBranchId: { in: scope } }, { targetBranchId: { in: scope } }] } : {};
  }

  /** Göndereni de alanı da anahtarın şubeleri dışında olan transfer yok sayılır. */
  private async find(tx: Tx, key: ApiKeyContext, id: string): Promise<{ row: Row; scope: string[] | null }> {
    const scope = await this.api.branchFilter(tx, key, undefined, 'STOCK');
    const row = await tx.stockTransfer.findFirst({ where: { id, AND: [this.within(scope)] }, include: INCLUDE });
    if (!row) throw new NotFoundException({ statusCode: 404, code: 'NOT_FOUND', message: 'Transfer bulunamadı.' });
    return { row, scope };
  }
}

/** Fiyat ve maliyet dışarıya verilmez. */
const view = (t: Row) => ({
  id: t.id,
  number: t.documentNo,
  status: t.status,
  transferDate: t.transferDate.toISOString().slice(0, 10),
  sourceBranchId: t.sourceBranchId,
  sourceWarehouseId: t.sourceWarehouseId,
  sourceWarehouseName: t.sourceWarehouse.name,
  targetBranchId: t.targetBranchId,
  targetWarehouseId: t.targetWarehouseId,
  targetWarehouseName: t.targetWarehouse.name,
  plannedAt: t.plannedAt,
  vehicle: t.vehicle,
  route: t.route,
  note: t.note,
  sentAt: t.sentAt,
  receivedAt: t.receivedAt,
  hasDifference: t.hasDifference,
  despatch: t.despatchNo && { number: t.despatchNo, source: t.despatchSource, at: t.despatchAt },
  lines: t.lines.map((l) => ({
    id: l.id,
    productId: l.productId,
    productCode: l.product.code,
    productName: l.product.name,
    quantity: l.quantity.toString(),
    /** Teslimde satır satır sayılmadıysa boş: gönderildiği gibi alınmıştır. */
    receivedQuantity: l.receivedQuantity?.toString() ?? null,
    damagedQuantity: l.damagedQuantity?.toString() ?? null,
    unit: l.unit.abbreviation,
  })),
  createdAt: t.createdAt,
  updatedAt: t.updatedAt,
});
