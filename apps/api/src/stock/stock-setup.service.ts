import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { PrismaService, Tx } from '../db/prisma.service';
import {
  ADJUST_REASONS,
  MAX_UNITS,
  MOVEMENT_TYPES,
  nameKey,
  PRODUCT_COLUMNS,
  OPENING_COLUMNS,
  PRODUCT_TYPES,
  ratioExample,
  RESET_CONFIRM_WORD,
  UNIT_FAMILIES,
  UnitFamily,
} from './stock';
import {
  assertSeesBusiness,
  coveredBranch,
  coveredBusiness,
  ensureUnits,
  ensureWarehouses,
  ensureWasteReasons,
  requireAny,
  STOCK_LOOKUP_READERS,
  STOCK_PERMISSIONS,
  visibleBranches,
} from './stock-common';
import { dryRun } from './dry-run';
import { assertGroupParent, groupDepths, loadGroups, lockGroups, MAX_GROUP_DEPTH, rollUp } from './stock-category-tree';
import { BusinessQueryDto, CreateCategoryDto, CreateNamedDto, CreateUnitDto, CreateWarehouseDto, ReorderDto, UpdateCategoryDto, UpdateNamedDto, UpdateUnitDto, UpdateWarehouseDto, WarehouseQueryDto } from './stock.dto';
import { tmsg } from '../i18n/msg';
import { labelText } from '../i18n/label-text';

const MAX_WAREHOUSES_PER_BRANCH = 20;
const MAX_CATEGORIES = 200;
const MAX_REASONS = 40;
const clean = (v: string) => v.trim().replace(/\s+/g, ' ');

/** Aynı adlı kayıt iletisi; tür başına ayrı ileti (sözlükte türle birlikte çevrilir). */
const DUPLICATE_NAME = {
  birim: tmsg('Bu adla bir birim zaten var.'),
  depo: tmsg('Bu adla bir depo zaten var.'),
  kategori: tmsg('Bu adla bir kategori zaten var.'),
  'zayi nedeni': tmsg('Bu adla bir zayi nedeni zaten var.'),
} as const;

function assertUnique(existing: { name: string; archivedAt: Date | null }[], name: string, what: keyof typeof DUPLICATE_NAME) {
  if (existing.some((e) => !e.archivedAt && nameKey(e.name) === nameKey(name))) throw new ConflictException(DUPLICATE_NAME[what]);
}

/** Stok tanımları: birimler, depolar, kategoriler, zayi nedenleri. */
@Injectable()
export class StockSetupService {
  constructor(private readonly db: PrismaService) {}

  /** Sabit listeler: arayüz etiketleri buradan alır. */
  meta(access: Access) {
    requireAny(access, STOCK_LOOKUP_READERS);
    return {
      unitFamilies: Object.entries(UNIT_FAMILIES).map(([key, f]) => ({ key, label: labelText(f.label), base: f.base })),
      productTypes: Object.entries(PRODUCT_TYPES).map(([key, label]) => ({ key, label: labelText(label) })),
      movementTypes: Object.entries(MOVEMENT_TYPES).map(([key, t]) => ({ key, label: labelText(t.label), direction: t.direction, reserved: !!t.reserved })),
      adjustReasons: Object.entries(ADJUST_REASONS).map(([key, label]) => ({ key, label: labelText(label) })),
      resetConfirmWord: RESET_CONFIRM_WORD,
      productColumns: PRODUCT_COLUMNS,
      openingColumns: OPENING_COLUMNS,
    };
  }

  // --- Birimler (hesap geneli) ---

  /** Birim eklemek ve değiştirmek işletme ya da hesap kapsamlı yönetme yetkisi ister. */
  private canManageUnits(access: Access) {
    const scope = access.scopeOf('STOCK_MANAGE');
    return scope === 'ACCOUNT' || scope === 'BUSINESS';
  }

  private assertManagesUnits(access: Access) {
    requireAny(access, ['STOCK_MANAGE']);
    if (!this.canManageUnits(access)) throw new ForbiddenException('Stok birimlerini yalnızca işletme ya da hesap kapsamlı yetkisi olanlar değiştirebilir.');
  }

