/**
 * Partiler (lot), son kullanma takibi ve parti geri çağırma.
 *
 * Okuma: stok görme izniyle, kapsanan şubelerin partileri. Geri çağırma açmak ve
 * kapatmak stok yönetimi izni ister; kapatma, açan kişiden başka biri tarafından
 * yapılır (dört göz). Geri çağrılan parti (bütün depolardaki ve transferle gittiği
 * şubelerdeki kopyalarıyla) otomatik çıkışlarda (satış, transfer, sayım) kullanılmaz.
 */
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { PrismaService, Tx } from '../db/prisma.service';
import { Dec, MOVEMENT_TYPES, MovementType, num, valueOf, ZERO } from './stock';
import { actorName, ensureWasteReasons, iso, requireAny, stockReportDay, STOCK_READERS, visibleBranches } from './stock-common';
import { StockLedger } from './stock-ledger';
import { expiryState, ExpiryState, normalizeLotNo } from './stock-lots';
import { CloseRecallDto, LotQueryDto, OpenRecallDto, RecallQueryDto } from './stock-lots.dto';

export const RECALL_SOURCES = { SUPPLIER: 'Tedarikçi bildirimi', INTERNAL: 'İç kalite kontrol', OFFICIAL: 'Resmî talep' } as const;
export const RECALL_DISPOSITIONS = { WASTED: 'Kalan miktar zayi yazıldı', RETURNED: 'Kalan miktar tedarikçiye iade edildi', RELEASED: 'Sorun yok, parti kullanıma açıldı' } as const;
const LIST_LIMIT = 500;
const DEFAULT_SOON_DAYS = 7;

const LOT_SELECT = {
  id: true,
  lotNo: true,
  expiryDate: true,
  receivedQuantity: true,
  remaining: true,
  recallId: true,
  parentLotId: true,
  sourceType: true,
  createdAt: true,
  branchId: true,
  businessId: true,
  warehouse: { select: { id: true, name: true } },
  product: { select: { id: true, name: true, code: true, lastCost: true, unit: { select: { abbreviation: true } } } },
} satisfies Prisma.StockLotSelect;
type LotRow = Prisma.StockLotGetPayload<{ select: typeof LOT_SELECT }>;

const daysLeft = (expiry: Date | null, today: Date) =>
  expiry ? Math.round((Date.UTC(expiry.getUTCFullYear(), expiry.getUTCMonth(), expiry.getUTCDate()) - today.getTime()) / 86_400_000) : null;

@Injectable()
export class StockLotsService {
  constructor(
    private readonly db: PrismaService,
    private readonly ledger: StockLedger,
  ) {}

  /** Parti listesi: durum süzgeci, son kullanma özeti ve partisiz miktar. */
  list(access: Access, q: LotQueryDto) {
    return this.db.run(access, async (tx) => {
      const branches = await visibleBranches(tx, access, STOCK_READERS, { businessId: q.businessId, branchId: q.branchId, includeArchived: true });
      const today = new Date(`${stockReportDay(branches)}T00:00:00Z`);
      const soonDays = q.soonDays ?? DEFAULT_SOON_DAYS;
      const branchOf = new Map(branches.map((b) => [b.id, b]));
      const text = q.q?.trim();
      const base: Prisma.StockLotWhereInput = {
        branchId: { in: branches.map((b) => b.id) },
        ...(q.warehouseId ? { warehouseId: q.warehouseId } : {}),
        ...(q.productId ? { productId: q.productId } : {}),
        ...(text ? { OR: [{ lotNo: { contains: text, mode: 'insensitive' } }, { product: { name: { contains: text, mode: 'insensitive' } } }, { product: { code: { contains: text, mode: 'insensitive' } } }] } : {}),
      };
      const soonLimit = new Date(today.getTime() + soonDays * 86_400_000);
      const state = q.state ?? 'ACTIVE';
      const where: Prisma.StockLotWhereInput = {
        ...base,
        ...(state === 'ACTIVE' ? { remaining: { gt: 0 } } : {}),
        ...(state === 'SOON' ? { remaining: { gt: 0 }, recallId: null, expiryDate: { gte: today, lte: soonLimit } } : {}),
        ...(state === 'EXPIRED' ? { remaining: { gt: 0 }, expiryDate: { lt: today } } : {}),
        ...(state === 'RECALLED' ? { recallId: { not: null } } : {}),
        ...(state === 'EMPTY' ? { remaining: { equals: 0 } } : {}),
      };
      const [rows, active] = await Promise.all([
        tx.stockLot.findMany({ where, select: LOT_SELECT, orderBy: [{ expiryDate: { sort: 'asc', nulls: 'last' } }, { createdAt: 'asc' }], take: LIST_LIMIT + 1 }),
        tx.stockLot.findMany({ where: { ...base, remaining: { gt: 0 } }, select: { expiryDate: true, remaining: true, recallId: true, product: { select: { lastCost: true } } } }),
      ]);
      const summary = { active: 0, soon: 0, expired: 0, recalled: 0, soonValue: 0, expiredValue: 0 };
      for (const l of active) {
        summary.active++;
        const s = expiryState(l.expiryDate, today, soonDays);
        const value = valueOf(l.remaining, l.product.lastCost) ?? 0;
        if (l.recallId) summary.recalled++;
        if (s === 'EXPIRED') {
          summary.expired++;
          summary.expiredValue += value;
        } else if (s === 'SOON' && !l.recallId) {
          summary.soon++;
          summary.soonValue += value;
        }
      }
      const seesCost = (branchId: string) => {
        const b = branchOf.get(branchId);
        return !!b && access.coversBranch('STOCK_VIEW', b);
      };
      return {
        today: iso(today),
        soonDays,
        summary,
        truncated: rows.length > LIST_LIMIT,
        items: rows.slice(0, LIST_LIMIT).map((l) => this.view(l, today, soonDays, branchOf.get(l.branchId)?.name ?? '', seesCost(l.branchId))),
        untracked: await this.untracked(tx, branches.map((b) => b.id), q),
      };
    });
  }

