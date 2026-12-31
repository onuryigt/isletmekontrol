import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { isDeepStrictEqual } from 'node:util';

import { Access } from '../access/access';
import { audit, auditMany } from '../audit/audit';
import { BARCODE_ORDER, barcodeRows } from '../db/barcodes';
import { PrismaService, Tx } from '../db/prisma.service';
import { CsvColumn, toCsv } from '../reports/csv';
import { buildXlsx, XlsxCell } from '../timesheet/xlsx';
import {
  cellText,
  Dec,
  dec,
  ImportCell,
  convertQuantity,
  convertUnitPrice,
  isCritical,
  MAX_BARCODES,
  MAX_PRICE,
  nameKey,
  nextProductCode,
  normalizeBarcode,
  normalizeCode,
  num,
  parsePriceCell,
  parseQuantityCell,
  parseTypeCell,
  PRODUCT_COLUMNS,
  PRODUCT_TYPES,
  ProductType,
  splitBarcodes,
  UnitFamily,
  valueOf,
  ZERO,
} from './stock';
import { seesRecipeCost } from './cost-access';
import { actorName, assertSeesBusiness, coveredBusiness, ensureUnits, ensureWarehouses, requireAny, STOCK_LOOKUP_READERS, StockBranch, unitMap, UnitRow, unitView, warehousesOf } from './stock-common';
import { effectiveCritical, levelCoverage, levelKey, levelState, loadBranchLevels } from './stock-branch-levels';
import { lockForUnitChange, rebaseBranchLevels, rebasedLevel, rebasedListPrice, rebaseRecipes, unitChangeBlocker, unitTooCoarse, unitTooCoarseText } from './stock-unit-change';
import { groupScope } from './stock-category-tree';
import { lockProducts } from './stock-locks';
import { cleanNutrition, type Nutrition, nutritionBasis } from './stock-nutrition';
import { BulkRequestableDto, CreateProductDto, ImportProductsDto, PRODUCT_BULK_MAX, ProductListQueryDto, UpdateProductDto } from './stock.dto';
import { tmsg } from '../i18n/msg';
import { t, type Lang } from '../i18n/dictionary';
import { escapeLike, trContains } from '../db/tr-search';
import { labelText } from '../i18n/label-text';

export interface ExportFile {
  filename: string;
  mime: string;
  body: string | Buffer;
  meta: Record<string, unknown>;
}

export const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/**
 * CSV ya da Excel dosyası üretir (bütün stok dökümleri bunu kullanır).
 * `lang`: sayfa adının dili (sütun başlıklarını çağıran kendisi çevirir).
 */
export function exportFile<T>(base: string, sheet: string, format: 'csv' | 'xlsx' | undefined, columns: CsvColumn<T>[], rows: T[], meta: Record<string, unknown> = {}, lang: Lang = 'tr'): ExportFile {
  const info = { ...meta, rows: rows.length, format: format ?? 'csv' };
  if (format === 'xlsx') {
    const table: XlsxCell[][] = [columns.map((c) => c.header), ...rows.map((r) => columns.map((c) => c.value(r) as XlsxCell))];
    return { filename: `${base}.xlsx`, mime: XLSX_MIME, body: buildXlsx([{ name: t(lang, sheet), rows: table, widths: columns.map((c) => Math.max(12, c.header.length + 4)) }]), meta: info };
  }
  return { filename: `${base}.csv`, mime: 'text/csv; charset=utf-8', body: toCsv(columns, rows), meta: info };
}

const PRODUCT_INCLUDE = {
  category: { select: { id: true, name: true, sortOrder: true } },
  barcodes: { select: { barcode: true }, orderBy: BARCODE_ORDER },
} satisfies Prisma.StockProductInclude;

export type ProductRow = Prisma.StockProductGetPayload<{ include: typeof PRODUCT_INCLUDE }>;

const LIST_LIMIT = 3000;
const tl = (kurus: number | null) => (kurus === null ? '' : kurus / 100);

export function productView(p: ProductRow, units: Map<string, UnitRow>) {
  const unit = units.get(p.unitId)!;
  const display = p.displayUnitId ? units.get(p.displayUnitId) : undefined;
  return {
    id: p.id,
    businessId: p.businessId,
    name: p.name,
    code: p.code,
    type: p.type as ProductType,
    typeLabel: labelText(PRODUCT_TYPES[p.type as ProductType]),
    category: { id: p.category.id, name: p.category.name },
    unit: unitView(unit),
    displayUnit: display ? unitView(display) : null,
    criticalLevel: num(p.criticalLevel),
    maxLevel: num(p.maxLevel),
    trackLots: p.trackLots,
    shelfLifeDays: p.shelfLifeDays,
    minShipDays: p.minShipDays,
    expiryWarnDays: p.expiryWarnDays,
    priceDeviationPct: p.priceDeviationPct,
    quantityDeviationPct: p.quantityDeviationPct,
    nutrition: p.nutrition as Nutrition | null,
    /** Besin değerlerinin ölçüsü; uzunlukla ölçülen üründe boştur. */
    nutritionBasis: nutritionBasis(unit.family as UnitFamily),
    requestable: p.requestable,
    requestPackQuantity: num(p.requestPackQuantity),
    /** Başka şubeye transferde önerilen fiyat (stok birimi başına kuruş) ve indirimi (on binde). */
    branchPrice: num(p.branchPrice),
    branchDiscountBp: p.branchDiscountBp,
    listPrice: p.listPrice,
    /** Son alış fiyatı: stok birimi başına kuruş (ondalıklı olabilir). */
    lastCost: num(p.lastCost),
    lastCostAt: p.lastCostAt ? p.lastCostAt.toISOString().slice(0, 10) : null,
    barcodes: p.barcodes.map((b) => b.barcode),
    brand: p.brand,
    notes: p.notes,
    archived: !!p.archivedAt,
    createdAt: p.createdAt,
    createdByName: p.createdByName,
    updatedAt: p.updatedAt,
  };
}

/** Şube başına toplam: kritik seviye şubenin bütün depolarının toplamına bakar. */
export async function branchTotals(tx: Tx, where: Prisma.StockLevelWhereInput): Promise<Map<string, Map<string, Dec>>> {
  const levels = await tx.stockLevel.findMany({ where, select: { productId: true, quantity: true, warehouse: { select: { branchId: true } } } });
  const byProduct = new Map<string, Map<string, Dec>>();
  for (const l of levels) {
    const m = byProduct.get(l.productId) ?? new Map<string, Dec>();
    m.set(l.warehouse.branchId, (m.get(l.warehouse.branchId) ?? ZERO).add(l.quantity));
    byProduct.set(l.productId, m);
  }
  return byProduct;
}

/** Talep kolisinin yeni stok birimindeki değeri; birim ailesi başkaysa ya da miktar kaybolacaksa boş. */
function rebasedPack(pack: Dec | null, from: UnitRow, to: UnitRow): number | null {
  if (!pack || from.family !== to.family) return null;
  const next = convertQuantity(pack, from, to);
  return convertQuantity(next, to, from).eq(pack) ? Number(next) : null;
}