  units(access: Access, q: { includeArchived?: boolean }) {
    requireAny(access, STOCK_LOOKUP_READERS);
    return this.db.run(access, async (tx) => {
      await ensureUnits(tx, access.accountId);
      const rows = await tx.stockUnit.findMany({
        where: q.includeArchived ? {} : { archivedAt: null },
        include: { _count: { select: { products: true, displayProducts: true } } },
        orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      });
      return { canManage: this.canManageUnits(access), items: rows.map(unitRowView) };
    });
  }

  createUnit(access: Access, dto: CreateUnitDto) {
    this.assertManagesUnits(access);
    return this.db.run(access, async (tx) => {
      await ensureUnits(tx, access.accountId);
      const name = clean(dto.name);
      const abbreviation = clean(dto.abbreviation);
      const existing = await tx.stockUnit.findMany({ select: { name: true, abbreviation: true, archivedAt: true, sortOrder: true } });
      if (existing.filter((u) => !u.archivedAt).length >= MAX_UNITS) throw new BadRequestException(tmsg('En fazla {sayi} stok birimi olabilir.', { sayi: MAX_UNITS }));
      assertUnique(existing, name, 'birim');
      if (existing.some((u) => !u.archivedAt && nameKey(u.abbreviation) === nameKey(abbreviation))) throw new ConflictException('Bu kısaltmayla bir birim zaten var.');
      const row = await tx.stockUnit.create({
        data: { accountId: access.accountId, name, abbreviation, family: dto.family, ratio: dto.ratio, sortOrder: Math.max(-1, ...existing.map((u) => u.sortOrder)) + 1 },
        include: { _count: { select: { products: true, displayProducts: true } } },
      });
      await audit(tx, access, { action: 'stock.unit_saved', entityType: 'STOCK_UNIT', entityId: row.id, meta: { name, abbreviation, family: dto.family, ratio: dto.ratio, created: true } });
      return unitRowView(row);
    });
  }

  updateUnit(access: Access, id: string, dto: UpdateUnitDto) {
    this.assertManagesUnits(access);
    return this.db.run(access, async (tx) => {
      const row = await tx.stockUnit.findUnique({ where: { id } });
      if (!row) throw new NotFoundException('Birim bulunamadı.');
      const others = await tx.stockUnit.findMany({ where: { id: { not: id } }, select: { name: true, abbreviation: true, archivedAt: true } });
      const data: Prisma.StockUnitUpdateInput = {};
      if (dto.name !== undefined) {
        const name = clean(dto.name);
        assertUnique(others, name, 'birim');
        data.name = name;
      }
      if (dto.abbreviation !== undefined) {
        const abbreviation = clean(dto.abbreviation);
        if (others.some((u) => !u.archivedAt && nameKey(u.abbreviation) === nameKey(abbreviation))) throw new ConflictException('Bu kısaltmayla bir birim zaten var.');
        data.abbreviation = abbreviation;
      }
      if (dto.ratio !== undefined && !new Prisma.Decimal(dto.ratio).eq(row.ratio)) {
        if (row.systemKey) throw new BadRequestException('Hazır birimin çevrim oranı değiştirilemez.');
        if (await this.unitUsed(tx, id)) throw new ConflictException('Bu birimle kayıt girilmiş; çevrim oranı artık değiştirilemez. Yeni bir birim ekleyin.');
        data.ratio = dto.ratio;
      }
      const updated = await tx.stockUnit.update({ where: { id }, data, include: { _count: { select: { products: true, displayProducts: true } } } });
      await audit(tx, access, {
        action: 'stock.unit_saved',
        entityType: 'STOCK_UNIT',
        entityId: id,
        meta: { name: updated.name, previousName: row.name, ratio: Number(updated.ratio), previousRatio: Number(row.ratio) },
      });
      return unitRowView(updated);
    });
  }

  /** Birimle herhangi bir kayıt (ürün, hareket, giriş, zayi) var mı? */
  private async unitUsed(tx: Tx, id: string): Promise<boolean> {
    const [p, d, m, e, w] = await Promise.all([
      tx.stockProduct.count({ where: { unitId: id } }),
      tx.stockProduct.count({ where: { displayUnitId: id } }),
      tx.stockMovement.count({ where: { enteredUnitId: id } }),
      tx.stockEntryLine.count({ where: { unitId: id } }),
      tx.stockWaste.count({ where: { unitId: id } }),
    ]);
    return p + d + m + e + w > 0;
  }

