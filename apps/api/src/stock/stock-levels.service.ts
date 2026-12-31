import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { PrismaService, Tx } from '../db/prisma.service';
import { CsvColumn } from '../reports/csv';
import { localStamp } from '../reports/local-stamp';
import {
  ADJUST_REASONS,
  AdjustReason,
  cellText,
  convertQuantity,
  convertUnitPrice,
  Dec,
  dec,
  ImportCell,
  isCritical,
  MOVEMENT_TYPES,
  MovementType,
  nameKey,
  normalizeCode,
  num,
  OPENING_COLUMNS,
  parsePriceCell,
  parseQuantityCell,
  RESET_CONFIRM_WORD,
  UnitMismatchError,
  valueOf,
  ZERO,
} from './stock';
import {
  actorName,
  coveredWarehouse,
  dbDay,
  ensureUnits,
  ensureWarehouses,
  iso,
  requireAny,
  resolveRange, stockReportDay,
  StockBranch,
  todayIn,
  unitMap,
  UnitRow,
  unitView,
  visibleBranches,
  warehousesOf,
} from './stock-common';
import { groupScope, loadGroups, rollUp } from './stock-category-tree';
import { effectiveCritical, effectiveLevels, levelCoverage, levelKey, levelState, loadBranchLevels } from './stock-branch-levels';
import { ConsumptionPair, loadConsumption, StockOutlook } from './stock-consumption';
import { seesCost } from './cost-access';
import { StockLedger } from './stock-ledger';
import { lockBusinessProducts, lockProducts } from './stock-locks';
import { ExportFile, exportFile } from './stock-products.service';
import { type StockValueInput, stockValueWhy } from './stock-value-why';
import { AdjustDto, ImportOpeningDto, LevelQueryDto, MovementQueryDto, ResetDto, ScopeQueryDto, ValueWhyQueryDto } from './stock.dto';
import { tmsg } from '../i18n/msg';
import { t, type Lang } from '../i18n/dictionary';
import { escapeLike, trContains } from '../db/tr-search';
import { labelText, noteText } from '../i18n/label-text';

const PAGE_SIZE = 100;
const EXPORT_LIMIT = 20_000;
const PRODUCT_LIMIT = 3000;
const DAY_MS = 86_400_000;
/** Genel bakışta kritik ürünlerin kaç gün yeteceğine ayrılan en uzun süre. */
const OUTLOOK_TIMEOUT_MS = 1500;

interface CriticalRow {
  productId: string;
  name: string;
  code: string;
  branchId: string;
  branchName: string;
  quantity: number;
  criticalLevel: number;
  unit: string;
  /** Yalnız istenirse dolar; hesaplanamadıysa (hata ya da süre aşımı) null. */
  outlook?: StockOutlook | null;
}

const tlCost = (cost: number | null) => (cost === null ? '' : Math.round(cost) / 100);
const tl = (kurus: number | null) => (kurus === null ? '' : kurus / 100);

interface OpeningPlanRow {
  row: number;
  action: 'CREATE' | 'SKIP' | 'ERROR';
  name: string;
  code: string;
  messages: string[];
  quantity: number | null;
  unit: string;
  data?: { productId: string; base: Dec; entered: Dec; unitId: string; baseCost: Dec | null; setCost: boolean };
}

/** Stok durumu, elle düzeltme, sıfırlama, hareket listesi, açılış miktarları ve genel bakış. */
@Injectable()
export class StockLevelsService {
  private readonly logger = new Logger(StockLevelsService.name);

  constructor(
    private readonly db: PrismaService,
    private readonly ledger: StockLedger,
  ) {}

  /**
   * Görünen şubelerden tek işletmeyi seçer: ürün kartları işletmeye aittir,
   * durum tablosu bir işletmenin ürünlerini gösterir.
   */
  private async scope(tx: Tx, access: Access, q: ScopeQueryDto) {
    const all = await visibleBranches(tx, access, ['STOCK_VIEW'], { branchId: q.branchId });
    const businesses = [...new Map(all.map((b) => [b.businessId, { id: b.businessId, name: b.businessName }])).values()];
    if (q.businessId && !businesses.some((b) => b.id === q.businessId)) {
      if (q.branchId) throw new BadRequestException('Şube bu işletmeye ait değil.');
      throw new ForbiddenException('Bu işletme yetki alanınızda değil.');
    }
    const businessId = q.businessId ?? businesses[0]?.id ?? null;
    const branches = all.filter((b) => b.businessId === businessId);
    return { businessId, businesses, branches };
  }

