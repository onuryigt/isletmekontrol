/**
 * Partiler (lot), son kullanma takibi ve parti geri çağırma.
 *
 * Okuma: stok görme izniyle, kapsanan şubelerin partileri. Geri çağırma açmak ve
 * kapatmak stok yönetimi izni ister; kapatma, açan kişiden başka biri tarafından
 * yapılır (dört göz). Geri çağrılan parti (bütün depolardaki ve transferle gittiği
 * şubelerdeki kopyalarıyla) otomatik çıkışlarda (satış, transfer, sayım) kullanılmaz.
 *
 * İkinci tur: parti karantinası (geri çağırmadan bağımsız bekletme), geri çağırma
 * belgeleri, gelen geri çağırmada depo sayımı ve dört gözle onayı, satış ekranında
 * parti engeli (bkz. `stock-lot-blocks.ts`).
 */
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { PrismaService, Tx } from '../db/prisma.service';
import { PosEventsService } from '../pos/events.service';
import { Dec, MOVEMENT_TYPES, MovementType, num, valueOf, ZERO } from './stock';
import { actorName, coveredBranch, ensureWasteReasons, iso, requireAny, stockReportDay, STOCK_READERS, visibleBranches } from './stock-common';
import { StockLedger } from './stock-ledger';
import { lockProducts } from './stock-locks';
import { lotBlockMarks, syncLotBlocks } from './stock-lot-blocks';
import { daysUntil, estimateRecallSales, expiryState, ExpiryState, normalizeLotNo } from './stock-lots';
import { CloseRecallDto, LotBlockQueryDto, LotQueryDto, OpenRecallDto, QuarantineLotDto, RecallCountDto, RecallQueryDto, ReleaseLotDto } from './stock-lots.dto';
import { cleanFileName, detectRecallDoc, MAX_RECALL_DOC_BYTES, MAX_RECALL_DOCS, StockRecallDocsStorage } from './stock-recall-docs-storage';
import { tmsg } from '../i18n/msg';
import { trContains } from '../db/tr-search';

/** Yüklenen belge (çok parçalı istekten). */
export interface UploadedDoc {
  buffer: Buffer;
  size: number;
  originalname?: string;
}

type BranchRef = { id: string; businessId: string };
const COUNTERS = ['STOCK_COUNT', 'STOCK_MANAGE'] as const;

export const RECALL_SOURCES = { SUPPLIER: 'Tedarikçi bildirimi', INTERNAL: 'İç kalite kontrol', OFFICIAL: 'Resmî talep' } as const;
export const RECALL_DISPOSITIONS = { WASTED: 'Kalan miktar zayi yazıldı', RETURNED: 'Kalan miktar tedarikçiye iade edildi', RELEASED: 'Sorun yok, parti kullanıma açıldı' } as const;
const LIST_LIMIT = 500;
const DEFAULT_SOON_DAYS = 7;

const LOT_SELECT = {
  id: true,
  lotNo: true,
  expiryDate: true,
  expiryComputed: true,
  receivedQuantity: true,
  remaining: true,
  recallId: true,
  parentLotId: true,
  sourceType: true,
  createdAt: true,
  branchId: true,
  businessId: true,
  quarantinedAt: true,
  quarantineReason: true,
  quarantinedByName: true,
  warehouse: { select: { id: true, name: true } },
  product: { select: { id: true, name: true, code: true, lastCost: true, expiryWarnDays: true, unit: { select: { abbreviation: true } } } },
} satisfies Prisma.StockLotSelect;
type LotRow = Prisma.StockLotGetPayload<{ select: typeof LOT_SELECT }>;


@Injectable()
export class StockLotsService {
  constructor(
    private readonly db: PrismaService,
    private readonly ledger: StockLedger,
    private readonly docs: StockRecallDocsStorage,
    @Optional() private readonly events?: PosEventsService,
  ) {}