  setUnitArchived(access: Access, id: string, archived: boolean) {
    this.assertManagesUnits(access);
    return this.db.run(access, async (tx) => {
      const row = await tx.stockUnit.findUnique({ where: { id } });
      if (!row) throw new NotFoundException('Birim bulunamadı.');
      if (archived) {
        if (row.systemKey) throw new BadRequestException('Hazır birimler arşivlenemez.');
        const used = await tx.stockProduct.count({ where: { archivedAt: null, OR: [{ unitId: id }, { displayUnitId: id }] } });
        if (used) throw new ConflictException(tmsg('Bu birimi kullanan {used} ürün var. Önce ürünlerin birimini değiştirin.', { used }));
      } else {
        const others = await tx.stockUnit.findMany({ where: { id: { not: id } }, select: { name: true, abbreviation: true, archivedAt: true } });
        if (others.some(u => !u.archivedAt && nameKey(u.abbreviation) === nameKey(row.abbreviation))) {
          throw new ConflictException('Bu kısaltmayla bir birim zaten var.');
        }
        assertUnique(others, row.name, 'birim');
      }
      const updated = await tx.stockUnit.update({ where: { id }, data: { archivedAt: archived ? new Date() : null }, include: { _count: { select: { products: true, displayProducts: true } } } });
      await audit(tx, access, { action: 'stock.unit_archived', entityType: 'STOCK_UNIT', entityId: id, meta: { name: row.name, archived } });
      return unitRowView(updated);
    });
  }

  // --- Depolar (şubeye bağlı) ---

  warehouses(access: Access, q: WarehouseQueryDto) {
    requireAny(access, STOCK_LOOKUP_READERS);
    return this.db.run(access, async (tx) => {
      const branches = await visibleBranches(tx, access, STOCK_LOOKUP_READERS, q);
      await ensureWarehouses(tx, branches);
      const rows = await tx.stockWarehouse.findMany({
        where: { branchId: { in: branches.map((b) => b.id) }, ...(q.includeArchived ? {} : { archivedAt: null }) },
        include: { _count: { select: { levels: { where: { quantity: { not: 0 } } } } } },
        orderBy: [{ isSales: 'desc' }, { sortOrder: 'asc' }, { createdAt: 'asc' }],
      });
      const order = new Map(branches.map((b, i) => [b.id, i]));
      const branchOf = new Map(branches.map((b) => [b.id, b]));
      return {
        branches: branches.map((b) => ({ id: b.id, name: b.name, businessId: b.businessId, businessName: b.businessName, timezone: b.tz, dayShift: b.shift, canManage: access.coversBranch('STOCK_MANAGE', b) })),
        items: rows
          .sort((a, b) => (order.get(a.branchId) ?? 0) - (order.get(b.branchId) ?? 0))
          .map((w) => ({ ...warehouseView(w), branchName: branchOf.get(w.branchId)?.name ?? '', stockedProducts: w._count.levels, canManage: access.coversBranch('STOCK_MANAGE', { id: w.branchId, businessId: w.businessId }) })),
      };
    });
  }

  createWarehouse(access: Access, dto: CreateWarehouseDto) {
    return this.db.run(access, async (tx) => {
      const branch = await coveredBranch(tx, access, dto.branchId, ['STOCK_MANAGE'], { active: true });
      await ensureWarehouses(tx, [branch]);
      const name = clean(dto.name);
      const existing = await tx.stockWarehouse.findMany({ where: { branchId: branch.id }, select: { name: true, archivedAt: true, sortOrder: true } });
      if (existing.filter((w) => !w.archivedAt).length >= MAX_WAREHOUSES_PER_BRANCH) throw new BadRequestException(tmsg('Bir şubede en fazla {sayi} depo olabilir.', { sayi: MAX_WAREHOUSES_PER_BRANCH }));
      assertUnique(existing, name, 'depo');
      if (dto.isSales) await tx.stockWarehouse.updateMany({ where: { branchId: branch.id, isSales: true }, data: { isSales: false } });
      const row = await tx.stockWarehouse.create({
        data: { accountId: access.accountId, businessId: branch.businessId, branchId: branch.id, name, isSales: !!dto.isSales, sortOrder: Math.max(-1, ...existing.map((w) => w.sortOrder)) + 1 },
      });
      await audit(tx, access, { action: 'stock.warehouse_saved', entityType: 'STOCK_WAREHOUSE', entityId: row.id, meta: { name, branchId: branch.id, isSales: row.isSales, created: true } });
      return warehouseView(row);
    });
  }