  private async loadStatus(tx: Tx, access: Access, q: LevelQueryDto) {
    const { businessId, businesses, branches } = await this.scope(tx, access, q);
    await ensureUnits(tx, access.accountId);
    await ensureWarehouses(tx, branches);
    const units = await unitMap(tx);
    const allWarehouses = await warehousesOf(tx, branches);
    const warehouses = q.warehouseId ? allWarehouses.filter((w) => w.id === q.warehouseId) : allWarehouses;
    if (q.warehouseId && !warehouses.length) throw new BadRequestException('Depo bu kapsamda değil ya da arşivlenmiş.');
    if (!businessId) return { businessId, businesses, branches, warehouses, allWarehouses, units, rows: [], coverage: levelCoverage([]), truncated: false };
    const text = q.q?.trim();
    const categoryIds = await groupScope(tx, [businessId], q.categoryId);
    const products = await tx.stockProduct.findMany({
      where: {
        businessId,
        ...(q.includeArchived ? {} : { archivedAt: null }),
        ...(categoryIds ? { categoryId: { in: categoryIds } } : {}),
        ...(text
          ? { OR: [trContains('name', text), trContains('code', text), trContains('brand', text), { barcodes: { some: { barcode: { contains: escapeLike(text) } } } }] }
          : {}),
      },
      select: { id: true, name: true, code: true, unitId: true, displayUnitId: true, criticalLevel: true, maxLevel: true, lastCost: true, lastCostAt: true, archivedAt: true, category: { select: { id: true, name: true, sortOrder: true } } },
      orderBy: [{ category: { sortOrder: 'asc' } }, { name: 'asc' }],
      take: PRODUCT_LIMIT + 1,
    });
    // Kritik seviye şube toplamına bakar: süzülen depo değil, şubenin bütün depoları sayılır.
    const levels = await tx.stockLevel.findMany({ where: { warehouseId: { in: allWarehouses.map((w) => w.id) }, product: { businessId } }, select: { productId: true, warehouseId: true, quantity: true } });
    const byProduct = new Map<string, Map<string, Dec>>();
    for (const l of levels) {
      const m = byProduct.get(l.productId) ?? new Map<string, Dec>();
      m.set(l.warehouseId, l.quantity);
      byProduct.set(l.productId, m);
    }
    const shown = new Set(warehouses.map((w) => w.id));
    const activeBranches = branches.filter((b) => allWarehouses.some((w) => w.branchId === b.id));
    const overrides = await loadBranchLevels(tx, { businessIds: [businessId], branchIds: activeBranches.map((b) => b.id) });
    // Tek şube bağlamında (şube ya da depo süzgeci) kritik/azami sütunu o şubenin etkin değerini gösterir.
    const focusBranchId = q.warehouseId ? warehouses[0].branchId : q.branchId && branches.length === 1 ? branches[0].id : null;
    const purchaseUnitOf = await lastPurchaseUnits(tx, products.slice(0, PRODUCT_LIMIT).map((p) => p.id));
    let rows = products.slice(0, PRODUCT_LIMIT).map((p) => {
      const per = byProduct.get(p.id) ?? new Map<string, Dec>();
      const quantity = [...per.entries()].filter(([w]) => shown.has(w)).reduce((s, [, v]) => s.add(v), ZERO);
      const criticalBranchIds = activeBranches
        .filter((b) => {
          if (q.warehouseId && warehouses[0].branchId !== b.id) return false;
          const own = allWarehouses.filter((w) => w.branchId === b.id);
          // Şube ürünü hiç taşımadıysa (hareketi yoksa) o şubede kritik sayılmaz.
          return own.some((w) => per.has(w.id)) && isCritical(own.reduce((s, w) => s.add(per.get(w.id) ?? ZERO), ZERO), effectiveCritical(overrides, b.id, p.id, p));
        })
        .map((b) => b.id);
      const unit = units.get(p.unitId)!;
      const display = p.displayUnitId ? units.get(p.displayUnitId) : undefined;
      const purchase = purchaseUnitOf.get(p.id);
      const purchaseUnit = purchase ? units.get(purchase) : undefined;
      const focus = focusBranchId ? effectiveLevels(p, overrides.get(levelKey(focusBranchId, p.id))) : null;
      const level = levelState(p, activeBranches.filter((b) => !focusBranchId || b.id === focusBranchId).map((b) => ({ override: overrides.get(levelKey(b.id, p.id)), carried: allWarehouses.some((w) => w.branchId === b.id && per.has(w.id)) })));
      return {
        productId: p.id,
        name: p.name,
        code: p.code,
        category: { id: p.category.id, name: p.category.name },
        unit: unitView(unit),
        displayUnit: display ? unitView(display) : null,
        /** Alış birimi: son etkin stok girişindeki birim (stok biriminden farklı ve aynı aileden ise). */
        purchaseUnit: purchaseUnit && purchaseUnit.id !== unit.id && purchaseUnit.family === unit.family && !purchaseUnit.archivedAt ? unitView(purchaseUnit) : null,
        criticalLevel: focus ? num(focus.critical) : num(p.criticalLevel),
        maxLevel: focus ? num(focus.max) : num(p.maxLevel),
        /** Seçili şubede kart değeri yerine şubeye özel seviye mi kullanılıyor? */
        branchOverride: !!focus && (focus.criticalSource === 'BRANCH' || focus.maxSource === 'BRANCH'),
        /** Şubelerden en az birinde şubeye özel seviye var mı? */
        hasBranchLevels: activeBranches.some((b) => overrides.has(levelKey(b.id, p.id))),
        lastCost: num(p.lastCost),
        lastCostAt: p.lastCostAt ? iso(p.lastCostAt) : null,
        archived: !!p.archivedAt,
        quantity: Number(quantity),
        byWarehouse: warehouses.map((w) => ({ warehouseId: w.id, quantity: Number(per.get(w.id) ?? ZERO) })),
        stockValue: valueOf(quantity, p.lastCost),
        hasLevel: [...per.keys()].some((w) => shown.has(w)),
        criticalBranchIds,
        critical: criticalBranchIds.length > 0,
        /** Kritik seviyesi izleniyor mu; izlenmiyorsa "yeterli" denemez. */
        levelTracked: level.tracked,
        levelMissing: level.missing,
      };
    });
    // Süzgeçlerden önce: "yalnız kritik" listesi boşken de kaç üründe seviye olmadığı bilinsin.
    const coverage = levelCoverage(rows.filter((r) => !r.archived).map((r) => ({ tracked: r.levelTracked, missing: r.levelMissing })));
    if (q.critical) rows = rows.filter((r) => r.critical);
    if (q.hideZero) rows = rows.filter((r) => r.quantity !== 0);
    return { businessId, businesses, branches, warehouses, allWarehouses, units, rows, coverage, truncated: products.length > PRODUCT_LIMIT };
  }

  /**
   * Stok değeri neden değişti: `days` gün önceki gün sonundan bugüne. Satırlar
   * stok durumuyla aynıdır; bugünkü toplam sayfadaki stok değerine eşittir.
   */
  valueWhy(access: Access, q: ValueWhyQueryDto) {
    requireAny(access, ['STOCK_VIEW']);
    const days = q.days ?? 30;
    return this.db.run(access, async (tx) => {
      const { branches, items, start, end } = await this.valueItems(tx, access, q, (today) => ({ start: new Date(dbDay(today).getTime() - days * DAY_MS), end: null }));
      return {
        days,
        from: iso(start),
        /** Farka giren hareketlerin ilk günü. */
        firstDay: iso(new Date(start.getTime() + DAY_MS)),
        to: end ? iso(end) : stockReportDay(branches),
        ...stockValueWhy(items),
      };
    });
  }

  /**
   * Asistanın sorusu: dönemden önceki gün sonundan dönemin son gününe. Dönem
   * bugünü kapsıyorsa bugünkü değer, bitmişse son gününün sonundaki değer.
   */
  valueChange(access: Access, scope: { businessIds: string[]; branchId?: string }, range: { from: string; to: string }, now = new Date()) {
    return this.db.run(access, async (tx) => {
      const items: StockValueInput[] = [];
      for (const businessId of scope.businessIds) {
        const part = await this.valueItems(tx, access, { businessId, branchId: scope.branchId }, (today) => ({ start: new Date(dbDay(range.from).getTime() - DAY_MS), end: range.to < today ? dbDay(range.to) : null }), now);
        items.push(...part.items);
      }
      return { before: iso(new Date(dbDay(range.from).getTime() - DAY_MS)), why: stockValueWhy(items) };
    });
  }

