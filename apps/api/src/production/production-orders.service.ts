/**
 * Üretim (ikinci tur): iş emirleri ve üretim planı.
 *
 * İş emri yarı mamul reçetesinden açılır; reçetenin o anki içeriği iş emrine
 * yazılır (sonradan reçete değişse de iş emri aynı malzemeyi düşer).
 *
 *   PLANNED ──başlat──▶ IN_PROGRESS ⇄ PAUSED (durdur / devam)
 *   IN_PROGRESS: "üretim kaydet" her kayıtta malzemeyi malzeme deposundan
 *   düşer, ürünü ürün deposuna sokar (parti takipli üründe partiyle).
 *   Tamamla: isteğe bağlı son kayıt ve kapanış. Geri al: bütün hareketler
 *   ters çevrilir (üretim onay izni, gerekçe). İptal: kayıt yokken.
 *
 * Bütün stok hareketleri `StockLedger` üzerinden `PRODUCTION` kaynağıyla ve iş
 * emri kimliğiyle yazılır: parti katmanı (ilk biten ilk çıkar, geri çağrılan
 * partiyi atlama, geri almada aynı partiye iade) olduğu gibi çalışır.
 *
 * Plan: taslakta kalemler (reçete, hat, gün, miktar) düzenlenir; hat × gün
 * kapasitesi ve depo bazında malzeme ihtiyacı hesaplanır. Kilitlenince her
 * kalem için iş emri açılır; kilidi açmak, başlamamış iş emirlerini iptal eder.
 */
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { refuseReused, requestKey, requestReused, seenRequest, type RequestKey } from '../db/request-repeat';
import { PrismaService, Tx } from '../db/prisma.service';
import { CsvColumn } from '../reports/csv';
import { Dec, dec, MOVEMENT_TYPES, MovementType, num, roundCost, ZERO } from '../stock/stock';
import { actorName, coveredBranch, coveredWarehouse, dbDay, documentDay, iso, requireAny, StockBranch, visibleBranches, warehousesOf } from '../stock/stock-common';
import { lockUnits } from '../stock/stock-unit-change';
import { StockCostsService } from '../stock/stock-costs.service';
import { MovementInput, StockLedger } from '../stock/stock-ledger';
import { lockProducts } from '../stock/stock-locks';
import { normalizeLotNo, shelfLifeExpiry } from '../stock/stock-lots';
import { ExportFile, exportFile } from '../stock/stock-products.service';
import { extraCostOf } from '../stock/stock-recipe-data';
import { blockedStock, shortageOf } from './material-shortage';
import {
  addRequirement,
  allowedActions,
  batchesFor,
  capacityOf,
  costOf,
  daysBetween,
  loadOf,
  rebalanceSuggestions,
  MAX_PLAN_DAYS,
  openSteps,
  productionLotNo,
  readSnapshot,
  RecipeSnapshot,
  requirementOf,
  RouteStep,
  routeMinutes,
  extraCostFor,
  snapshotOf,
  STEP_STATUSES,
  StepAction,
  stepActions,
  stepMinutes,
  StepStatus,
  workedMinutes,
  unitCostOf,
  WORK_ORDER_STATUSES,
  WorkOrderAction,
  WorkOrderStatus,
} from './production';
import { CompleteDto, CreateWorkOrderDto, MovePlanItemDto, PlanDto, PlanItemsDto, PlanQueryDto, PreviewQueryDto, ReasonDto, RecordDto, StepActionDto, SuggestionsQueryDto, WorkOrderNoteDto, WorkOrderQueryDto } from './production.dto';
import { PRODUCTION_SOURCE, refuseArchivedWarehouse, refuseBlockedLots, refuseUsedLots } from './production-lots';
import { PRODUCTION_READERS } from './production-setup.service';
import { productionSuggestions } from './production-suggest';
import { tmsg } from '../i18n/msg';
import { t, type Lang } from '../i18n/dictionary';
import { trContains } from '../db/tr-search';
import { labelText } from '../i18n/label-text';

const OPEN_STATUSES: WorkOrderStatus[] = ['PLANNED', 'IN_PROGRESS', 'PAUSED'];
const LIST_LIMIT = 500;
const clean = (v: string | null | undefined) => (v ? v.trim().replace(/\s+/g, ' ') : '') || null;
const kurus = (d: Dec | null) => (d === null ? null : Math.round(Number(d)));

/**
 * İş emri durumuna takılan işlemin iletileri. Metin `WORK_ORDER_STATUSES`
 * etiketiyle kurulanla aynıdır; durum başına ayrı ileti, sözlükte durum adıyla
 * birlikte çevrilsin diye. [hint'siz, iptal ipuculu]
 */
const STATE_BLOCKED: Record<WorkOrderStatus, readonly [string, string]> = {
  PLANNED: [tmsg('İş emri "Planlandı" durumunda; bu işlem yapılamaz.'), tmsg('İş emri "Planlandı" durumunda; bu işlem yapılamaz. Üretim kaydı olan iş emri iptal edilmez; geri alın.')],
  IN_PROGRESS: [tmsg('İş emri "Üretimde" durumunda; bu işlem yapılamaz.'), tmsg('İş emri "Üretimde" durumunda; bu işlem yapılamaz. Üretim kaydı olan iş emri iptal edilmez; geri alın.')],
  PAUSED: [tmsg('İş emri "Durduruldu" durumunda; bu işlem yapılamaz.'), tmsg('İş emri "Durduruldu" durumunda; bu işlem yapılamaz. Üretim kaydı olan iş emri iptal edilmez; geri alın.')],
  COMPLETED: [tmsg('İş emri "Tamamlandı" durumunda; bu işlem yapılamaz.'), tmsg('İş emri "Tamamlandı" durumunda; bu işlem yapılamaz. Üretim kaydı olan iş emri iptal edilmez; geri alın.')],
  CANCELLED: [tmsg('İş emri "İptal edildi" durumunda; bu işlem yapılamaz.'), tmsg('İş emri "İptal edildi" durumunda; bu işlem yapılamaz. Üretim kaydı olan iş emri iptal edilmez; geri alın.')],
  REVERSED: [tmsg('İş emri "Geri alındı" durumunda; bu işlem yapılamaz.'), tmsg('İş emri "Geri alındı" durumunda; bu işlem yapılamaz. Üretim kaydı olan iş emri iptal edilmez; geri alın.')],
};

/** Adım işlemi üretimde olmayan iş emrine yapılmak istendiğinde (durum başına; metin etiketle kurulanla aynı). */
const STEP_NOT_RUNNING: Record<WorkOrderStatus, string> = {
  PLANNED: tmsg('İş emri "Planlandı" durumunda; adım işlemi için üretimde olmalı.'),
  IN_PROGRESS: tmsg('İş emri "Üretimde" durumunda; adım işlemi için üretimde olmalı.'),
  PAUSED: tmsg('İş emri "Durduruldu" durumunda; adım işlemi için üretimde olmalı.'),
  COMPLETED: tmsg('İş emri "Tamamlandı" durumunda; adım işlemi için üretimde olmalı.'),
  CANCELLED: tmsg('İş emri "İptal edildi" durumunda; adım işlemi için üretimde olmalı.'),
  REVERSED: tmsg('İş emri "Geri alındı" durumunda; adım işlemi için üretimde olmalı.'),
};

type WorkOrderRow = Prisma.ProductionWorkOrderGetPayload<object>;

@Injectable()
export class ProductionOrdersService {
  constructor(
    private readonly db: PrismaService,
    private readonly ledger: StockLedger,
    private readonly costs: StockCostsService,
  ) {}

  // -------------------------------------------------------------------------
  // Ortak
  // -------------------------------------------------------------------------

  /** Üretilebilir (yarı mamul, satırlı, arşivsiz) reçete ve kartı. */
  private async producible(tx: Tx, recipeId: string, businessId?: string) {
    const r = await tx.stockRecipe.findUnique({ where: { id: recipeId }, include: { lines: { where: { optionId: null }, orderBy: { sortOrder: 'asc' } } } });
    if (!r || r.kind !== 'SEMI' || !r.stockProductId || (businessId && r.businessId !== businessId)) throw new BadRequestException('Üretim reçetesi bulunamadı.');
    if (r.archivedAt) throw new BadRequestException(tmsg('{ad} reçetesi arşivde.', { ad: r.name }));
    if (!r.lines.length) throw new BadRequestException(tmsg('{ad} reçetesinde malzeme yok.', { ad: r.name }));
    const product = await tx.stockProduct.findUniqueOrThrow({ where: { id: r.stockProductId }, select: { id: true, name: true, trackLots: true, archivedAt: true, unit: { select: { abbreviation: true } } } });
    if (product.archivedAt) throw new BadRequestException(tmsg('{ad} kartı arşivde; üretilemez.', { ad: product.name }));
    const current = await tx.stockRecipeVersion.findFirst({ where: { recipeId, status: 'APPROVED' }, select: { versionNo: true } });
    return { recipe: r, product, versionNo: current?.versionNo ?? null, snapshot: snapshotOf(r.yieldQuantity, r.lines, extraCostOf(r)) };
  }