/** Şube fiyatının yeni stok birimindeki değeri (0,5 kuruş/g → 500 kuruş/kg); birim ailesi başkaysa ya da fiyat sınırı aşılıyorsa boş. */
function rebasedPrice(price: Dec | null, from: UnitRow, to: UnitRow): number | null {
  if (!price || from.family !== to.family) return null;
  const next = convertUnitPrice(price, from, to);
  return next.lte(MAX_PRICE) ? Number(next) : null;
}

interface PlanRow {
  row: number;
  action: 'CREATE' | 'UPDATE' | 'ERROR';
  name: string;
  code: string;
  messages: string[];
  data?: {
    productId?: string;
    name?: string;
    code?: string;
    categoryName?: string;
    type?: ProductType;
    unitId?: string;
    displayUnitId?: string | null;
    criticalLevel?: Dec;
    maxLevel?: Dec;
    listPrice?: number;
    barcodes?: string[];
    brand?: string;
    notes?: string;
  };
}

/** Stok ürün kartları: liste, ayrıntı, ekleme, düzeltme, arşiv, içe ve dışa aktarma. */
@Injectable()
export class StockProductsService {
  constructor(private readonly db: PrismaService) {}

  private where(q: ProductListQueryDto, categoryIds?: string[]): Prisma.StockProductWhereInput {
    const text = q.q?.trim();
    return {
      businessId: q.businessId,
      archivedAt: q.archived ? { not: null } : null,
      ...(categoryIds ? { categoryId: { in: categoryIds } } : {}),
      ...(q.type ? { type: q.type } : {}),
      ...(text
        ? {
            OR: [
              trContains('name', text),
              trContains('code', text),
              trContains('brand', text),
              { barcodes: { some: { barcode: { contains: escapeLike(text) } } } },
            ],
          }
        : {}),
    };
  }

  private async load(tx: Tx, access: Access, q: ProductListQueryDto) {
    const branches = (await assertSeesBusiness(tx, access, q.businessId, ['STOCK_VIEW'])).filter((b) => !q.branchId || b.id === q.branchId);
    if (q.branchId && !branches.length) throw new BadRequestException('Şube bu işletmeye ait değil ya da yetki alanınızda değil.');
    await ensureUnits(tx, access.accountId);
    const units = await unitMap(tx);
    const rows = await tx.stockProduct.findMany({ where: this.where(q, await groupScope(tx, [q.businessId], q.categoryId)), include: PRODUCT_INCLUDE, orderBy: [{ category: { sortOrder: 'asc' } }, { name: 'asc' }], take: LIST_LIMIT + 1 });
    const totals = await branchTotals(tx, { product: { businessId: q.businessId }, warehouse: { branchId: { in: branches.map((b) => b.id) } } });
    const overrides = await loadBranchLevels(tx, { businessIds: [q.businessId], branchIds: branches.map((b) => b.id) });
    const items = rows.slice(0, LIST_LIMIT).map((p) => {
      const perBranch = totals.get(p.id) ?? new Map<string, Dec>();
      const total = [...perBranch.values()].reduce((a, b) => a.add(b), ZERO);
      // Şube ürünü hiç taşımadıysa (hareketi yoksa) o şubede kritik sayılmaz.
      const criticalBranches = branches.filter((b) => perBranch.has(b.id) && isCritical(perBranch.get(b.id)!, effectiveCritical(overrides, b.id, p.id, p))).map((b) => b.id);
      return { ...productView(p, units), quantity: Number(total), stockValue: valueOf(total, p.lastCost), criticalBranchIds: criticalBranches, critical: criticalBranches.length > 0 };
    });
    const coverage = levelCoverage(
      rows.slice(0, LIST_LIMIT).filter((p) => !p.archivedAt).map((p) => levelState(p, branches.map((b) => ({ override: overrides.get(levelKey(b.id, p.id)), carried: !!totals.get(p.id)?.has(b.id) })))),
    );
    return { branches, coverage, items: q.critical ? items.filter((i) => i.critical) : items, truncated: rows.length > LIST_LIMIT };
  }