  /** Stok durumunun satırları; başlangıçtaki fiyat ve aradaki hareketlerle. `end` boşsa bitiş şimdidir. */
  private async valueItems(tx: Tx, access: Access, q: LevelQueryDto, span: (today: string) => { start: Date; end: Date | null }, now = new Date()) {
    // Bugün bitmiş ürün de farkın nedenidir: "sıfırları gizle" burada geçmez.
    const s = await this.loadStatus(tx, access, { ...q, hideZero: false });
    const { start, end } = span(stockReportDay(s.branches, now));
    const ids = s.rows.map((r) => r.productId);
    const moves = ids.length && s.warehouses.length
      ? await tx.$queryRaw<{ product_id: string; type: MovementType; late: boolean; quantity: Prisma.Decimal }[]>(Prisma.sql`
          SELECT m."product_id", m."type", ${end ? Prisma.sql`m."business_date" > ${end}` : Prisma.sql`FALSE`} AS late, SUM(m."quantity") AS quantity FROM "stock_movements" m
          WHERE m."warehouse_id" = ANY(${s.warehouses.map((w) => w.id)}::uuid[]) AND m."business_date" > ${start}
          GROUP BY 1, 2, 3`)
      : [];
    const moved = new Map<string, { type: MovementType; quantity: number }[]>();
    const later = new Map<string, number>();
    for (const m of moves) {
      if (m.late) later.set(m.product_id, (later.get(m.product_id) ?? 0) + Number(m.quantity));
      else moved.set(m.product_id, [...(moved.get(m.product_id) ?? []), { type: m.type, quantity: Number(m.quantity) }]);
    }
    const before = await this.costsAt(tx, ids, start);
    const after = end ? await this.costsAt(tx, ids, end) : null;
    const items = s.rows.map((r): StockValueInput => ({
      productId: r.productId,
      productName: r.name,
      unit: r.unit,
      displayUnit: r.displayUnit,
      ...(after ? { quantity: Math.round((r.quantity - (later.get(r.productId) ?? 0)) * 10_000) / 10_000, cost: after.get(r.productId) ?? null } : { quantity: r.quantity, cost: r.lastCost, value: r.stockValue }),
      costBefore: before.get(r.productId) ?? null,
      moved: moved.get(r.productId) ?? [],
    }));
    return { branches: s.branches, items, start, end };
  }

  /**
   * Kartların o günün sonundaki fiyatı. Fiyat geçmişindeki son geçerli kayıt;
   * geçmişe yazılmayan üretim daha yeniyse onunki. Kaydı olmayan kartta
   * (açılış fiyatı) o güne kadarki son fiyatlı hareket.
   */
  private async costsAt(tx: Tx, productIds: string[], day: Date): Promise<Map<string, number>> {
    if (!productIds.length) return new Map();
    type Row = { product_id: string; cost: Prisma.Decimal; day: Date };
    const [records, made] = await Promise.all([
      tx.$queryRaw<Row[]>(Prisma.sql`
        SELECT DISTINCT ON (r."product_id") r."product_id", r."unit_cost" AS cost, r."effective_date" AS day FROM "stock_cost_records" r
        WHERE r."product_id" = ANY(${productIds}::uuid[]) AND r."status" = 'ACTIVE' AND r."effective_date" <= ${day}
        ORDER BY r."product_id", r."effective_date" DESC, r."created_at" DESC`),
      tx.$queryRaw<Row[]>(Prisma.sql`
        SELECT DISTINCT ON (m."product_id") m."product_id", m."unit_cost" AS cost, m."business_date" AS day FROM "stock_movements" m
        WHERE m."product_id" = ANY(${productIds}::uuid[]) AND m."type" = 'PRODUCTION_OUTPUT' AND m."unit_cost" IS NOT NULL AND m."business_date" <= ${day}
        ORDER BY m."product_id", m."business_date" DESC, m."created_at" DESC`),
    ]);
    const out = new Map(records.map((r) => [r.product_id, r]));
    for (const m of made) if (!out.has(m.product_id) || out.get(m.product_id)!.day < m.day) out.set(m.product_id, m);
    const rest = productIds.filter((id) => !out.has(id));
    // Sonradan geçmiş tarihle yazılan hareket yeni fiyatı taşır: o gün yazılmış olan önce gelir.
    const first = rest.length
      ? await tx.$queryRaw<Row[]>(Prisma.sql`
          SELECT DISTINCT ON (m."product_id") m."product_id", m."unit_cost" AS cost, m."business_date" AS day FROM "stock_movements" m
          WHERE m."product_id" = ANY(${rest}::uuid[]) AND m."unit_cost" IS NOT NULL AND m."business_date" <= ${day}
          ORDER BY m."product_id", (m."created_at" < ${new Date(day.getTime() + 86_400_000)}) DESC, m."business_date" DESC, m."created_at" DESC`)
      : [];
    return new Map([...out.values(), ...first].map((r) => [r.product_id, Number(r.cost)]));
  }