  /** İş emri açar (tek uç ve plan kilidi bunu kullanır). */
  private async createIn(
    tx: Tx,
    access: Access,
    p: { recipeId: string; branch: StockBranch; sourceWarehouseId: string; outputWarehouseId: string; lineId: string | null; plannedDate: Date; quantity: Dec; lotNo?: string | null; expiryDate?: Date | null; note?: string | null; planId?: string; planItemId?: string },
    name: string,
    request?: RequestKey,
  ) {
    await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "businesses" WHERE "id" = ${p.branch.businessId}::uuid FOR UPDATE`);
    // Reçete kartlar kilitlenince okunur: emre donan miktar kartın son birimiyledir.
    const cards = await tx.stockRecipe.findUnique({ where: { id: p.recipeId }, select: { stockProductId: true, lines: { select: { productId: true } } } });
    if (cards) await lockUnits(tx, [...cards.lines.map((l) => l.productId), ...(cards.stockProductId ? [cards.stockProductId] : [])]);
    const { recipe, product, versionNo, snapshot } = await this.producible(tx, p.recipeId, p.branch.businessId);
    const last = await tx.productionWorkOrder.findFirst({ where: { businessId: p.branch.businessId }, orderBy: { no: 'desc' }, select: { no: true } });
    const wo = await tx.productionWorkOrder.create({
      data: {
        id: request?.id,
        accountId: access.accountId,
        businessId: p.branch.businessId,
        branchId: p.branch.id,
        no: (last?.no ?? 0) + 1,
        recipeId: recipe.id,
        recipeVersionNo: versionNo,
        recipeSnapshot: snapshot as unknown as Prisma.InputJsonValue,
        productId: product.id,
        lineId: p.lineId,
        planId: p.planId ?? null,
        planItemId: p.planItemId ?? null,
        sourceWarehouseId: p.sourceWarehouseId,
        outputWarehouseId: p.outputWarehouseId,
        plannedDate: p.plannedDate,
        plannedQuantity: p.quantity,
        lotNo: p.lotNo ? normalizeLotNo(p.lotNo) : null,
        expiryDate: p.expiryDate ?? null,
        note: clean(p.note),
        createdById: access.userId,
        createdByName: name,
      },
    });
    await tx.productionWorkOrderEvent.create({ data: { accountId: access.accountId, workOrderId: wo.id, type: 'CREATE', quantity: p.quantity, note: p.planId ? 'Plandan açıldı' : null, byId: access.userId, byName: name } });
    // Rota: reçetenin adımları iş emrine kopyalanır (sonradan rota değişse de iş emri aynı adımlarla ilerler).
    const steps = await tx.stockRecipeStep.findMany({ where: { recipeId: recipe.id }, orderBy: { stepNo: 'asc' } });
    if (steps.length) {
      const branchLines = new Set((await tx.productionLine.findMany({ where: { branchId: p.branch.id }, select: { id: true } })).map((l) => l.id));
      const batches = batchesFor(p.quantity, recipe.yieldQuantity);
      await tx.productionWorkOrderStep.createMany({
        data: steps.map((st) => ({
          accountId: access.accountId,
          workOrderId: wo.id,
          stepNo: st.stepNo,
          name: st.name,
          lineId: st.lineId && branchLines.has(st.lineId) ? st.lineId : p.lineId,
          plannedMinutes: stepMinutes(st, batches),
          note: st.note,
        })),
      });
    }
    await audit(tx, access, { action: 'production.order_created', entityType: 'PRODUCTION_WORK_ORDER', entityId: wo.id, meta: { no: wo.no, recipe: recipe.name, quantity: Number(p.quantity), plan: !!p.planId, steps: steps.length }, request });
    return wo;
  }

  private async lineFor(tx: Tx, lineId: string | null | undefined, branchId: string) {
    if (!lineId) return null;
    const line = await tx.productionLine.findUnique({ where: { id: lineId } });
    if (!line || line.branchId !== branchId) throw new BadRequestException('Üretim hattı bu şubede bulunamadı.');
    if (line.archivedAt) throw new BadRequestException(tmsg('{ad} hattı arşivde.', { ad: line.name }));
    return line;
  }

  // -------------------------------------------------------------------------
  // İş emri: açma, liste, ayrıntı
  // -------------------------------------------------------------------------

  create(access: Access, dto: CreateWorkOrderDto) {
    const request = requestKey(access, ['production-order'], dto);
    return refuseReused(request, this.db.run(access, async (tx) => {
      requireAny(access, ['PRODUCTION_MANAGE']);
      const { warehouse: src, branch } = await coveredWarehouse(tx, access, dto.sourceWarehouseId, ['PRODUCTION_MANAGE'], { active: true });
      let outId = src.id;
      if (dto.outputWarehouseId && dto.outputWarehouseId !== src.id) {
        // Son tur: ürün başka şubenin deposuna doğrudan girebilir (aynı işletme, o şubede de üretim yetkisi).
        const { warehouse: out, branch: outBranch } = await coveredWarehouse(tx, access, dto.outputWarehouseId, ['PRODUCTION_MANAGE'], { active: true });
        if (outBranch.businessId !== branch.businessId) throw new BadRequestException('Ürün deposu aynı işletmede olmalı.');
        outId = out.id;
      }
      if (request && (await seenRequest(tx, access, request))) {
        const old = await tx.productionWorkOrder.findUnique({ where: { id: request.id }, select: { status: true } });
        if (!old || old.status === 'CANCELLED' || old.status === 'REVERSED') requestReused();
        return { ...(await this.detailIn(tx, access, request.id)), duplicate: true };
      }
      const line = await this.lineFor(tx, dto.lineId, branch.id);
      const name = await actorName(tx, access);
      const wo = await this.createIn(
        tx,
        access,
        {
          recipeId: dto.recipeId,
          branch,
          sourceWarehouseId: src.id,
          outputWarehouseId: outId,
          lineId: line?.id ?? null,
          plannedDate: dbDay(dto.plannedDate, 'Plan tarihi'),
          quantity: dec(dto.quantity),
          lotNo: dto.lotNo,
          expiryDate: dto.expiryDate ? dbDay(dto.expiryDate, 'Son kullanma tarihi') : null,
          note: dto.note,
        },
        name,
        request,
      );
      return this.detailIn(tx, access, wo.id);
    }));
  }

  /** Bugün ne kadar üretmeli: haftanın aynı günlerindeki kullanım, stok ve açık iş emirleri. */
  suggestions(access: Access, q: SuggestionsQueryDto) {
    requireAny(access, [...PRODUCTION_READERS]);
    return this.db.run(access, async (tx) => productionSuggestions(tx, await visibleBranches(tx, access, PRODUCTION_READERS, { businessId: q.businessId, branchId: q.branchId }), q.days ?? 2));
  }

  private async listRows(tx: Tx, access: Access, q: WorkOrderQueryDto) {
    requireAny(access, [...PRODUCTION_READERS]);
    const branches = await visibleBranches(tx, access, PRODUCTION_READERS, { businessId: q.businessId, branchId: q.branchId, includeArchived: true });
    const branchOf = new Map(branches.map((b) => [b.id, b]));
    const status = q.status ?? 'ALL';
    const text = q.q?.trim();
    const where: Prisma.ProductionWorkOrderWhereInput = {
      branchId: { in: branches.map((b) => b.id) },
      ...(status === 'ALL' ? {} : status === 'OPEN' ? { status: { in: OPEN_STATUSES } } : { status }),
      ...(q.planId ? { planId: q.planId } : {}),
      ...(q.from || q.to ? { plannedDate: { ...(q.from ? { gte: dbDay(q.from) } : {}), ...(q.to ? { lte: dbDay(q.to) } : {}) } } : {}),
    };
    if (text) {
      const recipes = await tx.stockRecipe.findMany({ where: { kind: 'SEMI', ...trContains('name', text) }, select: { id: true }, take: 200 });
      const asNo = /^\d+$/.test(text.replace('#', '')) ? Number(text.replace('#', '')) : null;
      where.OR = [{ recipeId: { in: recipes.map((r) => r.id) } }, ...(asNo ? [{ no: asNo }] : []), trContains('lotNo', text)];
    }
    const [rows, counts] = await Promise.all([
      tx.productionWorkOrder.findMany({ where, orderBy: [{ plannedDate: 'desc' }, { no: 'desc' }], take: LIST_LIMIT + 1 }),
      tx.productionWorkOrder.groupBy({ by: ['status'], where: { branchId: { in: branches.map((b) => b.id) } }, _count: { _all: true } }),
    ]);
    const names = await this.names(tx, rows);
    return { rows: rows.slice(0, LIST_LIMIT), truncated: rows.length > LIST_LIMIT, branchOf, names, counts };
  }

  private async names(tx: Tx, rows: WorkOrderRow[]) {
    const recipeIds = [...new Set(rows.map((r) => r.recipeId))];
    const productIds = [...new Set(rows.map((r) => r.productId))];
    const whIds = [...new Set(rows.flatMap((r) => [r.sourceWarehouseId, r.outputWarehouseId]))];
    const lineIds = [...new Set(rows.map((r) => r.lineId).filter((x): x is string => !!x))];
    const [recipes, products, whs, lines] = await Promise.all([
      recipeIds.length ? tx.stockRecipe.findMany({ where: { id: { in: recipeIds } }, select: { id: true, name: true } }) : [],
      productIds.length ? tx.stockProduct.findMany({ where: { id: { in: productIds } }, select: { id: true, name: true, trackLots: true, unit: { select: { abbreviation: true } } } }) : [],
      whIds.length ? tx.stockWarehouse.findMany({ where: { id: { in: whIds } }, select: { id: true, name: true, branchId: true } }) : [],
      lineIds.length ? tx.productionLine.findMany({ where: { id: { in: lineIds } }, select: { id: true, name: true } }) : [],
    ]);
    const steps = rows.length
      ? await tx.productionWorkOrderStep.findMany({ where: { workOrderId: { in: rows.map((r) => r.id) } }, select: { workOrderId: true, stepNo: true, name: true, status: true, plannedMinutes: true, actualMinutes: true }, orderBy: { stepNo: 'asc' } })
      : [];
    const stepsOf = new Map<string, { total: number; closed: number; current: string | null; plannedMinutes: number; actualMinutes: number; diffMinutes: number | null }>();
    for (const st of steps) {
      const cur = stepsOf.get(st.workOrderId) ?? { total: 0, closed: 0, current: null, plannedMinutes: 0, actualMinutes: 0, diffMinutes: null };
      cur.total++;
      // Fark yalnız biten adımlardan: plan ile gerçek aynı adımlarda karşılaştırılır.
      if (st.status === 'DONE' && st.actualMinutes !== null) {
        cur.plannedMinutes += st.plannedMinutes;
        cur.actualMinutes += st.actualMinutes;
        cur.diffMinutes = cur.actualMinutes - cur.plannedMinutes;
      }
      if (st.status === 'DONE' || st.status === 'SKIPPED') cur.closed++;
      else if (!cur.current || st.status === 'IN_PROGRESS') cur.current = st.status === 'IN_PROGRESS' ? st.name : (cur.current ?? st.name);
      stepsOf.set(st.workOrderId, cur);
    }
    const otherBranchIds = [...new Set(whs.map((w) => w.branchId))];
    const branches = otherBranchIds.length ? await tx.branch.findMany({ where: { id: { in: otherBranchIds } }, select: { id: true, name: true } }) : [];
    const branchName = new Map(branches.map((b) => [b.id, b.name]));
    return {
      recipe: new Map(recipes.map((r) => [r.id, r.name])),
      product: new Map(products.map((p) => [p.id, p])),
      warehouse: new Map(whs.map((w) => [w.id, w.name])),
      warehouseBranch: new Map(whs.map((w) => [w.id, { id: w.branchId, name: branchName.get(w.branchId) ?? '' }])),
      line: new Map(lines.map((l) => [l.id, l.name])),
      steps: stepsOf,
    };
  }

  private view(wo: WorkOrderRow, access: Access, branch: StockBranch | undefined, names: Awaited<ReturnType<ProductionOrdersService['names']>>) {
    const status = wo.status as WorkOrderStatus;
    const produced = wo.producedQuantity.gt(0);
    const canRun = !!branch && access.coversBranch('PRODUCTION_MANAGE', branch);
    const outputBranch = names.warehouseBranch.get(wo.outputWarehouseId);
    const canApprove = !!branch && access.coversBranch('PRODUCTION_APPROVE', branch) && (!outputBranch || access.coversBranch('PRODUCTION_APPROVE', { id: outputBranch.id, businessId: branch.businessId }));
    const seesCost = !!branch && access.coversBranch('STOCK_VIEW', branch);
    const actions = allowedActions(status, produced).filter((a) => (a === 'reverse' ? canApprove : canRun));
    const product = names.product.get(wo.productId);
    return {
      id: wo.id,
      no: wo.no,
      status,
      statusLabel: WORK_ORDER_STATUSES[status] ?? status,
      recipe: { id: wo.recipeId, name: names.recipe.get(wo.recipeId) ?? '' },
      recipeVersionNo: wo.recipeVersionNo,
      product: { id: wo.productId, name: product?.name ?? '', unit: product?.unit.abbreviation ?? '', trackLots: !!product?.trackLots },
      branch: { id: wo.branchId, name: branch?.name ?? '' },
      line: wo.lineId ? { id: wo.lineId, name: names.line.get(wo.lineId) ?? '' } : null,
      planId: wo.planId,
      sourceWarehouse: { id: wo.sourceWarehouseId, name: names.warehouse.get(wo.sourceWarehouseId) ?? '' },
      outputWarehouse: { id: wo.outputWarehouseId, name: names.warehouse.get(wo.outputWarehouseId) ?? '' },
      /** Ürün başka şubenin deposuna giriyorsa o şube; aynı şubedeyse null. */
      outputBranch: (() => {
        const ob = names.warehouseBranch.get(wo.outputWarehouseId);
        return ob && ob.id !== wo.branchId ? ob : null;
      })(),
      /** Rota özeti: adım sayısı, biten/atlanan, şu anki adım. Adımsız iş emrinde null. */
      steps: names.steps.get(wo.id) ?? null,
      plannedDate: iso(wo.plannedDate),
      plannedQuantity: Number(wo.plannedQuantity),
      producedQuantity: Number(wo.producedQuantity),
      progress: Math.min(100, Math.round((Number(wo.producedQuantity) / Number(wo.plannedQuantity)) * 100)),
      totalCost: seesCost ? kurus(wo.totalCost) : null,
      unitCost: seesCost ? kurus(unitCostOf(wo.totalCost, wo.producedQuantity)) : null,
      costIncomplete: wo.costIncomplete,
      lotNo: wo.lotNo,
      expiryDate: wo.expiryDate ? iso(wo.expiryDate) : null,
      note: wo.note,
      startedAt: wo.startedAt?.toISOString() ?? null,
      completedAt: wo.completedAt?.toISOString() ?? null,
      closedReason: wo.closedReason,
      createdByName: wo.createdByName,
      createdAt: wo.createdAt.toISOString(),
      actions,
      canForce: !!branch && access.coversBranch('STOCK_ADJUST', branch),
    };
  }

  list(access: Access, q: WorkOrderQueryDto) {
    return this.db.run(access, async (tx) => {
      const { rows, truncated, branchOf, names, counts } = await this.listRows(tx, access, q);
      const countOf = Object.fromEntries(counts.map((c) => [c.status, c._count._all]));
      return {
        summary: { open: OPEN_STATUSES.reduce((s, k) => s + (countOf[k] ?? 0), 0), inProgress: countOf.IN_PROGRESS ?? 0, paused: countOf.PAUSED ?? 0, planned: countOf.PLANNED ?? 0, completed: countOf.COMPLETED ?? 0 },
        canCreate: [...branchOf.values()].some((b) => !b.archived && access.coversBranch('PRODUCTION_MANAGE', b)),
        truncated,
        items: rows.map((r) => this.view(r, access, branchOf.get(r.branchId), names)),
      };
    });
  }

  export(access: Access, q: WorkOrderQueryDto, lang: Lang = 'tr'): Promise<ExportFile> {
    return this.db.run(access, async (tx) => {
      const { rows, branchOf, names } = await this.listRows(tx, access, q);
      const items = rows.map((r) => this.view(r, access, branchOf.get(r.branchId), names));
      type V = (typeof items)[number];
      const tl = (k: number | null) => (k === null ? '' : k / 100);
      const columns: CsvColumn<V>[] = [
        { header: t(lang, 'İş emri no'), value: (v) => v.no },
        { header: t(lang, 'Plan tarihi'), value: (v) => v.plannedDate },
        { header: t(lang, 'Şube'), value: (v) => v.branch.name },
        { header: t(lang, 'Hat'), value: (v) => v.line?.name ?? '' },
        { header: t(lang, 'Reçete'), value: (v) => v.recipe.name },
        { header: t(lang, 'Reçete sürümü'), value: (v) => v.recipeVersionNo ?? '' },
        { header: t(lang, 'Durum'), value: (v) => t(lang, v.statusLabel) },
        { header: t(lang, 'Planlanan'), value: (v) => v.plannedQuantity },
        { header: t(lang, 'Üretilen'), value: (v) => v.producedQuantity },
        { header: t(lang, 'Birim'), value: (v) => v.product.unit },
        { header: t(lang, 'Parti'), value: (v) => v.lotNo ?? '' },
        { header: t(lang, 'Son kullanma'), value: (v) => v.expiryDate ?? '' },
        { header: t(lang, 'Malzeme deposu'), value: (v) => v.sourceWarehouse.name },
        { header: t(lang, 'Ürün deposu'), value: (v) => (v.outputBranch ? `${v.outputWarehouse.name} (${v.outputBranch.name})` : v.outputWarehouse.name) },
        { header: t(lang, 'Adım'), value: (v) => (v.steps ? `${v.steps.closed}/${v.steps.total}` : '') },
        { header: t(lang, 'Biten adım planlanan (dk)'), value: (v) => (v.steps?.diffMinutes != null ? v.steps.plannedMinutes : '') },
        { header: t(lang, 'Biten adım gerçek (dk)'), value: (v) => (v.steps?.diffMinutes != null ? v.steps.actualMinutes : '') },
        { header: t(lang, 'Süre farkı (dk)'), value: (v) => (v.steps?.diffMinutes != null ? v.steps.diffMinutes : '') },
        { header: t(lang, 'Toplam maliyet (TL)'), value: (v) => tl(v.totalCost) },
        { header: t(lang, 'Birim maliyet (TL)'), value: (v) => tl(v.unitCost) },
        { header: t(lang, 'Maliyet eksik'), value: (v) => (v.costIncomplete ? t(lang, 'Evet') : '') },
        { header: t(lang, 'Açan'), value: (v) => v.createdByName },
      ];
      return exportFile('is-emirleri', 'İş emirleri', q.format, columns, items, { status: q.status ?? 'ALL' }, lang);
    });
  }

  detail(access: Access, id: string) {
    return this.db.run(access, (tx) => this.detailIn(tx, access, id));
  }

  private async load(tx: Tx, access: Access, id: string) {
    const wo = await tx.productionWorkOrder.findUnique({ where: { id } });
    if (!wo) throw new NotFoundException('İş emri bulunamadı.');
    const branches = await visibleBranches(tx, access, PRODUCTION_READERS, { includeArchived: true });
    const branch = branches.find((b) => b.id === wo.branchId);
    if (!branch) throw new NotFoundException('İş emri bulunamadı.');
    return { wo, branch };
  }

  private async detailIn(tx: Tx, access: Access, id: string) {
    requireAny(access, [...PRODUCTION_READERS]);
    const { wo, branch } = await this.load(tx, access, id);
    const names = await this.names(tx, [wo]);
    const events = await tx.productionWorkOrderEvent.findMany({ where: { workOrderId: id }, orderBy: { at: 'asc' } });
    const movements = await tx.stockMovement.findMany({
      where: { sourceType: PRODUCTION_SOURCE, sourceId: id },
      select: { id: true, type: true, quantity: true, productId: true, warehouseId: true, businessDate: true, unitCost: true, createdAt: true, createdByName: true },
      orderBy: { createdAt: 'asc' },
    });
    const allocations = movements.length ? await tx.stockLotAllocation.findMany({ where: { movementId: { in: movements.map((m) => m.id) } }, select: { movementId: true, quantity: true, lotId: true } }) : [];
    const lots = allocations.length ? await tx.stockLot.findMany({ where: { id: { in: [...new Set(allocations.map((a) => a.lotId))] } }, select: { id: true, lotNo: true, expiryDate: true, recallId: true } }) : [];
    const lotOf = new Map(lots.map((l) => [l.id, l]));
    const prodIds = [...new Set(movements.map((m) => m.productId))];
    const products = prodIds.length ? await tx.stockProduct.findMany({ where: { id: { in: prodIds } }, select: { id: true, name: true, unit: { select: { abbreviation: true } } } }) : [];
    const prodOf = new Map(products.map((p) => [p.id, p]));
    const seesCost = access.coversBranch('STOCK_VIEW', branch);
    const snapshot = readSnapshot(wo.recipeSnapshot);
    const snapNames = await tx.stockProduct.findMany({ where: { id: { in: snapshot.lines.map((l) => l.productId) } }, select: { id: true, name: true, unit: { select: { abbreviation: true } } } });
    const snapOf = new Map(snapNames.map((p) => [p.id, p]));
    const steps = await tx.productionWorkOrderStep.findMany({ where: { workOrderId: id }, orderBy: { stepNo: 'asc' } });
    const stepLineIds = [...new Set(steps.map((st) => st.lineId).filter((x): x is string => !!x))];
    const stepLines = stepLineIds.length ? await tx.productionLine.findMany({ where: { id: { in: stepLineIds } }, select: { id: true, name: true } }) : [];
    const stepLineName = new Map(stepLines.map((l) => [l.id, l.name]));
    const canRun = access.coversBranch('PRODUCTION_MANAGE', branch);
    const view = this.view(wo, access, branch, names);
    // Tarih yazılmadan üretilen partinin günü raf ömründen hesaplanır; ekranda partinin günü görünür.
    const outputMoves = new Set(movements.filter((m) => m.type === 'PRODUCTION_OUTPUT').map((m) => m.id));
    const outputLot = lotOf.get(allocations.find((a) => outputMoves.has(a.movementId))?.lotId ?? '');
    return {
      order: { ...view, expiryDate: view.expiryDate ?? (outputLot?.expiryDate ? iso(outputLot.expiryDate) : null) },
      steps: steps.map((st) => ({
        id: st.id,
        stepNo: st.stepNo,
        name: st.name,
        line: st.lineId ? { id: st.lineId, name: stepLineName.get(st.lineId) ?? '' } : null,
        plannedMinutes: st.plannedMinutes,
        ...(() => {
          // Süren adımda çalışılan süre o ana kadar hesaplanır.
          const live = st.status === 'IN_PROGRESS' && st.startedAt ? workedMinutes(st.startedAt, new Date(), events) : null;
          const actual = live ? live.worked : st.actualMinutes;
          return {
            actualMinutes: actual,
            pausedMinutes: live ? live.paused : st.pausedMinutes,
            /** Gerçek − planlanan (dakika); artı gecikme. Atlanan ya da başlamamış adımda null. */
            diffMinutes: actual === null || st.status === 'SKIPPED' || st.status === 'PENDING' ? null : actual - st.plannedMinutes,
            live: !!live,
          };
        })(),
        status: st.status as StepStatus,
        statusLabel: STEP_STATUSES[st.status as StepStatus] ?? st.status,
        startedAt: st.startedAt?.toISOString() ?? null,
        finishedAt: st.finishedAt?.toISOString() ?? null,
        byName: st.byName,
        note: st.note,
        actions: canRun ? stepActions(steps, st.stepNo, wo.status) : [],
      })),
      recipeLines: snapshot.lines.map((l) => ({ productId: l.productId, productName: snapOf.get(l.productId)?.name ?? '—', unit: snapOf.get(l.productId)?.unit.abbreviation ?? '', perBatch: Number(l.baseQuantity) })),
      yieldQuantity: Number(snapshot.yieldQuantity),
      events: events.map((e) => ({
        id: e.id,
        type: e.type,
        quantity: num(e.quantity),
        cost: seesCost ? kurus(e.cost) : null,
        day: e.businessDate ? iso(e.businessDate) : null,
        note: e.note,
        byName: e.byName,
        at: e.at.toISOString(),
      })),
      movements: movements.map((m) => ({
        id: m.id,
        type: m.type,
        typeLabel: labelText(MOVEMENT_TYPES[m.type as MovementType]?.label) ?? m.type,
        product: { id: m.productId, name: prodOf.get(m.productId)?.name ?? '', unit: prodOf.get(m.productId)?.unit.abbreviation ?? '' },
        warehouse: names.warehouse.get(m.warehouseId) ?? '',
        quantity: Number(m.quantity),
        unitCost: seesCost ? kurus(m.unitCost) : null,
        day: iso(m.businessDate),
        byName: m.createdByName,
        lots: allocations
          .filter((a) => a.movementId === m.id)
          .map((a) => ({ lotId: a.lotId, lotNo: lotOf.get(a.lotId)?.lotNo ?? '', expiryDate: lotOf.get(a.lotId)?.expiryDate ? iso(lotOf.get(a.lotId)!.expiryDate!) : null, quantity: Number(a.quantity), recalled: !!lotOf.get(a.lotId)?.recallId })),
      })),
    };
  }

  /**
   * Malzeme ihtiyacı ve depodaki miktar. İş emrinde varsayılan miktar kalan
   * üretimdir; reçete için (iş emri açmadan önce) depo ve miktar verilir.
   */
  preview(access: Access, id: string, q: PreviewQueryDto) {
    return this.db.run(access, async (tx) => {
      requireAny(access, [...PRODUCTION_READERS]);
      const { wo, branch } = await this.load(tx, access, id);
      const remaining = wo.plannedQuantity.sub(wo.producedQuantity);
      const qty = q.quantity !== undefined ? dec(q.quantity) : remaining.gt(0) ? remaining : wo.plannedQuantity;
      return this.requirementView(tx, access, branch, readSnapshot(wo.recipeSnapshot), qty, wo.sourceWarehouseId, wo.productId);
    });
  }

  recipeRequirement(access: Access, recipeId: string, warehouseId: string, quantity: number) {
    return this.db.run(access, async (tx) => {
      requireAny(access, [...PRODUCTION_READERS]);
      const { branch } = await coveredWarehouse(tx, access, warehouseId, PRODUCTION_READERS);
      const { snapshot, product } = await this.producible(tx, recipeId, branch.businessId);
      return this.requirementView(tx, access, branch, snapshot, dec(quantity), warehouseId, product.id);
    });
  }

  private async requirementView(tx: Tx, access: Access, branch: StockBranch, snapshot: RecipeSnapshot, qty: Dec, warehouseId: string, outputId: string) {
    const req = requirementOf(snapshot, qty);
    const ids = [...req.keys()];
    const [products, levels, blocked] = await Promise.all([
      tx.stockProduct.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, lastCost: true, unit: { select: { abbreviation: true } } } }),
      tx.stockLevel.findMany({ where: { warehouseId, productId: { in: ids } }, select: { productId: true, quantity: true } }),
      blockedStock(tx, ids),
    ]);
    const pOf = new Map(products.map((p) => [p.id, p]));
    const lOf = new Map(levels.map((l) => [l.productId, l.quantity]));
    // Karantinadaki mal kayıtta reddedilir: depoda sayılmaz, ayrıca yazılır.
    const blockedOf = (pid: string) => blocked.get(`${warehouseId}|${pid}`) ?? ZERO;
    const haveOf = (pid: string) => (lOf.get(pid) ?? ZERO).sub(blockedOf(pid));
    const seesCost = access.coversBranch('STOCK_VIEW', branch);
    const extra = extraCostFor(snapshot, qty);
    const cost = costOf(req, (pid) => pOf.get(pid)?.lastCost ?? null, extra);
    const items = ids.map((pid) => {
      const need = req.get(pid)!;
      const have = haveOf(pid);
      return {
        productId: pid,
        productName: pOf.get(pid)?.name ?? '—',
        unit: pOf.get(pid)?.unit.abbreviation ?? '',
        required: Number(need),
        available: Number(have),
        /** Karantinada ya da geri çağrılmış; `available` içinde değildir. */
        blocked: Number(blockedOf(pid)),
        /** Eksikken engelli partisi var: stok düzeltme yetkisi olan da kaydedemez (`LOT_BLOCKED`). */
        lotBlocked: have.lt(need) && blocked.has(`${warehouseId}|${pid}`),
        shortage: have.gte(need) ? 0 : Number(need.sub(Prisma.Decimal.max(have, ZERO))),
      };
    });
    const short = items.some((i) => i.shortage > 0);
    const whole = short && (await tx.stockProduct.findUniqueOrThrow({ where: { id: outputId }, select: { unit: { select: { family: true } } } })).unit.family === 'PIECE';
    return {
      quantity: Number(qty),
      batches: batchesFor(qty, dec(snapshot.yieldQuantity)),
      items,
      short,
      /** Yalnız malzeme yetmeyince: eldekiyle ne kadar üretilir, eksik nereden gelir. */
      shortage: short ? await shortageOf(tx, access, branch, warehouseId, qty, whole, ids.map((productId) => ({ productId, need: req.get(productId)!, have: haveOf(productId) })), blocked, { needAt: (n) => requirementOf(snapshot, n) }) : null,
      totalCost: seesCost ? kurus(cost.total) : null,
      unitCost: seesCost ? kurus(unitCostOf(cost.total, qty)) : null,
      /** Toplamın işçilik, paketleme ve diğer kalemlerden gelen kısmı. */
      extraCost: seesCost ? kurus(extra) : null,
      costIncomplete: cost.incomplete,
    };
  }

  // -------------------------------------------------------------------------
  // İş emri: işlemler
  // -------------------------------------------------------------------------

  private async lockOrder(tx: Tx, access: Access, id: string, action: WorkOrderAction) {
    requireAny(access, action === 'reverse' ? ['PRODUCTION_APPROVE'] : ['PRODUCTION_MANAGE']);
    await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "production_work_orders" WHERE "id" = ${id}::uuid FOR UPDATE`);
    const { wo } = await this.load(tx, access, id);
    const branch = await coveredBranch(tx, access, wo.branchId, action === 'reverse' ? ['PRODUCTION_APPROVE'] : ['PRODUCTION_MANAGE']);
    if (!allowedActions(wo.status as WorkOrderStatus, wo.producedQuantity.gt(0)).includes(action)) {
      const label = WORK_ORDER_STATUSES[wo.status as WorkOrderStatus] ?? wo.status;
      const hint = action === 'cancel' && wo.producedQuantity.gt(0) ? ' Üretim kaydı olan iş emri iptal edilmez; geri alın.' : '';
      const fixed = STATE_BLOCKED[wo.status as WorkOrderStatus]?.[hint ? 1 : 0];
      throw new ConflictException({ statusCode: 409, code: 'WORK_ORDER_STATE', message: fixed ?? tmsg('İş emri "{label}" durumunda; bu işlem yapılamaz.{hint}', { label, hint }) });
    }
    const name = await actorName(tx, access);
    return { wo, branch, name };
  }

  private event(tx: Tx, access: Access, workOrderId: string, name: string, type: string, extra: { quantity?: Dec | null; cost?: Dec | null; day?: Date | null; note?: string | null } = {}) {
    return tx.productionWorkOrderEvent.create({
      data: { accountId: access.accountId, workOrderId, type, quantity: extra.quantity ?? null, cost: extra.cost ?? null, businessDate: extra.day ?? null, note: clean(extra.note), byId: access.userId, byName: name },
    });
  }

  start(access: Access, id: string, dto: WorkOrderNoteDto) {
    return this.db.run(access, async (tx) => {
      const { wo, branch, name } = await this.lockOrder(tx, access, id, 'start');
      if (branch.archived) throw new BadRequestException('Arşivlenmiş şubede üretim başlatılamaz.');
      await tx.productionWorkOrder.update({ where: { id }, data: { status: 'IN_PROGRESS', startedAt: wo.startedAt ?? new Date() } });
      await this.event(tx, access, id, name, 'START', { note: dto.note ?? (wo.status === 'PAUSED' ? 'Devam edildi' : null) });
      await audit(tx, access, { action: 'production.order_started', entityType: 'PRODUCTION_WORK_ORDER', entityId: id, meta: { no: wo.no, resumed: wo.status === 'PAUSED' } });
      return this.detailIn(tx, access, id);
    });
  }

  stop(access: Access, id: string, dto: WorkOrderNoteDto) {
    return this.db.run(access, async (tx) => {
      const { wo, name } = await this.lockOrder(tx, access, id, 'stop');
      await tx.productionWorkOrder.update({ where: { id }, data: { status: 'PAUSED' } });
      await this.event(tx, access, id, name, 'STOP', { note: dto.note });
      await audit(tx, access, { action: 'production.order_stopped', entityType: 'PRODUCTION_WORK_ORDER', entityId: id, meta: { no: wo.no } });
      return this.detailIn(tx, access, id);
    });
  }

  /**
   * Üretim kaydı: malzeme düşer, ürün girer. Malzeme yetmezse 409
   * (INSUFFICIENT_STOCK); stok düzeltme izni olan "yine de kaydet" diyebilir.
   */
  private async post(tx: Tx, access: Access, wo: WorkOrderRow, branch: StockBranch, name: string, qty: Dec, dayRaw: string | undefined, force: boolean | undefined, note: string | null | undefined) {
    if (force && !access.coversBranch('STOCK_ADJUST', branch)) throw new ForbiddenException('Malzeme yetmeden kaydetmek için stok düzeltme yetkisi gerekir.');
    if (branch.archived) throw new BadRequestException('Arşivlenmiş şubeye üretim kaydedilemez.');
    const day = documentDay(dayRaw, branch);
    const snapshot = readSnapshot(wo.recipeSnapshot);
    const req = requirementOf(snapshot, qty);
    // Kartlar kilitliyken okunur: maliyet ve partiler kayıt bitene kadar değişmez.
    await lockProducts(tx, new Set([...req.keys(), wo.productId]));
    const products = await tx.stockProduct.findMany({ where: { id: { in: [...req.keys(), wo.productId] } }, select: { id: true, lastCost: true, trackLots: true, archivedAt: true, name: true, shelfLifeDays: true } });
    const pOf = new Map(products.map((p) => [p.id, p]));
    const out = pOf.get(wo.productId);
    if (!out || out.archivedAt) throw new BadRequestException('Üretilen ürünün kartı arşivde.');
    await refuseBlockedLots(tx, wo.sourceWarehouseId, [...req].flatMap(([id, quantity]) => (pOf.has(id) && quantity.gt(0) ? [{ product: pOf.get(id)!, quantity }] : [])));
    const cost = costOf(req, (pid) => pOf.get(pid)?.lastCost ?? null, extraCostFor(snapshot, qty));
    const unitCost = cost.incomplete ? null : unitCostOf(cost.total, qty);
    const label = `İş emri #${wo.no}${note ? `: ${note.trim()}` : ''}`.slice(0, 300);
    const inputs: MovementInput[] = [...req.entries()]
      .filter(([, q]) => q.gt(0))
      .map(([productId, q]) => ({ warehouseId: wo.sourceWarehouseId, productId, type: 'PRODUCTION_CONSUME', quantity: q.neg(), businessDate: day, sourceType: PRODUCTION_SOURCE, sourceId: wo.id, note: label }));
    const lotNo = wo.lotNo ?? productionLotNo(day, wo.no);
    inputs.push({
      warehouseId: wo.outputWarehouseId,
      productId: wo.productId,
      type: 'PRODUCTION_OUTPUT',
      quantity: qty,
      ...(unitCost ? { unitCost } : {}),
      businessDate: day,
      sourceType: PRODUCTION_SOURCE,
      sourceId: wo.id,
      note: label,
      lot: out.trackLots ? { lotNo, expiryDate: wo.expiryDate ?? shelfLifeExpiry(day, out.shelfLifeDays), expiryComputed: !wo.expiryDate } : null,
    });
    await this.ledger.post(tx, { accountId: access.accountId, userId: access.userId, name }, inputs, { allowNegative: !!force });
    if (unitCost) {
      await tx.stockProduct.update({ where: { id: wo.productId }, data: { lastCost: unitCost, lastCostAt: day } });
      await this.costs.afterCostChange(tx, access.accountId, wo.businessId, [{ productId: wo.productId, before: out.lastCost, after: unitCost }]);
    }
    await tx.productionWorkOrder.update({
      where: { id: wo.id },
      data: {
        producedQuantity: { increment: qty },
        totalCost: { increment: cost.total },
        ...(cost.incomplete ? { costIncomplete: true } : {}),
        ...(out.trackLots && !wo.lotNo ? { lotNo } : {}),
      },
    });
    await this.event(tx, access, wo.id, name, 'RECORD', { quantity: qty, cost: cost.total, day, note: force ? `${note?.trim() ? `${note.trim()} · ` : ''}Malzeme yetmeden kaydedildi` : note });
    await audit(tx, access, { action: 'production.order_recorded', entityType: 'PRODUCTION_WORK_ORDER', entityId: wo.id, meta: { no: wo.no, quantity: Number(qty), cost: Number(roundCost(cost.total)), costIncomplete: cost.incomplete, forced: !!force } });
  }

  record(access: Access, id: string, dto: RecordDto) {
    return this.db.run(access, async (tx) => {
      const { wo, branch, name } = await this.lockOrder(tx, access, id, 'record');
      await this.post(tx, access, wo, branch, name, dec(dto.quantity), dto.day, dto.force, dto.note);
      return this.detailIn(tx, access, id);
    });
  }

  /**
   * Adım ilerletme (son tur): başlat → bitir, ya da gerekçeyle atla. Adımlar
   * sırayla ilerler, aynı anda tek adım yapılır; iş emri "Üretimde" olmalı.
   * Gerçek süre başlangıçtan bitişe duvar saatidir (iş emri durdurulsa da sayar).
   */
  step(access: Access, id: string, stepNo: number, action: StepAction, dto: StepActionDto) {
    return this.db.run(access, async (tx) => {
      requireAny(access, ['PRODUCTION_MANAGE']);
      await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "production_work_orders" WHERE "id" = ${id}::uuid FOR UPDATE`);
      const { wo } = await this.load(tx, access, id);
      await coveredBranch(tx, access, wo.branchId, ['PRODUCTION_MANAGE']);
      const steps = await tx.productionWorkOrderStep.findMany({ where: { workOrderId: id }, orderBy: { stepNo: 'asc' } });
      const st = steps.find((x) => x.stepNo === stepNo);
      if (!st) throw new NotFoundException('Adım bulunamadı.');
      const note = clean(dto.note);
      if (action === 'skip' && (!note || note.length < 3)) throw new BadRequestException('Adımı atlama gerekçesini yazın (en az 3 karakter).');
      if (!stepActions(steps, stepNo, wo.status).includes(action)) {
        const why =
          wo.status !== 'IN_PROGRESS'
            ? (STEP_NOT_RUNNING[wo.status as WorkOrderStatus] ?? tmsg('İş emri "{durum}" durumunda; adım işlemi için üretimde olmalı.', { durum: wo.status }))
            : st.status === 'DONE' || st.status === 'SKIPPED'
              ? tmsg('Bu adım kapanmış.')
              : tmsg('Adımlar sırayla ilerler: önceki adımlar bitmeli ve aynı anda tek adım yapılır.');
        throw new ConflictException({ statusCode: 409, code: 'STEP_STATE', message: why });
      }
      const name = await actorName(tx, access);
      const now = new Date();
      // Gerçek süre: adım sürerken iş emrinin durduğu aralıklar (STOP → START) düşülür.
      const timing = st.startedAt ? workedMinutes(st.startedAt, now, await tx.productionWorkOrderEvent.findMany({ where: { workOrderId: id, type: { in: ['STOP', 'START'] }, at: { gte: st.startedAt } }, select: { type: true, at: true } })) : null;
      const data: Prisma.ProductionWorkOrderStepUpdateInput =
        action === 'start'
          ? { status: 'IN_PROGRESS', startedAt: now, byName: name, ...(note ? { note } : {}) }
          : {
              status: action === 'done' ? 'DONE' : 'SKIPPED',
              finishedAt: now,
              actualMinutes: timing ? timing.worked : action === 'done' ? 0 : null,
              pausedMinutes: timing ? timing.paused : null,
              byName: name,
              ...(note ? { note } : {}),
            };
      await tx.productionWorkOrderStep.update({ where: { id: st.id }, data });
      const type = action === 'start' ? 'STEP_START' : action === 'done' ? 'STEP_DONE' : 'STEP_SKIP';
      await this.event(tx, access, id, name, type, { note: `${st.stepNo}. adım (${st.name})${note ? `: ${note}` : ''}`.slice(0, 500) });
      await audit(tx, access, { action: 'production.step_progressed', entityType: 'PRODUCTION_WORK_ORDER', entityId: id, meta: { no: wo.no, stepNo: st.stepNo, step: st.name, action, note } });
      return this.detailIn(tx, access, id);
    });
  }

  complete(access: Access, id: string, dto: CompleteDto) {
    return this.db.run(access, async (tx) => {
      const { wo, branch, name } = await this.lockOrder(tx, access, id, 'complete');
      const stepRows = await tx.productionWorkOrderStep.findMany({ where: { workOrderId: id }, select: { status: true } });
      const open = openSteps(stepRows);
      if (open) throw new ConflictException({ statusCode: 409, code: 'STEPS_OPEN', message: tmsg('İş emrinin {open} adımı bitmedi; adımları bitirin ya da gerekçeyle atlayın.', { open }) });
      if (dto.quantity) {
        if (wo.status !== 'IN_PROGRESS') throw new ConflictException('Üretim kaydetmek için iş emrini devam ettirin.');
        await this.post(tx, access, wo, branch, name, dec(dto.quantity), dto.day, dto.force, dto.note);
      }
      const fresh = await tx.productionWorkOrder.findUniqueOrThrow({ where: { id } });
      if (fresh.producedQuantity.lte(0)) throw new BadRequestException('Üretim kaydı yok; tamamlamak için üretilen miktarı girin ya da iş emrini iptal edin.');
      await tx.productionWorkOrder.update({ where: { id }, data: { status: 'COMPLETED', completedAt: new Date() } });
      await this.event(tx, access, id, name, 'COMPLETE', { quantity: fresh.producedQuantity, note: dto.quantity ? null : dto.note });
      await audit(tx, access, {
        action: 'production.order_completed',
        entityType: 'PRODUCTION_WORK_ORDER',
        entityId: id,
        meta: { no: wo.no, planned: Number(wo.plannedQuantity), produced: Number(fresh.producedQuantity) },
      });
      return this.detailIn(tx, access, id);
    });
  }

  cancel(access: Access, id: string, dto: ReasonDto) {
    return this.db.run(access, async (tx) => {
      const { wo, name } = await this.lockOrder(tx, access, id, 'cancel');
      await tx.productionWorkOrder.update({ where: { id }, data: { status: 'CANCELLED', closedReason: dto.reason.trim() } });
      await this.event(tx, access, id, name, 'CANCEL', { note: dto.reason });
      await audit(tx, access, { action: 'production.order_cancelled', entityType: 'PRODUCTION_WORK_ORDER', entityId: id, meta: { no: wo.no, reason: dto.reason.trim() } });
      return this.detailIn(tx, access, id);
    });
  }

  /**
   * Geri alma: iş emrinin bütün stok hareketleri ters çevrilir (ürün çıkar,
   * malzeme aynı partilere geri girer). Üretilen ürün kullanılmışsa
   * 409 döner. Ürün başka şubeye girdiyse o şubede de yetki aranır.
   */
  reverse(access: Access, id: string, dto: ReasonDto) {
    return this.db.run(access, async (tx) => {
      const { wo, branch, name } = await this.lockOrder(tx, access, id, 'reverse');
      const { warehouse: source } = await coveredWarehouse(tx, access, wo.sourceWarehouseId, ['PRODUCTION_APPROVE']);
      const { warehouse: output } = await coveredWarehouse(tx, access, wo.outputWarehouseId, ['PRODUCTION_APPROVE']);
      refuseArchivedWarehouse([source, output]);
      const day = documentDay(undefined, branch);
      const sums = await tx.stockMovement.groupBy({ by: ['warehouseId', 'productId'], where: { sourceType: PRODUCTION_SOURCE, sourceId: id }, _sum: { quantity: true } });
      await lockProducts(tx, new Set(sums.map((s) => s.productId)));
      await refuseUsedLots(tx, id, [wo.productId]);
      const inputs: MovementInput[] = sums
        .map((s) => ({ ...s, net: s._sum.quantity ?? ZERO }))
        .filter((s) => !s.net.isZero())
        // Önce ürün çıkışı: ürün kullanılmışsa malzeme iadesi yazılmadan hata verir.
        .sort((a, b) => (a.productId === wo.productId ? -1 : b.productId === wo.productId ? 1 : 0))
        .map((s) => ({ warehouseId: s.warehouseId, productId: s.productId, type: 'PRODUCTION_REVERSAL' as const, quantity: s.net.neg(), businessDate: day, sourceType: PRODUCTION_SOURCE, sourceId: id, note: `İş emri #${wo.no} geri alındı: ${dto.reason.trim()}`.slice(0, 300) }));
      await this.ledger.post(tx, { accountId: access.accountId, userId: access.userId, name }, inputs);
      await tx.productionWorkOrder.update({ where: { id }, data: { status: 'REVERSED', closedReason: dto.reason.trim() } });
      await this.event(tx, access, id, name, 'REVERSE', { quantity: wo.producedQuantity.neg(), cost: wo.totalCost.neg(), day, note: dto.reason });
      await audit(tx, access, { action: 'production.order_reversed', entityType: 'PRODUCTION_WORK_ORDER', entityId: id, meta: { no: wo.no, produced: Number(wo.producedQuantity), reason: dto.reason.trim(), movements: inputs.length } });
      return this.detailIn(tx, access, id);
    });
  }

  // -------------------------------------------------------------------------
  // Üretim planı
  // -------------------------------------------------------------------------

  plans(access: Access, q: PlanQueryDto) {
    return this.db.run(access, async (tx) => {
      requireAny(access, [...PRODUCTION_READERS]);
      const branches = await visibleBranches(tx, access, PRODUCTION_READERS, { businessId: q.businessId, branchId: q.branchId, includeArchived: true });
      const branchOf = new Map(branches.map((b) => [b.id, b]));
      const rows = await tx.productionPlan.findMany({ where: { branchId: { in: branches.map((b) => b.id) } }, include: { _count: { select: { items: true } } }, orderBy: [{ startDate: 'desc' }, { createdAt: 'desc' }], take: 200 });
      return {
        canCreate: branches.some((b) => !b.archived && access.coversBranch('PRODUCTION_MANAGE', b)),
        items: rows.map((p) => ({
          id: p.id,
          name: p.name,
          branch: { id: p.branchId, name: branchOf.get(p.branchId)?.name ?? '' },
          startDate: iso(p.startDate),
          endDate: iso(p.endDate),
          status: p.status,
          itemCount: p._count.items,
          lockedByName: p.lockedByName,
          lockedAt: p.lockedAt?.toISOString() ?? null,
          createdByName: p.createdByName,
        })),
      };
    });
  }

  private planDates(dto: PlanDto) {
    const start = dbDay(dto.startDate, 'Başlangıç');
    const end = dbDay(dto.endDate, 'Bitiş');
    if (end < start) throw new BadRequestException('Bitiş tarihi başlangıçtan önce olamaz.');
    if ((end.getTime() - start.getTime()) / 86_400_000 > MAX_PLAN_DAYS) throw new BadRequestException(tmsg('Plan en çok {sayi} gün kapsayabilir.', { sayi: MAX_PLAN_DAYS + 1 }));
    return { start, end };
  }

  createPlan(access: Access, dto: PlanDto) {
    return this.db.run(access, async (tx) => {
      requireAny(access, ['PRODUCTION_MANAGE']);
      const { warehouse, branch } = await coveredWarehouse(tx, access, dto.warehouseId, ['PRODUCTION_MANAGE'], { active: true });
      const { start, end } = this.planDates(dto);
      const name = await actorName(tx, access);
      const plan = await tx.productionPlan.create({
        data: { accountId: access.accountId, businessId: branch.businessId, branchId: branch.id, warehouseId: warehouse.id, name: clean(dto.name)!, startDate: start, endDate: end, note: clean(dto.note), createdById: access.userId, createdByName: name },
      });
      await audit(tx, access, { action: 'production.plan_saved', entityType: 'PRODUCTION_PLAN', entityId: plan.id, meta: { name: plan.name, created: true } });
      return this.planIn(tx, access, plan.id);
    });
  }

  private async editablePlan(tx: Tx, access: Access, id: string) {
    requireAny(access, ['PRODUCTION_MANAGE']);
    await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "production_plans" WHERE "id" = ${id}::uuid FOR UPDATE`);
    const plan = await tx.productionPlan.findUnique({ where: { id } });
    if (!plan) throw new NotFoundException('Plan bulunamadı.');
    const branch = await coveredBranch(tx, access, plan.branchId, ['PRODUCTION_MANAGE']);
    if (plan.status !== 'DRAFT') throw new ConflictException({ statusCode: 409, code: 'PLAN_LOCKED', message: 'Plan kilitli; değiştirmek için önce kilidini açın.' });
    return { plan, branch };
  }

  updatePlan(access: Access, id: string, dto: PlanDto) {
    return this.db.run(access, async (tx) => {
      const { plan, branch } = await this.editablePlan(tx, access, id);
      const { warehouse } = await coveredWarehouse(tx, access, dto.warehouseId, ['PRODUCTION_MANAGE'], { active: true });
      if (warehouse.branchId !== branch.id) throw new BadRequestException('Planın deposu planın şubesinde olmalı.');
      const { start, end } = this.planDates(dto);
      const outside = await tx.productionPlanItem.count({ where: { planId: id, OR: [{ plannedDate: { lt: start } }, { plannedDate: { gt: end } }] } });
      if (outside) throw new BadRequestException(tmsg('{outside} kalem yeni tarih aralığının dışında kalıyor; önce kalemleri düzeltin.', { outside }));
      await tx.productionPlan.update({ where: { id }, data: { warehouseId: warehouse.id, name: clean(dto.name)!, startDate: start, endDate: end, note: clean(dto.note) } });
      await audit(tx, access, { action: 'production.plan_saved', entityType: 'PRODUCTION_PLAN', entityId: id, meta: { name: dto.name, before: plan.name } });
      return this.planIn(tx, access, id);
    });
  }

  setItems(access: Access, id: string, dto: PlanItemsDto) {
    return this.db.run(access, async (tx) => {
      const { plan } = await this.editablePlan(tx, access, id);
      const recipeIds = [...new Set(dto.items.map((i) => i.recipeId))];
      const recipes = recipeIds.length ? await tx.stockRecipe.findMany({ where: { id: { in: recipeIds } }, select: { id: true, name: true, kind: true, businessId: true, archivedAt: true, stockProductId: true } }) : [];
      const rOf = new Map(recipes.map((r) => [r.id, r]));
      const lineIds = [...new Set(dto.items.map((i) => i.lineId).filter((x): x is string => !!x))];
      const lines = lineIds.length ? await tx.productionLine.findMany({ where: { id: { in: lineIds } }, select: { id: true, name: true, branchId: true, archivedAt: true } }) : [];
      const lOf = new Map(lines.map((l) => [l.id, l]));
      const start = iso(plan.startDate);
      const end = iso(plan.endDate);
      const data = dto.items.map((it, i) => {
        const r = rOf.get(it.recipeId);
        if (!r || r.kind !== 'SEMI' || r.businessId !== plan.businessId || !r.stockProductId) throw new BadRequestException(tmsg('{sira}. kalem: üretim reçetesi bulunamadı.', { sira: i + 1 }));
        if (r.archivedAt) throw new BadRequestException(tmsg('{sira}. kalem: {ad} reçetesi arşivde.', { sira: i + 1, ad: r.name }));
        if (it.lineId) {
          const l = lOf.get(it.lineId);
          if (!l || l.branchId !== plan.branchId) throw new BadRequestException(tmsg('{sira}. kalem: hat bu şubede bulunamadı.', { sira: i + 1 }));
          if (l.archivedAt) throw new BadRequestException(tmsg('{sira}. kalem: {ad} hattı arşivde.', { sira: i + 1, ad: l.name }));
        }
        if (it.plannedDate < start || it.plannedDate > end) throw new BadRequestException(tmsg('{sira}. kalem: tarih plan aralığında ({start} – {end}) olmalı.', { sira: i + 1, start, end }));
        return { accountId: access.accountId, planId: id, recipeId: it.recipeId, lineId: it.lineId ?? null, plannedDate: dbDay(it.plannedDate), quantity: dec(it.quantity), sortOrder: i };
      });
      await tx.productionPlanItem.deleteMany({ where: { planId: id } });
      if (data.length) await tx.productionPlanItem.createMany({ data });
      await tx.productionPlan.update({ where: { id }, data: { updatedAt: new Date() } });
      await audit(tx, access, { action: 'production.plan_saved', entityType: 'PRODUCTION_PLAN', entityId: id, meta: { name: plan.name, items: data.length } });
      return this.planIn(tx, access, id);
    });
  }

  plan(access: Access, id: string) {
    return this.db.run(access, (tx) => this.planIn(tx, access, id));
  }

  /**
   * Kalemi başka hatta al (taslak planda). Kalemin kendi hattına yazılan
   * yükü hedef hatta o gün sığmıyorsa reddedilir (409 `LINE_FULL`): kaydırma
   * aşımı başka hatta taşımamalı.
   */
  moveItem(access: Access, id: string, itemId: string, dto: MovePlanItemDto) {
    return this.db.run(access, async (tx) => {
      const { plan } = await this.editablePlan(tx, access, id);
      const item = await tx.productionPlanItem.findFirst({ where: { id: itemId, planId: id } });
      if (!item) throw new NotFoundException('Plan kalemi bulunamadı.');
      if (item.lineId === dto.lineId) throw new BadRequestException('Kalem zaten bu hatta.');
      const line = await tx.productionLine.findUnique({ where: { id: dto.lineId }, select: { id: true, name: true, branchId: true, archivedAt: true, dailyMinutes: true } });
      if (!line || line.branchId !== plan.branchId) throw new BadRequestException('Hat bu şubede bulunamadı.');
      if (line.archivedAt) throw new BadRequestException(tmsg('{ad} hattı arşivde.', { ad: line.name }));
      const view = await this.planIn(tx, access, id);
      const it = view.items.find((x) => x.id === itemId)!;
      const day = it.plannedDate;
      const moving = it.lineMinutes ?? it.minutes ?? 0;
      const used = view.capacity.find((c) => c.lineId === line.id && c.day === day)?.required ?? 0;
      if (used + moving > line.dailyMinutes) {
        throw new ConflictException({ statusCode: 409, code: 'LINE_FULL', message: tmsg('{ad} hattında {day} günü {deger} dk boş; bu kalem {moving} dk istiyor.', { ad: line.name, day, deger: Math.max(0, line.dailyMinutes - used), moving }) });
      }
      await tx.productionPlanItem.update({ where: { id: itemId }, data: { lineId: line.id } });
      await tx.productionPlan.update({ where: { id }, data: { updatedAt: new Date() } });
      await audit(tx, access, { action: 'production.plan_item_moved', entityType: 'PRODUCTION_PLAN', entityId: id, meta: { name: plan.name, item: it.recipeName, day, from: it.lineName, to: line.name, minutes: moving } });
      return this.planIn(tx, access, id);
    });
  }

  private async planIn(tx: Tx, access: Access, id: string) {
    requireAny(access, [...PRODUCTION_READERS]);
    const plan = await tx.productionPlan.findUnique({ where: { id }, include: { items: { orderBy: [{ plannedDate: 'asc' }, { sortOrder: 'asc' }] } } });
    if (!plan) throw new NotFoundException('Plan bulunamadı.');
    const branches = await visibleBranches(tx, access, PRODUCTION_READERS, { includeArchived: true });
    const branch = branches.find((b) => b.id === plan.branchId);
    if (!branch) throw new NotFoundException('Plan bulunamadı.');
    const recipeIds = [...new Set(plan.items.map((i) => i.recipeId))];
    const recipes = recipeIds.length ? await tx.stockRecipe.findMany({ where: { id: { in: recipeIds } }, include: { lines: { where: { optionId: null } } } }) : [];
    const rOf = new Map(recipes.map((r) => [r.id, r]));
    const lines = await tx.productionLine.findMany({ where: { branchId: plan.branchId } });
    const lineOf = new Map(lines.map((l) => [l.id, l]));
    const branchLines = new Set(lines.map((l) => l.id));
    const stepRows = recipeIds.length ? await tx.stockRecipeStep.findMany({ where: { recipeId: { in: recipeIds } }, orderBy: { stepNo: 'asc' } }) : [];
    const stepsOf = new Map<string, RouteStep[]>();
    for (const st of stepRows) stepsOf.set(st.recipeId, [...(stepsOf.get(st.recipeId) ?? []), { stepNo: st.stepNo, name: st.name, lineId: st.lineId, minutes: st.minutes, setupMinutes: st.setupMinutes }]);
    const loads: { lineId: string | null; day: string; minutes: number | null }[] = [];
    const warehouses = await warehousesOf(tx, [branch], { includeArchived: true });
    const whName = new Map(warehouses.map((w) => [w.id, w.name]));
    // Kilit açılıp yeniden kilitlenince aynı kaleme birden çok iş emri düşer; en yenisi gösterilir.
    const orders = await tx.productionWorkOrder.findMany({ where: { planId: id }, select: { id: true, no: true, status: true, planItemId: true, producedQuantity: true }, orderBy: { no: 'asc' } });
    const orderOf = new Map(orders.filter((o) => o.planItemId).map((o) => [o.planItemId!, o]));
    const outIds = [...new Set(recipes.map((r) => r.stockProductId!).filter(Boolean))];

    // Malzeme: kalemin hattının deposu (yoksa planın deposu) başına.
    const needByWh = new Map<string, Map<string, Dec>>();
    const items = plan.items.map((it) => {
      const r = rOf.get(it.recipeId);
      const yieldQ = r?.yieldQuantity ?? dec(1);
      const wh = (it.lineId ? lineOf.get(it.lineId)?.warehouseId : null) ?? plan.warehouseId;
      if (r) {
        const m = needByWh.get(wh) ?? new Map<string, Dec>();
        addRequirement(m, requirementOf(snapshotOf(yieldQ, r.lines), it.quantity));
        needByWh.set(wh, m);
      }
      const o = orderOf.get(it.id);
      const steps = stepsOf.get(it.recipeId) ?? [];
      const pieces = r ? loadOf({ lineId: it.lineId, quantity: it.quantity }, { yieldQuantity: yieldQ, batchMinutes: r.batchMinutes, steps }, branchLines) : [];
      for (const l of pieces) loads.push({ ...l, day: iso(it.plannedDate) });
      const own = it.lineId ? pieces.find((x) => x.lineId === it.lineId) : undefined;
      return {
        id: it.id,
        recipeId: it.recipeId,
        recipeName: r?.name ?? '—',
        productId: r?.stockProductId ?? null,
        lineId: it.lineId,
        lineName: it.lineId ? (lineOf.get(it.lineId)?.name ?? '') : null,
        plannedDate: iso(it.plannedDate),
        quantity: Number(it.quantity),
        batches: batchesFor(it.quantity, yieldQ),
        minutes: r ? routeMinutes(it.quantity, yieldQ, steps, r.batchMinutes) : null,
        stepCount: steps.length,
        /** Kalemin kendi hattına yazılan dakika (başka hatta alınınca taşınan yük; adımın kendi hattı olanlar kalır). */
        lineMinutes: own ? own.minutes : null,
        warehouseId: wh,
        workOrder: o ? { id: o.id, no: o.no, status: o.status, statusLabel: WORK_ORDER_STATUSES[o.status as WorkOrderStatus] ?? o.status, produced: Number(o.producedQuantity) } : null,
      };
    });
    const allIds = [...new Set([...[...needByWh.values()].flatMap((m) => [...m.keys()]), ...outIds])];
    const [products, levels] = await Promise.all([
      allIds.length ? tx.stockProduct.findMany({ where: { id: { in: allIds } }, select: { id: true, name: true, unit: { select: { abbreviation: true } } } }) : [],
      allIds.length ? tx.stockLevel.findMany({ where: { warehouseId: { in: [...needByWh.keys()] }, productId: { in: allIds } }, select: { warehouseId: true, productId: true, quantity: true } }) : [],
    ]);
    const pOf = new Map(products.map((p) => [p.id, p]));
    const levelOf = new Map(levels.map((l) => [`${l.warehouseId}|${l.productId}`, l.quantity]));
    const materials = [...needByWh.entries()].flatMap(([wh, m]) =>
      [...m.entries()].map(([pid, need]) => {
        const have = levelOf.get(`${wh}|${pid}`) ?? ZERO;
        const shortage = have.gte(need) ? ZERO : need.sub(Prisma.Decimal.max(have, ZERO));
        return { warehouseId: wh, warehouseName: whName.get(wh) ?? '', productId: pid, productName: pOf.get(pid)?.name ?? '—', unit: pOf.get(pid)?.unit.abbreviation ?? '', required: Number(need), available: Number(have), shortage: Number(shortage) };
      }),
    );
    materials.sort((a, b) => b.shortage - a.shortage || a.productName.localeCompare(b.productName, 'tr'));
    // Adımlı reçetede her adım kendi hattının kapasitesinden düşer (bkz. loadOf).
    const capacity = capacityOf(
      loads,
      lines.map((l) => ({ id: l.id, dailyMinutes: l.dailyMinutes })),
    ).map((c) => ({ ...c, lineName: lineOf.get(c.lineId)?.name ?? '' }));
    const canEdit = plan.status === 'DRAFT' && access.coversBranch('PRODUCTION_MANAGE', branch);
    const canLock = access.coversBranch('PRODUCTION_APPROVE', branch);
    // Kapasite aşımında kalemi başka hatta alma önerisi (yalnız arşivlenmemiş hatlar).
    const activeLines = lines.filter((l) => !l.archivedAt);
    const rebalance = rebalanceSuggestions(
      items.map((i) => ({ id: i.id, name: i.recipeName, day: i.plannedDate, lineId: i.lineId, movableMinutes: i.lineMinutes })),
      capacity,
      activeLines.map((l) => ({ id: l.id, dailyMinutes: l.dailyMinutes })),
    ).map((x) => ({ ...x, fromLineName: lineOf.get(x.fromLineId)?.name ?? '', toLineName: lineOf.get(x.toLineId)?.name ?? '' }));
    return {
      plan: {
        id: plan.id,
        name: plan.name,
        businessId: plan.businessId,
        branch: { id: branch.id, name: branch.name },
        warehouse: { id: plan.warehouseId, name: whName.get(plan.warehouseId) ?? '' },
        startDate: iso(plan.startDate),
        endDate: iso(plan.endDate),
        status: plan.status,
        note: plan.note,
        lockedByName: plan.lockedByName,
        lockedAt: plan.lockedAt?.toISOString() ?? null,
        createdByName: plan.createdByName,
      },
      days: daysBetween(iso(plan.startDate), iso(plan.endDate)),
      items,
      materials,
      shortageCount: materials.filter((m) => m.shortage > 0).length,
      capacity,
      overloaded: capacity.filter((c) => c.over).length,
      rebalance,
      noLine: items.filter((i) => !i.lineId).length,
      canEdit,
      canLock: plan.status === 'DRAFT' && canLock && items.length > 0,
      canUnlock: plan.status === 'LOCKED' && canLock,
    };
  }

  /** Kilitle: her kalem için iş emri açılır (üretim onay izni). */
  lockPlan(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      requireAny(access, ['PRODUCTION_APPROVE']);
      await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "production_plans" WHERE "id" = ${id}::uuid FOR UPDATE`);
      const plan = await tx.productionPlan.findUnique({ where: { id }, include: { items: { orderBy: [{ plannedDate: 'asc' }, { sortOrder: 'asc' }] } } });
      if (!plan) throw new NotFoundException('Plan bulunamadı.');
      const branch = await coveredBranch(tx, access, plan.branchId, ['PRODUCTION_APPROVE'], { active: true });
      if (plan.status !== 'DRAFT') throw new ConflictException('Plan zaten kilitli.');
      if (!plan.items.length) throw new BadRequestException('Plana en az bir kalem ekleyin.');
      const lines = await tx.productionLine.findMany({ where: { branchId: plan.branchId } });
      const lineOf = new Map(lines.map((l) => [l.id, l]));
      const name = await actorName(tx, access);
      for (const it of plan.items) {
        const line = it.lineId ? lineOf.get(it.lineId) : null;
        if (it.lineId && (!line || line.archivedAt)) throw new BadRequestException('Plandaki bir hat arşivlenmiş; kalemi düzeltin.');
        const wh = line?.warehouseId ?? plan.warehouseId;
        await this.createIn(tx, access, { recipeId: it.recipeId, branch, sourceWarehouseId: wh, outputWarehouseId: wh, lineId: it.lineId, plannedDate: it.plannedDate, quantity: it.quantity, planId: id, planItemId: it.id }, name);
      }
      await tx.productionPlan.update({ where: { id }, data: { status: 'LOCKED', lockedById: access.userId, lockedByName: name, lockedAt: new Date() } });
      await audit(tx, access, { action: 'production.plan_locked', entityType: 'PRODUCTION_PLAN', entityId: id, meta: { name: plan.name, orders: plan.items.length } });
      return this.planIn(tx, access, id);
    });
  }

  /** Kilidi aç: başlamış iş emri yoksa plandan açılan iş emirleri iptal edilir. */
  unlockPlan(access: Access, id: string, dto: ReasonDto) {
    return this.db.run(access, async (tx) => {
      requireAny(access, ['PRODUCTION_APPROVE']);
      await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "production_plans" WHERE "id" = ${id}::uuid FOR UPDATE`);
      const plan = await tx.productionPlan.findUnique({ where: { id } });
      if (!plan) throw new NotFoundException('Plan bulunamadı.');
      await coveredBranch(tx, access, plan.branchId, ['PRODUCTION_APPROVE']);
      if (plan.status !== 'LOCKED') throw new ConflictException('Plan kilitli değil.');
      const orders = await tx.productionWorkOrder.findMany({ where: { planId: id, status: { not: 'CANCELLED' } }, select: { id: true, no: true, status: true } });
      const started = orders.filter((o) => o.status !== 'PLANNED');
      if (started.length) throw new ConflictException({ statusCode: 409, code: 'PLAN_STARTED', message: tmsg('Plandan açılan {sayi} iş emri başlamış ({liste}); kilit açılamaz.', { sayi: started.length, liste: started.map((o) => `#${o.no}`).join(', ') }) });
      const name = await actorName(tx, access);
      for (const o of orders) {
        await tx.productionWorkOrder.update({ where: { id: o.id }, data: { status: 'CANCELLED', closedReason: `Plan kilidi açıldı: ${dto.reason.trim()}`.slice(0, 500) } });
        await this.event(tx, access, o.id, name, 'CANCEL', { note: `Plan kilidi açıldı: ${dto.reason}` });
      }
      await tx.productionPlan.update({ where: { id }, data: { status: 'DRAFT', lockedById: null, lockedByName: null, lockedAt: null } });
      await audit(tx, access, { action: 'production.plan_unlocked', entityType: 'PRODUCTION_PLAN', entityId: id, meta: { name: plan.name, reason: dto.reason.trim(), cancelledOrders: orders.length } });
      return this.planIn(tx, access, id);
    });
  }
}

