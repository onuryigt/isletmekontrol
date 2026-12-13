import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { PrismaService, Tx } from '../db/prisma.service';
import { CsvColumn } from '../reports/csv';
import { convertQuantity, convertUnitPrice, Dec, dec, num, UnitMismatchError } from './stock';
import { actorName, coveredWarehouse, documentDay, iso, requireAny, resolveRange, StockBranch, unitMap, UnitRow, visibleBranches } from './stock-common';
import { StockLedger } from './stock-ledger';
import { ExportFile, exportFile } from './stock-products.service';
import { CancelDto, CreateEntryDto, EntryQueryDto } from './stock.dto';

const PAGE_SIZE = 100;
const EXPORT_LIMIT = 20_000;
const tl = (kurus: number | null) => (kurus === null ? '' : kurus / 100);

const LINE_INCLUDE = {
  product: { select: { name: true, code: true, unit: { select: { abbreviation: true } } } },
  unit: { select: { abbreviation: true } },
  entry: { include: { warehouse: { select: { name: true } } } },
} satisfies Prisma.StockEntryLineInclude;
type LineRow = Prisma.StockEntryLineGetPayload<{ include: typeof LINE_INCLUDE }>;

/** Birim çevirisi: girilen birim ürünün stok birimiyle aynı aileden olmalı. */
export function unitsFor(units: Map<string, UnitRow>, unitId: string, productUnitId: string, productName: string): { from: UnitRow; to: UnitRow } {
  const from = units.get(unitId);
  const to = units.get(productUnitId)!;
  if (!from || from.archivedAt) throw new BadRequestException(`${productName}: birim bulunamadı ya da arşivlenmiş.`);
  if (from.family !== to.family) throw new BadRequestException(`${productName}: ${from.name} birimi ürünün stok birimine (${to.name}) çevrilemez.`);
  return { from, to };
}

/**
 * Stok girişi (mal kabul). Tedarikçi adı ve fatura numarası serbest metindir:
 * tedarikçi kartına ve faturaya bağlama 50. aşamanın işidir.
 */
@Injectable()
export class StockEntriesService {
  constructor(
    private readonly db: PrismaService,
    private readonly ledger: StockLedger,
  ) {}