  /** Stok durumu: ürün başına depo depo bakiye, kritik işareti, son alış fiyatıyla değer. */
  status(access: Access, q: LevelQueryDto) {
    requireAny(access, ['STOCK_VIEW']);
    return this.db.run(access, async (tx) => {
      const s = await this.loadStatus(tx, access, q);
      const categories = s.businessId
        ? await tx.stockCategory.findMany({ where: { businessId: s.businessId, archivedAt: null }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }], select: { id: true, name: true, parentId: true } })
        : [];
      const groups = s.businessId ? await loadGroups(tx, [s.businessId]) : [];
      const branchName = new Map(s.branches.map((b) => [b.id, b.name]));
      return {
        businessId: s.businessId,
        businesses: s.businesses,
        branches: s.branches.map((b) => ({ id: b.id, name: b.name, canAdjust: access.coversBranch('STOCK_ADJUST', b) })),
        warehouses: s.allWarehouses.map((w) => ({ id: w.id, name: w.name, branchId: w.branchId, branchName: branchName.get(w.branchId) ?? '', isSales: w.isSales })),
        shownWarehouseIds: s.warehouses.map((w) => w.id),
        categories,
        /** Gösterilen satırların grup toplamları; üst grup altındakileri kapsar. */
        categoryTotals: rollUp(groups, s.rows, (r) => r.category.id, () => ({ count: 0, criticalCount: 0, stockValue: 0, unpricedCount: 0 }), (sum, r) => {
          sum.count += 1;
          sum.criticalCount += r.critical ? 1 : 0;
          sum.stockValue += r.stockValue ?? 0;
          sum.unpricedCount += r.lastCost === null && r.quantity !== 0 ? 1 : 0;
        }),
        items: s.rows,
        truncated: s.truncated,
        total: {
          count: s.rows.length,
          criticalCount: s.rows.filter((r) => r.critical).length,
          zeroCount: s.rows.filter((r) => r.quantity === 0).length,
          negativeCount: s.rows.filter((r) => r.byWarehouse.some((w) => w.quantity < 0)).length,
          stockValue: s.rows.reduce((sum, r) => sum + (r.stockValue ?? 0), 0),
          unpricedCount: s.rows.filter((r) => r.lastCost === null && r.quantity !== 0).length,
          ...s.coverage,
        },
      };
    });
  }

  async statusExport(access: Access, q: LevelQueryDto, lang: Lang = 'tr'): Promise<ExportFile> {
    requireAny(access, ['STOCK_VIEW']);
    const s = await this.db.run(access, (tx) => this.loadStatus(tx, access, q));
    type Row = (typeof s.rows)[number];
    const branchName = new Map(s.branches.map((b) => [b.id, b.name]));
    const multiBranch = new Set(s.warehouses.map((w) => w.branchId)).size > 1;
    const columns: CsvColumn<Row>[] = [
      { header: t(lang, 'Stok kodu'), value: (r) => r.code },
      { header: t(lang, 'Ürün adı'), value: (r) => r.name },
      { header: t(lang, 'Kategori'), value: (r) => r.category.name },
      { header: t(lang, 'Birim'), value: (r) => r.unit.abbreviation },
      ...s.warehouses.map((w, i): CsvColumn<Row> => ({ header: multiBranch ? `${branchName.get(w.branchId)} / ${w.name}` : w.name, value: (r) => r.byWarehouse[i].quantity })),
      { header: t(lang, 'Toplam'), value: (r) => r.quantity },
      { header: t(lang, 'Kritik seviye'), value: (r) => r.criticalLevel ?? '' },
      { header: t(lang, 'Durum'), value: (r) => (r.critical ? t(lang, 'Kritik') : !r.levelTracked ? t(lang, 'Kritik seviye yok') : r.levelMissing ? t(lang, 'Bazı şubelerde kritik seviye yok') : t(lang, 'Yeterli')) },
      { header: t(lang, 'Son alış fiyatı (TL)'), value: (r) => tlCost(r.lastCost) },
      { header: t(lang, 'Stok değeri (TL)'), value: (r) => tl(r.stockValue) },
    ];
    return exportFile(`stok-durumu-${iso(new Date())}`, 'Stok durumu', q.format, columns, s.rows, { businessId: s.businessId, branchId: q.branchId ?? null, warehouseId: q.warehouseId ?? null }, lang);
  }

  // --- Elle düzeltme ve sıfırlama ---

  /**
   * Depodaki miktarı elle düzeltir. Bakiyenin üzerine yazılmaz: eski ile yeni
   * arasındaki fark, gerekçesiyle birlikte ayrı bir hareket olarak yazılır.
   */
  adjust(access: Access, dto: AdjustDto) {
    return this.db.run(access, async (tx) => {
      const { warehouse, branch } = await coveredWarehouse(tx, access, dto.warehouseId, ['STOCK_ADJUST'], { active: true });
      const product = await tx.stockProduct.findUnique({ where: { id: dto.productId }, select: { id: true, name: true, businessId: true, unitId: true, archivedAt: true } });
      if (!product || product.businessId !== warehouse.businessId) throw new NotFoundException('Ürün bulunamadı.');
      if (product.archivedAt) throw new BadRequestException('Arşivlenmiş ürünün stoğu düzeltilemez.');
      if (dto.reasonCode === 'OTHER' && !dto.note?.trim()) throw new BadRequestException('"Diğer" nedeni için açıklama yazın.');
      const units = await unitMap(tx);
      const target = this.toBase(units, dto.newQuantity, dto.unitId ?? product.unitId, product.unitId);
      const actor = { accountId: access.accountId, userId: access.userId, name: await actorName(tx, access) };
      const { movements } = await this.ledger.post(tx, actor, [
        {
          warehouseId: warehouse.id,
          productId: product.id,
          type: 'ADJUSTMENT',
          setTo: target,
          businessDate: dbDay(todayIn(branch.tz)),
          sourceType: 'ADJUSTMENT',
          reasonCode: dto.reasonCode,
          note: dto.note,
        },
      ]);
      const m = movements[0];
      if (!m) return { changed: false, quantity: Number(target), difference: 0 };
      await audit(tx, access, {
        action: 'stock.adjusted',
        entityType: 'STOCK_PRODUCT',
        entityId: product.id,
        meta: { product: product.name, warehouse: warehouse.name, branchId: branch.id, before: Number(m.balanceAfter.sub(m.quantity)), after: Number(m.balanceAfter), difference: Number(m.quantity), reason: ADJUST_REASONS[dto.reasonCode as AdjustReason], note: dto.note?.trim() || null },
      });
      return { changed: true, movementId: m.id, quantity: Number(m.balanceAfter), difference: Number(m.quantity) };
    });
  }

  private toBase(units: Map<string, UnitRow>, quantity: number, unitId: string, productUnitId: string): Dec {
    const from = units.get(unitId);
    const to = units.get(productUnitId)!;
    if (!from || from.archivedAt) throw new BadRequestException('Birim bulunamadı ya da arşivlenmiş.');
    try {
      return convertQuantity(quantity, from, to);
    } catch (e) {
      if (e instanceof UnitMismatchError) throw new BadRequestException(tmsg('{ad} birimi bu ürünün stok birimine ({ad2}) çevrilemez.', { ad: from.name, ad2: to.name }));
      throw e;
    }
  }

  /**
   * Bir depodaki bütün bakiyeleri sıfırlar. Tehlikeli toplu işlem: onay
   * sözcüğü elle yazılır, gerekçe zorunludur, her ürün için ayrı hareket
   * yazılır ve işlem kayıtlarına düşer.
   */
  reset(access: Access, dto: ResetDto) {
    return this.db.run(
      access,
      async (tx) => {
        const { warehouse, branch } = await coveredWarehouse(tx, access, dto.warehouseId, ['STOCK_ADJUST']);
        if (dto.confirm.trim() !== RESET_CONFIRM_WORD) throw new BadRequestException(tmsg('Onay için kutuya {kelime} yazın.', { kelime: RESET_CONFIRM_WORD }));
        const productIds = (await tx.stockLevel.findMany({ where: { warehouseId: warehouse.id, quantity: { not: 0 } }, select: { productId: true } })).map((l) => l.productId);
        await lockProducts(tx, productIds);
        const levels = await tx.stockLevel.findMany({ where: { warehouseId: warehouse.id, productId: { in: productIds }, quantity: { not: 0 } }, select: { productId: true, quantity: true, product: { select: { lastCost: true } } }, orderBy: { productId: 'asc' } });
        if (!levels.length) throw new ConflictException('Bu depoda sıfırlanacak bakiye yok.');
        const batchId = randomUUID();
        const today = dbDay(todayIn(branch.tz));
        const actor = { accountId: access.accountId, userId: access.userId, name: await actorName(tx, access) };
        const { movements } = await this.ledger.post(
          tx,
          actor,
          levels.map((l) => ({ warehouseId: warehouse.id, productId: l.productId, type: 'RESET' as const, setTo: ZERO, businessDate: today, sourceType: 'RESET', sourceId: batchId, reasonCode: 'RESET', note: dto.reason })),
        );
        const valueBefore = levels.reduce((s, l) => s + (valueOf(l.quantity, l.product.lastCost) ?? 0), 0);
        const count = movements.filter(Boolean).length;
        await audit(tx, access, { action: 'stock.reset', entityType: 'STOCK_WAREHOUSE', entityId: warehouse.id, meta: { warehouse: warehouse.name, branchId: branch.id, branch: branch.name, productCount: count, valueBefore, reason: dto.reason.trim(), batchId } });
        return { productCount: count, valueBefore: seesCost(access, [branch]) ? valueBefore : null, batchId };
      },
      { timeoutMs: 120_000 },
    );
  }

  // --- Hareketler ---

  private async movementWhere(tx: Tx, access: Access, q: MovementQueryDto) {
    const branches = await visibleBranches(tx, access, ['STOCK_VIEW'], { businessId: q.businessId, branchId: q.branchId, includeArchived: true });
    const today = stockReportDay(branches);
    const range = resolveRange(q.from, q.to, today, 30);
    const text = q.q?.trim();
    const where: Prisma.StockMovementWhereInput = {
      branchId: { in: branches.map((b) => b.id) },
      businessDate: { gte: range.from, lte: range.to },
      ...(q.warehouseId ? { warehouseId: q.warehouseId } : {}),
      ...(q.productId ? { productId: q.productId } : {}),
      ...(q.types?.length ? { type: { in: q.types } } : {}),
      ...(q.writtenFrom || q.writtenTo ? { createdAt: { ...(q.writtenFrom ? { gt: new Date(q.writtenFrom) } : {}), ...(q.writtenTo ? { lte: new Date(q.writtenTo) } : {}) } } : {}),
      ...(text
        ? {
            OR: [
              { product: trContains('name', text) },
              { product: trContains('code', text) },
              trContains('note', text),
              trContains('createdByName', text),
            ],
          }
        : {}),
    };
    return { where, branches, range };
  }

  private async movementRows(tx: Tx, where: Prisma.StockMovementWhereInput, branches: StockBranch[], opts: { skip?: number; take: number }) {
    const rows = await tx.stockMovement.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: opts.skip,
      take: opts.take,
      include: {
        product: { select: { name: true, code: true, unit: { select: { abbreviation: true } } } },
        warehouse: { select: { name: true } },
        enteredUnit: { select: { abbreviation: true } },
      },
    });
    const branchName = new Map(branches.map((b) => [b.id, b.name]));
    return rows.map((m) => ({
      id: m.id,
      createdAt: m.createdAt,
      businessDate: iso(m.businessDate),
      type: m.type as MovementType,
      typeLabel: labelText(MOVEMENT_TYPES[m.type as MovementType].label),
      productId: m.productId,
      productName: m.product.name,
      productCode: m.product.code,
      unit: m.product.unit.abbreviation,
      warehouseId: m.warehouseId,
      warehouseName: m.warehouse.name,
      branchId: m.branchId,
      branchName: branchName.get(m.branchId) ?? '',
      quantity: Number(m.quantity),
      balanceAfter: Number(m.balanceAfter),
      enteredQuantity: Number(m.enteredQuantity),
      enteredUnit: m.enteredUnit.abbreviation,
      unitCost: num(m.unitCost),
      value: valueOf(m.quantity, m.unitCost),
      sourceType: m.sourceType,
      sourceId: m.sourceId,
      reasonCode: m.reasonCode,
      reasonLabel: m.type === 'ADJUSTMENT' && m.reasonCode ? (labelText(ADJUST_REASONS[m.reasonCode as AdjustReason]) ?? m.reasonCode) : null,
      note: noteText(m.note),
      createdByName: labelText(m.createdByName),
    }));
  }

  /** Hareket defteri: en yeni üstte, sayfalı. */
  movements(access: Access, q: MovementQueryDto) {
    requireAny(access, ['STOCK_VIEW']);
    return this.db.run(access, async (tx) => {
      const { where, branches, range } = await this.movementWhere(tx, access, q);
      const page = q.page ?? 1;
      const [items, grouped] = await Promise.all([
        this.movementRows(tx, where, branches, { skip: (page - 1) * PAGE_SIZE, take: PAGE_SIZE }),
        tx.stockMovement.groupBy({ by: ['type'], where, _count: { _all: true }, _sum: { quantity: true } }),
      ]);
      const count = grouped.reduce((s, g) => s + g._count._all, 0);
      return {
        from: range.fromDay,
        to: range.toDay,
        page,
        pageSize: PAGE_SIZE,
        count,
        items,
        // Miktar toplamı yalnızca tek ürün süzülmüşse anlamlıdır (birimler karışmaz).
        byType: grouped
          .map((g) => ({ type: g.type as MovementType, label: labelText(MOVEMENT_TYPES[g.type as MovementType].label), count: g._count._all, quantity: q.productId ? Number(g._sum.quantity ?? 0) : null }))
          .sort((a, b) => b.count - a.count),
        types: (Object.keys(MOVEMENT_TYPES) as MovementType[]).map((t) => ({ type: t, label: labelText(MOVEMENT_TYPES[t].label), reserved: !!MOVEMENT_TYPES[t].reserved })),
      };
    });
  }

  async movementsExport(access: Access, q: MovementQueryDto, lang: Lang = 'tr'): Promise<ExportFile> {
    requireAny(access, ['STOCK_VIEW']);
    const { rows, range, zones } = await this.db.run(access, async (tx) => {
      const { where, branches, range } = await this.movementWhere(tx, access, q);
      return { rows: await this.movementRows(tx, where, branches, { take: EXPORT_LIMIT }), range, zones: new Map(branches.map((b) => [b.id, b.tz])) };
    });
    type Row = (typeof rows)[number];
    const columns: CsvColumn<Row>[] = [
      { header: t(lang, 'Kayıt zamanı'), value: (r) => localStamp(r.createdAt, zones.get(r.branchId) ?? 'Europe/Istanbul', true) },
      { header: t(lang, 'Belge tarihi'), value: (r) => r.businessDate },
      { header: t(lang, 'Hareket'), value: (r) => t(lang, r.typeLabel) },
      { header: t(lang, 'Stok kodu'), value: (r) => r.productCode },
      { header: t(lang, 'Ürün adı'), value: (r) => r.productName },
      { header: t(lang, 'Şube'), value: (r) => r.branchName },
      { header: t(lang, 'Depo'), value: (r) => r.warehouseName },
      { header: t(lang, 'Miktar'), value: (r) => r.quantity },
      { header: t(lang, 'Birim'), value: (r) => r.unit },
      { header: t(lang, 'Sonraki bakiye'), value: (r) => r.balanceAfter },
      { header: t(lang, 'Birim maliyet (TL)'), value: (r) => tlCost(r.unitCost) },
      { header: t(lang, 'Tutar (TL)'), value: (r) => tl(r.value) },
      { header: t(lang, 'Neden'), value: (r) => (r.reasonLabel ? t(lang, r.reasonLabel) : '') },
      { header: t(lang, 'Not'), value: (r) => r.note ?? '' },
      { header: t(lang, 'Kaydeden'), value: (r) => r.createdByName },
    ];
    return exportFile(`stok-hareketleri-${range.fromDay}_${range.toDay}`, 'Stok hareketleri', q.format, columns, rows, { from: range.fromDay, to: range.toDay, productId: q.productId ?? null }, lang);
  }

  // --- Açılış miktarları ---

  /** Açılış dosyası şablonu: deponun işletmesindeki ürünler, miktar sütunu boş. */
  async openingTemplate(access: Access, warehouseId: string, format: 'csv' | 'xlsx' | undefined, lang: Lang = 'tr'): Promise<ExportFile> {
    requireAny(access, ['STOCK_ADJUST']);
    const rows = await this.db.run(access, async (tx) => {
      const { warehouse } = await coveredWarehouse(tx, access, warehouseId, ['STOCK_ADJUST']);
      return tx.stockProduct.findMany({ where: { businessId: warehouse.businessId, archivedAt: null }, select: { code: true, name: true, unit: { select: { abbreviation: true } } }, orderBy: [{ category: { sortOrder: 'asc' } }, { name: 'asc' }], take: PRODUCT_LIMIT });
    });
    type Row = (typeof rows)[number];
    const value: Record<(typeof OPENING_COLUMNS)[number]['key'], (r: Row) => string> = { code: (r) => r.code, name: (r) => r.name, quantity: () => '', unit: (r) => r.unit.abbreviation, unitPrice: () => '' };
    return exportFile('stok-acilis-sablonu', 'Açılış miktarları', format, OPENING_COLUMNS.map((c) => ({ header: c.header, value: value[c.key] })), rows, { warehouseId }, lang);
  }

  /**
   * Açılış miktarlarını dosyadan yazar. `dryRun` ise yalnızca önizleme döner.
   * Yalnızca o depoda hiç hareketi olmayan ürünlere açılış yazılır; hareketi
   * olan ürün satırı hata olarak raporlanır (stok durumundan düzeltilir).
   */
  importOpening(access: Access, dto: ImportOpeningDto) {
    return this.db.run(
      access,
      async (tx) => {
        const { warehouse, branch } = await coveredWarehouse(tx, access, dto.warehouseId, ['STOCK_ADJUST'], { active: true });
        await ensureUnits(tx, access.accountId);
        // Hareketi olan ürüne açılış yazılmaz: denetim kilitten sonra yapılır, aynı dosya iki kez işlenmez.
        if (!dto.dryRun) await lockBusinessProducts(tx, [warehouse.businessId]);
        const rows = await this.planOpening(tx, warehouse.businessId, warehouse.id, dto.rows);
        const valid = rows.filter((r) => r.data);
        const summary = {
          total: rows.length,
          create: valid.length,
          skip: rows.filter((r) => r.action === 'SKIP').length,
          error: rows.filter((r) => r.action === 'ERROR').length,
        };
        if (!dto.dryRun && valid.length) {
          const batchId = randomUUID();
          const today = dbDay(todayIn(branch.tz));
          const actor = { accountId: access.accountId, userId: access.userId, name: await actorName(tx, access) };
          await this.ledger.post(
            tx,
            actor,
            valid.map((r) => ({
              warehouseId: warehouse.id,
              productId: r.data!.productId,
              type: 'OPENING' as const,
              quantity: r.data!.base,
              enteredQuantity: r.data!.entered,
              enteredUnitId: r.data!.unitId,
              unitCost: r.data!.baseCost ?? undefined,
              businessDate: today,
              sourceType: 'IMPORT',
              sourceId: batchId,
            })),
          );
          for (const r of valid) {
            if (r.data!.setCost) await tx.stockProduct.update({ where: { id: r.data!.productId }, data: { lastCost: r.data!.baseCost, lastCostAt: today } });
          }
          await audit(tx, access, { action: 'stock.opening_imported', entityType: 'STOCK_WAREHOUSE', entityId: warehouse.id, meta: { warehouse: warehouse.name, branchId: branch.id, created: valid.length, skipped: rows.length - valid.length, batchId } });
        }
        return { dryRun: dto.dryRun, summary, rows: rows.map(({ data: _data, ...r }) => r) };
      },
      { timeoutMs: 120_000 },
    );
  }

  private async planOpening(tx: Tx, businessId: string, warehouseId: string, input: Record<string, ImportCell>[]): Promise<OpeningPlanRow[]> {
    const [units, products, moved] = await Promise.all([
      unitMap(tx),
      tx.stockProduct.findMany({ where: { businessId }, select: { id: true, name: true, code: true, unitId: true, lastCost: true, archivedAt: true } }),
      tx.stockMovement.groupBy({ by: ['productId'], where: { warehouseId }, _count: { _all: true } }),
    ]);
    const hasMovement = new Set(moved.map((m) => m.productId));
    const byCode = new Map(products.map((p) => [p.code, p]));
    const byName = new Map(products.filter((p) => !p.archivedAt).map((p) => [nameKey(p.name), p]));
    const unitByKey = new Map<string, UnitRow>();
    for (const u of units.values()) {
      if (u.archivedAt) continue;
      unitByKey.set(nameKey(u.abbreviation), u);
      if (!unitByKey.has(nameKey(u.name))) unitByKey.set(nameKey(u.name), u);
    }
    const seen = new Map<string, number>();
    return input.map((cells, i) => {
      const rowNo = i + 2;
      const messages: string[] = [];
      const codeText = cellText(cells.code);
      const name = cellText(cells.name);
      const code = codeText ? normalizeCode(codeText) : null;
      const product = (code && byCode.get(code)) || (name ? byName.get(nameKey(name)) : undefined);
      const out: OpeningPlanRow = { row: rowNo, action: 'ERROR', name: product?.name ?? name, code: product?.code ?? code ?? '', messages, quantity: null, unit: '' };
      if (!codeText && !name) messages.push('Stok kodu ya da ürün adı zorunlu.');
      else if (!product) messages.push('Bu kod ya da adla bir stok ürünü yok. Önce ürün kartını ekleyin.');
      else if (product.archivedAt) messages.push('Bu ürün arşivde.');
      const quantity = parseQuantityCell(cells.quantity);
      if (quantity === 'invalid') messages.push('Miktar sıfırdan küçük olmayan bir sayı olmalı.');
      const price = parsePriceCell(cells.unitPrice);
      if (price === 'invalid') messages.push('Birim fiyat okunamadı.');
      if (!product || product.archivedAt) return out;
      if (seen.has(product.id)) messages.push(`Bu ürün dosyada ${seen.get(product.id)}. satırda da var.`);
      else seen.set(product.id, rowNo);
      const productUnit = units.get(product.unitId)!;
      const unitText = cellText(cells.unit);
      const unit = unitText ? unitByKey.get(nameKey(unitText)) : productUnit;
      if (!unit) messages.push(`"${unitText}" adında ya da kısaltmasında bir stok birimi yok.`);
      else if (unit.family !== productUnit.family) messages.push(`${unit.name} birimi bu ürünün stok birimine (${productUnit.name}) çevrilemez.`);
      out.unit = (unit ?? productUnit).abbreviation;
      if (quantity !== 'invalid' && quantity) out.quantity = Number(quantity);
      if (hasMovement.has(product.id)) messages.push('Bu ürünün bu depoda hareketi var. Miktarı stok durumu sayfasından düzeltin.');
      if (messages.length) return out;
      if (quantity === null || (quantity as Dec).isZero()) {
        out.action = 'SKIP';
        messages.push('Miktar boş ya da 0: satır atlanır.');
        return out;
      }
      const base = convertQuantity(quantity as Dec, unit!, productUnit);
      if (base.isZero()) {
        out.action = 'SKIP';
        messages.push('Miktar stok birimine çevrilince 0 kalıyor: satır atlanır.');
        return out;
      }
      const baseCost = typeof price === 'number' ? convertUnitPrice(price, unit!, productUnit) : null;
      out.action = 'CREATE';
      out.data = { productId: product.id, base, entered: quantity as Dec, unitId: unit!.id, baseCost, setCost: baseCost !== null && product.lastCost === null };
      return out;
    });
  }

  // --- Genel bakış ---

  /**
   * Stok genel bakışı: kritik ürünler, son hareketler, bu haftanın zayisi, stok
   * değeri. `outlook`: listelenen kritik ürünlerin kaç gün yeteceği de eklenir.
   */
  async overview(access: Access, q: ScopeQueryDto, opts: { outlook?: boolean } = {}) {
    requireAny(access, ['STOCK_VIEW']);
    const pairOf = new Map<CriticalRow, ConsumptionPair>();
    const result = await this.db.run(access, async (tx) => {
      const branches = await visibleBranches(tx, access, ['STOCK_VIEW'], { businessId: q.businessId, branchId: q.branchId });
      await ensureWarehouses(tx, branches);
      const branchIds = branches.map((b) => b.id);
      const businessIds = [...new Set(branches.map((b) => b.businessId))];
      const today = stockReportDay(branches);
      const todayDate = dbDay(today);
      const dow = (todayDate.getUTCDay() + 6) % 7; // Pazartesi = 0
      const weekStart = new Date(todayDate.getTime() - dow * 86_400_000);
      const prevWeekStart = new Date(weekStart.getTime() - 7 * 86_400_000);
      const monthStart = dbDay(`${today.slice(0, 7)}-01`);

      const [products, levels, recent, wasteWeek, wastePrev, wasteByReason, entryMonth, warehouseCount] = await Promise.all([
        tx.stockProduct.findMany({ where: { businessId: { in: businessIds }, archivedAt: null }, select: { id: true, name: true, code: true, businessId: true, criticalLevel: true, lastCost: true, unit: { select: { abbreviation: true } } } }),
        tx.stockLevel.findMany({ where: { warehouse: { branchId: { in: branchIds } }, product: { archivedAt: null } }, select: { productId: true, quantity: true, warehouse: { select: { branchId: true } } } }),
        this.movementRows(tx, { branchId: { in: branchIds } }, branches, { take: 10 }),
        tx.stockWaste.aggregate({ where: { branchId: { in: branchIds }, status: 'ACTIVE', wasteDate: { gte: weekStart, lte: todayDate } }, _sum: { costAmount: true }, _count: { _all: true } }),
        tx.stockWaste.aggregate({ where: { branchId: { in: branchIds }, status: 'ACTIVE', wasteDate: { gte: prevWeekStart, lt: weekStart } }, _sum: { costAmount: true }, _count: { _all: true } }),
        tx.stockWaste.groupBy({ by: ['reasonId'], where: { branchId: { in: branchIds }, status: 'ACTIVE', wasteDate: { gte: weekStart, lte: todayDate } }, _sum: { costAmount: true }, _count: { _all: true } }),
        tx.stockEntry.aggregate({ where: { branchId: { in: branchIds }, status: 'ACTIVE', entryDate: { gte: monthStart, lte: todayDate } }, _sum: { totalAmount: true }, _count: { _all: true } }),
        tx.stockWarehouse.count({ where: { branchId: { in: branchIds }, archivedAt: null } }),
      ]);
      const overrides = await loadBranchLevels(tx, { businessIds, branchIds });
      const reasons = wasteByReason.length ? await tx.stockWasteReason.findMany({ where: { id: { in: wasteByReason.map((w) => w.reasonId) } }, select: { id: true, name: true } }) : [];
      const reasonName = new Map(reasons.map((r) => [r.id, r.name]));

      const totals = new Map<string, Map<string, Dec>>();
      for (const l of levels) {
        const m = totals.get(l.productId) ?? new Map<string, Dec>();
        m.set(l.warehouse.branchId, (m.get(l.warehouse.branchId) ?? ZERO).add(l.quantity));
        totals.set(l.productId, m);
      }
      const critical: CriticalRow[] = [];
      const valueByBranch = new Map<string, number>();
      let unpriced = 0;
      const states: ReturnType<typeof levelState>[] = [];
      for (const p of products) {
        const per = totals.get(p.id) ?? new Map<string, Dec>();
        states.push(levelState(p, branches.filter((b) => b.businessId === p.businessId).map((b) => ({ override: overrides.get(levelKey(b.id, p.id)), carried: per.has(b.id) }))));
        let stocked = false;
        for (const b of branches) {
          if (b.businessId !== p.businessId) continue;
          const total = per.get(b.id) ?? ZERO;
          if (!total.isZero()) stocked = true;
          const v = valueOf(total, p.lastCost);
          if (v !== null) valueByBranch.set(b.id, (valueByBranch.get(b.id) ?? 0) + v);
          const level = effectiveCritical(overrides, b.id, p.id, p);
          if (per.has(b.id) && level && isCritical(total, level)) {
            const row: CriticalRow = { productId: p.id, name: p.name, code: p.code, branchId: b.id, branchName: b.name, quantity: Number(total), criticalLevel: Number(level), unit: p.unit.abbreviation };
            critical.push(row);
            pairOf.set(row, { branchId: b.id, businessId: b.businessId, productId: p.id, tz: b.tz, quantity: total });
          }
        }
        if (stocked && p.lastCost === null) unpriced++;
      }
      // En çok açığı olan üstte: kalan / kritik oranı küçük olan.
      critical.sort((a, b) => a.quantity / a.criticalLevel - b.quantity / b.criticalLevel || a.name.localeCompare(b.name, 'tr'));
      return {
        branches: branches.map((b) => ({ id: b.id, name: b.name, stockValue: valueByBranch.get(b.id) ?? 0 })),
        productCount: products.length,
        warehouseCount,
        stockValue: [...valueByBranch.values()].reduce((a, b) => a + b, 0),
        unpricedCount: unpriced,
        criticalCount: critical.length,
        ...levelCoverage(states),
        critical: critical.slice(0, 12),
        recentMovements: recent,
        wasteWeek: {
          from: iso(weekStart),
          to: today,
          count: wasteWeek._count._all,
          cost: wasteWeek._sum.costAmount ?? 0,
          previousCount: wastePrev._count._all,
          previousCost: wastePrev._sum.costAmount ?? 0,
          byReason: wasteByReason.map((w) => ({ reasonId: w.reasonId, name: labelText(reasonName.get(w.reasonId)) ?? '', count: w._count._all, cost: w._sum.costAmount ?? 0 })).sort((a, b) => b.cost - a.cost || b.count - a.count),
        },
        entryMonth: { from: iso(monthStart), to: today, count: entryMonth._count._all, total: entryMonth._sum.totalAmount ?? 0 },
        can: { entry: access.has('STOCK_ENTRY'), waste: access.has('STOCK_WASTE'), adjust: access.has('STOCK_ADJUST'), manage: access.has('STOCK_MANAGE') },
      };
    });
    if (!opts.outlook || !result.critical.length) return result;
    const outlooks = await this.outlooks(access, result.critical.map((c) => pairOf.get(c)!));
    return { ...result, critical: result.critical.map((c, i) => ({ ...c, outlook: outlooks?.[i] ?? null })) };
  }

  /**
   * Kritik ürünlerin kaç gün yeteceği; hesaplanamazsa null. Ana sorgulardan
   * ayrı işlemde çalışır: hata alan sorgu bulunduğu işlemi bozar, genel bakış
   * ise bu bilgi olmadan da açılmalıdır.
   */
  private async outlooks(access: Access, pairs: ConsumptionPair[]): Promise<StockOutlook[] | null> {
    let timer: NodeJS.Timeout | undefined;
    try {
      const work = this.db.run(access, async (tx) => {
        await tx.$executeRawUnsafe(`SET LOCAL statement_timeout = '${OUTLOOK_TIMEOUT_MS}ms'`);
        return loadConsumption(tx, pairs);
      });
      // Sorgu sınırı tek komut içindir; bağlantı beklemesi ve komutların toplamı da aynı süreyi aşmasın.
      const expired = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('süre aşıldı')), OUTLOOK_TIMEOUT_MS);
      });
      return await Promise.race([this.db.trackBackground(work), expired]);
    } catch (e) {
      this.logger.warn(`Kritik ürünlerin kaç gün yeteceği hesaplanamadı: ${(e as Error).message}`);
      return null;
    } finally {
      clearTimeout(timer);
    }
  }
}

export { dec };

/** Ürün başına son etkin stok girişi satırının birimi (alış birimi). */
async function lastPurchaseUnits(tx: Tx, productIds: string[]): Promise<Map<string, string>> {
  if (!productIds.length) return new Map();
  const rows = await tx.$queryRaw<{ product_id: string; unit_id: string }[]>(Prisma.sql`
    SELECT DISTINCT ON (l."product_id") l."product_id"::text AS product_id, l."unit_id"::text AS unit_id
    FROM "stock_entry_lines" l JOIN "stock_entries" e ON e."id" = l."entry_id"
    WHERE l."product_id" = ANY(${productIds}::uuid[]) AND e."status" = 'ACTIVE'
    ORDER BY l."product_id", l."created_at" DESC`);
  return new Map(rows.map((r) => [r.product_id, r.unit_id]));
}