  /** Ad değişir; `isSales: true` satış deposunu bu depoya taşır (eskisi kendiliğinden kapanır). */
  updateWarehouse(access: Access, id: string, dto: UpdateWarehouseDto) {
    return this.db.run(access, async (tx) => {
      const row = await tx.stockWarehouse.findUnique({ where: { id } });
      if (!row) throw new NotFoundException('Depo bulunamadı.');
      await coveredBranch(tx, access, row.branchId, ['STOCK_MANAGE']);
      const data: Prisma.StockWarehouseUpdateInput = {};
      if (dto.name !== undefined) {
        const name = clean(dto.name);
        const others = await tx.stockWarehouse.findMany({ where: { branchId: row.branchId, id: { not: id } }, select: { name: true, archivedAt: true } });
        assertUnique(others, name, 'depo');
        data.name = name;
      }
      let previousSalesId: string | null = null;
      if (dto.isSales !== undefined && dto.isSales !== row.isSales) {
        if (!dto.isSales) throw new BadRequestException('Şubede bir satış deposu olmalı. Satış deposunu değiştirmek için diğer depoyu satış deposu yapın.');
        if (row.archivedAt) throw new BadRequestException('Arşivlenmiş depo satış deposu yapılamaz.');
        const prev = await tx.stockWarehouse.findFirst({ where: { branchId: row.branchId, isSales: true }, select: { id: true } });
        previousSalesId = prev?.id ?? null;
        await tx.stockWarehouse.updateMany({ where: { branchId: row.branchId, isSales: true }, data: { isSales: false } });
        data.isSales = true;
      }
      const updated = await tx.stockWarehouse.update({ where: { id }, data });
      await audit(tx, access, {
        action: 'stock.warehouse_saved',
        entityType: 'STOCK_WAREHOUSE',
        entityId: id,
        meta: { name: updated.name, previousName: row.name, isSales: updated.isSales, ...(previousSalesId ? { previousSalesWarehouseId: previousSalesId } : {}) },
      });
      return warehouseView(updated);
    });
  }

  setWarehouseArchived(access: Access, id: string, archived: boolean) {
    return this.db.run(access, async (tx) => {
      const row = await tx.stockWarehouse.findUnique({ where: { id } });
      if (!row) throw new NotFoundException('Depo bulunamadı.');
      await coveredBranch(tx, access, row.branchId, ['STOCK_MANAGE']);
      if (archived) {
        if (row.isSales) throw new BadRequestException('Satış deposu arşivlenemez. Önce başka bir depoyu satış deposu yapın.');
        const stocked = await tx.stockLevel.count({ where: { warehouseId: id, quantity: { not: 0 } } });
        if (stocked) throw new ConflictException(tmsg('Bu depoda bakiyesi olan {stocked} ürün var. Arşivlemeden önce depoyu boşaltın.', { stocked }));
      } else {
        const others = await tx.stockWarehouse.findMany({ where: { branchId: row.branchId, id: { not: id } }, select: { name: true, archivedAt: true } });
        assertUnique(others, row.name, 'depo');
      }
      const updated = await tx.stockWarehouse.update({ where: { id }, data: { archivedAt: archived ? new Date() : null } });
      await audit(tx, access, { action: 'stock.warehouse_archived', entityType: 'STOCK_WAREHOUSE', entityId: id, meta: { name: row.name, archived } });
      return warehouseView(updated);
    });
  }

  // --- Kategoriler (işletme başına, kademeli) ---

  categories(access: Access, q: BusinessQueryDto) {
    requireAny(access, STOCK_PERMISSIONS);
    return this.db.run(access, async (tx) => {
      await assertSeesBusiness(tx, access, q.businessId, STOCK_PERMISSIONS);
      const rows = await tx.stockCategory.findMany({
        where: { businessId: q.businessId },
        include: { _count: { select: { products: { where: { archivedAt: null } } } } },
        orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      });
      const depths = groupDepths(rows);
      const totals = new Map(rollUp(rows, rows, (c) => c.id, () => ({ count: 0 }), (sum, c) => { sum.count += c._count.products; }).map((r) => [r.id, r.count]));
      return {
        canManage: access.coversBusiness('STOCK_MANAGE', q.businessId),
        maxDepth: MAX_GROUP_DEPTH,
        items: rows.filter((c) => q.includeArchived || !c.archivedAt).map((c) => ({ ...categoryView(c), depth: depths.get(c.id)!, productCount: c._count.products, totalProductCount: totals.get(c.id) ?? 0 })),
      };
    });
  }

