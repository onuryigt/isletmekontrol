/**
 * Üretim (ikinci tur): tanımlar.
 *
 *  - Reçete kategorileri (işletme başına).
 *  - Üretim reçeteleri: yarı mamul reçeteleri; kategori ve bir seferlik hazırlık süresi.
 *  - Reçete sürümleri: değişiklik önerilir, başka bir yetkili onaylar (dört göz).
 *    Onaylanan sürüm reçeteye yazılır; önceki geçerli sürüm "eski sürüm" olur.
 *    Sürümle yönetilen reçete, reçete ekranından doğrudan değiştirilemez
 *    (bkz. stock-recipes.service.ts `update`).
 *  - Üretim hatları (şube başına): üretim deposu ve günlük çalışma dakikası.
 *
 * Okuma: stok görme ya da üretim izni. Yazma: üretim yönetimi (ya da stok
 * yönetimi) izni; sürüm onayı üretim onay izni.
 */
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { Access } from '../access/access';
import type { PermissionKey } from '../access/permissions';
import { audit } from '../audit/audit';
import { PrismaService, Tx } from '../db/prisma.service';
import { convertQuantity, Dec, dec, UnitMismatchError } from '../stock/stock';
import { actorName, assertSeesBusiness, coveredBranch, coveredWarehouse, requireAny, unitMap, unitsFor, visibleBranches, warehousesOf } from '../stock/stock-common';
import { lockUnits } from '../stock/stock-unit-change';
import { StockCostsService } from '../stock/stock-costs.service';
import { lockRows } from '../stock/stock-locks';
import { createsCycle, extraCostOf, type ExtraCosts, extraCostsOf, grossBase, type LineWaste, loadRecipeData, mergeExtraCosts, RECIPE_INCLUDE, wasteKeeper } from '../stock/stock-recipe-data';
import { RecipeLineDto } from '../stock/stock2.dto';
import { COST_NOTE_PCT, costPreview, MAX_VERSION_LINES, normalizeSteps, RouteStep, stepDiff, VERSION_STATUSES, VersionStatus } from './production';
import { recipeCost } from '../stock/stock-calc';
import type { RecipeData } from '../stock/stock-recipe-data';
import { ArchiveDto, BusinessQueryDto, CategoryDto, DecideVersionDto, FromMenuDto, LineDto, LineQueryDto, ProposeVersionDto, RecipeSettingsDto, RecipeStepDto, RecipeStepsDto, RejectVersionDto, UpdateCategoryDto, UpdateLineDto } from './production.dto';
import { tmsg } from '../i18n/msg';
import { escapeLike } from '../db/tr-search';

export const PRODUCTION_READERS = ['STOCK_VIEW', 'PRODUCTION_MANAGE', 'PRODUCTION_APPROVE'] as const satisfies readonly PermissionKey[];
export const PRODUCTION_WRITERS = ['PRODUCTION_MANAGE', 'STOCK_MANAGE'] as const satisfies readonly PermissionKey[];

const clean = (v: string | null | undefined) => (v ? v.trim().replace(/\s+/g, ' ') : '') || null;

export interface VersionLine {
  productId: string;
  quantity: string;
  unitId: string;
  /** Fire dahil. */
  baseQuantity: string;
  /** Yüzde. Yoksa sürüm fireden önce yazıldı: 0. */
  wastePercent?: string;
  /** Satırın birimiyle; yüzdeyle birlikte dolmaz. */
  wasteQuantity?: string;
}

/** İşletme tanımı yazma: üretim ya da stok yönetimi izni işletmenin tamamını kapsamalı. */
export function canWriteBusiness(access: Access, businessId: string) {
  return PRODUCTION_WRITERS.some((p) => access.coversBusiness(p, businessId));
}

/** Sürümün maliyet önizlemesi; maliyeti görmeyene tutarlar boş, yüzde ve not gereği dolu döner. */
const previewFor = (p: ReturnType<typeof costPreview>, showCost: boolean) => (showCost ? p : { ...p, current: null, proposed: null, diff: null });

@Injectable()
export class ProductionSetupService {
  constructor(
    private readonly db: PrismaService,
    private readonly costs: StockCostsService,
  ) {}

  private async writeBusiness(tx: Tx, access: Access, businessId: string) {
    requireAny(access, [...PRODUCTION_WRITERS]);
    if (!canWriteBusiness(access, businessId)) {
      await assertSeesBusiness(tx, access, businessId, PRODUCTION_READERS);
      throw new ForbiddenException('Bu işlem işletmenin tamamını kapsayan üretim yetkisi ister.');
    }
  }

  // -------------------------------------------------------------------------
  // Kategoriler
  // -------------------------------------------------------------------------

  categories(access: Access, q: BusinessQueryDto) {
    return this.db.run(access, async (tx) => {
      requireAny(access, [...PRODUCTION_READERS]);
      await assertSeesBusiness(tx, access, q.businessId, PRODUCTION_READERS);
      return { items: await this.categoryRows(tx, q.businessId, !!q.archived), canManage: canWriteBusiness(access, q.businessId) };
    });
  }