  list(access: Access, q: ProductListQueryDto) {
    requireAny(access, ['STOCK_VIEW']);
    return this.db.run(access, async (tx) => {
      const { branches, items, coverage, truncated } = await this.load(tx, access, q);
      const [categories, archivedCount] = await Promise.all([
        tx.stockCategory.findMany({ where: { businessId: q.businessId, archivedAt: null }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }], select: { id: true, name: true, parentId: true } }),
        tx.stockProduct.count({ where: { businessId: q.businessId, archivedAt: { not: null } } }),
      ]);
      return {
        items,
        truncated,
        categories,
        branches: branches.map((b) => ({ id: b.id, name: b.name })),
        total: {
          count: items.length,
          criticalCount: items.filter((i) => i.critical).length,
          stockValue: items.reduce((s, i) => s + (i.stockValue ?? 0), 0),
          unpricedCount: items.filter((i) => i.lastCost === null).length,
          archivedCount,
          ...coverage,
        },
        canManage: access.coversBusiness('STOCK_MANAGE', q.businessId),
        /** Toplu işlemde bir istekteki en çok kart. */
        bulkMax: PRODUCT_BULK_MAX,
      };
    });
  }

  /** Ürün seçiciler için hafif liste (ad, kod, barkod, birim). Her stok yetkisi okuyabilir. */
  lookup(access: Access, businessId: string) {
    requireAny(access, STOCK_LOOKUP_READERS);
    return this.db.run(access, async (tx) => {
      const branches = await assertSeesBusiness(tx, access, businessId, STOCK_LOOKUP_READERS);
      await ensureUnits(tx, access.accountId);
      const units = await unitMap(tx);
      const seesCost = seesRecipeCost(access, branches);
      const rows = await tx.stockProduct.findMany({ where: { businessId, archivedAt: null }, include: PRODUCT_INCLUDE, orderBy: [{ category: { sortOrder: 'asc' } }, { name: 'asc' }], take: LIST_LIMIT });
      return {
        items: rows.map((p) => ({
          id: p.id,
          name: p.name,
          code: p.code,
          barcodes: p.barcodes.map((b) => b.barcode),
          brand: p.brand,
          categoryName: p.category.name,
          unitId: p.unitId,
          displayUnitId: p.displayUnitId,
          family: units.get(p.unitId)!.family,
          lastCost: seesCost ? num(p.lastCost) : null,
          trackLots: p.trackLots,
          shelfLifeDays: p.shelfLifeDays,
          minShipDays: p.minShipDays,
          requestable: p.requestable,
        })),
        units: [...units.values()].filter((u) => !u.archivedAt).map(unitView),
      };
    });
  }

  detail(access: Access, id: string) {
    requireAny(access, ['STOCK_VIEW']);
    return this.db.run(access, async (tx) => {
      const p = await tx.stockProduct.findUnique({ where: { id }, include: PRODUCT_INCLUDE });
      if (!p) throw new NotFoundException('Ürün bulunamadı.');
      const branches = await assertSeesBusiness(tx, access, p.businessId, ['STOCK_VIEW']);
      await ensureWarehouses(tx, branches);
      const units = await unitMap(tx);
      const warehouses = await warehousesOf(tx, branches, { includeArchived: true });
      const levels = await tx.stockLevel.findMany({ where: { productId: id, warehouseId: { in: warehouses.map((w) => w.id) } }, select: { warehouseId: true, quantity: true, updatedAt: true } });
      const levelOf = new Map(levels.map((l) => [l.warehouseId, l]));
      const branchOf = new Map(branches.map((b) => [b.id, b]));
      const branchIds = branches.map((b) => b.id);
      const since30 = new Date(Date.now() - 30 * 86_400_000);
      const [movementCount, lastEntryLine, entryCount, waste30, waste30Unpriced, lastMovement] = await Promise.all([
        tx.stockMovement.count({ where: { productId: id, branchId: { in: branchIds } } }),
        tx.stockEntryLine.findFirst({
          where: { productId: id, entry: { status: 'ACTIVE', branchId: { in: branchIds } } },
          orderBy: [{ entry: { entryDate: 'desc' } }, { createdAt: 'desc' }],
          select: { quantity: true, unitId: true, unitPrice: true, exactUnitPrice: true, baseCost: true, entry: { select: { id: true, entryDate: true, supplierName: true, invoiceNo: true } } },
        }),
        tx.stockEntryLine.count({ where: { productId: id, entry: { status: 'ACTIVE', branchId: { in: branchIds } } } }),
        tx.stockWaste.aggregate({ where: { productId: id, status: 'ACTIVE', branchId: { in: branchIds }, wasteDate: { gte: since30 } }, _sum: { baseQuantity: true, costAmount: true }, _count: { _all: true } }),
        tx.stockWaste.count({ where: { productId: id, status: 'ACTIVE', branchId: { in: branchIds }, wasteDate: { gte: since30 }, costAmount: null } }),
        tx.stockMovement.findFirst({ where: { productId: id, branchId: { in: branchIds } }, orderBy: { createdAt: 'desc' }, select: { createdAt: true } }),
      ]);
      const rows = warehouses
        .filter((w) => !w.archivedAt || levelOf.get(w.id)?.quantity.isZero() === false)
        .map((w) => {
          const q = levelOf.get(w.id)?.quantity ?? ZERO;
          return { warehouseId: w.id, warehouseName: w.name, isSales: w.isSales, branchId: w.branchId, branchName: branchOf.get(w.branchId)?.name ?? '', quantity: Number(q), stockValue: valueOf(q, p.lastCost), updatedAt: levelOf.get(w.id)?.updatedAt ?? null };
        });
      const overrides = await loadBranchLevels(tx, { productIds: [id], branchIds: branches.map((b) => b.id) });
      const byBranch = branches
        .filter((b) => !b.archived || rows.some((r) => r.branchId === b.id && r.quantity !== 0))
        .map((b) => {
          const total = rows.filter((r) => r.branchId === b.id).reduce((s, r) => s.add(r.quantity), ZERO);
          const carried = warehouses.some((w) => w.branchId === b.id && levelOf.has(w.id));
          return { branchId: b.id, branchName: b.name, quantity: Number(total), critical: carried && isCritical(total, effectiveCritical(overrides, b.id, p.id, p)), criticalLevel: num(effectiveCritical(overrides, b.id, p.id, p)), stockValue: valueOf(total, p.lastCost) };
        });
      const total = byBranch.reduce((s, b) => s.add(b.quantity), ZERO);
      return {
        product: productView(p, units),
        levels: rows,
        byBranch,
        summary: {
          quantity: Number(total),
          stockValue: valueOf(total, p.lastCost),
          critical: byBranch.some((b) => b.critical),
          movementCount,
          lastMovementAt: lastMovement?.createdAt ?? null,
          entryCount,
          lastEntry: lastEntryLine
            ? {
                entryId: lastEntryLine.entry.id,
                entryDate: lastEntryLine.entry.entryDate.toISOString().slice(0, 10),
                supplierName: lastEntryLine.entry.supplierName,
                invoiceNo: lastEntryLine.entry.invoiceNo,
                quantity: Number(lastEntryLine.quantity),
                unit: units.get(lastEntryLine.unitId)?.abbreviation ?? '',
                unitPrice: num(lastEntryLine.exactUnitPrice) ?? lastEntryLine.unitPrice,
              }
            : null,
          // Tutarı bilinmeyen kayıt varsa toplam da bilinmez; 0 yazılmaz.
          waste30: { count: waste30._count._all, quantity: Number(waste30._sum.baseQuantity ?? 0), cost: waste30Unpriced ? null : (waste30._sum.costAmount ?? 0), unpricedCount: waste30Unpriced },
        },
        canManage: access.coversBusiness('STOCK_MANAGE', p.businessId),
        // Reçeteler ve "kullanan ürünler" 50. aşamada eklenecek.
      };
    });
  }

  // --- Yazma ---

  private async checkCategory(tx: Tx, businessId: string, categoryId: string) {
    const c = await tx.stockCategory.findUnique({ where: { id: categoryId }, select: { businessId: true, archivedAt: true } });
    if (!c || c.businessId !== businessId) throw new BadRequestException('Kategori bu işletmeye ait değil.');
    if (c.archivedAt) throw new BadRequestException('Arşivlenmiş kategoriye ürün eklenemez.');
  }

  private checkUnits(units: Map<string, UnitRow>, unitId: string, displayUnitId: string | null | undefined) {
    const unit = units.get(unitId);
    if (!unit || unit.archivedAt) throw new BadRequestException('Stok birimi bulunamadı ya da arşivlenmiş.');
    if (displayUnitId) {
      const display = units.get(displayUnitId);
      if (!display || display.archivedAt) throw new BadRequestException('Gösterim birimi bulunamadı ya da arşivlenmiş.');
      if (display.family !== unit.family) throw new BadRequestException('Gösterim birimi stok birimiyle aynı aileden olmalı (ör. g ve kg).');
    }
  }

  private cleanBarcodes(list: string[] | undefined): string[] {
    const out: string[] = [];
    for (const raw of list ?? []) {
      const b = normalizeBarcode(raw);
      if (!b) throw new BadRequestException(tmsg('Barkod geçersiz: {raw}', { raw }));
      if (!out.includes(b)) out.push(b);
    }
    if (out.length > MAX_BARCODES) throw new BadRequestException(tmsg('Bir ürüne en fazla {sayi} barkod eklenebilir.', { sayi: MAX_BARCODES }));
    return out;
  }

  private async assertBarcodesFree(tx: Tx, businessId: string, barcodes: string[], exceptProductId?: string) {
    if (!barcodes.length) return;
    const taken = await tx.stockProductBarcode.findFirst({
      where: { businessId, barcode: { in: barcodes }, ...(exceptProductId ? { productId: { not: exceptProductId } } : {}) },
      select: { barcode: true, product: { select: { name: true } } },
    });
    if (taken) throw new ConflictException(tmsg('{barcode} barkodu "{ad}" ürününde kayıtlı.', { barcode: taken.barcode, ad: taken.product.name }));
  }

  private async assertNameFree(tx: Tx, businessId: string, name: string, exceptId?: string) {
    // Harf eşlemesi veritabanının yerel ayarına bağlıdır (I/ı, İ/i); karşılaştırma burada Türkçe kuralla yapılır.
    const same = await tx.stockProduct.findMany({ where: { businessId, archivedAt: null, ...(exceptId ? { id: { not: exceptId } } : {}) }, select: { name: true } });
    if (same.some((s) => nameKey(s.name) === nameKey(name))) throw new ConflictException('Bu adla bir stok ürünü zaten var.');
  }

  private async resolveCode(tx: Tx, businessId: string, given: string | undefined, exceptId?: string): Promise<string> {
    if (given?.trim()) {
      const code = normalizeCode(given);
      if (!code) throw new BadRequestException('Stok kodu boşluk içeremez ve en çok 40 karakter olabilir.');
      const taken = await tx.stockProduct.findFirst({ where: { businessId, code, ...(exceptId ? { id: { not: exceptId } } : {}) }, select: { name: true } });
      if (taken) throw new ConflictException(tmsg('{code} stok kodu "{ad}" ürününde kayıtlı.', { code, ad: taken.name }));
      return code;
    }
    // Aynı anda iki ekleme aynı kodu üretmesin: işletme satırı kilitlenir.
    await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "businesses" WHERE "id" = ${businessId}::uuid FOR UPDATE`);
    const codes = await tx.stockProduct.findMany({ where: { businessId, code: { startsWith: 'ST' } }, select: { code: true } });
    return nextProductCode(codes.map((c) => c.code));
  }

  private levelsOk(critical: number | null | undefined, max: number | null | undefined) {
    if (critical !== null && critical !== undefined && max !== null && max !== undefined && max > 0 && critical > max) {
      throw new BadRequestException('Kritik seviye azami seviyeden büyük olamaz.');
    }
  }

  private async validateCreate(tx: Tx, access: Access, dto: CreateProductDto) {
    await coveredBusiness(tx, access, dto.businessId, 'STOCK_MANAGE');
    await ensureUnits(tx, access.accountId);
    const units = await unitMap(tx);
    const name = dto.name.trim().replace(/\s+/g, ' ');
    await this.checkCategory(tx, dto.businessId, dto.categoryId);
    this.checkUnits(units, dto.unitId, dto.displayUnitId);
    this.levelsOk(dto.criticalLevel, dto.maxLevel);
    await this.assertNameFree(tx, dto.businessId, name);
    const barcodes = this.cleanBarcodes(dto.barcodes);
    await this.assertBarcodesFree(tx, dto.businessId, barcodes);
    return { units, name, barcodes };
  }

  /** Yazmadan sınar: bu kart bugün açılabilir mi (öneri olarak bekletilmeden önce). */
  checkCreate(access: Access, dto: CreateProductDto) {
    return this.db.run(access, async (tx) => {
      await this.validateCreate(tx, access, dto);
      if (dto.code?.trim()) await this.resolveCode(tx, dto.businessId, dto.code);
    });
  }

  create(access: Access, dto: CreateProductDto) {
    return this.db.run(access, async (tx) => {
      const { units, name, barcodes } = await this.validateCreate(tx, access, dto);
      const code = await this.resolveCode(tx, dto.businessId, dto.code);
      const row = await tx.stockProduct.create({
        data: {
          accountId: access.accountId,
          businessId: dto.businessId,
          categoryId: dto.categoryId,
          name,
          code,
          type: dto.type ?? 'RAW',
          unitId: dto.unitId,
          displayUnitId: dto.displayUnitId ?? null,
          criticalLevel: dto.criticalLevel ?? null,
          maxLevel: dto.maxLevel ?? null,
          trackLots: dto.trackLots ?? false,
          shelfLifeDays: dto.shelfLifeDays ?? null,
          minShipDays: dto.minShipDays ?? null,
          expiryWarnDays: dto.expiryWarnDays ?? null,
          priceDeviationPct: dto.priceDeviationPct ?? null,
          quantityDeviationPct: dto.quantityDeviationPct ?? null,
          nutrition: cleanNutrition(dto.nutrition, units.get(dto.unitId)!.family as UnitFamily) ?? undefined,
          requestable: dto.requestable ?? false,
          requestPackQuantity: dto.requestPackQuantity ?? null,
          branchPrice: dto.branchPrice ?? null,
          branchDiscountBp: dto.branchDiscountBp ?? null,
          listPrice: dto.listPrice ?? null,
          brand: dto.brand?.trim() || null,
          notes: dto.notes?.trim() || null,
          createdById: access.userId,
          createdByName: await actorName(tx, access),
        },
        select: { id: true, type: true },
      });
      if (barcodes.length) await tx.stockProductBarcode.createMany({ data: barcodeRows({ accountId: access.accountId, businessId: dto.businessId, productId: row.id }, barcodes) });
      await audit(tx, access, { action: 'stock.product_created', entityType: 'STOCK_PRODUCT', entityId: row.id, meta: { name, code, type: row.type } });
      return productView(await tx.stockProduct.findUniqueOrThrow({ where: { id: row.id }, include: PRODUCT_INCLUDE }), units);
    });
  }

  update(access: Access, id: string, dto: UpdateProductDto) {
    return this.db.run(access, async (tx) => {
      const row = await tx.stockProduct.findUnique({ where: { id }, include: PRODUCT_INCLUDE });
      if (!row) throw new NotFoundException('Ürün bulunamadı.');
      await coveredBusiness(tx, access, row.businessId, 'STOCK_MANAGE');
      const units = await unitMap(tx);
      const data: Prisma.StockProductUncheckedUpdateInput = {};
      const changed: Record<string, unknown> = {};
      if (dto.name !== undefined) {
        const name = dto.name.trim().replace(/\s+/g, ' ');
        if (name !== row.name) {
          await this.assertNameFree(tx, row.businessId, name, id);
          data.name = name;
          changed.name = [row.name, name];
        }
      }
      if (dto.categoryId !== undefined && dto.categoryId !== row.categoryId) {
        await this.checkCategory(tx, row.businessId, dto.categoryId);
        data.categoryId = dto.categoryId;
        changed.categoryId = [row.categoryId, dto.categoryId];
      }
      if (dto.code !== undefined && normalizeCode(dto.code) !== row.code) {
        data.code = await this.resolveCode(tx, row.businessId, dto.code, id);
        changed.code = [row.code, data.code];
      }
      if (dto.type !== undefined && dto.type !== row.type) {
        data.type = dto.type;
        changed.type = [row.type, dto.type];
      }
      const unitId = dto.unitId ?? row.unitId;
      const displayUnitId = dto.displayUnitId === undefined ? row.displayUnitId : dto.displayUnitId;
      if (dto.unitId !== undefined && dto.unitId !== row.unitId) {
        // Miktarlar stok birimiyle saklanır: hareket varken birim değişirse geçmiş bozulur.
        await lockForUnitChange(tx, [id]);
        const current = await tx.stockProduct.findUniqueOrThrow({ where: { id }, select: { unitId: true, lastCost: true, criticalLevel: true, maxLevel: true, listPrice: true, requestPackQuantity: true, branchPrice: true } });
        if (current.unitId !== row.unitId) throw new ConflictException('Ürünün stok birimi bu sırada değişti. Sayfayı yenileyip yeniden deneyin.');
        // Çevrilecek değerler kilit beklenirken değişmiş olabilir.
        Object.assign(row, current);
        const moved = await tx.stockMovement.count({ where: { productId: id } });
        if (moved) throw new ConflictException('Bu ürünün hareketi var; stok birimi artık değiştirilemez. Gösterim birimini değiştirebilirsiniz.');
        // Fiyat geçmişi de stok birimi başınadır: birim değişirse eski fiyatlar yeni birimin fiyatı sanılır.
        const priced = await tx.stockCostRecord.count({ where: { productId: id, status: 'ACTIVE' } });
        if (priced || current.lastCost !== null) throw new ConflictException('Bu ürünün fiyat geçmişi var; stok birimi artık değiştirilemez. Gösterim birimini değiştirebilir ya da yeni ürün açabilirsiniz.');
        const blocker = await unitChangeBlocker(tx, row);
        if (blocker !== null) throw new ConflictException(blocker);
        data.unitId = dto.unitId;
        changed.unitId = [row.unitId, dto.unitId];
      }
      if (dto.unitId !== undefined || dto.displayUnitId !== undefined) this.checkUnits(units, unitId, displayUnitId);
      if (data.unitId) {
        const lines = await rebaseRecipes(tx, row, unitId, units);
        if (lines) changed.recipeLines = lines;
        // İstekte gelmeyen seviye ve fiyat da yeni birime çevrilir; gelen değer yeni birimle yazılmış sayılır.
        const [from, to] = [units.get(row.unitId)!, units.get(unitId)!];
        dto = {
          ...dto,
          criticalLevel: dto.criticalLevel === undefined ? num(rebasedLevel(row.criticalLevel, from, to)) : dto.criticalLevel,
          maxLevel: dto.maxLevel === undefined ? num(rebasedLevel(row.maxLevel, from, to)) : dto.maxLevel,
          listPrice: dto.listPrice === undefined ? rebasedListPrice(row.listPrice, from, to) : dto.listPrice,
        };
        const branches = await rebaseBranchLevels(tx, id, from, to);
        if (branches) changed.branchLevels = branches;
      }
      if (dto.displayUnitId !== undefined && dto.displayUnitId !== row.displayUnitId) {
        data.displayUnitId = dto.displayUnitId;
        changed.displayUnitId = [row.displayUnitId, dto.displayUnitId];
      }
      const critical = dto.criticalLevel === undefined ? num(row.criticalLevel) : dto.criticalLevel;
      const max = dto.maxLevel === undefined ? num(row.maxLevel) : dto.maxLevel;
      this.levelsOk(critical, max);
      if (dto.criticalLevel !== undefined && critical !== num(row.criticalLevel)) {
        data.criticalLevel = dto.criticalLevel;
        changed.criticalLevel = [num(row.criticalLevel), dto.criticalLevel];
      }
      if (dto.trackLots !== undefined && dto.trackLots !== row.trackLots) {
        data.trackLots = dto.trackLots;
        changed.trackLots = [row.trackLots, dto.trackLots];
      }
      for (const key of ['shelfLifeDays', 'minShipDays', 'expiryWarnDays', 'priceDeviationPct', 'quantityDeviationPct'] as const) {
        const value = dto[key];
        if (value === undefined || value === row[key]) continue;
        data[key] = value;
        changed[key] = [row[key], value];
      }
      // Tartılandan ölçülene geçen kartta eski değer başka ölçünündür: yenisi yazılmadıysa boşalır.
      const family = units.get(unitId)!.family as UnitFamily;
      const oldNutrition = row.nutrition as Nutrition | null;
      const nutrition = dto.nutrition !== undefined ? cleanNutrition(dto.nutrition, family) : units.get(row.unitId)!.family === family ? oldNutrition : null;
      if (!isDeepStrictEqual(nutrition, oldNutrition)) {
        data.nutrition = nutrition ?? Prisma.DbNull;
        changed.nutrition = [oldNutrition, nutrition];
      }
      if (dto.requestable !== undefined && dto.requestable !== row.requestable) {
        data.requestable = dto.requestable;
        changed.requestable = [row.requestable, dto.requestable];
      }
      // Birim değişince yazılmayan koli de çevrilir (2.500 g → 2,5 kg); çevrilemiyorsa boşalır.
      const pack = dto.requestPackQuantity !== undefined ? dto.requestPackQuantity : data.unitId ? rebasedPack(row.requestPackQuantity, units.get(row.unitId)!, units.get(unitId)!) : num(row.requestPackQuantity);
      if (pack !== num(row.requestPackQuantity)) {
        data.requestPackQuantity = pack;
        changed.requestPackQuantity = [num(row.requestPackQuantity), pack];
      }
      const branchPrice = dto.branchPrice !== undefined ? dto.branchPrice : data.unitId ? rebasedPrice(row.branchPrice, units.get(row.unitId)!, units.get(unitId)!) : num(row.branchPrice);
      if (branchPrice !== num(row.branchPrice)) {
        data.branchPrice = branchPrice;
        changed.branchPrice = [num(row.branchPrice), branchPrice];
      }
      if (dto.branchDiscountBp !== undefined && dto.branchDiscountBp !== row.branchDiscountBp) {
        data.branchDiscountBp = dto.branchDiscountBp;
        changed.branchDiscountBp = [row.branchDiscountBp, dto.branchDiscountBp];
      }
      if (dto.maxLevel !== undefined && max !== num(row.maxLevel)) {
        data.maxLevel = dto.maxLevel;
        changed.maxLevel = [num(row.maxLevel), dto.maxLevel];
      }
      if (dto.listPrice !== undefined && dto.listPrice !== row.listPrice) {
        data.listPrice = dto.listPrice;
        changed.listPrice = [row.listPrice, dto.listPrice];
      }
      if (dto.brand !== undefined && (dto.brand?.trim() || null) !== row.brand) {
        data.brand = dto.brand?.trim() || null;
        changed.brand = [row.brand, data.brand];
      }
      if (dto.notes !== undefined && (dto.notes?.trim() || null) !== row.notes) {
        data.notes = dto.notes?.trim() || null;
        changed.notes = true;
      }
      if (dto.barcodes !== undefined) {
        const barcodes = this.cleanBarcodes(dto.barcodes);
        // Liste baştan yazılır: aynı anda iki kayıt sıraya girer, ikincisi birincinin yazdığını görür.
        await lockProducts(tx, [id]);
        const current = (await tx.stockProductBarcode.findMany({ where: { productId: id }, orderBy: BARCODE_ORDER, select: { barcode: true } })).map((b) => b.barcode);
        if (barcodes.join('|') !== current.join('|')) {
          await this.assertBarcodesFree(tx, row.businessId, barcodes, id);
          // Hepsi yeniden yazılır: sırası değişen ya da araya giren barkod yazıldığı yerde kalsın.
          await tx.stockProductBarcode.deleteMany({ where: { productId: id } });
          if (barcodes.length) await tx.stockProductBarcode.createMany({ data: barcodeRows({ accountId: access.accountId, businessId: row.businessId, productId: id }, barcodes) });
          changed.barcodes = [current, barcodes];
        }
      }
      const updated = await tx.stockProduct.update({ where: { id }, data, include: PRODUCT_INCLUDE });
      if (Object.keys(changed).length) await audit(tx, access, { action: 'stock.product_updated', entityType: 'STOCK_PRODUCT', entityId: id, meta: { name: updated.name, changed } });
      return productView(updated, units);
    });
  }

  /** Seçili kartları talebe açar ya da kapatır. Seçimde bulunmayan, arşivli ya da yetki dışı tek kart varsa hiçbiri değişmez. */
  bulkRequestable(access: Access, dto: BulkRequestableDto) {
    requireAny(access, ['STOCK_MANAGE']);
    return this.db.run(access, async (tx) => {
      const ids = [...new Set(dto.ids.map((id) => id.toLowerCase()))];
      await lockProducts(tx, ids);
      const rows = await tx.stockProduct.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, businessId: true, requestable: true, archivedAt: true } });
      if (rows.length !== ids.length) throw new NotFoundException('Seçilen ürünlerden biri bulunamadı. Listeyi yenileyip yeniden seçin.');
      for (const businessId of new Set(rows.map((r) => r.businessId))) await coveredBusiness(tx, access, businessId, 'STOCK_MANAGE');
      const archived = rows.find((r) => r.archivedAt);
      if (archived) throw new ConflictException(tmsg('{ad} arşivde. Seçimden çıkarın ya da önce arşivden geri alın.', { ad: archived.name }));
      const changed = rows.filter((r) => r.requestable !== dto.requestable);
      if (changed.length) await tx.stockProduct.updateMany({ where: { id: { in: changed.map((r) => r.id) } }, data: { requestable: dto.requestable } });
      await auditMany(tx, access, changed.map((r) => ({ action: 'stock.product_updated' as const, entityType: 'STOCK_PRODUCT', entityId: r.id, meta: { name: r.name, bulk: true, changed: { requestable: [r.requestable, dto.requestable] } } })));
      return { requestable: dto.requestable, selected: rows.length, changed: changed.length };
    });
  }

  setArchived(access: Access, id: string, archived: boolean) {
    return this.db.run(access, async (tx) => {
      const row = await tx.stockProduct.findUnique({ where: { id }, include: PRODUCT_INCLUDE });
      if (!row) throw new NotFoundException('Ürün bulunamadı.');
      await coveredBusiness(tx, access, row.businessId, 'STOCK_MANAGE');
      if (archived) {
        const stocked = await tx.stockLevel.count({ where: { productId: id, quantity: { not: 0 } } });
        if (stocked) throw new ConflictException(tmsg('Bu ürünün {stocked} depoda bakiyesi var. Arşivlemeden önce stoğu düzeltin ya da zayi olarak düşün.', { stocked }));
      } else {
        await this.assertNameFree(tx, row.businessId, row.name, id);
        const cat = await tx.stockCategory.findUnique({ where: { id: row.categoryId }, select: { archivedAt: true } });
        if (cat?.archivedAt) throw new ConflictException('Ürünün kategorisi arşivde. Önce kategoriyi geri alın.');
      }
      const updated = await tx.stockProduct.update({ where: { id }, data: { archivedAt: archived ? new Date() : null }, include: PRODUCT_INCLUDE });
      await audit(tx, access, { action: 'stock.product_archived', entityType: 'STOCK_PRODUCT', entityId: id, meta: { name: row.name, code: row.code, archived } });
      return productView(updated, await unitMap(tx));
    });
  }

  // --- Dışa ve içe aktarma ---

  /** Ürün kartları dosyası: sütunlar içe aktarmayla aynıdır; sondaki iki sütun bilgidir. */
  async export(access: Access, q: ProductListQueryDto, lang: Lang = 'tr'): Promise<ExportFile> {
    requireAny(access, ['STOCK_VIEW']);
    const items = await this.db.run(access, async (tx) => (await this.load(tx, access, q)).items);
    type Row = (typeof items)[number];
    const value: Record<(typeof PRODUCT_COLUMNS)[number]['key'], (p: Row) => string | number | null> = {
      code: (p) => p.code,
      name: (p) => p.name,
      category: (p) => p.category.name,
      type: (p) => PRODUCT_TYPES[p.type],
      unit: (p) => p.unit.abbreviation,
      displayUnit: (p) => p.displayUnit?.abbreviation ?? '',
      criticalLevel: (p) => p.criticalLevel ?? '',
      maxLevel: (p) => p.maxLevel ?? '',
      listPrice: (p) => tl(p.listPrice),
      barcodes: (p) => p.barcodes.join(', '),
      brand: (p) => p.brand ?? '',
      notes: (p) => p.notes ?? '',
    };
    const columns: CsvColumn<Row>[] = [
      ...PRODUCT_COLUMNS.map((c) => ({ header: c.header, value: value[c.key] })),
      { header: t(lang, 'Toplam miktar'), value: (p) => p.quantity },
      { header: t(lang, 'Son alış fiyatı (TL)'), value: (p) => (p.lastCost === null ? '' : Math.round(p.lastCost) / 100) },
    ];
    return exportFile(`stok-urunleri${q.archived ? '-arsiv' : ''}`, 'Stok ürünleri', q.format, columns, items, { businessId: q.businessId }, lang);
  }

  /**
   * Ürün kartlarını dosyadan ekler ya da günceller. `dryRun` ise hiçbir şey
   * yazılmaz; satır satır ne olacağı döner. Yazarken hatalı satırlar atlanır
   * ve raporda kalır. Güncellemede boş hücre "değiştirme" demektir.
   */
  import(access: Access, dto: ImportProductsDto) {
    return this.db.run(
      access,
      async (tx) => {
        await coveredBusiness(tx, access, dto.businessId, 'STOCK_MANAGE');
        await ensureUnits(tx, access.accountId);
        let { rows, newCategories } = await this.plan(tx, dto.businessId, dto.rows);
        const rebased = rows.flatMap((r) => (r.data?.productId && r.data.unitId ? [r.data.productId] : []));
        if (!dto.dryRun && rebased.length) {
          // Birimi değişecek kart kilitlenince satırlar yeniden denetlenir: arada ilk hareketi yazılmış olabilir.
          // Sıra üretim emriyle aynıdır: önce işletme, sonra kart.
          await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "businesses" WHERE "id" = ${dto.businessId}::uuid FOR UPDATE`);
          await lockForUnitChange(tx, rebased);
          ({ rows, newCategories } = await this.plan(tx, dto.businessId, dto.rows));
        }
        const summary = {
          total: rows.length,
          create: rows.filter((r) => r.action === 'CREATE').length,
          update: rows.filter((r) => r.action === 'UPDATE').length,
          error: rows.filter((r) => r.action === 'ERROR').length,
          newCategories,
        };
        if (!dto.dryRun) await this.apply(tx, access, dto.businessId, rows);
        return { dryRun: dto.dryRun, summary, rows: rows.map(({ data: _data, ...r }) => r) };
      },
      { timeoutMs: 120_000 },
    );
  }

  private async plan(tx: Tx, businessId: string, input: Record<string, ImportCell>[]): Promise<{ rows: PlanRow[]; newCategories: string[] }> {
    const [units, categories, products, moved, priced] = await Promise.all([
      unitMap(tx),
      tx.stockCategory.findMany({ where: { businessId }, select: { id: true, name: true, archivedAt: true } }),
      tx.stockProduct.findMany({ where: { businessId }, include: { barcodes: { select: { barcode: true } } } }),
      tx.stockMovement.groupBy({ by: ['productId'], where: { businessId }, _count: { _all: true } }),
      tx.stockCostRecord.groupBy({ by: ['productId'], where: { businessId, status: 'ACTIVE' }, _count: { _all: true } }),
    ]);
    const hasPrice = new Set([...priced.map((p) => p.productId), ...products.filter((p) => p.lastCost !== null).map((p) => p.id)]);
    const hasMovement = new Set(moved.map((m) => m.productId));
    const unitByKey = new Map<string, UnitRow>();
    for (const u of units.values()) {
      if (u.archivedAt) continue;
      unitByKey.set(nameKey(u.abbreviation), u);
      if (!unitByKey.has(nameKey(u.name))) unitByKey.set(nameKey(u.name), u);
    }
    const categoryByKey = new Map(categories.map((c) => [nameKey(c.name), c]));
    const byCode = new Map(products.map((p) => [p.code, p]));
    const byName = new Map(products.filter((p) => !p.archivedAt).map((p) => [nameKey(p.name), p]));
    const barcodeOwner = new Map<string, string>();
    for (const p of products) for (const b of p.barcodes) barcodeOwner.set(b.barcode, p.id);
    const seenCodes = new Map<string, number>();
    const seenNames = new Map<string, number>();
    const seenBarcodes = new Map<string, number>();
    const newCategories = new Map<string, string>();
    const rows: PlanRow[] = [];

    input.forEach((cells, i) => {
      const rowNo = i + 2; // 1. satır başlıktır.
      const messages: string[] = [];
      const name = cellText(cells.name).replace(/\s+/g, ' ');
      const codeText = cellText(cells.code);
      const code = codeText ? normalizeCode(codeText) : null;
      if (codeText && !code) messages.push('Stok kodu boşluk içeremez ve en çok 40 karakter olabilir.');
      const existing = (code && byCode.get(code)) || (!code && name ? byName.get(nameKey(name)) : undefined) || undefined;
      if (existing?.archivedAt) messages.push('Bu ürün arşivde. Önce arşivden geri alın.');
      if (!existing && !name) messages.push('Ürün adı zorunlu.');
      if (name.length > 120) messages.push('Ürün adı en çok 120 karakter olabilir.');
      if (code) {
        if (seenCodes.has(code)) messages.push(`Stok kodu dosyada ${seenCodes.get(code)}. satırda da var.`);
        else seenCodes.set(code, rowNo);
      }
      const finalName = name || existing?.name || '';
      if (finalName) {
        const k = nameKey(finalName);
        if (seenNames.has(k)) messages.push(`Ürün adı dosyada ${seenNames.get(k)}. satırda da var.`);
        else seenNames.set(k, rowNo);
        const clash = byName.get(k);
        if (clash && clash.id !== existing?.id) messages.push('Bu adla başka bir stok ürünü var.');
      }
      const data: NonNullable<PlanRow['data']> = { productId: existing?.id };
      if (name && name !== existing?.name) data.name = name;
      if (!existing && code) data.code = code;

      const categoryName = cellText(cells.category).replace(/\s+/g, ' ');
      if (categoryName) {
        if (categoryName.length > 60) messages.push('Kategori adı en çok 60 karakter olabilir.');
        const c = categoryByKey.get(nameKey(categoryName));
        if (c?.archivedAt) messages.push(`"${c.name}" kategorisi arşivde.`);
        else if (!c) newCategories.set(nameKey(categoryName), categoryName);
        data.categoryName = c?.name ?? categoryName;
      } else if (!existing) messages.push('Kategori zorunlu.');

      const type = parseTypeCell(cells.type);
      if (type === 'invalid') messages.push('Tip tanınmadı (Hammadde, Yarı mamul ya da Mamul yazın).');
      else if (type) data.type = type;

      const unitText = cellText(cells.unit);
      let unit: UnitRow | undefined = existing ? units.get(existing.unitId) : undefined;
      if (unitText) {
        const u = unitByKey.get(nameKey(unitText));
        if (!u) messages.push(`"${unitText}" adında ya da kısaltmasında bir stok birimi yok.`);
        else if (existing && u.id !== existing.unitId && hasMovement.has(existing.id)) messages.push('Bu ürünün hareketi var; stok birimi değiştirilemez.');
        else if (existing && u.id !== existing.unitId && hasPrice.has(existing.id)) messages.push('Bu ürünün fiyat geçmişi var; stok birimi değiştirilemez.');
        else {
          unit = u;
          if (u.id !== existing?.unitId) data.unitId = u.id;
        }
      } else if (!existing) messages.push('Stok birimi zorunlu.');

      const displayText = cellText(cells.displayUnit);
      if (displayText) {
        const d = unitByKey.get(nameKey(displayText));
        if (!d) messages.push(`"${displayText}" adında ya da kısaltmasında bir gösterim birimi yok.`);
        else if (unit && d.family !== (unit.family as UnitFamily)) messages.push('Gösterim birimi stok birimiyle aynı aileden olmalı.');
        else data.displayUnitId = d.id;
      } else if (existing?.displayUnitId && unit && data.unitId) {
        // Stok birimi başka aileye geçtiyse eski gösterim birimi kalamaz.
        const old = units.get(existing.displayUnitId);
        if (old && old.family !== unit.family) data.displayUnitId = null;
      }

      const critical = parseQuantityCell(cells.criticalLevel);
      if (critical === 'invalid') messages.push('Kritik seviye sayı olmalı.');
      else if (critical) data.criticalLevel = critical;
      const max = parseQuantityCell(cells.maxLevel);
      if (max === 'invalid') messages.push('Azami seviye sayı olmalı.');
      else if (max) data.maxLevel = max;
      // Birimi değişen kartın dosyada yazmayan seviyeleri yeni birime çevrilir.
      const kept = (level: Dec | null | undefined) => (existing && data.unitId ? rebasedLevel(level ?? null, units.get(existing.unitId)!, units.get(data.unitId)!) : (level ?? null));
      const effCritical = data.criticalLevel ?? kept(existing?.criticalLevel);
      const effMax = data.maxLevel ?? kept(existing?.maxLevel);
      if (effCritical && effMax && effMax.gt(0) && effCritical.gt(effMax)) messages.push('Kritik seviye azami seviyeden büyük olamaz.');

      const price = parsePriceCell(cells.listPrice);
      if (price === 'invalid') messages.push('Liste fiyatı okunamadı.');
      else if (price !== null) data.listPrice = price;

      const barcodeText = cellText(cells.barcodes);
      if (barcodeText) {
        const list: string[] = [];
        for (const raw of splitBarcodes(barcodeText)) {
          const b = normalizeBarcode(raw);
          if (!b) messages.push(`Barkod geçersiz: ${raw}`);
          else if (!list.includes(b)) list.push(b);
        }
        if (list.length > MAX_BARCODES) messages.push(`Bir ürüne en fazla ${MAX_BARCODES} barkod eklenebilir.`);
        for (const b of list) {
          const owner = barcodeOwner.get(b);
          if (owner && owner !== existing?.id) messages.push(`${b} barkodu başka bir üründe kayıtlı.`);
          if (seenBarcodes.has(b)) messages.push(`${b} barkodu dosyada ${seenBarcodes.get(b)}. satırda da var.`);
          else seenBarcodes.set(b, rowNo);
        }
        data.barcodes = list;
      }
      const brand = cellText(cells.brand);
      if (brand.length > 80) messages.push('Marka en çok 80 karakter olabilir.');
      else if (brand) data.brand = brand;
      const notes = cellText(cells.notes);
      if (notes.length > 1000) messages.push('Not en çok 1000 karakter olabilir.');
      else if (notes) data.notes = notes;

      rows.push({
        row: rowNo,
        action: messages.length ? 'ERROR' : existing ? 'UPDATE' : 'CREATE',
        name: finalName,
        code: existing?.code ?? code ?? '',
        messages,
        data: messages.length ? undefined : data,
      });
    });
    const byId = new Map(products.map((p) => [p.id, p]));
    for (const r of rows) {
      if (!r.data?.productId || !r.data.unitId) continue;
      const cardName = byId.get(r.data.productId)!.name;
      const blocker = await unitChangeBlocker(tx, { id: r.data.productId, name: cardName });
      const coarse = blocker === null ? await unitTooCoarse(tx, r.data.productId, units.get(r.data.unitId)!, units) : null;
      if (blocker === null && coarse === null) continue;
      Object.assign(r, { action: 'ERROR', data: undefined });
      r.messages.push(blocker ?? unitTooCoarseText(cardName, coarse!));
    }
    // Yalnızca geçerli satırların istediği yeni kategoriler sayılır.
    const wanted = new Set(rows.filter((r) => r.data?.categoryName).map((r) => nameKey(r.data!.categoryName!)));
    return { rows, newCategories: [...newCategories.entries()].filter(([k]) => wanted.has(k)).map(([, v]) => v) };
  }

  private async apply(tx: Tx, access: Access, businessId: string, rows: PlanRow[]) {
    const valid = rows.filter((r) => r.data);
    if (!valid.length) return;
    const name = await actorName(tx, access);
    const units = await unitMap(tx);
    await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "businesses" WHERE "id" = ${businessId}::uuid FOR UPDATE`);
    const categories = await tx.stockCategory.findMany({ where: { businessId }, select: { id: true, name: true, sortOrder: true } });
    const categoryId = new Map(categories.map((c) => [nameKey(c.name), c.id]));
    let sort = Math.max(-1, ...categories.map((c) => c.sortOrder));
    for (const r of valid) {
      const cn = r.data!.categoryName;
      if (cn && !categoryId.has(nameKey(cn))) {
        const c = await tx.stockCategory.create({ data: { accountId: access.accountId, businessId, name: cn, sortOrder: ++sort } });
        categoryId.set(nameKey(cn), c.id);
      }
    }
    const codes = (await tx.stockProduct.findMany({ where: { businessId }, select: { code: true } })).map((c) => c.code);
    for (const r of valid) {
      const d = r.data!;
      const barcodes = d.barcodes;
      if (d.productId) {
        const card = d.unitId ? await tx.stockProduct.findUniqueOrThrow({ where: { id: d.productId }, select: { id: true, businessId: true, name: true, unitId: true, requestPackQuantity: true, branchPrice: true, criticalLevel: true, maxLevel: true, listPrice: true } }) : null;
        const [from, to] = card ? [units.get(card.unitId)!, units.get(d.unitId!)!] : [];
        if (card) {
          await rebaseRecipes(tx, card, d.unitId!, units);
          await rebaseBranchLevels(tx, card.id, from!, to!);
        }
        await tx.stockProduct.update({
          where: { id: d.productId },
          data: {
            ...(d.name ? { name: d.name } : {}),
            ...(d.categoryName ? { categoryId: categoryId.get(nameKey(d.categoryName))! } : {}),
            ...(d.type ? { type: d.type } : {}),
            ...(card && from && to
              ? {
                  unitId: d.unitId,
                  requestPackQuantity: rebasedPack(card.requestPackQuantity, from, to),
                  branchPrice: rebasedPrice(card.branchPrice, from, to),
                  criticalLevel: rebasedLevel(card.criticalLevel, from, to),
                  maxLevel: rebasedLevel(card.maxLevel, from, to),
                  listPrice: rebasedListPrice(card.listPrice, from, to),
                }
              : {}),
            ...(d.displayUnitId !== undefined ? { displayUnitId: d.displayUnitId } : {}),
            ...(d.criticalLevel ? { criticalLevel: d.criticalLevel } : {}),
            ...(d.maxLevel ? { maxLevel: d.maxLevel } : {}),
            ...(d.listPrice !== undefined ? { listPrice: d.listPrice } : {}),
            ...(d.brand ? { brand: d.brand } : {}),
            ...(d.notes ? { notes: d.notes } : {}),
          },
        });
        if (barcodes) {
          await tx.stockProductBarcode.deleteMany({ where: { productId: d.productId } });
          await tx.stockProductBarcode.createMany({ data: barcodeRows({ accountId: access.accountId, businessId, productId: d.productId! }, barcodes), skipDuplicates: true });
        }
      } else {
        const code = d.code ?? nextProductCode(codes);
        codes.push(code);
        const created = await tx.stockProduct.create({
          data: {
            accountId: access.accountId,
            businessId,
            categoryId: categoryId.get(nameKey(d.categoryName!))!,
            name: d.name!,
            code,
            type: d.type ?? 'RAW',
            unitId: d.unitId!,
            displayUnitId: d.displayUnitId ?? null,
            criticalLevel: d.criticalLevel ?? null,
            maxLevel: d.maxLevel ?? null,
            listPrice: d.listPrice ?? null,
            brand: d.brand ?? null,
            notes: d.notes ?? null,
            createdById: access.userId,
            createdByName: name,
          },
          select: { id: true, code: true },
        });
        if (barcodes?.length) await tx.stockProductBarcode.createMany({ data: barcodeRows({ accountId: access.accountId, businessId, productId: created.id }, barcodes) });
        r.code = created.code;
      }
    }
    await audit(tx, access, {
      action: 'stock.products_imported',
      entityType: 'BUSINESS',
      entityId: businessId,
      meta: { created: valid.filter((r) => r.action === 'CREATE').length, updated: valid.filter((r) => r.action === 'UPDATE').length, skipped: rows.length - valid.length },
    });
  }
}

export { dec };