  /** Üst grubu denetler. Çağıran `lockGroups` kilidini almış olmalı. */
  private async checkParent(tx: Tx, businessId: string, id: string | null, parentId: string) {
    const parent = await tx.stockCategory.findUnique({ where: { id: parentId }, select: { businessId: true, archivedAt: true } });
    if (!parent || parent.businessId !== businessId) throw new BadRequestException('Üst grup bu işletmeye ait değil.');
    if (parent.archivedAt) throw new BadRequestException('Üst grup arşivde.');
    assertGroupParent(await loadGroups(tx, [businessId]), id, parentId);
  }

  createCategory(access: Access, dto: CreateCategoryDto) {
    return this.db.run(access, (tx) => this.createCategoryIn(tx, access, dto));
  }

  /** Yazmadan sınar: bu kategori bugün açılabilir mi (öneri olarak bekletilmeden önce). */
  checkCreateCategory(access: Access, dto: CreateCategoryDto) {
    return dryRun(this.db, access, (tx) => this.createCategoryIn(tx, access, dto));
  }

  private async createCategoryIn(tx: Tx, access: Access, dto: CreateCategoryDto) {
    await coveredBusiness(tx, access, dto.businessId, 'STOCK_MANAGE');
    const name = clean(dto.name);
    if (dto.parentId) {
      await lockGroups(tx, dto.businessId);
      await this.checkParent(tx, dto.businessId, null, dto.parentId);
    }
    const existing = await tx.stockCategory.findMany({ where: { businessId: dto.businessId }, select: { name: true, archivedAt: true, sortOrder: true } });
    if (existing.filter((c) => !c.archivedAt).length >= MAX_CATEGORIES) throw new BadRequestException(tmsg('Bir işletmede en fazla {sayi} stok kategorisi olabilir.', { sayi: MAX_CATEGORIES }));
    assertUnique(existing, name, 'kategori');
    const row = await tx.stockCategory.create({ data: { accountId: access.accountId, businessId: dto.businessId, parentId: dto.parentId ?? null, name, sortOrder: Math.max(-1, ...existing.map((c) => c.sortOrder)) + 1 } });
    await audit(tx, access, { action: 'stock.category_saved', entityType: 'STOCK_CATEGORY', entityId: row.id, meta: { name, created: true, ...(row.parentId ? { parentId: row.parentId } : {}) } });
    return { ...categoryView(row), productCount: 0 };
  }

  updateCategory(access: Access, id: string, dto: UpdateCategoryDto) {
    return this.db.run(access, async (tx) => {
      const found = await tx.stockCategory.findUnique({ where: { id } });
      if (!found) throw new NotFoundException('Kategori bulunamadı.');
      await coveredBusiness(tx, access, found.businessId, 'STOCK_MANAGE');
      const data: Prisma.StockCategoryUncheckedUpdateInput = {};
      let row = found;
      if (dto.parentId !== undefined) {
        await lockGroups(tx, found.businessId);
        row = await tx.stockCategory.findUniqueOrThrow({ where: { id } });
        if (dto.parentId !== row.parentId) {
          if (dto.parentId) await this.checkParent(tx, row.businessId, row.id, dto.parentId);
          data.parentId = dto.parentId;
        }
      }
      if (dto.name !== undefined) {
        const name = clean(dto.name);
        const others = await tx.stockCategory.findMany({ where: { businessId: row.businessId, id: { not: id } }, select: { name: true, archivedAt: true } });
        assertUnique(others, name, 'kategori');
        data.name = name;
      }
      const updated = await tx.stockCategory.update({ where: { id }, data });
      await audit(tx, access, { action: 'stock.category_saved', entityType: 'STOCK_CATEGORY', entityId: id, meta: { name: updated.name, previousName: row.name, ...(data.parentId !== undefined ? { parentId: updated.parentId, previousParentId: row.parentId } : {}) } });
      return categoryView(updated);
    });
  }