  private view(l: LotRow, today: Date, soonDays: number, branchName: string, seesCost: boolean) {
    return {
      id: l.id,
      lotNo: l.lotNo,
      expiryDate: l.expiryDate ? iso(l.expiryDate) : null,
      expiryState: expiryState(l.expiryDate, today, soonDays) as ExpiryState,
      daysLeft: daysLeft(l.expiryDate, today),
      product: { id: l.product.id, name: l.product.name, code: l.product.code, unit: l.product.unit.abbreviation },
      warehouse: l.warehouse,
      branch: { id: l.branchId, name: branchName },
      received: num(l.receivedQuantity),
      remaining: num(l.remaining),
      value: seesCost ? valueOf(l.remaining, l.product.lastCost) : null,
      recalled: !!l.recallId,
      recallId: l.recallId,
      transferred: !!l.parentLotId,
      sourceType: l.sourceType,
      createdAt: l.createdAt.toISOString(),
    };
  }

  /** Parti takipli ürünlerde depo bakiyesinin partilere dağılmamış kısmı (takip açılmadan önceki stok gibi). */
  private async untracked(tx: Tx, branchIds: string[], q: LotQueryDto) {
    if (!branchIds.length) return [];
    const levels = await tx.stockLevel.findMany({
      where: { warehouse: { branchId: { in: branchIds } }, product: { trackLots: true }, quantity: { gt: 0 }, ...(q.warehouseId ? { warehouseId: q.warehouseId } : {}), ...(q.productId ? { productId: q.productId } : {}) },
      select: { warehouseId: true, productId: true, quantity: true, warehouse: { select: { name: true } }, product: { select: { name: true, unit: { select: { abbreviation: true } } } } },
    });
    if (!levels.length) return [];
    const sums = await tx.stockLot.groupBy({ by: ['warehouseId', 'productId'], where: { productId: { in: levels.map((l) => l.productId) }, warehouseId: { in: levels.map((l) => l.warehouseId) } }, _sum: { remaining: true } });
    const sumOf = new Map(sums.map((s) => [`${s.warehouseId}|${s.productId}`, s._sum.remaining ?? ZERO]));
    return levels
      .map((l) => ({ l, rest: l.quantity.sub(sumOf.get(`${l.warehouseId}|${l.productId}`) ?? ZERO) }))
      .filter((x) => x.rest.gt(0))
      .map(({ l, rest }) => ({ productId: l.productId, productName: l.product.name, warehouseId: l.warehouseId, warehouseName: l.warehouse.name, quantity: Number(rest), unit: l.product.unit.abbreviation }));
  }