  private async categoryRows(tx: Tx, businessId: string, archived: boolean) {
    const rows = await tx.stockRecipeCategory.findMany({ where: { businessId, archivedAt: archived ? { not: null } : null }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] });
    const counts = rows.length
      ? await tx.stockRecipe.groupBy({ by: ['categoryId'], where: { categoryId: { in: rows.map((r) => r.id) }, archivedAt: null }, _count: { _all: true } })
      : [];
    const countOf = new Map(counts.map((c) => [c.categoryId, c._count._all]));
    return rows.map((r) => ({ id: r.id, name: r.name, sortOrder: r.sortOrder, archived: !!r.archivedAt, recipeCount: countOf.get(r.id) ?? 0 }));
  }

  createCategory(access: Access, dto: CategoryDto) {
    return this.db.run(access, async (tx) => {
      await this.writeBusiness(tx, access, dto.businessId);
      const name = clean(dto.name)!;
      const dup = await tx.stockRecipeCategory.findFirst({ where: { businessId: dto.businessId, name: { equals: escapeLike(name), mode: 'insensitive' } }, select: { id: true } });
      if (dup) throw new ConflictException('Bu adla bir kategori zaten var.');
      const row = await tx.stockRecipeCategory.create({ data: { accountId: access.accountId, businessId: dto.businessId, name, sortOrder: dto.sortOrder ?? 0 } });
      await audit(tx, access, { action: 'production.category_saved', entityType: 'STOCK_RECIPE_CATEGORY', entityId: row.id, meta: { name, created: true } });
      return { id: row.id, name: row.name, sortOrder: row.sortOrder, archived: false, recipeCount: 0 };
    });
  }

  updateCategory(access: Access, id: string, dto: UpdateCategoryDto) {
    return this.db.run(access, async (tx) => {
      const row = await tx.stockRecipeCategory.findUnique({ where: { id } });
      if (!row) throw new NotFoundException('Kategori bulunamadı.');
      await this.writeBusiness(tx, access, row.businessId);
      const name = dto.name !== undefined ? clean(dto.name)! : row.name;
      if (name !== row.name) {
        const dup = await tx.stockRecipeCategory.findFirst({ where: { businessId: row.businessId, id: { not: id }, name: { equals: escapeLike(name), mode: 'insensitive' } }, select: { id: true } });
        if (dup) throw new ConflictException('Bu adla bir kategori zaten var.');
      }
      const saved = await tx.stockRecipeCategory.update({ where: { id }, data: { name, ...(dto.sortOrder !== undefined ? { sortOrder: dto.sortOrder } : {}) } });
      await audit(tx, access, { action: 'production.category_saved', entityType: 'STOCK_RECIPE_CATEGORY', entityId: id, meta: { name, before: row.name } });
      return { id: saved.id, name: saved.name, sortOrder: saved.sortOrder, archived: !!saved.archivedAt };
    });
  }

  archiveCategory(access: Access, id: string, dto: ArchiveDto) {
    return this.db.run(access, async (tx) => {
      const row = await tx.stockRecipeCategory.findUnique({ where: { id } });
      if (!row) throw new NotFoundException('Kategori bulunamadı.');
      await this.writeBusiness(tx, access, row.businessId);
      if (!!row.archivedAt !== dto.archived) {
        await tx.stockRecipeCategory.update({ where: { id }, data: { archivedAt: dto.archived ? new Date() : null } });
        await audit(tx, access, { action: 'production.category_archived', entityType: 'STOCK_RECIPE_CATEGORY', entityId: id, meta: { name: row.name, archived: dto.archived } });
      }
      return { id, archived: dto.archived };
    });
  }

  // -------------------------------------------------------------------------
  // Üretim reçeteleri (yarı mamul)
  // -------------------------------------------------------------------------

  recipes(access: Access, q: BusinessQueryDto) {
    return this.db.run(access, async (tx) => {
      requireAny(access, [...PRODUCTION_READERS]);
      await assertSeesBusiness(tx, access, q.businessId, PRODUCTION_READERS);
      const data = await loadRecipeData(tx, q.businessId);
      const rows = await tx.stockRecipe.findMany({ where: { businessId: q.businessId, kind: 'SEMI', archivedAt: q.archived ? { not: null } : null }, include: RECIPE_INCLUDE, orderBy: { name: 'asc' } });
      const units = await unitMap(tx);
      const categories = await tx.stockRecipeCategory.findMany({ where: { businessId: q.businessId }, select: { id: true, name: true, archivedAt: true } });
      const catOf = new Map(categories.map((c) => [c.id, c]));
      const versions = rows.length
        ? await tx.stockRecipeVersion.findMany({ where: { recipeId: { in: rows.map((r) => r.id) }, status: { in: ['APPROVED', 'PENDING'] } }, select: { recipeId: true, status: true, versionNo: true, submittedById: true } })
        : [];
      const seesCost = access.coversBusiness('STOCK_VIEW', q.businessId) || (await visibleBranches(tx, access, ['STOCK_VIEW'], { businessId: q.businessId })).length > 0;
      const stepRows = rows.length ? await tx.stockRecipeStep.findMany({ where: { recipeId: { in: rows.map((r) => r.id) } }, select: { recipeId: true, minutes: true, setupMinutes: true } }) : [];
      const stepsOf = new Map<string, { count: number; minutes: number }>();
      for (const st of stepRows) {
        const cur = stepsOf.get(st.recipeId) ?? { count: 0, minutes: 0 };
        stepsOf.set(st.recipeId, { count: cur.count + 1, minutes: cur.minutes + st.minutes + st.setupMinutes });
      }
      return {
        canManage: canWriteBusiness(access, q.businessId),
        canApprove: access.coversBusiness('PRODUCTION_APPROVE', q.businessId),
        items: rows.map((r) => {
          const product = r.stockProductId ? data.products.get(r.stockProductId) : undefined;
          const current = versions.find((v) => v.recipeId === r.id && v.status === 'APPROVED');
          const pending = versions.find((v) => v.recipeId === r.id && v.status === 'PENDING');
          const cost = seesCost && r.lines.length ? this.costs.costOf(r, data) : null;
          return {
            id: r.id,
            name: r.name,
            productId: r.stockProductId,
            productName: product?.name ?? r.name,
            unit: product ? (units.get(product.unitId)?.abbreviation ?? '') : '',
            yieldQuantity: Number(r.yieldQuantity),
            batchMinutes: r.batchMinutes,
            /** Rota: adım sayısı ve bir seferin toplam süresi (hazırlık dahil). */
            stepCount: stepsOf.get(r.id)?.count ?? 0,
            routeMinutes: stepsOf.get(r.id)?.minutes ?? null,
            category: r.categoryId ? { id: r.categoryId, name: catOf.get(r.categoryId)?.name ?? '' } : null,
            lineCount: r.lines.length,
            unitCost: cost?.perUnit ?? null,
            costIncomplete: cost?.incomplete ?? false,
            versioned: !!current || !!pending,
            versionNo: current?.versionNo ?? null,
            pendingVersionNo: pending?.versionNo ?? null,
            pendingByMe: !!pending?.submittedById && pending.submittedById === access.userId,
            archived: !!r.archivedAt,
          };
        }),
      };
    });
  }

  private async semiRecipe(tx: Tx, id: string) {
    const r = await tx.stockRecipe.findUnique({ where: { id }, include: RECIPE_INCLUDE });
    if (!r || r.kind !== 'SEMI' || !r.stockProductId) throw new NotFoundException('Üretim reçetesi bulunamadı.');
    return r;
  }

  recipeSettings(access: Access, id: string, dto: RecipeSettingsDto) {
    return this.db.run(access, async (tx) => {
      const r = await this.semiRecipe(tx, id);
      await this.writeBusiness(tx, access, r.businessId);
      if (dto.categoryId) {
        const c = await tx.stockRecipeCategory.findUnique({ where: { id: dto.categoryId }, select: { businessId: true, archivedAt: true } });
        if (!c || c.businessId !== r.businessId) throw new BadRequestException('Kategori bulunamadı.');
        if (c.archivedAt && r.categoryId !== dto.categoryId) throw new BadRequestException('Arşivdeki kategoriye reçete eklenemez.');
      }
      const data: Prisma.StockRecipeUpdateInput = {
        ...(dto.categoryId !== undefined ? { categoryId: dto.categoryId } : {}),
        ...(dto.batchMinutes !== undefined ? { batchMinutes: dto.batchMinutes } : {}),
      };
      await tx.stockRecipe.update({ where: { id }, data });
      await audit(tx, access, { action: 'production.recipe_settings_saved', entityType: 'STOCK_RECIPE', entityId: id, meta: { name: r.name, categoryId: dto.categoryId, batchMinutes: dto.batchMinutes } });
      return { id, categoryId: dto.categoryId ?? r.categoryId, batchMinutes: dto.batchMinutes === undefined ? r.batchMinutes : dto.batchMinutes };
    });
  }

  // -------------------------------------------------------------------------
  // Sürümler
  // -------------------------------------------------------------------------

  versions(access: Access, recipeId: string) {
    return this.db.run(access, (tx) => this.versionsIn(tx, access, recipeId));
  }

  /**
   * Bekleyen sürümün maliyet önizlemesi: geçerli reçetenin ve önerilen
   * satırların yarı mamul birimi başına maliyeti (son alış fiyatlarından),
   * ve kartı kullanan menü reçeteleri.
   */
  private versionCost(data: RecipeData, stockProductId: string, v: { yieldQuantity: Dec; lines: VersionLine[]; extraCosts: unknown }) {
    const cur = data.semi(stockProductId);
    const curCost = cur && cur.lines.length ? recipeCost(cur, data.lookup) : null;
    const proposed = recipeCost({ id: 'proposed', yieldQuantity: v.yieldQuantity, explodeOnSale: true, lines: v.lines.map((l) => ({ productId: l.productId, baseQuantity: dec(l.baseQuantity), optionId: null })), groups: [], extraCost: v.extraCosts ? extraCostOf(v.extraCosts as ExtraCosts) : cur?.extraCost }, data.lookup);
    const perUnit = (cost: number, y: Dec) => (y.gt(0) ? cost / Number(y) : null);
    return costPreview(curCost && !curCost.incomplete ? perUnit(curCost.cost, cur!.yieldQuantity) : null, proposed.incomplete ? null : perUnit(proposed.cost, v.yieldQuantity), proposed.incomplete || !!curCost?.incomplete);
  }

  private async versionsIn(tx: Tx, access: Access, recipeId: string) {
    requireAny(access, [...PRODUCTION_READERS]);
    const r = await this.semiRecipe(tx, recipeId);
    await assertSeesBusiness(tx, access, r.businessId, PRODUCTION_READERS);
    const rows = await tx.stockRecipeVersion.findMany({ where: { recipeId }, orderBy: { versionNo: 'desc' } });
    const productIds = new Set<string>(r.lines.map((l) => l.productId));
    for (const v of rows) for (const l of v.lines as unknown as VersionLine[]) productIds.add(l.productId);
    const products = await tx.stockProduct.findMany({ where: { id: { in: [...productIds] } }, select: { id: true, name: true } });
    const nameOf = new Map(products.map((p) => [p.id, p.name]));
    const units = await unitMap(tx);
    const lineView = (l: { productId: string; quantity: Dec | string; unitId: string; baseQuantity: Dec | string; wastePercent?: Dec | string; wasteQuantity?: Dec | string }) => ({
      productId: l.productId,
      productName: nameOf.get(l.productId) ?? '—',
      quantity: Number(l.quantity),
      unitId: l.unitId,
      unit: units.get(l.unitId)?.abbreviation ?? '',
      wastePercent: Number(l.wastePercent ?? 0),
      wasteQuantity: Number(l.wasteQuantity ?? 0),
      baseQuantity: Number(l.baseQuantity),
    });
    const canApprove = access.coversBusiness('PRODUCTION_APPROVE', r.businessId);
    const steps = await tx.stockRecipeStep.findMany({ where: { recipeId }, orderBy: { stepNo: 'asc' } });
    const lineIds = new Set<string>(steps.map((st) => st.lineId).filter((x): x is string => !!x));
    for (const v of rows) for (const st of (v.steps as unknown as RouteStep[] | null) ?? []) if (st.lineId) lineIds.add(st.lineId);
    const lineRows = lineIds.size ? await tx.productionLine.findMany({ where: { id: { in: [...lineIds] } }, select: { id: true, name: true } }) : [];
    const lineName = new Map(lineRows.map((l) => [l.id, l.name]));
    const nameOfLine = (lid: string | null) => (lid ? (lineName.get(lid) ?? 'silinmiş hat') : 'iş emrinin hattı');
    const currentSteps: RouteStep[] = steps.map((st) => ({ stepNo: st.stepNo, name: st.name, lineId: st.lineId, minutes: st.minutes, setupMinutes: st.setupMinutes }));
    /**
     * Rota farkı: bekleyen öneri geçerli rotayla, karara bağlanmış sürüm
     * kendinden önceki (adım taşıyan, onaylanmış) sürümle karşılaştırılır.
     * İlk adım taşıyan sürüm boş rotaya göre "eklendi" listelenir.
     */
    const ascending = [...rows].sort((a, b) => a.versionNo - b.versionNo);
    const changesOf = new Map<string, ReturnType<typeof stepDiff>>();
    let effective: RouteStep[] = [];
    for (const v of ascending) {
      const vs = v.steps as unknown as RouteStep[] | null;
      if (!vs) continue;
      if (v.status === 'PENDING') changesOf.set(v.id, stepDiff(currentSteps, vs, nameOfLine));
      else if (v.status === 'REJECTED') changesOf.set(v.id, stepDiff(effective, vs, nameOfLine));
      else {
        changesOf.set(v.id, stepDiff(effective, vs, nameOfLine));
        effective = vs;
      }
    }
    const stepView = (st: RouteStep) => ({ stepNo: st.stepNo, name: st.name, lineId: st.lineId, lineName: st.lineId ? (lineName.get(st.lineId) ?? '') : null, minutes: st.minutes, setupMinutes: st.setupMinutes, note: st.note ?? null });
    // Maliyet önizlemesi yalnız bekleyen sürüm için ve fiyatı görebilene (stok görme ya da yönetimi).
    const seesCost = access.coversBusiness('STOCK_VIEW', r.businessId) || access.coversBusiness('STOCK_MANAGE', r.businessId);
    // Onaylayan, karar için artış yüzdesini ve not gereğini görür; tutarları yalnız maliyeti görebilen.
    const pendingRow = rows.find((v) => v.status === 'PENDING');
    const recipeData = pendingRow && (seesCost || canApprove) ? await loadRecipeData(tx, r.businessId) : null;
    const menus = recipeData ? [...recipeData.menuByKey.values()].filter((m) => m.lines.some((l) => l.productId === r.stockProductId)).map((m) => m.name).sort((a, b) => a.localeCompare(b, 'tr')) : [];
    return {
      recipe: {
        id: r.id,
        name: r.name,
        yieldQuantity: Number(r.yieldQuantity),
        batchMinutes: r.batchMinutes,
        lines: r.lines.filter((l) => !l.optionId).map(lineView),
        /** Yalnız maliyeti görebilene. */
        ...(seesCost ? extraCostsOf(r) : {}),
        steps: steps.map(stepView),
      },
      canPropose: canWriteBusiness(access, r.businessId),
      canApprove,
      items: rows.map((v) => {
        const mine = !!v.submittedById && v.submittedById === access.userId;
        return {
          id: v.id,
          versionNo: v.versionNo,
          status: v.status as VersionStatus,
          statusLabel: VERSION_STATUSES[v.status as VersionStatus] ?? v.status,
          yieldQuantity: Number(v.yieldQuantity),
          batchMinutes: v.batchMinutes,
          lines: (v.lines as unknown as VersionLine[]).map(lineView),
          /** null: bu sürüm işçilik, paketleme ve diğer kalemleri değiştirmiyor ya da kişi maliyeti göremiyor. */
          extraCosts: seesCost && v.extraCosts ? extraCostsOf(v.extraCosts as unknown as ExtraCosts) : null,
          /** null: bu sürüm adımları değiştirmiyor. */
          steps: v.steps ? (v.steps as unknown as RouteStep[]).map(stepView) : null,
          /** Rota farkı satır satır (eklenen/silinen/değişen). Adım taşımayan sürümde null. */
          stepChanges: changesOf.get(v.id) ?? null,
          changeNote: v.changeNote,
          submittedByName: v.submittedByName,
          submittedAt: v.submittedAt.toISOString(),
          decidedByName: v.decidedByName,
          decidedAt: v.decidedAt?.toISOString() ?? null,
          decisionNote: v.decisionNote,
          submittedByMe: mine,
          /** Onaylayabilir mi: onay izni var ve öneren kişi değil (dört göz). */
          canDecide: v.status === 'PENDING' && canApprove && !mine,
          /** Bekleyen sürümde birim maliyet farkı ve kartı kullanan menü reçeteleri. */
          cost: v.status === 'PENDING' && recipeData ? { ...previewFor(this.versionCost(recipeData, r.stockProductId!, { yieldQuantity: v.yieldQuantity, extraCosts: v.extraCosts, lines: v.lines as unknown as VersionLine[] }), seesCost), menus: menus.slice(0, 20), menuCount: menus.length } : null,
        };
      }),
    };
  }

  /** Satırları stok birimine çevirir ve doğrular. */
  private async prepareLines(tx: Tx, businessId: string, lines: RecipeLineDto[], stored: (LineWaste & { productId: string; unitId: string })[]): Promise<VersionLine[]> {
    if (lines.length > MAX_VERSION_LINES) throw new BadRequestException('Reçetede çok fazla satır var.');
    const units = await unitMap(tx);
    const ids = [...new Set(lines.map((l) => l.productId))];
    await lockUnits(tx, ids);
    const cards = await tx.stockProduct.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, businessId: true, unitId: true, archivedAt: true } });
    const cardOf = new Map(cards.map((c) => [c.id, c]));
    const keep = wasteKeeper(stored.map((l) => ({ key: l.productId, unitId: l.unitId, wastePercent: l.wastePercent, wasteQuantity: l.wasteQuantity })), units);
    return lines.map((l, i) => {
      const p = cardOf.get(l.productId);
      if (!p || p.businessId !== businessId) throw new BadRequestException(tmsg('{sira}. satır: ürün bulunamadı.', { sira: i + 1 }));
      if (p.archivedAt) throw new BadRequestException(tmsg('{ad} arşivde; reçeteye eklenemez.', { ad: p.name }));
      const { from, to } = unitsFor(units, l.unitId, p.unitId, p.name);
      let base: Dec;
      try {
        base = convertQuantity(l.quantity, from, to);
      } catch (e) {
        if (e instanceof UnitMismatchError) throw new BadRequestException(tmsg('{ad}: birim çevrilemedi.', { ad: p.name }));
        throw e;
      }
      if (base.isZero()) throw new BadRequestException(tmsg('{ad}: miktar stok birimine çevrilince 0 kalıyor.', { ad: p.name }));
      const w = keep(p.id, l);
      return { productId: p.id, quantity: dec(l.quantity).toString(), unitId: l.unitId, baseQuantity: grossBase({ quantity: l.quantity, ...w }, from, to).toString(), wastePercent: w.wastePercent.toString(), ...(w.wasteQuantity.gt(0) ? { wasteQuantity: w.wasteQuantity.toString() } : {}) };
    });
  }

  /** Adımları doğrular: hat bu işletmede ve arşivsiz olmalı. */
  private async prepareSteps(tx: Tx, businessId: string, raw: readonly (RecipeStepDto | RouteStep)[]): Promise<RouteStep[]> {
    let steps: RouteStep[];
    try {
      steps = normalizeSteps(raw);
    } catch (e) {
      throw new BadRequestException((e as Error).message);
    }
    const ids = [...new Set(steps.map((st) => st.lineId).filter((x): x is string => !!x))];
    const lines = ids.length ? await tx.productionLine.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, businessId: true, archivedAt: true } }) : [];
    const lOf = new Map(lines.map((l) => [l.id, l]));
    for (const st of steps) {
      if (!st.lineId) continue;
      const l = lOf.get(st.lineId);
      if (!l || l.businessId !== businessId) throw new BadRequestException(tmsg('{stepNo}. adım: hat bulunamadı.', { stepNo: st.stepNo }));
      if (l.archivedAt) throw new BadRequestException(tmsg('{stepNo}. adım: {ad} hattı arşivde.', { stepNo: st.stepNo, ad: l.name }));
    }
    return steps;
  }

  private async writeSteps(tx: Tx, accountId: string, recipeId: string, steps: readonly RouteStep[]) {
    await tx.stockRecipeStep.deleteMany({ where: { recipeId } });
    if (steps.length) {
      await tx.stockRecipeStep.createMany({
        data: steps.map((st) => ({ accountId, recipeId, stepNo: st.stepNo, name: st.name, lineId: st.lineId, minutes: st.minutes, setupMinutes: st.setupMinutes, note: st.note ?? null })),
      });
    }
  }

  // -------------------------------------------------------------------------
  // Operasyon rotası (son tur)
  // -------------------------------------------------------------------------

  /**
   * Adımları doğrudan yazar. Sürümle yönetilen reçetede adımlar da yalnız
   * onaylı sürümle değişir (409 RECIPE_VERSIONED; sürüm önerisine `steps` ekleyin).
   */
  setSteps(access: Access, recipeId: string, dto: RecipeStepsDto) {
    return this.db.run(access, async (tx) => {
      await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "stock_recipes" WHERE "id" = ${recipeId}::uuid FOR UPDATE`);
      const r = await this.semiRecipe(tx, recipeId);
      await this.writeBusiness(tx, access, r.businessId);
      if (r.archivedAt) throw new BadRequestException('Arşivdeki reçetenin adımları değiştirilemez.');
      if (await tx.stockRecipeVersion.count({ where: { recipeId } })) {
        throw new ConflictException({ statusCode: 409, code: 'RECIPE_VERSIONED', message: 'Bu reçete sürümle yönetiliyor; adım değişikliğini sürüm önerisi olarak gönderin.' });
      }
      const steps = await this.prepareSteps(tx, r.businessId, dto.steps);
      const before = await tx.stockRecipeStep.count({ where: { recipeId } });
      await this.writeSteps(tx, access.accountId, recipeId, steps);
      await audit(tx, access, {
        action: 'production.steps_saved',
        entityType: 'STOCK_RECIPE',
        entityId: recipeId,
        meta: { name: r.name, before, after: steps.length, minutesPerBatch: steps.reduce((t, st) => t + st.minutes, 0) },
      });
      return this.versionsIn(tx, access, recipeId);
    });
  }

  /** Menüden üretim reçetesi penceresi: seçilebilir menü reçeteleri ve reçetesiz yarı mamul kartları. */
  fromMenuOptions(access: Access, q: BusinessQueryDto) {
    return this.db.run(access, async (tx) => {
      requireAny(access, [...PRODUCTION_READERS]);
      await assertSeesBusiness(tx, access, q.businessId, PRODUCTION_READERS);
      const menus = await tx.stockRecipe.findMany({
        where: { businessId: q.businessId, kind: 'MENU', archivedAt: null, ignored: false, lines: { some: { optionId: null } } },
        select: { id: true, name: true, category: true, lines: { where: { optionId: null }, select: { productId: true, quantity: true, unitId: true } } },
        orderBy: { name: 'asc' },
      });
      const cards = await tx.stockProduct.findMany({ where: { businessId: q.businessId, type: 'SEMI', archivedAt: null }, select: { id: true, name: true, unit: { select: { abbreviation: true } } }, orderBy: { name: 'asc' } });
      const taken = new Set((await tx.stockRecipe.findMany({ where: { stockProductId: { in: cards.map((c) => c.id) } }, select: { stockProductId: true } })).map((r) => r.stockProductId));
      const ids = [...new Set(menus.flatMap((m) => m.lines.map((l) => l.productId)))];
      const products = ids.length ? await tx.stockProduct.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }) : [];
      const pName = new Map(products.map((p) => [p.id, p.name]));
      const units = await unitMap(tx);
      return {
        canCreate: canWriteBusiness(access, q.businessId),
        canLink: access.coversBusiness('STOCK_MANAGE', q.businessId),
        menus: menus.map((m) => ({
          id: m.id,
          name: m.name,
          category: m.category,
          lines: m.lines.map((l) => ({ productId: l.productId, productName: pName.get(l.productId) ?? '—', quantity: Number(l.quantity), unit: units.get(l.unitId)?.abbreviation ?? '' })),
        })),
        cards: cards.filter((c) => !taken.has(c.id)).map((c) => ({ id: c.id, name: c.name, unit: c.unit.abbreviation })),
      };
    });
  }

  /**
   * Menü reçetesinden yarı mamul reçetesi: menü reçetesinin ana malzemeleri
   * (opsiyonlar hariç) `portionsPerBatch` ile çarpılıp seçilen yarı mamul
   * kartına reçete olarak yazılır (verim = porsiyon). `linkMenu` ile menü
   * reçetesinin ana malzemeleri "1 porsiyon hazır ürün" olur ve yarı mamul
   * satışta açılmaz: satış, üretilmiş stoğu düşer (çifte düşme olmaz).
   */
  fromMenu(access: Access, dto: FromMenuDto) {
    return this.db.run(access, async (tx) => {
      requireAny(access, [...PRODUCTION_WRITERS]);
      await lockRows(tx, 'stock_recipes', [dto.menuRecipeId]);
      const menu = await tx.stockRecipe.findUnique({ where: { id: dto.menuRecipeId }, include: { lines: { where: { optionId: null }, orderBy: { sortOrder: 'asc' } } } });
      if (!menu || menu.kind !== 'MENU') throw new BadRequestException('Menü reçetesi bulunamadı.');
      await this.writeBusiness(tx, access, menu.businessId);
      if (menu.archivedAt) throw new BadRequestException('Menü reçetesi arşivde.');
      if (!menu.lines.length) throw new BadRequestException(tmsg('{ad} reçetesinde malzeme yok.', { ad: menu.name }));
      if (dto.linkMenu && !access.coversBusiness('STOCK_MANAGE', menu.businessId)) throw new ForbiddenException('Menü reçetesini değiştirmek için işletmenin tamamını kapsayan stok yönetimi yetkisi gerekir.');
      const card = await tx.stockProduct.findUnique({ where: { id: dto.stockProductId }, select: { id: true, name: true, businessId: true, type: true, unitId: true, archivedAt: true } });
      if (!card || card.businessId !== menu.businessId) throw new BadRequestException('Yarı mamul kartı bulunamadı.');
      if (card.type !== 'SEMI') throw new BadRequestException(tmsg('{ad} yarı mamul türünde değil; önce kartın türünü değiştirin.', { ad: card.name }));
      if (card.archivedAt) throw new BadRequestException(tmsg('{ad} kartı arşivde.', { ad: card.name }));
      if (menu.lines.some((l) => l.productId === card.id)) throw new BadRequestException(tmsg('{ad} zaten bu menü reçetesinde; kendi reçetesine giremez.', { ad: card.name }));
      const existing = await tx.stockRecipe.findFirst({ where: { stockProductId: card.id }, select: { id: true } });
      if (existing) throw new ConflictException(tmsg('{ad} kartının reçetesi zaten var.', { ad: card.name }));
      const data0 = await loadRecipeData(tx, menu.businessId);
      if (createsCycle(card.id, menu.lines.map((l) => l.productId), data0.semiByProduct)) throw new BadRequestException('Bu dönüşüm reçetede döngü oluşturur.');
      const name = await actorName(tx, access);
      const n = dec(dto.portionsPerBatch);
      const semi = await tx.stockRecipe.create({
        data: {
          accountId: access.accountId,
          businessId: menu.businessId,
          kind: 'SEMI',
          stockProductId: card.id,
          name: card.name,
          yieldQuantity: n,
          explodeOnSale: !dto.linkMenu,
          note: `${menu.name} menü reçetesinden oluşturuldu`,
          createdById: access.userId,
          createdByName: name,
        },
      });
      await tx.stockRecipeLine.createMany({
        data: menu.lines.map((l, i) => ({ accountId: access.accountId, recipeId: semi.id, productId: l.productId, quantity: l.quantity.mul(n), unitId: l.unitId, wastePercent: l.wastePercent, wasteQuantity: l.wasteQuantity.mul(n), baseQuantity: l.baseQuantity.mul(n), sortOrder: i })),
      });
      if (dto.linkMenu) {
        await tx.stockRecipeLine.deleteMany({ where: { recipeId: menu.id, optionId: null } });
        await tx.stockRecipeLine.create({ data: { accountId: access.accountId, recipeId: menu.id, productId: card.id, quantity: dec(1), unitId: card.unitId, baseQuantity: dec(1), sortOrder: 0 } });
        await tx.stockRecipe.update({ where: { id: menu.id }, data: { updatedByName: name } });
      }
      const data = await loadRecipeData(tx, menu.businessId);
      await this.costs.snapshot(tx, access.accountId, data, `${menu.name} menü reçetesinden üretim reçetesi`, { recipeIds: dto.linkMenu ? [semi.id, menu.id] : [semi.id] });
      await audit(tx, access, {
        action: 'production.recipe_from_menu',
        entityType: 'STOCK_RECIPE',
        entityId: semi.id,
        meta: { menuRecipeId: menu.id, menu: menu.name, product: card.name, portionsPerBatch: dto.portionsPerBatch, linkMenu: !!dto.linkMenu, lineCount: menu.lines.length },
      });
      return { id: semi.id, name: semi.name, yieldQuantity: Number(n), linked: !!dto.linkMenu };
    });
  }

  /**
   * Değişiklik önerisi. Reçetenin ilk önerisinde mevcut içerik "1. sürüm"
   * olarak kaydedilir; böylece geçmiş baştan izlenir.
   */
  propose(access: Access, recipeId: string, dto: ProposeVersionDto) {
    return this.db.run(access, async (tx) => {
      requireAny(access, ['PRODUCTION_MANAGE', 'STOCK_MANAGE']);
      await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "stock_recipes" WHERE "id" = ${recipeId}::uuid FOR UPDATE`);
      const r = await this.semiRecipe(tx, recipeId);
      await this.writeBusiness(tx, access, r.businessId);
      if (r.archivedAt) throw new BadRequestException('Arşivdeki reçeteye sürüm önerilemez.');
      const pending = await tx.stockRecipeVersion.findFirst({ where: { recipeId, status: 'PENDING' }, select: { versionNo: true } });
      if (pending) throw new ConflictException({ statusCode: 409, code: 'VERSION_PENDING', message: tmsg('{versionNo}. sürüm onay bekliyor; önce onaylanmalı ya da reddedilmeli.', { versionNo: pending.versionNo }) });
      const lines = await this.prepareLines(tx, r.businessId, dto.lines, r.lines.filter((l) => !l.optionId));
      const extras = dto.laborCost ?? dto.packagingCost ?? dto.otherCost ?? dto.transferCost;
      const steps = dto.steps ? await this.prepareSteps(tx, r.businessId, dto.steps) : null;
      const data = await loadRecipeData(tx, r.businessId);
      data.semiByProduct.delete(r.stockProductId!);
      if (createsCycle(r.stockProductId!, lines.map((l) => l.productId), data.semiByProduct)) throw new BadRequestException('Yarı mamul kendi reçetesine (doğrudan ya da başka bir yarı mamul üzerinden) giremez.');
      const name = await actorName(tx, access);
      const last = await tx.stockRecipeVersion.findFirst({ where: { recipeId }, orderBy: { versionNo: 'desc' }, select: { versionNo: true } });
      let next = (last?.versionNo ?? 0) + 1;
      if (!last && r.lines.length) {
        const current = await tx.stockRecipeStep.findMany({ where: { recipeId }, orderBy: { stepNo: 'asc' } });
        await tx.stockRecipeVersion.create({
          data: {
            accountId: access.accountId,
            businessId: r.businessId,
            recipeId,
            versionNo: 1,
            status: 'APPROVED',
            yieldQuantity: r.yieldQuantity,
            batchMinutes: r.batchMinutes,
            lines: r.lines.filter((l) => !l.optionId).map((l) => ({ productId: l.productId, quantity: l.quantity.toString(), unitId: l.unitId, baseQuantity: l.baseQuantity.toString(), wastePercent: l.wastePercent.toString(), ...(l.wasteQuantity.gt(0) ? { wasteQuantity: l.wasteQuantity.toString() } : {}) })),
            extraCosts: { ...extraCostsOf(r) },
            steps: current.length ? (current.map((st) => ({ stepNo: st.stepNo, name: st.name, lineId: st.lineId, minutes: st.minutes, setupMinutes: st.setupMinutes, note: st.note })) as unknown as Prisma.InputJsonValue) : Prisma.DbNull,
            changeNote: 'Sürüm takibi başlamadan önceki reçete',
            submittedByName: r.updatedByName ?? r.createdByName,
            submittedAt: r.updatedAt,
            decidedByName: r.updatedByName ?? r.createdByName,
            decidedAt: r.updatedAt,
          },
        });
        next = 2;
      }
      const v = await tx.stockRecipeVersion.create({
        data: {
          accountId: access.accountId,
          businessId: r.businessId,
          recipeId,
          versionNo: next,
          status: 'PENDING',
          yieldQuantity: dto.yieldQuantity,
          batchMinutes: dto.batchMinutes === undefined ? r.batchMinutes : dto.batchMinutes,
          lines: lines as unknown as Prisma.InputJsonValue,
          ...(extras === undefined || extras === null ? {} : { extraCosts: { ...mergeExtraCosts(dto, r) } }),
          steps: steps ? (steps as unknown as Prisma.InputJsonValue) : Prisma.DbNull,
          changeNote: dto.note.trim(),
          submittedById: access.userId,
          submittedByName: name,
        },
      });
      await audit(tx, access, { action: 'production.version_submitted', entityType: 'STOCK_RECIPE', entityId: recipeId, meta: { name: r.name, versionNo: v.versionNo, lineCount: lines.length, yieldQuantity: dto.yieldQuantity, stepCount: steps?.length ?? null } });
      return this.versionsIn(tx, access, recipeId);
    });
  }

  private async lockVersion(tx: Tx, access: Access, id: string) {
    await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "stock_recipe_versions" WHERE "id" = ${id}::uuid FOR UPDATE`);
    const v = await tx.stockRecipeVersion.findUnique({ where: { id } });
    if (!v) throw new NotFoundException('Sürüm bulunamadı.');
    requireAny(access, ['PRODUCTION_APPROVE']);
    if (!access.coversBusiness('PRODUCTION_APPROVE', v.businessId)) throw new ForbiddenException('Bu işletmede reçete sürümü onaylama yetkiniz yok.');
    if (v.status !== 'PENDING') throw new ConflictException('Bu sürüm için karar zaten verilmiş.');
    if (v.submittedById && v.submittedById === access.userId) {
      throw new ConflictException({ statusCode: 409, code: 'FOUR_EYES', message: 'Sürümü öneren kişi onaylayamaz ya da reddedemez; ikinci bir yetkili karar vermeli.' });
    }
    return v;
  }

  /** Onay: sürüm reçeteye yazılır (satırlar, verim, süre); maliyet anlık görüntüsü alınır. */
  approve(access: Access, id: string, dto: DecideVersionDto) {
    return this.db.run(access, async (tx) => {
      // Kartlar sürümden önce kilitlenir: birim değişikliği de kart → sürüm sırasıyla yazar.
      const seen = await tx.stockRecipeVersion.findUnique({ where: { id }, select: { lines: true } });
      await lockUnits(tx, ((seen?.lines ?? []) as unknown as VersionLine[]).map((l) => l.productId));
      const v = await this.lockVersion(tx, access, id);
      const r = await this.semiRecipe(tx, v.recipeId);
      if (r.archivedAt) throw new BadRequestException('Reçete arşivde; önce geri alın.');
      const lines = v.lines as unknown as VersionLine[];
      // Öneriden sonra ürün arşivlenmiş ya da döngü oluşmuş olabilir: yeniden denetle.
      const cards = await tx.stockProduct.findMany({ where: { id: { in: lines.map((l) => l.productId) } }, select: { id: true, name: true, archivedAt: true } });
      const gone = cards.filter((c) => c.archivedAt).map((c) => c.name);
      if (cards.length !== new Set(lines.map((l) => l.productId)).size || gone.length) throw new BadRequestException(tmsg('Sürümdeki ürün arşivlenmiş ya da silinmiş{liste}. Sürümü reddedip yenisini önerin.', { liste: gone.length ? `: ${gone.join(', ')}` : '' }));
      const data0 = await loadRecipeData(tx, r.businessId);
      // Maliyeti belirgin artıran sürüm gerekçesiz onaylanmaz.
      const preview = this.versionCost(data0, r.stockProductId!, { yieldQuantity: v.yieldQuantity, extraCosts: v.extraCosts, lines });
      if (preview.noteRequired && !clean(dto.note)) {
        throw new BadRequestException({ statusCode: 400, code: 'COST_NOTE_REQUIRED', message: tmsg('Bu sürüm birim maliyeti %{pct} artırıyor (eşik %{sayi}); onaylamak için karar notu yazın.', { pct: preview.pct, sayi: COST_NOTE_PCT }), cost: previewFor(preview, access.coversBusiness('STOCK_VIEW', r.businessId) || access.coversBusiness('STOCK_MANAGE', r.businessId)) });
      }
      data0.semiByProduct.delete(r.stockProductId!);
      if (createsCycle(r.stockProductId!, lines.map((l) => l.productId), data0.semiByProduct)) throw new BadRequestException('Bu sürüm onaylanırsa reçetede döngü oluşur; reddedin.');
      const name = await actorName(tx, access);
      await tx.stockRecipeLine.deleteMany({ where: { recipeId: r.id } });
      await tx.stockRecipeLine.createMany({
        data: lines.map((l, i) => ({ accountId: access.accountId, recipeId: r.id, productId: l.productId, quantity: dec(l.quantity), unitId: l.unitId, baseQuantity: dec(l.baseQuantity), wastePercent: dec(l.wastePercent ?? 0), wasteQuantity: dec(l.wasteQuantity ?? 0), sortOrder: i })),
      });
      await tx.stockRecipe.update({ where: { id: r.id }, data: { yieldQuantity: v.yieldQuantity, batchMinutes: v.batchMinutes, ...(v.extraCosts ? extraCostsOf(v.extraCosts as unknown as ExtraCosts) : {}), updatedByName: name } });
      if (v.steps) {
        const steps = v.steps as unknown as RouteStep[];
        // Öneriden sonra hat arşivlenmiş olabilir: yeniden denetle.
        await this.prepareSteps(tx, r.businessId, steps);
        await this.writeSteps(tx, access.accountId, r.id, steps);
      }
      await tx.stockRecipeVersion.updateMany({ where: { recipeId: r.id, status: 'APPROVED' }, data: { status: 'SUPERSEDED' } });
      await tx.stockRecipeVersion.update({ where: { id }, data: { status: 'APPROVED', decidedById: access.userId, decidedByName: name, decidedAt: new Date(), decisionNote: clean(dto.note) } });
      const data = await loadRecipeData(tx, r.businessId);
      await this.costs.snapshot(tx, access.accountId, data, `${r.name}: ${v.versionNo}. sürüm onaylandı`, { recipeIds: [r.id] });
      await this.costs.snapshot(tx, access.accountId, data, `${r.name} reçetesi değişti`, { touching: new Set([r.stockProductId!]) });
      await audit(tx, access, { action: 'production.version_approved', entityType: 'STOCK_RECIPE', entityId: r.id, meta: { name: r.name, versionNo: v.versionNo, submittedBy: v.submittedByName, unitCostBefore: preview.current, unitCostAfter: preview.proposed } });
      return this.versionsIn(tx, access, r.id);
    });
  }

  reject(access: Access, id: string, dto: RejectVersionDto) {
    return this.db.run(access, async (tx) => {
      const v = await this.lockVersion(tx, access, id);
      const name = await actorName(tx, access);
      await tx.stockRecipeVersion.update({ where: { id }, data: { status: 'REJECTED', decidedById: access.userId, decidedByName: name, decidedAt: new Date(), decisionNote: dto.note.trim() } });
      await audit(tx, access, { action: 'production.version_rejected', entityType: 'STOCK_RECIPE', entityId: v.recipeId, meta: { versionNo: v.versionNo, reason: dto.note.trim() } });
      return this.versionsIn(tx, access, v.recipeId);
    });
  }

  /** Onay bekleyen sürümler (işletme). */
  pendingVersions(access: Access, q: BusinessQueryDto) {
    return this.db.run(access, async (tx) => {
      requireAny(access, [...PRODUCTION_READERS]);
      await assertSeesBusiness(tx, access, q.businessId, PRODUCTION_READERS);
      const rows = await tx.stockRecipeVersion.findMany({ where: { businessId: q.businessId, status: 'PENDING' }, orderBy: { submittedAt: 'asc' } });
      const recipes = rows.length ? await tx.stockRecipe.findMany({ where: { id: { in: rows.map((r) => r.recipeId) } }, select: { id: true, name: true, stockProductId: true } }) : [];
      const nameOf = new Map(recipes.map((r) => [r.id, r.name]));
      const productOf = new Map(recipes.map((r) => [r.id, r.stockProductId]));
      const canApprove = access.coversBusiness('PRODUCTION_APPROVE', q.businessId);
      const decides = (v: { submittedById: string | null }) => canApprove && !(v.submittedById && v.submittedById === access.userId);
      // k4-muhasebe D4: karar verecek kişi kutudan onaylarken notun gerekip
      // gerekmediğini önceden bilsin (onaydaki COST_NOTE_REQUIRED kuralıyla aynı hesap).
      const data = rows.some(decides) ? await loadRecipeData(tx, q.businessId) : null;
      const costOf = (v: (typeof rows)[number]) => {
        const productId = productOf.get(v.recipeId);
        if (!data || !productId || !decides(v)) return null;
        const c = this.versionCost(data, productId, { yieldQuantity: v.yieldQuantity, extraCosts: v.extraCosts, lines: v.lines as unknown as VersionLine[] });
        return { pct: c.pct, noteRequired: c.noteRequired };
      };
      return {
        items: rows.map((v) => {
          const cost = costOf(v);
          return {
            id: v.id,
            recipeId: v.recipeId,
            recipeName: nameOf.get(v.recipeId) ?? '',
            versionNo: v.versionNo,
            changeNote: v.changeNote,
            submittedByName: v.submittedByName,
            submittedAt: v.submittedAt.toISOString(),
            canDecide: decides(v),
            /** Onayda karar notu gerekir mi (maliyet eşiği aşıyor); yalnız karar verebilene. */
            noteRequired: cost?.noteRequired ?? false,
            /** Birim maliyet değişimi yüzdesi; hesaplanamazsa ya da karar veremeyene null. */
            costPct: cost?.pct ?? null,
          };
        }),
      };
    });
  }

  // -------------------------------------------------------------------------
  // Üretim hatları
  // -------------------------------------------------------------------------

  lines(access: Access, q: LineQueryDto) {
    return this.db.run(access, async (tx) => {
      requireAny(access, [...PRODUCTION_READERS]);
      const branches = await visibleBranches(tx, access, PRODUCTION_READERS, { businessId: q.businessId, branchId: q.branchId, includeArchived: true });
      const branchOf = new Map(branches.map((b) => [b.id, b]));
      const rows = await tx.productionLine.findMany({ where: { branchId: { in: branches.map((b) => b.id) }, archivedAt: q.archived ? { not: null } : null }, orderBy: [{ name: 'asc' }] });
      const warehouses = await warehousesOf(tx, branches, { includeArchived: true });
      const whOf = new Map(warehouses.map((w) => [w.id, w]));
      return {
        items: rows.map((l) => ({
          id: l.id,
          name: l.name,
          businessId: l.businessId,
          branch: { id: l.branchId, name: branchOf.get(l.branchId)?.name ?? '' },
          warehouse: { id: l.warehouseId, name: whOf.get(l.warehouseId)?.name ?? '' },
          dailyMinutes: l.dailyMinutes,
          note: l.note,
          archived: !!l.archivedAt,
          canManage: access.coversBranch('PRODUCTION_MANAGE', branchOf.get(l.branchId)!),
        })),
      };
    });
  }

  createLine(access: Access, dto: LineDto) {
    return this.db.run(access, async (tx) => {
      requireAny(access, ['PRODUCTION_MANAGE']);
      const branch = await coveredBranch(tx, access, dto.branchId, ['PRODUCTION_MANAGE'], { active: true });
      const { warehouse } = await coveredWarehouse(tx, access, dto.warehouseId, ['PRODUCTION_MANAGE'], { active: true });
      if (warehouse.branchId !== branch.id) throw new BadRequestException('Hattın deposu aynı şubede olmalı.');
      const name = clean(dto.name)!;
      const dup = await tx.productionLine.findFirst({ where: { branchId: branch.id, name: { equals: escapeLike(name), mode: 'insensitive' } }, select: { id: true } });
      if (dup) throw new ConflictException('Bu şubede aynı adla bir hat var.');
      const row = await tx.productionLine.create({ data: { accountId: access.accountId, businessId: branch.businessId, branchId: branch.id, warehouseId: warehouse.id, name, dailyMinutes: dto.dailyMinutes, note: clean(dto.note) } });
      await audit(tx, access, { action: 'production.line_saved', entityType: 'PRODUCTION_LINE', entityId: row.id, meta: { name, dailyMinutes: dto.dailyMinutes, created: true } });
      return { id: row.id };
    });
  }

  updateLine(access: Access, id: string, dto: UpdateLineDto) {
    return this.db.run(access, async (tx) => {
      requireAny(access, ['PRODUCTION_MANAGE']);
      const row = await tx.productionLine.findUnique({ where: { id } });
      if (!row) throw new NotFoundException('Hat bulunamadı.');
      await coveredBranch(tx, access, row.branchId, ['PRODUCTION_MANAGE']);
      if (dto.warehouseId && dto.warehouseId !== row.warehouseId) {
        const { warehouse } = await coveredWarehouse(tx, access, dto.warehouseId, ['PRODUCTION_MANAGE'], { active: true });
        if (warehouse.branchId !== row.branchId) throw new BadRequestException('Hattın deposu aynı şubede olmalı.');
      }
      const name = dto.name !== undefined ? clean(dto.name)! : row.name;
      if (name !== row.name) {
        const dup = await tx.productionLine.findFirst({ where: { branchId: row.branchId, id: { not: id }, name: { equals: escapeLike(name), mode: 'insensitive' } }, select: { id: true } });
        if (dup) throw new ConflictException('Bu şubede aynı adla bir hat var.');
      }
      await tx.productionLine.update({
        where: { id },
        data: { name, ...(dto.warehouseId ? { warehouseId: dto.warehouseId } : {}), ...(dto.dailyMinutes !== undefined ? { dailyMinutes: dto.dailyMinutes } : {}), ...(dto.note !== undefined ? { note: clean(dto.note) } : {}) },
      });
      await audit(tx, access, { action: 'production.line_saved', entityType: 'PRODUCTION_LINE', entityId: id, meta: { name, dailyMinutes: dto.dailyMinutes ?? row.dailyMinutes } });
      return { id };
    });
  }

  archiveLine(access: Access, id: string, dto: ArchiveDto) {
    return this.db.run(access, async (tx) => {
      requireAny(access, ['PRODUCTION_MANAGE']);
      const row = await tx.productionLine.findUnique({ where: { id } });
      if (!row) throw new NotFoundException('Hat bulunamadı.');
      await coveredBranch(tx, access, row.branchId, ['PRODUCTION_MANAGE']);
      if (dto.archived) {
        const open = await tx.productionWorkOrder.count({ where: { lineId: id, status: { in: ['PLANNED', 'IN_PROGRESS', 'PAUSED'] } } });
        if (open) throw new ConflictException(tmsg('Bu hatta {open} açık iş emri var; önce tamamlayın ya da iptal edin.', { open }));
      }
      if (!!row.archivedAt !== dto.archived) {
        await tx.productionLine.update({ where: { id }, data: { archivedAt: dto.archived ? new Date() : null } });
        await audit(tx, access, { action: 'production.line_archived', entityType: 'PRODUCTION_LINE', entityId: id, meta: { name: row.name, archived: dto.archived } });
      }
      return { id, archived: dto.archived };
    });
  }
}