  /** Kategori sırası: ürün listesi, stok durumu ve dışa aktarma aynı sırayı kullanır. */
  reorderCategories(access: Access, dto: ReorderDto) {
    return this.db.run(access, async (tx) => {
      await coveredBusiness(tx, access, dto.businessId, 'STOCK_MANAGE');
      const rows = await tx.stockCategory.findMany({ where: { businessId: dto.businessId }, select: { id: true } });
      const known = new Set(rows.map((r) => r.id));
      if (dto.ids.some((id) => !known.has(id)) || new Set(dto.ids).size !== dto.ids.length) throw new BadRequestException('Sıralama listesi bu işletmenin kategorileriyle uyuşmuyor.');
      for (const [i, id] of dto.ids.entries()) await tx.stockCategory.update({ where: { id }, data: { sortOrder: i } });
      await audit(tx, access, { action: 'stock.category_saved', entityType: 'STOCK_CATEGORY', entityId: dto.businessId, meta: { reordered: dto.ids.length } });
      return { ok: true };
    });
  }

  setCategoryArchived(access: Access, id: string, archived: boolean) {
    return this.db.run(access, async (tx) => {
      const row = await tx.stockCategory.findUnique({ where: { id } });
      if (!row) throw new NotFoundException('Kategori bulunamadı.');
      await coveredBusiness(tx, access, row.businessId, 'STOCK_MANAGE');
      await lockGroups(tx, row.businessId);
      if (archived) {
        const children = await tx.stockCategory.count({ where: { parentId: id, archivedAt: null } });
        if (children) throw new ConflictException(tmsg('Bu grubun altında {sayi} açık grup var. Önce onları taşıyın ya da arşivleyin.', { sayi: children }));
        const used = await tx.stockProduct.count({ where: { categoryId: id, archivedAt: null } });
        if (used) throw new ConflictException(tmsg('Bu kategoride {used} ürün var. Önce ürünleri başka kategoriye taşıyın ya da arşivleyin.', { used }));
      } else {
        const others = await tx.stockCategory.findMany({ where: { businessId: row.businessId, id: { not: id } }, select: { name: true, archivedAt: true } });
        assertUnique(others, row.name, 'kategori');
        const { parentId } = await tx.stockCategory.findUniqueOrThrow({ where: { id }, select: { parentId: true } });
        if (parentId && (await tx.stockCategory.findUniqueOrThrow({ where: { id: parentId }, select: { archivedAt: true } })).archivedAt) throw new ConflictException('Üst grup arşivde. Önce onu geri alın ya da bu grubu en üste taşıyın.');
      }
      const updated = await tx.stockCategory.update({ where: { id }, data: { archivedAt: archived ? new Date() : null } });
      await audit(tx, access, { action: 'stock.category_archived', entityType: 'STOCK_CATEGORY', entityId: id, meta: { name: row.name, archived } });
      return categoryView(updated);
    });
  }

  // --- Zayi nedenleri (işletme başına) ---

  wasteReasons(access: Access, q: BusinessQueryDto) {
    requireAny(access, STOCK_PERMISSIONS);
    return this.db.run(access, async (tx) => {
      await assertSeesBusiness(tx, access, q.businessId, STOCK_PERMISSIONS);
      await ensureWasteReasons(tx, access.accountId, q.businessId);
      const rows = await tx.stockWasteReason.findMany({
        where: { businessId: q.businessId, ...(q.includeArchived ? {} : { archivedAt: null }) },
        include: { _count: { select: { wastes: true } } },
        orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      });
      return { canManage: access.coversBusiness('STOCK_MANAGE', q.businessId), items: rows.map((r) => ({ ...namedView(r), label: labelText(r.name), builtin: !!r.systemKey, wasteCount: r._count.wastes })) };
    });
  }