  create(access: Access, dto: CreateEntryDto) {
    return this.db.run(access, async (tx) => {
      const { warehouse, branch } = await coveredWarehouse(tx, access, dto.warehouseId, ['STOCK_ENTRY'], { active: true });
      const entryDate = documentDay(dto.entryDate, branch.tz);
      const units = await unitMap(tx);
      const ids = [...new Set(dto.lines.map((l) => l.productId))];
      const cards = await tx.stockProduct.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, businessId: true, unitId: true, brand: true, archivedAt: true } });
      const cardOf = new Map(cards.map((p) => [p.id, p]));
      const prepared = dto.lines.map((l, i) => {
        const p = cardOf.get(l.productId);
        if (!p || p.businessId !== warehouse.businessId) throw new BadRequestException(`${i + 1}. satır: ürün bulunamadı.`);
        if (p.archivedAt) throw new BadRequestException(`${p.name} arşivde; giriş yapılamaz.`);
        const { from, to } = unitsFor(units, l.unitId, p.unitId, p.name);
        let base: Dec;
        try {
          base = convertQuantity(l.quantity, from, to);
        } catch (e) {
          if (e instanceof UnitMismatchError) throw new BadRequestException(`${p.name}: birim çevrilemedi.`);
          throw e;
        }
        if (base.isZero()) throw new BadRequestException(`${p.name}: miktar stok birimine çevrilince 0 kalıyor.`);
        const priced = l.unitPrice !== null && l.unitPrice !== undefined;
        return {
          line: l,
          product: p,
          base,
          baseCost: priced ? convertUnitPrice(l.unitPrice!, from, to) : null,
          lineTotal: priced ? Number(dec(l.quantity).mul(l.unitPrice!).toDecimalPlaces(0, Prisma.Decimal.ROUND_HALF_UP)) : null,
        };
      });
      const name = await actorName(tx, access);
      const entry = await tx.stockEntry.create({
        data: {
          accountId: access.accountId,
          businessId: warehouse.businessId,
          branchId: branch.id,
          warehouseId: warehouse.id,
          entryDate,
          supplierName: dto.supplierName?.trim().replace(/\s+/g, ' ') || null,
          invoiceNo: dto.invoiceNo?.trim() || null,
          note: dto.note?.trim() || null,
          totalAmount: prepared.reduce((s, p) => s + (p.lineTotal ?? 0), 0),
          createdById: access.userId,
          createdByName: name,
        },
      });
      // Hareketler ürün kartlarını kilitler: son alış fiyatı bundan sonra okunur ve yazılır.
      await this.ledger.post(
        tx,
        { accountId: access.accountId, userId: access.userId, name },
        prepared.map((p) => ({
          warehouseId: warehouse.id,
          productId: p.product.id,
          type: 'PURCHASE' as const,
          quantity: p.base,
          enteredQuantity: dec(p.line.quantity),
          enteredUnitId: p.line.unitId,
          unitCost: p.baseCost ?? undefined,
          businessDate: entryDate,
          sourceType: 'STOCK_ENTRY',
          sourceId: entry.id,
        })),
      );
      const costs = await tx.stockProduct.findMany({ where: { id: { in: ids } }, select: { id: true, lastCost: true, lastCostAt: true } });
      const costOf = new Map(costs.map((c) => [c.id, c]));
      await tx.stockEntryLine.createMany({
        data: prepared.map((p, i) => ({
          accountId: access.accountId,
          entryId: entry.id,
          productId: p.product.id,
          brand: p.line.brand?.trim() || p.product.brand || null,
          quantity: p.line.quantity,
          unitId: p.line.unitId,
          baseQuantity: p.base,
          unitPrice: p.line.unitPrice ?? null,
          lineTotal: p.lineTotal,
          baseCost: p.baseCost,
          previousCost: costOf.get(p.product.id)?.lastCost ?? null,
          sortOrder: i,
        })),
      });
      // Son alış fiyatı: daha yeni tarihli bir girişin fiyatını eski tarihli giriş ezmez.
      const newCost = new Map<string, Dec>();
      for (const p of prepared) if (p.baseCost) newCost.set(p.product.id, p.baseCost);
      for (const [productId, cost] of newCost) {
        const cur = costOf.get(productId);
        if (!cur?.lastCostAt || cur.lastCostAt.getTime() <= entryDate.getTime()) await tx.stockProduct.update({ where: { id: productId }, data: { lastCost: cost, lastCostAt: entryDate } });
      }
      await audit(tx, access, {
        action: 'stock.entry_created',
        entityType: 'STOCK_ENTRY',
        entityId: entry.id,
        meta: { branchId: branch.id, warehouse: warehouse.name, entryDate: iso(entryDate), lineCount: prepared.length, totalAmount: entry.totalAmount, supplierName: entry.supplierName, invoiceNo: entry.invoiceNo },
      });
      return this.detailIn(tx, access, entry.id);
    });
  }

  private async where(tx: Tx, access: Access, q: EntryQueryDto) {
    const branches = await visibleBranches(tx, access, ['STOCK_VIEW', 'STOCK_ENTRY'], { businessId: q.businessId, branchId: q.branchId, includeArchived: true });
    const range = resolveRange(q.from, q.to, iso(new Date()), 30);
    const text = q.q?.trim();
    const supplier = q.supplier?.trim();
    const entry: Prisma.StockEntryWhereInput = {
      branchId: { in: branches.map((b) => b.id) },
      entryDate: { gte: range.from, lte: range.to },
      ...(q.warehouseId ? { warehouseId: q.warehouseId } : {}),
      ...(q.status ? { status: q.status } : {}),
      ...(supplier ? { supplierName: { contains: supplier, mode: 'insensitive' } } : {}),
    };
    const where: Prisma.StockEntryLineWhereInput = {
      entry,
      ...(q.productId ? { productId: q.productId } : {}),
      ...(text
        ? {
            OR: [
              { product: { name: { contains: text, mode: 'insensitive' } } },
              { product: { code: { contains: text, mode: 'insensitive' } } },
              { brand: { contains: text, mode: 'insensitive' } },
              { entry: { invoiceNo: { contains: text, mode: 'insensitive' } } },
              { entry: { supplierName: { contains: text, mode: 'insensitive' } } },
            ],
          }
        : {}),
    };
    return { where, entry, branches, range };
  }

  private view(l: LineRow, branches: Map<string, StockBranch>) {
    return {
      id: l.id,
      entryId: l.entryId,
      entryDate: iso(l.entry.entryDate),
      status: l.entry.status,
      productId: l.productId,
      productName: l.product.name,
      productCode: l.product.code,
      brand: l.brand,
      quantity: Number(l.quantity),
      unit: l.unit.abbreviation,
      baseQuantity: Number(l.baseQuantity),
      baseUnit: l.product.unit.abbreviation,
      unitPrice: l.unitPrice,
      lineTotal: l.lineTotal,
      baseCost: num(l.baseCost),
      previousCost: num(l.previousCost),
      warehouseId: l.entry.warehouseId,
      warehouseName: l.entry.warehouse.name,
      branchId: l.entry.branchId,
      branchName: branches.get(l.entry.branchId)?.name ?? '',
      supplierName: l.entry.supplierName,
      invoiceNo: l.entry.invoiceNo,
      note: l.entry.note,
      createdByName: l.entry.createdByName,
      createdAt: l.entry.createdAt,
    };
  }

  /** Giriş satırları: en yeni üstte, sayfalı; toplamlar yalnızca iptal edilmemiş girişleri sayar. */
  list(access: Access, q: EntryQueryDto) {
    requireAny(access, ['STOCK_VIEW', 'STOCK_ENTRY']);
    return this.db.run(access, async (tx) => {
      const { where, entry, branches, range } = await this.where(tx, access, q);
      const page = q.page ?? 1;
      const active: Prisma.StockEntryLineWhereInput = { ...where, entry: { ...entry, status: q.status ?? 'ACTIVE' } };
      const [rows, count, sum, entryIds, suppliers] = await Promise.all([
        tx.stockEntryLine.findMany({ where, include: LINE_INCLUDE, orderBy: [{ entry: { entryDate: 'desc' } }, { entry: { createdAt: 'desc' } }, { sortOrder: 'asc' }], skip: (page - 1) * PAGE_SIZE, take: PAGE_SIZE }),
        tx.stockEntryLine.count({ where }),
        tx.stockEntryLine.aggregate({ where: active, _sum: { lineTotal: true }, _count: { _all: true } }),
        tx.stockEntryLine.findMany({ where: active, select: { entryId: true }, distinct: ['entryId'] }),
        tx.stockEntry.findMany({ where: { branchId: { in: branches.map((b) => b.id) }, supplierName: { not: null } }, select: { supplierName: true }, distinct: ['supplierName'], orderBy: { supplierName: 'asc' }, take: 200 }),
      ]);
      const branchOf = new Map(branches.map((b) => [b.id, b]));
      return {
        from: range.fromDay,
        to: range.toDay,
        page,
        pageSize: PAGE_SIZE,
        count,
        items: rows.map((l) => this.view(l, branchOf)),
        total: { lineCount: sum._count._all, entryCount: entryIds.length, amount: sum._sum.lineTotal ?? 0 },
        suppliers: suppliers.map((s) => s.supplierName!),
        canCreate: access.has('STOCK_ENTRY'),
      };
    });
  }

  async export(access: Access, q: EntryQueryDto): Promise<ExportFile> {
    requireAny(access, ['STOCK_VIEW', 'STOCK_ENTRY']);
    const { rows, range } = await this.db.run(access, async (tx) => {
      const { where, branches, range } = await this.where(tx, access, q);
      const lines = await tx.stockEntryLine.findMany({ where, include: LINE_INCLUDE, orderBy: [{ entry: { entryDate: 'desc' } }, { entry: { createdAt: 'desc' } }, { sortOrder: 'asc' }], take: EXPORT_LIMIT });
      const branchOf = new Map(branches.map((b) => [b.id, b]));
      return { rows: lines.map((l) => this.view(l, branchOf)), range };
    });
    type Row = (typeof rows)[number];
    const columns: CsvColumn<Row>[] = [
      { header: 'Tarih', value: (r) => r.entryDate },
      { header: 'Şube', value: (r) => r.branchName },
      { header: 'Depo', value: (r) => r.warehouseName },
      { header: 'Stok kodu', value: (r) => r.productCode },
      { header: 'Ürün adı', value: (r) => r.productName },
      { header: 'Marka', value: (r) => r.brand ?? '' },
      { header: 'Miktar', value: (r) => r.quantity },
      { header: 'Birim', value: (r) => r.unit },
      { header: 'Birim fiyat (TL)', value: (r) => tl(r.unitPrice) },
      { header: 'Tutar (TL)', value: (r) => tl(r.lineTotal) },
      { header: 'Tedarikçi', value: (r) => r.supplierName ?? '' },
      { header: 'Fatura no', value: (r) => r.invoiceNo ?? '' },
      { header: 'Not', value: (r) => r.note ?? '' },
      { header: 'Durum', value: (r) => (r.status === 'CANCELLED' ? 'İptal' : 'Geçerli') },
      { header: 'Kaydeden', value: (r) => r.createdByName },
    ];
    return exportFile(`stok-girisleri-${range.fromDay}_${range.toDay}`, 'Stok girişleri', q.format, columns, rows, { from: range.fromDay, to: range.toDay });
  }

  private async detailIn(tx: Tx, access: Access, id: string) {
    const e = await tx.stockEntry.findUnique({
      where: { id },
      include: { warehouse: { select: { name: true } }, lines: { orderBy: { sortOrder: 'asc' }, include: { product: { select: { name: true, code: true, unit: { select: { abbreviation: true } } } }, unit: { select: { abbreviation: true } } } } },
    });
    if (!e) throw new NotFoundException('Stok girişi bulunamadı.');
    const branches = await visibleBranches(tx, access, ['STOCK_VIEW', 'STOCK_ENTRY'], { branchId: e.branchId });
    const branch = branches[0];
    return {
      id: e.id,
      entryDate: iso(e.entryDate),
      status: e.status,
      branchId: e.branchId,
      branchName: branch.name,
      warehouseId: e.warehouseId,
      warehouseName: e.warehouse.name,
      supplierName: e.supplierName,
      invoiceNo: e.invoiceNo,
      note: e.note,
      totalAmount: e.totalAmount,
      createdByName: e.createdByName,
      createdAt: e.createdAt,
      cancelledAt: e.cancelledAt,
      cancelledByName: e.cancelledByName,
      cancelReason: e.cancelReason,
      canCancel: e.status === 'ACTIVE' && access.coversBranch('STOCK_ENTRY', branch),
      lines: e.lines.map((l) => ({
        id: l.id,
        productId: l.productId,
        productName: l.product.name,
        productCode: l.product.code,
        brand: l.brand,
        quantity: Number(l.quantity),
        unit: l.unit.abbreviation,
        baseQuantity: Number(l.baseQuantity),
        baseUnit: l.product.unit.abbreviation,
        unitPrice: l.unitPrice,
        lineTotal: l.lineTotal,
        // Maliyete etki: bu girişten önceki ve bu girişteki stok birimi fiyatı.
        baseCost: num(l.baseCost),
        previousCost: num(l.previousCost),
      })),
    };
  }

  detail(access: Access, id: string) {
    requireAny(access, ['STOCK_VIEW', 'STOCK_ENTRY']);
    return this.db.run(access, (tx) => this.detailIn(tx, access, id));
  }

  /**
   * Girişi iptal eder: satırlar ters hareketle stoktan düşülür. Mal o arada
   * kullanıldıysa bakiye eksiye düşebilir (iptal engellenmez, bakiye gerçeği
   * gösterir). Son alış fiyatı kalan girişlere göre yeniden belirlenir.
   */
  cancel(access: Access, id: string, dto: CancelDto) {
    return this.db.run(access, async (tx) => {
      const e = await tx.stockEntry.findUnique({ where: { id }, include: { lines: { orderBy: { sortOrder: 'asc' } } } });
      if (!e) throw new NotFoundException('Stok girişi bulunamadı.');
      const { warehouse, branch } = await coveredWarehouse(tx, access, e.warehouseId, ['STOCK_ENTRY']);
      if (e.status !== 'ACTIVE') throw new ConflictException('Bu giriş zaten iptal edilmiş.');
      const name = await actorName(tx, access);
      await this.ledger.post(
        tx,
        { accountId: access.accountId, userId: access.userId, name },
        e.lines.map((l) => ({
          warehouseId: e.warehouseId,
          productId: l.productId,
          type: 'PURCHASE_REVERSAL' as const,
          quantity: l.baseQuantity.neg(),
          enteredQuantity: l.quantity,
          enteredUnitId: l.unitId,
          unitCost: l.baseCost ?? undefined,
          businessDate: e.entryDate,
          sourceType: 'STOCK_ENTRY',
          sourceId: e.id,
          note: dto.reason,
        })),
        { allowNegative: true },
      );
      await tx.stockEntry.update({ where: { id }, data: { status: 'CANCELLED', cancelledAt: new Date(), cancelledById: access.userId, cancelledByName: name, cancelReason: dto.reason.trim() } });
      // Son alış fiyatı: kalan en yeni fiyatlı giriş; yoksa bu girişten önceki fiyat.
      const priced = e.lines.filter((l) => l.baseCost);
      for (const productId of new Set(priced.map((l) => l.productId))) {
        const latest = await tx.stockEntryLine.findFirst({
          where: { productId, baseCost: { not: null }, entry: { status: 'ACTIVE' } },
          orderBy: [{ entry: { entryDate: 'desc' } }, { createdAt: 'desc' }],
          select: { baseCost: true, entry: { select: { entryDate: true } } },
        });
        const previous = priced.find((l) => l.productId === productId)!.previousCost;
        await tx.stockProduct.update({ where: { id: productId }, data: latest ? { lastCost: latest.baseCost, lastCostAt: latest.entry.entryDate } : { lastCost: previous, lastCostAt: null } });
      }
      await audit(tx, access, { action: 'stock.entry_cancelled', entityType: 'STOCK_ENTRY', entityId: id, meta: { branchId: branch.id, warehouse: warehouse.name, entryDate: iso(e.entryDate), lineCount: e.lines.length, totalAmount: e.totalAmount, reason: dto.reason.trim() } });
      return this.detailIn(tx, access, id);
    });
  }
}