  /** Satış ekranı parti engeli değişen şubelere menü yenileme olayı. */
  private publishBlocks(branchIds: string[]) {
    if (branchIds.length) this.events?.publish(branchIds, { type: 'menu' });
  }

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
        ...(text ? { OR: [trContains('lotNo', text), { product: trContains('name', text) }, { product: trContains('code', text) }] } : {}),
      };
      // Uyarı günü yazılmış ürünler kendi gününü, ötekiler genel değeri kullanır.
      const limitOf = (days: number) => new Date(today.getTime() + days * 86_400_000);
      const warnDays = q.state === 'SOON' ? (await tx.stockProduct.findMany({ where: { expiryWarnDays: { not: null }, lots: { some: { branchId: { in: branches.map((b) => b.id) } } } }, select: { expiryWarnDays: true }, distinct: ['expiryWarnDays'] })).map((p) => p.expiryWarnDays!) : [];
      const soonWhere: Prisma.StockLotWhereInput = {
        AND: [{ OR: [{ product: { expiryWarnDays: null }, expiryDate: { gte: today, lte: limitOf(soonDays) } }, ...warnDays.map((d) => ({ product: { expiryWarnDays: d }, expiryDate: { gte: today, lte: limitOf(d) } }))] }],
      };
      const state = q.state ?? 'ACTIVE';
      const where: Prisma.StockLotWhereInput = {
        ...base,
        ...(state === 'ACTIVE' ? { remaining: { gt: 0 } } : {}),
        ...(state === 'SOON' ? { remaining: { gt: 0 }, recallId: null, quarantinedAt: null, ...soonWhere } : {}),
        ...(state === 'EXPIRED' ? { remaining: { gt: 0 }, expiryDate: { lt: today } } : {}),
        ...(state === 'RECALLED' ? { recallId: { not: null } } : {}),
        ...(state === 'QUARANTINE' ? { quarantinedAt: { not: null } } : {}),
        ...(state === 'EMPTY' ? { remaining: { equals: 0 } } : {}),
      };
      const [rows, active] = await Promise.all([
        tx.stockLot.findMany({ where, select: LOT_SELECT, orderBy: [{ expiryDate: { sort: 'asc', nulls: 'last' } }, { createdAt: 'asc' }], take: LIST_LIMIT + 1 }),
        tx.stockLot.findMany({ where: { ...base, remaining: { gt: 0 } }, select: { expiryDate: true, remaining: true, recallId: true, quarantinedAt: true, product: { select: { lastCost: true, expiryWarnDays: true } } } }),
      ]);
      const summary = { active: 0, soon: 0, expired: 0, recalled: 0, quarantined: 0, soonValue: 0, expiredValue: 0 };
      for (const l of active) {
        summary.active++;
        const s = expiryState(l.expiryDate, today, l.product.expiryWarnDays ?? soonDays);
        const value = valueOf(l.remaining, l.product.lastCost) ?? 0;
        if (l.recallId) summary.recalled++;
        if (l.quarantinedAt) summary.quarantined++;
        if (s === 'EXPIRED') {
          summary.expired++;
          summary.expiredValue += value;
        } else if (s === 'SOON' && !l.recallId && !l.quarantinedAt) {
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
      /** Gün raf ömründen hesaplandı (etiketten yazılmadı). */
      expiryComputed: l.expiryComputed,
      expiryState: expiryState(l.expiryDate, today, l.product.expiryWarnDays ?? soonDays) as ExpiryState,
      warnDays: l.product.expiryWarnDays ?? soonDays,
      daysLeft: l.expiryDate ? daysUntil(l.expiryDate, today) : null,
      product: { id: l.product.id, name: l.product.name, code: l.product.code, unit: l.product.unit.abbreviation },
      warehouse: l.warehouse,
      branch: { id: l.branchId, name: branchName },
      received: num(l.receivedQuantity),
      remaining: num(l.remaining),
      value: seesCost ? valueOf(l.remaining, l.product.lastCost) : null,
      recalled: !!l.recallId,
      recallId: l.recallId,
      quarantined: !!l.quarantinedAt,
      quarantine: l.quarantinedAt ? { at: l.quarantinedAt.toISOString(), reason: l.quarantineReason ?? '', byName: l.quarantinedByName ?? '' } : null,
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
        /** Karantinaya alma / çıkarma yetkisi (partinin şubesinde stok yönetimi). */
        canQuarantine: access.coversBranch('STOCK_MANAGE', branch),
        /**
         * Bu partiden geri çağırma başlatılabilir mi: işletmenin kendi aldığı
         * parti (transferle gelen kopya değil), süren geri çağırma yok, işletme
         * genelinde stok yönetimi izni. Kural `open` içinde de denetlenir.
         */
        canRecall: !lot.recallId && !lot.parentLotId && access.coversBusiness('STOCK_MANAGE', lot.businessId),
        businessId: lot.businessId,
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
      // Gelen geri çağırma: başka işletmenin başlattığı, partisi bu şubelere transferle gelmiş olanlar.
      const incoming = (await tx.stockLot.findMany({ where: { branchId: { in: branches.map((b) => b.id) }, recallId: { not: null } }, select: { recallId: true }, distinct: ['recallId'] })).map((l) => l.recallId!);
      const rows = await tx.stockRecall.findMany({
        where: { OR: [{ businessId: { in: businessIds } }, { id: { in: incoming } }], ...(status === 'ALL' ? {} : { status: status === 'OPEN' ? 'OPEN' : { in: ['CLOSED', 'CANCELLED'] } }) },
        include: { product: { select: { id: true, name: true, code: true, unit: { select: { abbreviation: true } } } } },
        orderBy: { openedAt: 'desc' },
        take: LIST_LIMIT,
      });
      const lots = rows.length ? await tx.stockLot.groupBy({ by: ['recallId'], where: { recallId: { in: rows.map((r) => r.id) } }, _sum: { remaining: true }, _count: { _all: true } }) : [];
      const lotOf = new Map(lots.map((l) => [l.recallId, l]));
      const openCount = await tx.stockRecall.count({ where: { OR: [{ businessId: { in: businessIds } }, { id: { in: incoming } }], status: 'OPEN' } });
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
    return this.db
      .run(access, async (tx) => {
      requireAny(access, ['STOCK_MANAGE']);
      if (!access.coversBusiness('STOCK_MANAGE', dto.businessId)) throw new ForbiddenException('Bu işletmede geri çağırma başlatma yetkiniz yok.');
      const product = await tx.stockProduct.findUnique({ where: { id: dto.productId }, select: { id: true, name: true, businessId: true, trackLots: true } });
      if (!product || product.businessId !== dto.businessId) throw new NotFoundException('Ürün bulunamadı.');
      const lotNo = normalizeLotNo(dto.lotNo);
      const roots = await tx.stockLot.count({ where: { businessId: dto.businessId, productId: product.id, lotNo, parentLotId: null } });
      if (!roots) {
        const copies = await tx.stockLot.count({ where: { businessId: dto.businessId, productId: product.id, lotNo } });
        if (copies) throw new BadRequestException(tmsg('{lotNo} partisi bu işletmeye transferle geldi; geri çağırmayı partiyi alan işletme başlatır.', { lotNo }));
        throw new BadRequestException(tmsg('{ad} için {lotNo} partisi bulunamadı.', { ad: product.name, lotNo }));
      }
      // Parti satırları ürün kilidi altında değişir: bağlanacak partiler okunmadan önce ürünler kilitlenir.
      const affected = await tx.stockLot.findMany({ where: { id: { in: await this.scope(tx, dto.businessId, product.id, lotNo) } }, select: { productId: true } });
      await lockProducts(tx, [product.id, ...affected.map((l) => l.productId)]);
      const existing = await tx.stockRecall.findFirst({ where: { businessId: dto.businessId, productId: product.id, lotNo, status: 'OPEN' }, select: { id: true } });
      if (existing) throw new ConflictException({ statusCode: 409, code: 'RECALL_EXISTS', message: tmsg('{lotNo} partisi için süren bir geri çağırma var.', { lotNo }), recallId: existing.id });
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
      const blocks = await syncLotBlocks(tx, access.accountId, { branchIds: await this.lotBranchIds(tx, ids) });
      return { out: await this.recallDetailIn(tx, access, recall.id), changed: blocks.changedBranchIds };
    }).then((r) => {
      this.publishBlocks(r.changed);
      return r.out;
    });
  }

  private async lotBranchIds(tx: Tx, lotIds: string[]) {
    if (!lotIds.length) return [];
    return [...new Set((await tx.stockLot.findMany({ where: { id: { in: lotIds } }, select: { branchId: true } })).map((l) => l.branchId))];
  }

  recallDetail(access: Access, id: string) {
    return this.db.run(access, (tx) => this.recallDetailIn(tx, access, id));
  }

  private async recallDetailIn(tx: Tx, access: Access, id: string) {
    const r = await tx.stockRecall.findUnique({ where: { id }, include: { product: { select: { id: true, name: true, code: true, unit: { select: { abbreviation: true } } } } } });
    if (!r) throw new NotFoundException('Geri çağırma bulunamadı.');
    const branches = await visibleBranches(tx, access, STOCK_READERS, { includeArchived: true });
    const branchOf = new Map(branches.map((b) => [b.id, b]));
    const ids = r.status === 'OPEN' ? (await tx.stockLot.findMany({ where: { recallId: r.id }, select: { id: true } })).map((l) => l.id) : await this.scope(tx, r.businessId, r.productId, r.lotNo);
    const lots = await tx.stockLot.findMany({ where: { id: { in: ids } }, select: LOT_SELECT, orderBy: { createdAt: 'asc' } });
    // Başlatan işletmeyi görenler ve partisi kendi şubesinde olanlar (gelen geri çağırma) görür.
    if (!branches.some((b) => b.businessId === r.businessId) && !lots.some((l) => branchOf.has(l.branchId))) throw new NotFoundException('Geri çağırma bulunamadı.');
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
    const open = r.status === 'OPEN';
    const counts = await tx.stockRecallCount.findMany({ where: { recallId: r.id } });
    const countOf = new Map(counts.map((c) => [c.lotId, c]));
    const ref = (l: { branchId: string; businessId: string }): BranchRef => ({ id: l.branchId, businessId: l.businessId });
    const lotRows = lots.map((l) => {
      const visible = branchOf.has(l.branchId);
      const c = countOf.get(l.id);
      const countStatus: 'NOT_COUNTED' | 'PENDING' | 'CONFIRMED' = !c ? 'NOT_COUNTED' : c.confirmedAt ? 'CONFIRMED' : 'PENDING';
      return {
        ...this.view(l, today, DEFAULT_SOON_DAYS, branchOf.get(l.branchId)?.name ?? 'Başka işletme', visible && access.coversBranch('STOCK_VIEW', branchOf.get(l.branchId)!)),
        visible,
        usedAfterRecall: Number(afterOf.get(l.id) ?? ZERO),
        ...(visible ? {} : { warehouse: { id: l.warehouse.id, name: '—' } }),
        countStatus,
        count: c && visible
          ? {
              id: c.id,
              systemQuantity: Number(c.systemQuantity),
              countedQuantity: Number(c.countedQuantity),
              difference: Number(c.countedQuantity.sub(c.systemQuantity)),
              note: c.note,
              countedByName: c.countedByName,
              countedAt: c.countedAt.toISOString(),
              countedByMe: !!c.countedById && c.countedById === access.userId,
              confirmedByName: c.confirmedByName,
              confirmedAt: c.confirmedAt?.toISOString() ?? null,
              /** Onaylayabilir mi: şubede stok yönetimi, sayan kişi değil (dört göz). */
              canConfirm: open && !c.confirmedAt && access.coversBranch('STOCK_MANAGE', ref(l)) && (!c.countedById || c.countedById !== access.userId),
            }
          : null,
        canCount: open && visible && l.recallId === r.id && !c?.confirmedAt && COUNTERS.some((p) => access.coversBranch(p, ref(l))),
      };
    });
    const manages = access.coversBusiness('STOCK_MANAGE', r.businessId) || lots.some((l) => access.coversBranch('STOCK_MANAGE', ref(l)));
    const documents = await tx.stockRecallDocument.findMany({ where: { recallId: r.id }, orderBy: { createdAt: 'asc' } });
    const blockBranches = [...new Set(lots.map((l) => l.branchId))].filter((id) => branchOf.has(id));
    const marks = await lotBlockMarks(tx, blockBranches);
    const salesImpact = await this.salesImpact(tx, r.businessId, r.productId, lots.filter((l) => branchOf.has(l.branchId) && access.coversBranch('STOCK_VIEW', branchOf.get(l.branchId)!)).map((l) => ({ id: l.id, businessId: l.businessId })));
    return {
      recall: this.recallView(r, access),
      lots: lotRows,
      branchCount: new Set(lots.map((l) => l.branchId)).size,
      remaining: Number(lots.reduce((s, l) => s.add(l.remaining), ZERO)),
      menuItems: recipes.map((x) => ({ id: x.recipe.id, name: x.recipe.name, kind: x.recipe.kind })),
      /** Satışa etkisi: geri çağrılan partilerden satışla düşen miktar ve tahmini porsiyon (görülen şubelerde). */
      salesImpact,
      countSummary: {
        total: lotRows.length,
        notCounted: lotRows.filter((l) => l.countStatus === 'NOT_COUNTED').length,
        pending: lotRows.filter((l) => l.countStatus === 'PENDING').length,
        confirmed: lotRows.filter((l) => l.countStatus === 'CONFIRMED').length,
      },
      documents: documents.map((d) => ({ id: d.id, fileName: d.fileName, mimeType: d.mimeType, size: d.size, uploadedByName: d.uploadedByName, createdAt: d.createdAt.toISOString() })),
      /** Belge ekleyebilir (kapanmış geri çağırmada da); kaldırma yalnız sürerken. */
      canAddDocuments: manages && documents.length < MAX_RECALL_DOCS,
      canRemoveDocuments: manages && open,
      /** Satış ekranında parti engeliyle kapalı ürünler (bu partinin bulunduğu şubelerde). */
      posBlocks: blockBranches
        .map((id) => ({ branchId: id, branchName: branchOf.get(id)?.name ?? '', items: marks.filter((m) => m.branchId === id).map((m) => ({ menuItemId: m.menuItemId, optionId: m.optionId, name: m.name })) }))
        .filter((b) => b.items.length),
    };
  }

  /**
   * Parti izinden satış etkisi: geri çağrılan partilerin satış düşümleri,
   * fişlerin reçeteli satırlarıyla eşlenip porsiyon tahmini çıkarılır.
   * Ürünü doğrudan ya da yarı mamul üzerinden içeren menü reçeteleri sayılır.
   */
  private async salesImpact(tx: Tx, recallBusinessId: string, productId: string, lots: { id: string; businessId: string }[]) {
    if (!lots.length) return estimateRecallSales([], new Set());
    const allocs = await tx.stockLotAllocation.groupBy({ by: ['sourceId'], where: { lotId: { in: lots.map((l) => l.id) }, sourceType: 'SALE', sourceId: { not: null } }, _sum: { quantity: true } });
    const lotQty = new Map(allocs.map((a) => [a.sourceId!, -Number(a._sum.quantity ?? ZERO)]));
    const saleIds = [...lotQty.entries()].filter(([, q]) => q > 0).map(([id]) => id).slice(0, 5000);
    if (!saleIds.length) return estimateRecallSales([], new Set());
    const totals = await tx.stockMovement.groupBy({ by: ['sourceId'], where: { sourceType: 'SALE', sourceId: { in: saleIds }, productId }, _sum: { quantity: true } });
    const totalOf = new Map(totals.map((t) => [t.sourceId!, -Number(t._sum.quantity ?? ZERO)]));
    const syncs = await tx.stockSaleSync.findMany({ where: { saleId: { in: saleIds } }, select: { saleId: true, businessDate: true, lines: true } });
    const syncOf = new Map(syncs.map((x) => [x.saleId, x]));
    // Ürünü içeren reçeteler: doğrudan ya da (en çok 5 kat) yarı mamul üzerinden.
    const businessIds = [...new Set([recallBusinessId, ...lots.map((l) => l.businessId)])];
    const cards = new Set([productId]);
    const recipeIds = new Set<string>();
    for (let depth = 0; depth < 5; depth++) {
      const rows = await tx.stockRecipeLine.findMany({ where: { productId: { in: [...cards] }, recipe: { businessId: { in: businessIds } } }, select: { recipeId: true, recipe: { select: { kind: true, stockProductId: true } } } });
      const before = cards.size + recipeIds.size;
      for (const row of rows) {
        recipeIds.add(row.recipeId);
        if (row.recipe.kind === 'SEMI' && row.recipe.stockProductId) cards.add(row.recipe.stockProductId);
      }
      if (cards.size + recipeIds.size === before) break;
    }
    return estimateRecallSales(
      saleIds.map((id) => {
        const sync = syncOf.get(id);
        const lines = Array.isArray(sync?.lines) ? (sync!.lines as { name?: string; quantity?: number; recipeId?: string }[]) : [];
        return {
          saleId: id,
          day: sync ? iso(sync.businessDate) : null,
          lotQuantity: lotQty.get(id) ?? 0,
          productQuantity: totalOf.get(id) ?? 0,
          lines: lines.map((l) => ({ name: String(l.name ?? ''), quantity: Number(l.quantity ?? 0), recipeId: l.recipeId ?? null })),
        };
      }),
      recipeIds,
    );
  }

  /**
   * Kapatma (dört göz): açan kişiden başka biri kapatır.
   *  - WASTED: kalan miktar her depoda ilgili partiden zayi yazılır (zayi listesinde görünür, iptal edilirse partiye geri döner).
   *  - RETURNED: kalan miktar tedarikçiye iade edildi; partiden elle düzeltmeyle düşülür.
   *  - RELEASED: sorun yok; parti yeniden kullanıma açılır.
   */
  close(access: Access, id: string, dto: CloseRecallDto) {
    return this.db
      .run(access, async (tx) => {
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
      // Kalan miktar ürünler kilitlendikten sonra okunur: o sırada düşen miktar ikinci kez düşülmez.
      await lockProducts(tx, (await tx.stockLot.findMany({ where: { recallId: r.id }, select: { productId: true } })).map((l) => l.productId));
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
      // Kapatma engellenmez; onaylanmamış depo sayımı varsa yanıtta uyarı döner.
      const counts = await tx.stockRecallCount.findMany({ where: { recallId: r.id }, select: { lotId: true, confirmedAt: true } });
      const confirmed = new Set(counts.filter((c) => c.confirmedAt).map((c) => c.lotId));
      const pending = counts.filter((c) => !c.confirmedAt).length;
      const uncounted = lots.filter((l) => !counts.some((c) => c.lotId === l.id)).length;
      const unconfirmed = lots.filter((l) => !confirmed.has(l.id)).length;
      await audit(tx, access, { action: 'stock.recall_closed', entityType: 'STOCK_RECALL', entityId: r.id, meta: { product: r.product.name, lotNo: r.lotNo, disposition: dto.disposition, disposed: Number(disposed), ...(unconfirmed ? { unconfirmedCounts: unconfirmed } : {}) } });
      const blocks = await syncLotBlocks(tx, access.accountId, { branchIds: [...new Set(lots.map((l) => l.branchId))] });
      const warning = unconfirmed
        ? `Depo sayımı onaylanmadan kapatıldı: ${[pending ? `${pending} depoda sayım onay bekliyordu` : '', uncounted ? `${uncounted} depo sayılmadı` : ''].filter(Boolean).join(', ')}.`
        : null;
      return { out: { ...(await this.recallDetailIn(tx, access, r.id)), warning }, changed: blocks.changedBranchIds };
    })
      .then((res) => {
        this.publishBlocks(res.changed);
        return res.out;
      });
  }

  // ---------------------------------------------------------------------------
  // Parti karantinası (geri çağırmadan bağımsız)
  // ---------------------------------------------------------------------------

  /** Partiyi karantinaya alır: otomatik çıkışlar (satış, transfer, sayım) bu partiden düşmez. */
  quarantine(access: Access, id: string, dto: QuarantineLotDto) {
    return this.db
      .run(access, async (tx) => {
        requireAny(access, ['STOCK_MANAGE']);
        await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "stock_lots" WHERE "id" = ${id}::uuid FOR UPDATE`);
        const lot = await tx.stockLot.findUnique({ where: { id }, select: { id: true, lotNo: true, branchId: true, quarantinedAt: true, remaining: true, warehouse: { select: { name: true } }, product: { select: { name: true } } } });
        if (!lot) throw new NotFoundException('Parti bulunamadı.');
        await this.lotBranch(tx, access, lot.branchId);
        if (lot.quarantinedAt) throw new ConflictException({ statusCode: 409, code: 'LOT_QUARANTINED', message: tmsg('{lotNo} partisi zaten karantinada.', { lotNo: lot.lotNo }) });
        const name = await actorName(tx, access);
        const reason = dto.reason.trim();
        if (reason.length < 3) throw new BadRequestException('Karantina gerekçesi en az 3 karakter olmalı.');
        await tx.stockLot.update({ where: { id }, data: { quarantinedAt: new Date(), quarantineReason: reason, quarantinedById: access.userId, quarantinedByName: name } });
        await audit(tx, access, { action: 'stock.lot_quarantined', entityType: 'STOCK_LOT', entityId: id, meta: { branchId: lot.branchId, product: lot.product.name, lotNo: lot.lotNo, warehouse: lot.warehouse.name, remaining: Number(lot.remaining), reason } });
        const blocks = await syncLotBlocks(tx, access.accountId, { branchIds: [lot.branchId] });
        return { changed: blocks.changedBranchIds };
      })
      .then(async (r) => {
        this.publishBlocks(r.changed);
        return this.detail(access, id);
      });
  }

  /** Partiyi karantinadan çıkarır; parti yeniden otomatik çıkışlarda kullanılır. */
  release(access: Access, id: string, dto: ReleaseLotDto) {
    return this.db
      .run(access, async (tx) => {
        requireAny(access, ['STOCK_MANAGE']);
        await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "stock_lots" WHERE "id" = ${id}::uuid FOR UPDATE`);
        const lot = await tx.stockLot.findUnique({ where: { id }, select: { id: true, lotNo: true, branchId: true, quarantinedAt: true, quarantineReason: true, quarantinedByName: true, product: { select: { name: true } } } });
        if (!lot) throw new NotFoundException('Parti bulunamadı.');
        await this.lotBranch(tx, access, lot.branchId);
        if (!lot.quarantinedAt) throw new ConflictException({ statusCode: 409, code: 'LOT_NOT_QUARANTINED', message: tmsg('{lotNo} partisi karantinada değil.', { lotNo: lot.lotNo }) });
        await tx.stockLot.update({ where: { id }, data: { quarantinedAt: null, quarantineReason: null, quarantinedById: null, quarantinedByName: null } });
        await audit(tx, access, {
          action: 'stock.lot_released',
          entityType: 'STOCK_LOT',
          entityId: id,
          meta: { branchId: lot.branchId, product: lot.product.name, lotNo: lot.lotNo, quarantineReason: lot.quarantineReason, quarantinedBy: lot.quarantinedByName, since: lot.quarantinedAt.toISOString(), note: dto.note?.trim() || null },
        });
        const blocks = await syncLotBlocks(tx, access.accountId, { branchIds: [lot.branchId] });
        return { changed: blocks.changedBranchIds };
      })
      .then(async (r) => {
        this.publishBlocks(r.changed);
        return this.detail(access, id);
      });
  }

  /** Partinin şubesinde stok yönetimi; şubeyi görmeyen için parti yokmuş gibi. */
  private async lotBranch(tx: Tx, access: Access, branchId: string) {
    const visible = await visibleBranches(tx, access, STOCK_READERS, { includeArchived: true });
    if (!visible.some((b) => b.id === branchId)) throw new NotFoundException('Parti bulunamadı.');
    return coveredBranch(tx, access, branchId, ['STOCK_MANAGE']);
  }

  // ---------------------------------------------------------------------------
  // Geri çağırma belgeleri
  // ---------------------------------------------------------------------------

  /** Geri çağırmayı okur; göremeyen için 404, yönetemeyen için 403. */
  private async recallFor(tx: Tx, access: Access, id: string, manage: boolean) {
    const r = await tx.stockRecall.findUnique({ where: { id }, select: { id: true, businessId: true, status: true, lotNo: true, product: { select: { name: true } } } });
    if (!r) throw new NotFoundException('Geri çağırma bulunamadı.');
    const branches = await visibleBranches(tx, access, STOCK_READERS, { includeArchived: true });
    const lotBranches = await tx.stockLot.findMany({ where: { recallId: r.id }, select: { branchId: true, businessId: true }, distinct: ['branchId'] });
    const ids = new Set(branches.map((b) => b.id));
    if (!branches.some((b) => b.businessId === r.businessId) && !lotBranches.some((l) => ids.has(l.branchId))) throw new NotFoundException('Geri çağırma bulunamadı.');
    if (manage && !access.coversBusiness('STOCK_MANAGE', r.businessId) && !lotBranches.some((l) => access.coversBranch('STOCK_MANAGE', { id: l.branchId, businessId: l.businessId }))) {
      throw new ForbiddenException('Bu geri çağırmanın belgelerini yönetme yetkiniz yok.');
    }
    return r;
  }

  /** Belge ekler (PDF, JPEG, PNG, WebP; en çok 10 MB). Kapanmış geri çağırmaya da eklenebilir. */
  async addDocument(access: Access, id: string, file: UploadedDoc | undefined) {
    requireAny(access, ['STOCK_MANAGE']);
    if (!file || !file.buffer?.length) throw new BadRequestException('Belge seçin.');
    if (file.size > MAX_RECALL_DOC_BYTES) throw new BadRequestException('Belge en fazla 10 MB olabilir.');
    const kind = detectRecallDoc(file.buffer);
    if (!kind) throw new BadRequestException({ statusCode: 400, code: 'DOCUMENT_TYPE', message: 'Yalnızca PDF, JPEG, PNG ya da WebP yüklenebilir.' });
    const docId = randomUUID();
    const key = StockRecallDocsStorage.keyFor(access.accountId, id, docId, kind.ext);
    const fileName = cleanFileName(file.originalname, kind.ext);
    let written = false;
    try {
      return await this.db.run(access, async (tx) => {
        await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "stock_recalls" WHERE "id" = ${id}::uuid FOR UPDATE`);
        const r = await this.recallFor(tx, access, id, true);
        const count = await tx.stockRecallDocument.count({ where: { recallId: id } });
        if (count >= MAX_RECALL_DOCS) throw new ConflictException(tmsg('Bir geri çağırmaya en çok {sayi} belge eklenebilir.', { sayi: MAX_RECALL_DOCS }));
        const name = await actorName(tx, access);
        await tx.stockRecallDocument.create({ data: { id: docId, accountId: access.accountId, recallId: id, fileKey: key, fileName, mimeType: kind.mime, size: file.size, uploadedById: access.userId, uploadedByName: name } });
        await audit(tx, access, { action: 'stock.recall_document_added', entityType: 'STOCK_RECALL', entityId: id, meta: { product: r.product.name, lotNo: r.lotNo, fileName, size: file.size, mimeType: kind.mime } });
        // Dosya işlem içinde yazılır: yazılamazsa kayıt da geri alınır.
        await this.docs.save(key, file.buffer);
        written = true;
        return { id: docId, fileName, mimeType: kind.mime, size: file.size, uploadedByName: name };
      });
    } catch (e) {
      if (written) await this.docs.remove(key);
      throw e;
    }
  }

  /** Belgeyi okur: yetki denetlenir, dosyayı API kendisi okur. */
  async document(access: Access, id: string, docId: string): Promise<{ data: Buffer; mimeType: string; fileName: string }> {
    requireAny(access, STOCK_READERS);
    const doc = await this.db.run(access, async (tx) => {
      await this.recallFor(tx, access, id, false);
      const d = await tx.stockRecallDocument.findUnique({ where: { id: docId } });
      if (!d || d.recallId !== id) throw new NotFoundException('Belge bulunamadı.');
      return d;
    });
    try {
      return { data: await this.docs.read(doc.fileKey), mimeType: doc.mimeType, fileName: doc.fileName };
    } catch {
      throw new NotFoundException('Belge dosyası bulunamadı.');
    }
  }

  /** Belgeyi kaldırır; kapanmış geri çağırmanın belgesi silinemez. */
  async removeDocument(access: Access, id: string, docId: string) {
    requireAny(access, ['STOCK_MANAGE']);
    const key = await this.db.run(access, async (tx) => {
      await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "stock_recalls" WHERE "id" = ${id}::uuid FOR UPDATE`);
      const r = await this.recallFor(tx, access, id, true);
      const d = await tx.stockRecallDocument.findUnique({ where: { id: docId } });
      if (!d || d.recallId !== id) throw new NotFoundException('Belge bulunamadı.');
      if (r.status !== 'OPEN') throw new ConflictException({ statusCode: 409, code: 'RECALL_CLOSED', message: 'Kapanmış geri çağırmanın belgesi silinemez.' });
      await tx.stockRecallDocument.delete({ where: { id: docId } });
      await audit(tx, access, { action: 'stock.recall_document_removed', entityType: 'STOCK_RECALL', entityId: id, meta: { product: r.product.name, lotNo: r.lotNo, fileName: d.fileName } });
      return d.fileKey;
    });
    await this.docs.remove(key);
  }

  // ---------------------------------------------------------------------------
  // Gelen geri çağırmada depo sayımı ve onayı (dört göz)
  // ---------------------------------------------------------------------------

  /** Şube, geri çağrılan partinin deposunda kalan miktarı sayar (yeniden sayım öncekini değiştirir). */
  count(access: Access, recallId: string, dto: RecallCountDto) {
    return this.db.run(access, async (tx) => {
      requireAny(access, COUNTERS);
      await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "stock_recalls" WHERE "id" = ${recallId}::uuid FOR UPDATE`);
      const r = await tx.stockRecall.findUnique({ where: { id: recallId }, select: { id: true, status: true, lotNo: true, product: { select: { name: true } } } });
      if (!r) throw new NotFoundException('Geri çağırma bulunamadı.');
      const lot = await tx.stockLot.findUnique({ where: { id: dto.lotId }, select: { id: true, recallId: true, branchId: true, warehouseId: true, remaining: true, warehouse: { select: { name: true } } } });
      if (!lot || lot.recallId !== r.id) throw new NotFoundException('Parti bu geri çağırmada bulunamadı.');
      await coveredBranch(tx, access, lot.branchId, COUNTERS);
      if (r.status !== 'OPEN') throw new ConflictException('Kapanmış geri çağırmada sayım girilemez.');
      const existing = await tx.stockRecallCount.findUnique({ where: { recallId_lotId: { recallId, lotId: lot.id } } });
      if (existing?.confirmedAt) throw new ConflictException({ statusCode: 409, code: 'COUNT_CONFIRMED', message: 'Bu deponun sayımı onaylandı; yeniden sayılamaz.' });
      const name = await actorName(tx, access);
      const counted = new Prisma.Decimal(dto.countedQuantity);
      const data = { systemQuantity: lot.remaining, countedQuantity: counted, note: dto.note?.trim() || null, countedById: access.userId, countedByName: name, countedAt: new Date() };
      await tx.stockRecallCount.upsert({
        where: { recallId_lotId: { recallId, lotId: lot.id } },
        create: { accountId: access.accountId, recallId, lotId: lot.id, branchId: lot.branchId, warehouseId: lot.warehouseId, ...data },
        update: data,
      });
      await audit(tx, access, {
        action: 'stock.recall_counted',
        entityType: 'STOCK_RECALL',
        entityId: recallId,
        meta: { branchId: lot.branchId, product: r.product.name, lotNo: r.lotNo, warehouse: lot.warehouse.name, system: Number(lot.remaining), counted: Number(counted), recount: !!existing },
      });
      return this.recallDetailIn(tx, access, recallId);
    });
  }

  /**
   * Sayımı onaylar (sayan kişi onaylayamaz). Sayılan ile partinin şu anki kalanı
   * arasındaki fark partiye sayım düzeltmesi olarak yazılır.
   */
  confirmCount(access: Access, recallId: string, countId: string) {
    return this.db
      .run(access, async (tx) => {
        requireAny(access, ['STOCK_MANAGE']);
        await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "stock_recalls" WHERE "id" = ${recallId}::uuid FOR UPDATE`);
        const r = await tx.stockRecall.findUnique({ where: { id: recallId }, select: { id: true, status: true, lotNo: true, product: { select: { name: true } } } });
        if (!r) throw new NotFoundException('Geri çağırma bulunamadı.');
        const c = await tx.stockRecallCount.findUnique({ where: { id: countId } });
        if (!c || c.recallId !== recallId) throw new NotFoundException('Sayım bulunamadı.');
        const branch = await coveredBranch(tx, access, c.branchId, ['STOCK_MANAGE']);
        if (r.status !== 'OPEN') throw new ConflictException('Kapanmış geri çağırmada sayım onaylanamaz.');
        if (c.confirmedAt) throw new ConflictException('Bu sayım zaten onaylandı.');
        if (c.countedById && c.countedById === access.userId) {
          throw new ConflictException({ statusCode: 409, code: 'FOUR_EYES', message: 'Sayımı giren kişi onaylayamaz; ikinci bir yetkili onaylamalı.' });
        }
        await lockProducts(tx, [(await tx.stockLot.findUniqueOrThrow({ where: { id: c.lotId }, select: { productId: true } })).productId]);
        const lot = await tx.stockLot.findUniqueOrThrow({ where: { id: c.lotId }, select: { id: true, remaining: true, productId: true, warehouseId: true } });
        const name = await actorName(tx, access);
        const diff = c.countedQuantity.sub(lot.remaining);
        if (!diff.isZero()) {
          const day = new Date(`${stockReportDay([branch])}T00:00:00Z`);
          await this.ledger.post(
            tx,
            { accountId: access.accountId, userId: access.userId, name },
            [{ warehouseId: lot.warehouseId, productId: lot.productId, type: 'COUNT_CORRECTION', quantity: diff, businessDate: day, sourceType: 'STOCK_RECALL_COUNT', sourceId: c.id, note: `Geri çağırma sayımı (${r.lotNo})`, lotId: lot.id }],
            { allowNegative: true },
          );
        }
        await tx.stockRecallCount.update({ where: { id: c.id }, data: { confirmedById: access.userId, confirmedByName: name, confirmedAt: new Date() } });
        await audit(tx, access, {
          action: 'stock.recall_count_confirmed',
          entityType: 'STOCK_RECALL',
          entityId: recallId,
          meta: { branchId: c.branchId, product: r.product.name, lotNo: r.lotNo, counted: Number(c.countedQuantity), before: Number(lot.remaining), difference: Number(diff), countedBy: c.countedByName },
        });
        const blocks = diff.isZero() ? { changedBranchIds: [] as string[] } : await syncLotBlocks(tx, access.accountId, { branchIds: [c.branchId] });
        return { out: await this.recallDetailIn(tx, access, recallId), changed: blocks.changedBranchIds };
      })
      .then((res) => {
        this.publishBlocks(res.changed);
        return res.out;
      });
  }

  // ---------------------------------------------------------------------------
  // Satış ekranı parti engeli
  // ---------------------------------------------------------------------------

  /** Görülen şubelerde parti engeliyle kapalı satış ürünleri. */
  lotBlocks(access: Access, q: LotBlockQueryDto) {
    return this.db.run(access, async (tx) => {
      const branches = await visibleBranches(tx, access, STOCK_READERS, { businessId: q.businessId, branchId: q.branchId });
      const marks = await lotBlockMarks(tx, branches.map((b) => b.id));
      const nameOf = new Map(branches.map((b) => [b.id, b.name]));
      return { items: marks.map((m) => ({ id: m.id, branchId: m.branchId, branchName: nameOf.get(m.branchId) ?? '', menuItemId: m.menuItemId, optionId: m.optionId, name: m.name, since: m.createdAt.toISOString() })) };
    });
  }
}