  /** Parti ayrıntısı: hareket izi ve transferle açılan kopyaları. */
  detail(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const lot = await tx.stockLot.findUnique({ where: { id }, select: LOT_SELECT });
      if (!lot) throw new NotFoundException('Parti bulunamadı.');
      const branches = await visibleBranches(tx, access, STOCK_READERS, { includeArchived: true });
      const branch = branches.find((b) => b.id === lot.branchId);
      if (!branch) throw new NotFoundException('Parti bulunamadı.');
      const today = new Date(`${stockReportDay([branch])}T00:00:00Z`);
      const allocations = await tx.stockLotAllocation.findMany({ where: { lotId: id }, orderBy: { createdAt: 'asc' }, take: 1000 });
      const movements = await tx.stockMovement.findMany({
        where: { id: { in: allocations.map((a) => a.movementId) } },
        select: { id: true, type: true, businessDate: true, createdByName: true, note: true, createdAt: true },
      });
      const movementOf = new Map(movements.map((m) => [m.id, m]));
      let balance = ZERO;
      const history = allocations.map((a) => {
        balance = balance.add(a.quantity);
        const m = movementOf.get(a.movementId);
        return {
          id: a.id,
          at: (m?.createdAt ?? a.createdAt).toISOString(),
          day: m ? iso(m.businessDate) : null,
          type: m?.type ?? null,
          typeLabel: m ? (MOVEMENT_TYPES[m.type as MovementType]?.label ?? m.type) : '',
          sourceType: a.sourceType,
          sourceId: a.sourceId,
          quantity: Number(a.quantity),
          balanceAfter: Number(balance),
          by: m?.createdByName ?? '',
          note: m?.note ?? null,
        };
      });
      const visibleIds = new Set(branches.map((b) => b.id));
      const children = await tx.stockLot.findMany({ where: { parentLotId: id }, select: LOT_SELECT });
      const recall = lot.recallId ? await tx.stockRecall.findUnique({ where: { id: lot.recallId }, select: { id: true, status: true, reason: true, source: true, openedAt: true } }) : null;
      return {
        lot: this.view(lot, today, DEFAULT_SOON_DAYS, branch.name, access.coversBranch('STOCK_VIEW', branch)),
        history: history.reverse(),
        transfers: children.map((c) => ({
          id: c.id,
          warehouse: visibleIds.has(c.branchId) ? c.warehouse : null,
          branchName: branches.find((b) => b.id === c.branchId)?.name ?? null,
          received: num(c.receivedQuantity),
          remaining: visibleIds.has(c.branchId) ? num(c.remaining) : null,
        })),
        recall: recall ? { ...recall, openedAt: recall.openedAt.toISOString(), sourceLabel: RECALL_SOURCES[recall.source as keyof typeof RECALL_SOURCES] ?? recall.source } : null,
      };
    });
  }

  // ---------------------------------------------------------------------------
  // Geri çağırma
  // ---------------------------------------------------------------------------

  recalls(access: Access, q: RecallQueryDto) {
    return this.db.run(access, async (tx) => {
      const branches = await visibleBranches(tx, access, STOCK_READERS, { businessId: q.businessId, includeArchived: true });
      const businessIds = [...new Set(branches.map((b) => b.businessId))];
      const status = q.status ?? 'OPEN';
      const rows = await tx.stockRecall.findMany({
        where: { businessId: { in: businessIds }, ...(status === 'ALL' ? {} : { status: status === 'OPEN' ? 'OPEN' : { in: ['CLOSED', 'CANCELLED'] } }) },
        include: { product: { select: { id: true, name: true, code: true, unit: { select: { abbreviation: true } } } } },
        orderBy: { openedAt: 'desc' },
        take: LIST_LIMIT,
      });
      const lots = rows.length ? await tx.stockLot.groupBy({ by: ['recallId'], where: { recallId: { in: rows.map((r) => r.id) } }, _sum: { remaining: true }, _count: { _all: true } }) : [];
      const lotOf = new Map(lots.map((l) => [l.recallId, l]));
      const openCount = await tx.stockRecall.count({ where: { businessId: { in: businessIds }, status: 'OPEN' } });
      return {
        openCount,
        canManage: businessIds.some((b) => access.coversBusiness('STOCK_MANAGE', b)),
        items: rows.map((r) => ({
          ...this.recallView(r, access),
          lotCount: lotOf.get(r.id)?._count._all ?? 0,
          remaining: num(lotOf.get(r.id)?._sum.remaining ?? null),
        })),
      };
    });
  }

  private recallView(
    r: Prisma.StockRecallGetPayload<{ include: { product: { select: { id: true; name: true; code: true; unit: { select: { abbreviation: true } } } } } }>,
    access: Access,
  ) {
    return {
      id: r.id,
      businessId: r.businessId,
      product: { id: r.product.id, name: r.product.name, code: r.product.code, unit: r.product.unit.abbreviation },
      lotNo: r.lotNo,
      source: r.source,
      sourceLabel: RECALL_SOURCES[r.source as keyof typeof RECALL_SOURCES] ?? r.source,
      reason: r.reason,
      responsibleName: r.responsibleName,
      status: r.status,
      disposition: r.disposition,
      dispositionLabel: r.disposition ? (RECALL_DISPOSITIONS[r.disposition as keyof typeof RECALL_DISPOSITIONS] ?? r.disposition) : null,
      disposedQuantity: num(r.disposedQuantity),
      openedByName: r.openedByName,
      openedAt: r.openedAt.toISOString(),
      closedByName: r.closedByName,
      closedAt: r.closedAt?.toISOString() ?? null,
      closeNote: r.closeNote,
      /** Kapatabilir mi: yönetim izni var ve açan kişi değil (dört göz). */
      canClose: r.status === 'OPEN' && access.coversBusiness('STOCK_MANAGE', r.businessId) && (!r.openedById || r.openedById !== access.userId),
      openedByMe: !!r.openedById && r.openedById === access.userId,
    };
  }

  /** Geri çağırmanın kapsadığı partiler: işletmedeki aynı ürün ve parti numarası, ve transferle açılan bütün kopyaları. */
  private async scope(tx: Tx, businessId: string, productId: string, lotNo: string) {
    const roots = await tx.stockLot.findMany({ where: { businessId, productId, lotNo }, select: { id: true } });
    const ids = new Set(roots.map((r) => r.id));
    let frontier = [...ids];
    while (frontier.length) {
      const next = await tx.stockLot.findMany({ where: { parentLotId: { in: frontier } }, select: { id: true } });
      frontier = next.map((n) => n.id).filter((id) => !ids.has(id));
      frontier.forEach((id) => ids.add(id));
    }
    return [...ids];
  }

  open(access: Access, dto: OpenRecallDto) {
    return this.db.run(access, async (tx) => {
      requireAny(access, ['STOCK_MANAGE']);
      if (!access.coversBusiness('STOCK_MANAGE', dto.businessId)) throw new ForbiddenException('Bu işletmede geri çağırma başlatma yetkiniz yok.');
      const product = await tx.stockProduct.findUnique({ where: { id: dto.productId }, select: { id: true, name: true, businessId: true, trackLots: true } });
      if (!product || product.businessId !== dto.businessId) throw new NotFoundException('Ürün bulunamadı.');
      const lotNo = normalizeLotNo(dto.lotNo);
      const roots = await tx.stockLot.count({ where: { businessId: dto.businessId, productId: product.id, lotNo, parentLotId: null } });
      if (!roots) {
        const copies = await tx.stockLot.count({ where: { businessId: dto.businessId, productId: product.id, lotNo } });
        if (copies) throw new BadRequestException(`${lotNo} partisi bu işletmeye transferle geldi; geri çağırmayı partiyi alan işletme başlatır.`);
        throw new BadRequestException(`${product.name} için ${lotNo} partisi bulunamadı.`);
      }
      const existing = await tx.stockRecall.findFirst({ where: { businessId: dto.businessId, productId: product.id, lotNo, status: 'OPEN' }, select: { id: true } });
      if (existing) throw new ConflictException({ statusCode: 409, code: 'RECALL_EXISTS', message: `${lotNo} partisi için süren bir geri çağırma var.`, recallId: existing.id });
      const name = await actorName(tx, access);
      const recall = await tx.stockRecall.create({
        data: {
          accountId: access.accountId,
          businessId: dto.businessId,
          productId: product.id,
          lotNo,
          source: dto.source,
          reason: dto.reason.trim(),
          responsibleName: dto.responsibleName?.trim() || name,
          openedById: access.userId,
          openedByName: name,
        },
      });
      const ids = await this.scope(tx, dto.businessId, product.id, lotNo);
      await tx.stockLot.updateMany({ where: { id: { in: ids } }, data: { recallId: recall.id } });
      await audit(tx, access, { action: 'stock.recall_opened', entityType: 'STOCK_RECALL', entityId: recall.id, meta: { product: product.name, lotNo, source: dto.source, lotCount: ids.length } });
      return this.recallDetailIn(tx, access, recall.id);
    });
  }

  recallDetail(access: Access, id: string) {
    return this.db.run(access, (tx) => this.recallDetailIn(tx, access, id));
  }

  private async recallDetailIn(tx: Tx, access: Access, id: string) {
    const r = await tx.stockRecall.findUnique({ where: { id }, include: { product: { select: { id: true, name: true, code: true, unit: { select: { abbreviation: true } } } } } });
    if (!r) throw new NotFoundException('Geri çağırma bulunamadı.');
    const branches = await visibleBranches(tx, access, STOCK_READERS, { includeArchived: true });
    if (!branches.some((b) => b.businessId === r.businessId)) throw new NotFoundException('Geri çağırma bulunamadı.');
    const branchOf = new Map(branches.map((b) => [b.id, b]));
    const ids = r.status === 'OPEN' ? (await tx.stockLot.findMany({ where: { recallId: r.id }, select: { id: true } })).map((l) => l.id) : await this.scope(tx, r.businessId, r.productId, r.lotNo);
    const lots = await tx.stockLot.findMany({ where: { id: { in: ids } }, select: LOT_SELECT, orderBy: { createdAt: 'asc' } });
    // Geri çağırmadan sonra bu partilerden çıkan miktar (ör. eksiye izinli düzeltmeler).
    const after = lots.length
      ? await tx.stockLotAllocation.groupBy({ by: ['lotId'], where: { lotId: { in: lots.map((l) => l.id) }, quantity: { lt: 0 }, createdAt: { gte: r.openedAt } }, _sum: { quantity: true } })
      : [];
    const afterOf = new Map(after.map((a) => [a.lotId, (a._sum.quantity ?? ZERO).neg()]));
    // Partinin girdiği menü ürünleri: hammaddenin geçtiği reçeteler.
    const recipes = await tx.stockRecipeLine.findMany({
      where: { productId: r.productId, recipe: { archivedAt: null } },
      select: { recipe: { select: { id: true, name: true, kind: true } } },
      distinct: ['recipeId'],
      take: 100,
    });
    const today = new Date(`${stockReportDay(branches)}T00:00:00Z`);
    return {
      recall: this.recallView(r, access),
      lots: lots.map((l) => {
        const visible = branchOf.has(l.branchId);
        return {
          ...this.view(l, today, DEFAULT_SOON_DAYS, branchOf.get(l.branchId)?.name ?? 'Başka işletme', visible && access.coversBranch('STOCK_VIEW', branchOf.get(l.branchId)!)),
          visible,
          usedAfterRecall: Number(afterOf.get(l.id) ?? ZERO),
          ...(visible ? {} : { warehouse: { id: l.warehouse.id, name: '—' } }),
        };
      }),
      branchCount: new Set(lots.map((l) => l.branchId)).size,
      remaining: Number(lots.reduce((s, l) => s.add(l.remaining), ZERO)),
      menuItems: recipes.map((x) => ({ id: x.recipe.id, name: x.recipe.name, kind: x.recipe.kind })),
    };
  }

  /**
   * Kapatma (dört göz): açan kişiden başka biri kapatır.
   *  - WASTED: kalan miktar her depoda ilgili partiden zayi yazılır (zayi listesinde görünür, iptal edilirse partiye geri döner).
   *  - RETURNED: kalan miktar tedarikçiye iade edildi; partiden elle düzeltmeyle düşülür.
   *  - RELEASED: sorun yok; parti yeniden kullanıma açılır.
   */
  close(access: Access, id: string, dto: CloseRecallDto) {
    return this.db.run(access, async (tx) => {
      requireAny(access, ['STOCK_MANAGE']);
      await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "stock_recalls" WHERE "id" = ${id}::uuid FOR UPDATE`);
      const r = await tx.stockRecall.findUnique({ where: { id }, include: { product: { select: { id: true, name: true, unitId: true } } } });
      if (!r) throw new NotFoundException('Geri çağırma bulunamadı.');
      if (!access.coversBusiness('STOCK_MANAGE', r.businessId)) throw new ForbiddenException('Bu geri çağırmayı kapatma yetkiniz yok.');
      if (r.status !== 'OPEN') throw new ConflictException('Geri çağırma zaten kapanmış.');
      if (r.openedById && r.openedById === access.userId) {
        throw new ConflictException({ statusCode: 409, code: 'FOUR_EYES', message: 'Geri çağırmayı açan kişi kapatamaz; ikinci bir yetkili kapatmalı.' });
      }
      const name = await actorName(tx, access);
      const actor = { accountId: access.accountId, userId: access.userId, name };
      const lots = await tx.stockLot.findMany({ where: { recallId: r.id }, select: { id: true, remaining: true, warehouseId: true, businessId: true, branchId: true, productId: true, lotNo: true, product: { select: { unitId: true, lastCost: true } } } });
      const outside = [...new Set(lots.map((l) => l.businessId))].filter((b) => !access.coversBusiness('STOCK_MANAGE', b));
      if (outside.length && dto.disposition !== 'RELEASED') throw new ForbiddenException('Parti transferle başka bir işletmeye de gitmiş; kapatmak için o işletmede de stok yönetimi yetkisi gerekir.');
      let disposed: Dec = ZERO;
      if (dto.disposition !== 'RELEASED') {
        const withStock = lots.filter((l) => l.remaining.gt(0));
        const day = new Date(`${stockReportDay(await visibleBranches(tx, access, STOCK_READERS, { includeArchived: true }))}T00:00:00Z`);
        const note = `Geri çağırma (${r.lotNo}): ${dto.note?.trim() || RECALL_DISPOSITIONS[dto.disposition]}`.slice(0, 300);
        if (dto.disposition === 'WASTED') {
          const reasonsByBusiness = new Map<string, string>();
          for (const l of withStock) {
            if (!reasonsByBusiness.has(l.businessId)) {
              await ensureWasteReasons(tx, access.accountId, l.businessId);
              const reasons = await tx.stockWasteReason.findMany({ where: { businessId: l.businessId, archivedAt: null }, select: { id: true, systemKey: true }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] });
              const reason = reasons.find((x) => x.systemKey === 'OTHER') ?? reasons[0];
              if (!reason) throw new BadRequestException('Zayi nedeni bulunamadı; stok tanımlarından bir neden ekleyin.');
              reasonsByBusiness.set(l.businessId, reason.id);
            }
            const wasteId = randomUUID();
            await this.ledger.post(
              tx,
              actor,
              [{ warehouseId: l.warehouseId, productId: l.productId, type: 'WASTE', quantity: l.remaining.neg(), businessDate: day, sourceType: 'WASTE', sourceId: wasteId, reasonCode: reasonsByBusiness.get(l.businessId), note, lotId: l.id }],
              { allowNegative: true },
            );
            await tx.stockWaste.create({
              data: {
                id: wasteId,
                accountId: access.accountId,
                businessId: l.businessId,
                branchId: l.branchId,
                warehouseId: l.warehouseId,
                productId: l.productId,
                reasonId: reasonsByBusiness.get(l.businessId)!,
                wasteDate: day,
                quantity: l.remaining,
                unitId: l.product.unitId,
                baseQuantity: l.remaining,
                costAmount: valueOf(l.remaining, l.product.lastCost),
                note,
                createdById: access.userId,
                createdByName: name,
              },
            });
            disposed = disposed.add(l.remaining);
          }
        } else {
          for (const l of withStock) {
            await this.ledger.post(
              tx,
              actor,
              [{ warehouseId: l.warehouseId, productId: l.productId, type: 'ADJUSTMENT', quantity: l.remaining.neg(), businessDate: day, sourceType: 'STOCK_RECALL', sourceId: r.id, reasonCode: 'OTHER', note, lotId: l.id }],
              { allowNegative: true },
            );
            disposed = disposed.add(l.remaining);
          }
        }
      }
      await tx.stockLot.updateMany({ where: { recallId: r.id }, data: { recallId: null } });
      await tx.stockRecall.update({
        where: { id: r.id },
        data: { status: 'CLOSED', disposition: dto.disposition, disposedQuantity: disposed, closedById: access.userId, closedByName: name, closedAt: new Date(), closeNote: dto.note?.trim() || null },
      });
      await audit(tx, access, { action: 'stock.recall_closed', entityType: 'STOCK_RECALL', entityId: r.id, meta: { product: r.product.name, lotNo: r.lotNo, disposition: dto.disposition, disposed: Number(disposed) } });
      return this.recallDetailIn(tx, access, r.id);
    });
  }
}