  createWasteReason(access: Access, dto: CreateNamedDto) {
    return this.db.run(access, async (tx) => {
      await coveredBusiness(tx, access, dto.businessId, 'STOCK_MANAGE');
      await ensureWasteReasons(tx, access.accountId, dto.businessId);
      const name = clean(dto.name);
      const existing = await tx.stockWasteReason.findMany({ where: { businessId: dto.businessId }, select: { name: true, archivedAt: true, sortOrder: true } });
      if (existing.filter((r) => !r.archivedAt).length >= MAX_REASONS) throw new BadRequestException(tmsg('Bir işletmede en fazla {sayi} zayi nedeni olabilir.', { sayi: MAX_REASONS }));
      assertUnique(existing, name, 'zayi nedeni');
      const row = await tx.stockWasteReason.create({ data: { accountId: access.accountId, businessId: dto.businessId, name, sortOrder: Math.max(-1, ...existing.map((r) => r.sortOrder)) + 1 } });
      await audit(tx, access, { action: 'stock.waste_reason_saved', entityType: 'STOCK_WASTE_REASON', entityId: row.id, meta: { name, created: true } });
      return { ...namedView(row), builtin: false, wasteCount: 0 };
    });
  }

  updateWasteReason(access: Access, id: string, dto: UpdateNamedDto) {
    return this.db.run(access, async (tx) => {
      const row = await tx.stockWasteReason.findUnique({ where: { id } });
      if (!row) throw new NotFoundException('Zayi nedeni bulunamadı.');
      await coveredBusiness(tx, access, row.businessId, 'STOCK_MANAGE');
      const data: Prisma.StockWasteReasonUpdateInput = {};
      if (dto.name !== undefined) {
        const name = clean(dto.name);
        const others = await tx.stockWasteReason.findMany({ where: { businessId: row.businessId, id: { not: id } }, select: { name: true, archivedAt: true } });
        assertUnique(others, name, 'zayi nedeni');
        data.name = name;
      }
      const updated = await tx.stockWasteReason.update({ where: { id }, data });
      await audit(tx, access, { action: 'stock.waste_reason_saved', entityType: 'STOCK_WASTE_REASON', entityId: id, meta: { name: updated.name, previousName: row.name } });
      return namedView(updated);
    });
  }

  setWasteReasonArchived(access: Access, id: string, archived: boolean) {
    return this.db.run(access, async (tx) => {
      const row = await tx.stockWasteReason.findUnique({ where: { id } });
      if (!row) throw new NotFoundException('Zayi nedeni bulunamadı.');
      await coveredBusiness(tx, access, row.businessId, 'STOCK_MANAGE');
      if (archived) {
        const active = await tx.stockWasteReason.count({ where: { businessId: row.businessId, archivedAt: null, id: { not: id } } });
        if (!active) throw new BadRequestException('En az bir zayi nedeni açık kalmalı.');
      } else {
        const others = await tx.stockWasteReason.findMany({ where: { businessId: row.businessId, id: { not: id } }, select: { name: true, archivedAt: true } });
        assertUnique(others, row.name, 'zayi nedeni');
      }
      const updated = await tx.stockWasteReason.update({ where: { id }, data: { archivedAt: archived ? new Date() : null } });
      await audit(tx, access, { action: 'stock.waste_reason_archived', entityType: 'STOCK_WASTE_REASON', entityId: id, meta: { name: row.name, archived } });
      return namedView(updated);
    });
  }
}

type UnitWithCount = Prisma.StockUnitGetPayload<{ include: { _count: { select: { products: true; displayProducts: true } } } }>;

function unitRowView(u: UnitWithCount) {
  return {
    id: u.id,
    name: u.name,
    abbreviation: u.abbreviation,
    family: u.family as UnitFamily,
    familyLabel: labelText(UNIT_FAMILIES[u.family as UnitFamily].label),
    ratio: Number(u.ratio),
    /** Çevrim örneği: "1 koli = 24 adet". */
    example: ratioExample({ abbreviation: u.abbreviation, family: u.family as UnitFamily, ratio: u.ratio }),
    builtin: !!u.systemKey,
    productCount: u._count.products + u._count.displayProducts,
    archived: !!u.archivedAt,
  };
}

function warehouseView(w: { id: string; name: string; branchId: string; businessId: string; isSales: boolean; archivedAt: Date | null }) {
  return { id: w.id, name: w.name, branchId: w.branchId, businessId: w.businessId, isSales: w.isSales, archived: !!w.archivedAt };
}

function namedView(r: { id: string; name: string; sortOrder: number; archivedAt: Date | null }) {
  return { id: r.id, name: r.name, sortOrder: r.sortOrder, archived: !!r.archivedAt };
}

const categoryView = (r: Parameters<typeof namedView>[0] & { parentId: string | null }) => ({ ...namedView(r), parentId: r.parentId });
