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
import { actorName, coveredBranch, dbDay, ensureWasteReasons, iso, requireAny, stockBranch, stockReportDay, STOCK_READERS, visibleBranches, workDay } from './stock-common';
import { StockLedger } from './stock-ledger';
import { lockProducts, lockRows } from './stock-locks';
import { lotBlockMarks, syncLotBlocks } from './stock-lot-blocks';
import { daysUntil, estimateRecallSales, expiryState, ExpiryState, normalizeLotNo } from './stock-lots';
import { AddRecallLotsDto, CloseRecallDto, CreateRecallTaskDto, LotBlockQueryDto, LotLeftoverQueryDto, LotQueryDto, OpenRecallDto, QuarantineLotDto, RecallCountDto, RecallQueryDto, ReleaseLotDto, UpdateRecallDto, UpdateRecallTaskDto } from './stock-lots.dto';
import { dailyUseByPair, HORIZON_DAYS, leftoverOf, moveTo } from './stock-lot-leftover';
import { recallChain, withCopies } from './stock-recall-chain';
import { cleanFileName, detectRecallDoc, MAX_RECALL_DOC_BYTES, MAX_RECALL_DOCS, StockRecallDocsStorage } from './stock-recall-docs-storage';
import { tmsg } from '../i18n/msg';
import { trContains } from '../db/tr-search';
import { labelText } from '../i18n/label-text';

/** Yüklenen belge (çok parçalı istekten). */
export interface UploadedDoc {
  buffer: Buffer;
  size: number;
  originalname?: string;
}

type BranchRef = { id: string; businessId: string };
const COUNTERS = ['STOCK_COUNT', 'STOCK_MANAGE'] as const;

export const RECALL_SOURCES = { SUPPLIER: 'Tedarikçi bildirimi', INTERNAL: 'İç kalite kontrol', OFFICIAL: 'Resmî talep' } as const;
export const RECALL_DISPOSITIONS = { WASTED: 'Kalan miktar zayi yazıldı', RETURNED: 'Kalan miktar tedarikçiye iade edildi', RELEASED: 'Sorun yok, parti kullanıma açıldı', SPLIT: 'Kalan miktar imha ve iade arasında bölündü' } as const;
const MAX_RECALL_TASKS = 50;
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
  product: { select: { id: true, name: true, code: true, lastCost: true, expiryWarnDays: true, unitId: true, unit: { select: { abbreviation: true } } } },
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

  /**
   * Bugünkü kullanım hızıyla son gününe kadar bitmeyecek partiler: ne kadarı
   * kalır, tutarı, yetişmesi için gereken hız ve kalanı bitirebilecek şube.
   */
  leftover(access: Access, q: LotLeftoverQueryDto) {
    return this.db.run(access, async (tx) => {
      const branches = await visibleBranches(tx, access, STOCK_READERS, { businessId: q.businessId, branchId: q.branchId });
      const today = new Date(`${stockReportDay(branches)}T00:00:00Z`);
      const usable = { remaining: { gt: 0 }, recallId: null, quarantinedAt: null } satisfies Prisma.StockLotWhereInput;
      const near = await tx.stockLot.findMany({
        where: { ...usable, branchId: { in: branches.map((b) => b.id) }, expiryDate: { gte: today, lte: new Date(today.getTime() + HORIZON_DAYS * 86_400_000) } },
        select: { branchId: true, productId: true },
        distinct: ['branchId', 'productId'],
        orderBy: [{ expiryDate: 'asc' }],
        take: LIST_LIMIT,
      });
      const empty = { today: iso(today), horizonDays: HORIZON_DAYS, value: 0, unknown: 0, items: [] };
      if (!near.length) return empty;
      const productIds = [...new Set(near.map((n) => n.productId))];
      // Kalanı bitirebilecek şube, süzgeçteki şubenin dışında da aranır; kişinin gördüğü şubelerle sınırlıdır.
      const all = q.branchId ? await visibleBranches(tx, access, STOCK_READERS, { businessId: branches[0]?.businessId }) : branches;
      const branchOf = new Map([...all, ...branches].map((b) => [b.id, b]));
      const lots = await tx.stockLot.findMany({ where: { ...usable, branchId: { in: branches.map((b) => b.id) }, productId: { in: productIds } }, select: LOT_SELECT });
      const levels = await tx.stockLevel.findMany({ where: { productId: { in: productIds }, warehouse: { branchId: { in: [...branchOf.keys()] } } }, select: { productId: true, quantity: true, warehouse: { select: { branchId: true } } } });
      const stockOf = new Map<string, number>();
      for (const l of levels) {
        const key = `${l.warehouse.branchId}|${l.productId}`;
        stockOf.set(key, (stockOf.get(key) ?? 0) + Number(l.quantity));
      }
      // Hazırlanan ve yoldaki sevkiyat da şubeye girecek: boş yerini o doldurur.
      const coming = new Map<string, number>();
      for (const l of await tx.stockTransferLine.findMany({ where: { targetProductId: { in: productIds }, transfer: { status: { in: ['PREPARING', 'IN_TRANSIT'] }, targetBranchId: { in: [...branchOf.keys()] } } }, select: { targetProductId: true, targetQuantity: true, transfer: { select: { sourceBranchId: true, targetBranchId: true } } } })) {
        if (l.transfer.sourceBranchId === l.transfer.targetBranchId) continue;
        const key = `${l.transfer.targetBranchId}|${l.targetProductId}`;
        coming.set(key, (coming.get(key) ?? 0) + Number(l.targetQuantity));
      }
      // Hazırlanan sevkiyata konmuş mal ikinci bir şubeye önerilmez; partisi yazılmamışsa önce çıkacak partiden sayılır.
      const promised = new Map<string, number>();
      for (const l of await tx.stockTransferLine.findMany({ where: { productId: { in: productIds }, transfer: { status: 'PREPARING', sourceBranchId: { in: branches.map((b) => b.id) } } }, select: { productId: true, lotId: true, baseQuantity: true, transfer: { select: { sourceBranchId: true, targetBranchId: true } } } })) {
        if (l.transfer.sourceBranchId === l.transfer.targetBranchId) continue;
        const key = l.lotId ?? `${l.transfer.sourceBranchId}|${l.productId}`;
        promised.set(key, (promised.get(key) ?? 0) + Number(l.baseQuantity));
      }
      const ship = new Map((await tx.stockProduct.findMany({ where: { id: { in: productIds } }, select: { id: true, minShipDays: true } })).map((p) => [p.id, p.minShipDays]));
      // Ürünü hiç tutmayan şubenin hızı da yoktur; çift sayısı böyle sınırlı kalır.
      const keys = new Set([...near.map((n) => `${n.branchId}|${n.productId}`), ...stockOf.keys()]);
      const pairs = [...keys].map((k) => {
        const [branchId, productId] = k.split('|');
        const b = branchOf.get(branchId)!;
        return { branchId, productId, businessId: b.businessId, tz: b.tz };
      });
      const use = await dailyUseByPair(tx, pairs);
      const items = [];
      let unknown = 0;
      for (const n of near) {
        const mine = lots.filter((l) => l.branchId === n.branchId && l.product.id === n.productId);
        const perDay = use.get(`${n.branchId}|${n.productId}`) ?? null;
        if (perDay === null) {
          unknown++;
          continue;
        }
        const branch = branchOf.get(n.branchId)!;
        const byId = new Map(mine.map((l) => [l.id, l]));
        for (const x of leftoverOf(mine.map((l) => ({ id: l.id, remaining: Number(l.remaining), daysLeft: l.expiryDate ? daysUntil(l.expiryDate, today) : null })), perDay)) {
          const l = byId.get(x.lotId)!;
          const lot = this.view(l, today, DEFAULT_SOON_DAYS, branch.name, access.coversBranch('STOCK_VIEW', branch));
          items.push({
            id: lot.id, lotNo: lot.lotNo, expiryDate: lot.expiryDate, daysLeft: lot.daysLeft!, product: { ...lot.product, unitId: l.product.unitId }, warehouse: lot.warehouse, branch: lot.branch,
            remaining: Number(l.remaining),
            leftover: x.quantity,
            value: lot.value === null ? null : valueOf(new Prisma.Decimal(x.quantity), l.product.lastCost),
            perDay,
            neededPerDay: x.neededPerDay,
            moveTo: null as { branch: { id: string; name: string }; quantity: number; perDay: number } | null,
          });
        }
      }
      items.sort((a, b) => a.daysLeft - b.daysLeft || (b.value ?? 0) - (a.value ?? 0));
      // Şubenin boş yeri bir kez dağıtılır: son günü yakın partiye önerilen, sonrakinden düşülür.
      for (const i of items) {
        const productId = i.product.id;
        const businessId = branchOf.get(i.branch.id)!.businessId;
        const others = pairs
          .filter((p) => p.productId === productId && p.branchId !== i.branch.id && p.businessId === businessId)
          .map((p) => ({ branchId: p.branchId, perDay: use.get(`${p.branchId}|${productId}`) ?? 0, stock: Math.max(0, stockOf.get(`${p.branchId}|${productId}`) ?? 0) + (coming.get(`${p.branchId}|${productId}`) ?? 0) }));
        let left = i.leftover;
        for (const key of [i.id, `${i.branch.id}|${productId}`]) {
          const taken = Math.min(left, promised.get(key) ?? 0);
          if (taken) promised.set(key, promised.get(key)! - taken);
          left = Math.round((left - taken) * 10_000) / 10_000;
        }
        if (left <= 0) continue;
        const move = moveTo(left, i.daysLeft, ship.get(productId) ?? null, others);
        if (!move) continue;
        const key = `${move.branchId}|${productId}`;
        coming.set(key, (coming.get(key) ?? 0) + move.quantity);
        i.moveTo = { branch: { id: move.branchId, name: branchOf.get(move.branchId)!.name }, quantity: move.quantity, perDay: move.perDay };
      }
      return { ...empty, value: items.reduce((s, i) => s + (i.value ?? 0), 0), unknown, items };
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
          typeLabel: m ? (labelText(MOVEMENT_TYPES[m.type as MovementType]?.label) ?? m.type) : '',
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
      const recallIds = rows.map((r) => r.id);
      const lots = await tx.stockLot.findMany({ where: { recallId: { in: recallIds } }, select: { id: true, recallId: true, remaining: true } });
      const made = new Set((await tx.stockRecallLot.findMany({ where: { recallId: { in: recallIds }, produced: true }, select: { recallId: true, lotId: true } })).map((x) => `${x.recallId}|${x.lotId}`));
      const todo = new Map((await tx.stockRecallTask.groupBy({ by: ['recallId'], where: { recallId: { in: recallIds }, doneAt: null }, _count: { _all: true } })).map((x) => [x.recallId, x._count._all]));
      const openCount = await tx.stockRecall.count({ where: { OR: [{ businessId: { in: businessIds } }, { id: { in: incoming } }], status: 'OPEN' } });
      return {
        openCount,
        /** Kapanışta imha ve iade arasında bölme (`SPLIT`) kabul edilir. */
        acceptsSplit: true,
        canManage: businessIds.some((b) => access.coversBusiness('STOCK_MANAGE', b)),
        items: rows.map((r) => ({
          ...this.recallView(r, access),
          lotCount: lots.filter((l) => l.recallId === r.id).length,
          // Üretilen partiler başka üründür: miktarları geri çağrılan ürününkine eklenmez.
          remaining: lots.some((l) => l.recallId === r.id) ? Number(lots.filter((l) => l.recallId === r.id && !made.has(`${r.id}|${l.id}`)).reduce((s, l) => s.add(l.remaining), ZERO)) : null,
          openTaskCount: todo.get(r.id) ?? 0,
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
      photoRequired: r.photoRequired,
      reportNo: r.reportNo,
      authorityNotifiedOn: r.authorityNotifiedOn ? iso(r.authorityNotifiedOn) : null,
      customersNotifiedOn: r.customersNotifiedOn ? iso(r.customersNotifiedOn) : null,
      /** Bildirim günleri, tutanak ve fotoğraf isteği değiştirilebilir mi. */
      canEdit: access.coversBusiness('STOCK_MANAGE', r.businessId),
      /** Kapatabilir mi: yönetim izni var ve açan kişi değil (dört göz). */
      canClose: r.status === 'OPEN' && access.coversBusiness('STOCK_MANAGE', r.businessId) && (!r.openedById || r.openedById !== access.userId),
      openedByMe: !!r.openedById && r.openedById === access.userId,
    };
  }

  /** Geri çağırmanın kapsadığı partiler: işletmedeki aynı ürün ve parti numarası, ve transferle açılan bütün kopyaları. */
  private async scope(tx: Tx, businessId: string, productId: string, lotNo: string) {
    const roots = await tx.stockLot.findMany({ where: { businessId, productId, lotNo }, select: { id: true } });
    return withCopies(tx, roots.map((r) => r.id));
  }

  /** Üretilen partileri (ve kopyalarını) geri çağırmaya ekler. Başka geri çağırmadaki parti orada kalır, burada da yazılır. */
  private async attachProduced(tx: Tx, accountId: string, recallId: string, lotIds: string[], name: string) {
    if (!lotIds.length) return;
    await tx.stockRecallLot.createMany({ data: lotIds.map((lotId) => ({ accountId, recallId, lotId, produced: true, addedByName: name })), skipDuplicates: true });
    await tx.stockLot.updateMany({ where: { id: { in: lotIds }, recallId: null }, data: { recallId } });
  }

  /** Zincirdeki üretilmiş partiler. */
  private async producedIds(tx: Tx, baseIds: string[]) {
    return [...(await recallChain(tx, baseIds)).lots.values()].filter((l) => l.produced).map((l) => l.lotId);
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
      const before = await this.scope(tx, dto.businessId, product.id, lotNo);
      const affected = await tx.stockLot.findMany({ where: { id: { in: dto.includeProduced ? [...before, ...(await this.producedIds(tx, before))] : before } }, select: { productId: true } });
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
          photoRequired: dto.photoRequired ?? false,
          openedById: access.userId,
          openedByName: name,
        },
      });
      const ids = await this.scope(tx, dto.businessId, product.id, lotNo);
      // Başka geri çağırmaya üretimle girmiş parti, bu geri çağırma kapanınca oraya döner.
      const taken = await tx.stockLot.findMany({ where: { id: { in: ids }, recallId: { not: null } }, select: { id: true, recallId: true } });
      for (const other of new Set(taken.map((l) => l.recallId!))) {
        const o = await tx.stockRecall.findUniqueOrThrow({ where: { id: other }, select: { businessId: true, productId: true, lotNo: true } });
        const base = new Set(await this.scope(tx, o.businessId, o.productId, o.lotNo));
        await tx.stockRecallLot.createMany({ data: taken.filter((l) => l.recallId === other).map((l) => ({ accountId: access.accountId, recallId: other, lotId: l.id, produced: !base.has(l.id), addedByName: name })), skipDuplicates: true });
      }
      await tx.stockLot.updateMany({ where: { id: { in: ids } }, data: { recallId: recall.id } });
      if (dto.includeProduced) {
        const produced = await this.producedIds(tx, ids);
        await this.attachProduced(tx, access.accountId, recall.id, produced, name);
        ids.push(...produced);
      }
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
    const rows = await tx.stockRecallLot.findMany({ where: { recallId: r.id } });
    const rowOf = new Map(rows.map((x) => [x.lotId, x]));
    const base = await this.scope(tx, r.businessId, r.productId, r.lotNo);
    const own = r.status === 'OPEN' ? (await tx.stockLot.findMany({ where: { recallId: r.id }, select: { id: true } })).map((l) => l.id) : base;
    const ids = [...new Set([...own, ...rows.map((x) => x.lotId)])];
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
        /** Geri çağrılan malzemeden üretildi. */
        produced: rowOf.get(l.id)?.produced ?? false,
        /** Kapanışta imha ve iade edilen miktar (partinin stok birimi). */
        wastedQuantity: visible ? num(rowOf.get(l.id)?.wastedQuantity ?? null) : null,
        returnedQuantity: visible ? num(rowOf.get(l.id)?.returnedQuantity ?? null) : null,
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
    const salesImpact = await this.salesImpact(tx, r.businessId, r.productId, lots.filter((l) => !rowOf.get(l.id)?.produced && branchOf.has(l.branchId) && access.coversBranch('STOCK_VIEW', branchOf.get(l.branchId)!)).map((l) => ({ id: l.id, businessId: l.businessId })));
    return {
      recall: this.recallView(r, access),
      lots: lotRows,
      branchCount: new Set(lots.map((l) => l.branchId)).size,
      /** Geri çağrılan ürünün kalanı; üretilen partiler başka üründür, `lots` içinde ayrı görünür. */
      remaining: Number(lots.filter((l) => !rowOf.get(l.id)?.produced).reduce((s, l) => s.add(l.remaining), ZERO)),
      productionChain: await this.chainView(tx, access, r, base, branchOf),
      tasks: (await tx.stockRecallTask.findMany({ where: { recallId: r.id }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })).map((x) => ({
        id: x.id,
        title: x.title,
        dueOn: x.dueOn ? iso(x.dueOn) : null,
        done: !!x.doneAt,
        doneAt: x.doneAt?.toISOString() ?? null,
        doneByName: x.doneByName,
        createdByName: x.createdByName,
        late: !x.doneAt && !!x.dueOn && x.dueOn.getTime() < today.getTime(),
      })),
      canManageTasks: manages,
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

  /** Geri çağrılan partinin girdiği üretimler ve onlardan çıkan partiler (zincir halinde). */
  private async chainView(tx: Tx, access: Access, r: { id: string; status: string; businessId: string }, base: string[], branchOf: Map<string, { id: string; name: string }>) {
    const chain = await recallChain(tx, base);
    const nodes = [...chain.lots.values()].filter((n) => n.produced);
    const orders = await tx.productionWorkOrder.findMany({ where: { id: { in: chain.workOrderIds } }, select: { id: true, no: true, branchId: true, productId: true, producedQuantity: true, status: true }, orderBy: [{ createdAt: 'asc' }] });
    // Parçalamalar da üretim kaynağıyla yazılır; zincirdeki kimliklerin bir kısmı onlardır.
    const cuttings = await tx.stockCutting.findMany({ where: { id: { in: chain.workOrderIds } }, select: { id: true, no: true, outputWarehouseId: true, status: true, lines: { where: { lotNo: null }, orderBy: { sortOrder: 'asc' }, select: { productId: true, baseQuantity: true, baseUnitId: true } } }, orderBy: [{ createdAt: 'asc' }] });
    const cuttingOf = new Map(cuttings.map((c) => [c.id, { id: c.id, no: c.no }]));
    // Parça, girdinin değil ürün deposunun şubesinde aranır.
    const outputs = new Map((await tx.stockWarehouse.findMany({ where: { id: { in: cuttings.map((c) => c.outputWarehouseId) } }, select: { id: true, name: true, branchId: true } })).map((w) => [w.id, w]));
    const pieceIds = cuttings.flatMap((c) => c.lines);
    const pieceUnits = new Map((await tx.stockUnit.findMany({ where: { id: { in: pieceIds.map((l) => l.baseUnitId) } }, select: { id: true, abbreviation: true } })).map((u) => [u.id, u.abbreviation]));
    const products = new Map((await tx.stockProduct.findMany({ where: { id: { in: [...orders, ...pieceIds].map((o) => o.productId) } }, select: { id: true, name: true, trackLots: true, unit: { select: { abbreviation: true } } } })).map((p) => [p.id, p]));
    const lots = await tx.stockLot.findMany({ where: { id: { in: nodes.map((n) => n.lotId) } }, select: LOT_SELECT, orderBy: { createdAt: 'asc' } });
    const orderOf = new Map(orders.map((o) => [o.id, o]));
    const traced = new Set(nodes.flatMap((n) => n.workOrderIds));
    const canAdd = r.status === 'OPEN' && access.coversBusiness('STOCK_MANAGE', r.businessId);
    const orderView = (o: (typeof orders)[number]) => ({ id: o.id, no: o.no });
    return {
      lots: lots.map((l) => {
        const node = chain.lots.get(l.id)!;
        const visible = branchOf.has(l.branchId);
        return {
          lotId: l.id,
          lotNo: l.lotNo,
          product: { id: l.product.id, name: l.product.name, unit: l.product.unit.abbreviation },
          branchName: visible ? branchOf.get(l.branchId)!.name : null,
          warehouseName: visible ? l.warehouse.name : null,
          expiryDate: l.expiryDate ? iso(l.expiryDate) : null,
          received: visible ? num(l.receivedQuantity) : null,
          remaining: visible ? num(l.remaining) : null,
          visible,
          transferred: !!l.parentLotId,
          viaLotIds: node.viaLotIds,
          workOrders: visible ? node.workOrderIds.map((id) => orderOf.get(id)).filter((o) => !!o).map((o) => orderView(o!)) : [],
          cuttings: visible ? node.workOrderIds.flatMap((id) => cuttingOf.get(id) ?? []) : [],
          /** Bu geri çağırmayla kullanımdan çekildi. */
          inRecall: l.recallId === r.id,
          /** Başka bir geri çağırmayla kullanımdan çekilmiş. */
          otherRecall: !!l.recallId && l.recallId !== r.id,
          canAdd: canAdd && l.recallId !== r.id,
        };
      }),
      /** Çıktısı parti takipli olmadığı için izi süren üretimler: ürün elle aranmalı. */
      untracked: orders
        .filter((o) => !traced.has(o.id) && branchOf.has(o.branchId) && products.get(o.productId)?.trackLots === false)
        .map((o) => ({ workOrder: orderView(o), branchName: branchOf.get(o.branchId)!.name, product: { id: o.productId, name: products.get(o.productId)!.name, unit: products.get(o.productId)!.unit.abbreviation }, producedQuantity: Number(o.producedQuantity) })),
      /** Parçalamadan çıkan parti takipsiz parçalar: bunlar da elle aranmalı. */
      untrackedPieces: cuttings
        .map((c) => ({ ...c, output: outputs.get(c.outputWarehouseId)! }))
        .filter((c) => c.status === 'DONE' && branchOf.has(c.output.branchId))
        .flatMap((c) => c.lines.map((l) => ({ cutting: { id: c.id, no: c.no }, branchName: branchOf.get(c.output.branchId)!.name, warehouseName: c.output.name, product: { id: l.productId, name: products.get(l.productId)!.name, unit: pieceUnits.get(l.baseUnitId)! }, quantity: Number(l.baseQuantity) }))),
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
   *  - SPLIT: her partinin kalanı imha ve iade arasında bölünür; toplam kalana eşit değilse kapanmaz.
   */
  close(access: Access, id: string, dto: CloseRecallDto) {
    return this.db
      .run(access, async (tx) => {
      requireAny(access, ['STOCK_MANAGE']);
      await lockRows(tx, 'stock_recalls', [id]);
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
      const rowOf = new Map((await tx.stockRecallLot.findMany({ where: { recallId: r.id } })).map((x) => [x.lotId, x]));
      const plan = this.closePlan(dto, lots, rowOf);
      if (r.photoRequired && dto.disposition !== 'RELEASED' && !(await tx.stockRecallDocument.count({ where: { recallId: r.id, mimeType: { startsWith: 'image/' } } }))) {
        throw new ConflictException({ statusCode: 409, code: 'RECALL_PHOTO_REQUIRED', message: 'Bu geri çağırmada fotoğraf isteniyor; imha ya da iadenin fotoğrafını ekleyip yeniden deneyin.' });
      }
      let disposed: Dec = ZERO;
      if (dto.disposition !== 'RELEASED') {
        const branches = await visibleBranches(tx, access, STOCK_READERS, { includeArchived: true });
        const noteOf = (key: 'WASTED' | 'RETURNED') => `Geri çağırma (${r.lotNo}): ${dto.note?.trim() || RECALL_DISPOSITIONS[key]}`.slice(0, 300);
        const reasonsByBusiness = new Map<string, string>();
        for (const l of lots) {
          const { wasted, returned } = plan.get(l.id)!;
          // Zayi, partinin bulunduğu şubenin süren iş gününe yazılır.
          const day = dbDay(workDay(branches.find((b) => b.id === l.branchId) ?? (await stockBranch(tx, l.branchId))));
          if (wasted.gt(0)) {
            const note = noteOf('WASTED');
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
              [{ warehouseId: l.warehouseId, productId: l.productId, type: 'WASTE', quantity: wasted.neg(), businessDate: day, sourceType: 'WASTE', sourceId: wasteId, reasonCode: reasonsByBusiness.get(l.businessId), note, lotId: l.id }],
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
                quantity: wasted,
                unitId: l.product.unitId,
                baseQuantity: wasted,
                costAmount: valueOf(wasted, l.product.lastCost),
                note,
                createdById: access.userId,
                createdByName: name,
              },
            });
          }
          if (returned.gt(0)) {
            await this.ledger.post(
              tx,
              actor,
              [{ warehouseId: l.warehouseId, productId: l.productId, type: 'ADJUSTMENT', quantity: returned.neg(), businessDate: day, sourceType: 'STOCK_RECALL', sourceId: r.id, reasonCode: 'OTHER', note: noteOf('RETURNED'), lotId: l.id }],
              { allowNegative: true },
            );
          }
          // Üretilen partiler başka üründür; geri çağrılan ürünün toplamına girmez.
          if (!rowOf.get(l.id)?.produced) disposed = disposed.add(wasted).add(returned);
        }
      }
      for (const l of lots) {
        const { wasted, returned } = plan.get(l.id)!;
        const data = { wastedQuantity: wasted, returnedQuantity: returned };
        await tx.stockRecallLot.upsert({ where: { recallId_lotId: { recallId: r.id, lotId: l.id } }, create: { accountId: access.accountId, recallId: r.id, lotId: l.id, addedByName: name, ...data }, update: data });
      }
      await tx.stockLot.updateMany({ where: { recallId: r.id }, data: { recallId: null } });
      // Parti süren başka bir geri çağırmaya da girmişse kullanıma açılmaz, oraya geçer.
      const others = await tx.stockRecallLot.findMany({ where: { lotId: { in: lots.map((l) => l.id) }, recallId: { not: r.id }, recall: { status: 'OPEN' } }, select: { lotId: true, recallId: true }, orderBy: { createdAt: 'asc' } });
      for (const o of others) await tx.stockLot.updateMany({ where: { id: o.lotId, recallId: null }, data: { recallId: o.recallId } });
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

  /** Kapanışta her partinin imha ve iade miktarı. Bölmede her partinin toplamı kalanına eşit olmalı. */
  private closePlan(dto: CloseRecallDto, lots: { id: string; lotNo: string; remaining: Dec }[], rowOf: Map<string, { produced: boolean }>) {
    const plan = new Map<string, { wasted: Dec; returned: Dec }>();
    if (dto.disposition !== 'SPLIT') {
      if (dto.split?.length) throw new BadRequestException('İmha ve iade miktarları yalnız bölünen sonuçta yazılır.');
      for (const l of lots) {
        const rest = l.remaining.gt(0) ? l.remaining : ZERO;
        plan.set(l.id, { wasted: dto.disposition === 'WASTED' ? rest : ZERO, returned: dto.disposition === 'RETURNED' ? rest : ZERO });
      }
      return plan;
    }
    const given = new Map((dto.split ?? []).map((s) => [s.lotId, s]));
    if (given.size !== (dto.split?.length ?? 0) || [...given.keys()].some((id) => !lots.some((l) => l.id === id))) throw new BadRequestException('Bölünen miktarlarda bu geri çağırmanın partileri birer kez yazılmalı.');
    const wrong = [];
    for (const l of lots) {
      const s = given.get(l.id);
      const wasted = new Prisma.Decimal(s?.wasted ?? 0);
      const returned = new Prisma.Decimal(s?.returned ?? 0);
      plan.set(l.id, { wasted, returned });
      const rest = l.remaining.gt(0) ? l.remaining : ZERO;
      if (s?.released) {
        if (!rowOf.get(l.id)?.produced) throw new BadRequestException('Bölünen sonuçta yalnız üretilen parti kullanıma açılabilir.');
        if (wasted.add(returned).isZero()) continue;
      }
      if (s?.released || !wasted.add(returned).eq(rest)) wrong.push({ lotId: l.id, lotNo: l.lotNo, expected: Number(rest), given: Number(wasted.add(returned)) });
    }
    if (wrong.length) throw new ConflictException({ statusCode: 409, code: 'RECALL_SPLIT_MISMATCH', message: tmsg('{sayi} partide imha ve iade toplamı kalan miktara eşit değil; geri çağırma kapatılmadı.', { sayi: wrong.length }), lots: wrong });
    return plan;
  }

  // ---------------------------------------------------------------------------
  // Zincir, bildirim ve yapılacaklar
  // ---------------------------------------------------------------------------

  /** Zincirdeki üretilmiş partileri de kullanımdan çeker. Parti verilmezse zincirin tamamı alınır. */
  addLots(access: Access, id: string, dto: AddRecallLotsDto) {
    return this.db
      .run(access, async (tx) => {
        requireAny(access, ['STOCK_MANAGE']);
        await lockRows(tx, 'stock_recalls', [id]);
        const r = await this.recallFor(tx, access, id, true, 'Bu geri çağırmayı değiştirme yetkiniz yok.');
        if (!access.coversBusiness('STOCK_MANAGE', r.businessId)) throw new ForbiddenException('Bu geri çağırmayı değiştirme yetkiniz yok.');
        if (r.status !== 'OPEN') throw new ConflictException({ statusCode: 409, code: 'RECALL_CLOSED', message: 'Kapanmış geri çağırmaya parti eklenemez.' });
        const pick = async () => {
          const produced = await this.producedIds(tx, await this.scope(tx, r.businessId, r.productId, r.lotNo));
          if (dto.lotIds?.some((x) => !produced.includes(x))) throw new BadRequestException({ statusCode: 400, code: 'LOT_NOT_IN_CHAIN', message: 'Seçilen parti bu geri çağırmanın üretim zincirinde değil.' });
          return dto.lotIds ? withCopies(tx, dto.lotIds) : produced;
        };
        await lockProducts(tx, (await tx.stockLot.findMany({ where: { id: { in: await pick() } }, select: { productId: true } })).map((l) => l.productId));
        const ids = await pick();
        const had = await tx.stockRecallLot.count({ where: { recallId: id, lotId: { in: ids } } });
        await this.attachProduced(tx, access.accountId, id, ids, await actorName(tx, access));
        if (ids.length > had) await audit(tx, access, { action: 'stock.recall_lots_added', entityType: 'STOCK_RECALL', entityId: id, meta: { product: r.product.name, lotNo: r.lotNo, lotCount: ids.length - had } });
        const blocks = await syncLotBlocks(tx, access.accountId, { branchIds: await this.lotBranchIds(tx, ids) });
        return { out: await this.recallDetailIn(tx, access, id), changed: blocks.changedBranchIds };
      })
      .then((res) => {
        this.publishBlocks(res.changed);
        return res.out;
      });
  }

  /** Bildirim günleri, tutanak numarası ve fotoğraf isteği. Kapanmış geri çağırmada fotoğraf isteği değişmez. */
  updateRecall(access: Access, id: string, dto: UpdateRecallDto) {
    return this.db.run(access, async (tx) => {
      requireAny(access, ['STOCK_MANAGE']);
      await lockRows(tx, 'stock_recalls', [id]);
      const r = await this.recallFor(tx, access, id, true, 'Bu geri çağırmayı değiştirme yetkiniz yok.');
      if (!access.coversBusiness('STOCK_MANAGE', r.businessId)) throw new ForbiddenException('Bu geri çağırmayı değiştirme yetkiniz yok.');
      const row = await tx.stockRecall.findUniqueOrThrow({ where: { id } });
      const today = stockReportDay(await visibleBranches(tx, access, STOCK_READERS, { businessId: r.businessId, includeArchived: true }));
      const data: Prisma.StockRecallUncheckedUpdateInput = {};
      const changed: Record<string, [unknown, unknown]> = {};
      for (const key of ['authorityNotifiedOn', 'customersNotifiedOn'] as const) {
        const value = dto[key];
        const old = row[key] ? iso(row[key]!) : null;
        if (value === undefined || value === old) continue;
        if (value && value > today) throw new BadRequestException('Bildirim günü bugünden sonra olamaz.');
        data[key] = value ? new Date(`${value}T00:00:00Z`) : null;
        changed[key] = [old, value];
      }
      const reportNo = dto.reportNo === undefined ? undefined : dto.reportNo?.trim() || null;
      if (reportNo !== undefined && reportNo !== row.reportNo) {
        data.reportNo = reportNo;
        changed.reportNo = [row.reportNo, reportNo];
      }
      if (dto.photoRequired !== undefined && dto.photoRequired !== row.photoRequired) {
        if (r.status !== 'OPEN') throw new ConflictException({ statusCode: 409, code: 'RECALL_CLOSED', message: 'Kapanmış geri çağırmada fotoğraf isteği değiştirilemez.' });
        data.photoRequired = dto.photoRequired;
        changed.photoRequired = [row.photoRequired, dto.photoRequired];
      }
      if (Object.keys(data).length) {
        await tx.stockRecall.update({ where: { id }, data });
        await audit(tx, access, { action: 'stock.recall_updated', entityType: 'STOCK_RECALL', entityId: id, meta: { product: r.product.name, lotNo: r.lotNo, changed } });
      }
      return this.recallDetailIn(tx, access, id);
    });
  }

  addTask(access: Access, id: string, dto: CreateRecallTaskDto) {
    return this.db.run(access, async (tx) => {
      requireAny(access, ['STOCK_MANAGE']);
      await lockRows(tx, 'stock_recalls', [id]);
      const r = await this.recallFor(tx, access, id, true, 'Bu geri çağırmayı değiştirme yetkiniz yok.');
      if ((await tx.stockRecallTask.count({ where: { recallId: id } })) >= MAX_RECALL_TASKS) throw new ConflictException(tmsg('Bir geri çağırmaya en çok {sayi} yapılacak iş yazılabilir.', { sayi: MAX_RECALL_TASKS }));
      const title = this.taskTitle(dto.title);
      await tx.stockRecallTask.create({ data: { accountId: access.accountId, recallId: id, title, dueOn: dto.dueOn ? new Date(`${dto.dueOn}T00:00:00Z`) : null, createdByName: await actorName(tx, access) } });
      await audit(tx, access, { action: 'stock.recall_task_added', entityType: 'STOCK_RECALL', entityId: id, meta: { product: r.product.name, lotNo: r.lotNo, title } });
      return this.recallDetailIn(tx, access, id);
    });
  }

  updateTask(access: Access, id: string, taskId: string, dto: UpdateRecallTaskDto) {
    return this.db.run(access, async (tx) => {
      requireAny(access, ['STOCK_MANAGE']);
      const { r, task } = await this.taskFor(tx, access, id, taskId);
      const data: Prisma.StockRecallTaskUncheckedUpdateInput = {};
      if (dto.title !== undefined) data.title = this.taskTitle(dto.title);
      if (dto.dueOn !== undefined) data.dueOn = dto.dueOn ? new Date(`${dto.dueOn}T00:00:00Z`) : null;
      const flip = dto.done !== undefined && dto.done !== !!task.doneAt;
      if (flip) {
        data.doneAt = dto.done ? new Date() : null;
        data.doneByName = dto.done ? await actorName(tx, access) : null;
      }
      if (Object.keys(data).length) {
        await tx.stockRecallTask.update({ where: { id: taskId }, data });
        await audit(tx, access, { action: 'stock.recall_task_updated', entityType: 'STOCK_RECALL', entityId: id, meta: { product: r.product.name, lotNo: r.lotNo, title: data.title ?? task.title, ...(flip ? { done: dto.done } : {}) } });
      }
      return this.recallDetailIn(tx, access, id);
    });
  }

  removeTask(access: Access, id: string, taskId: string) {
    return this.db.run(access, async (tx) => {
      requireAny(access, ['STOCK_MANAGE']);
      const { r, task } = await this.taskFor(tx, access, id, taskId);
      if (r.status !== 'OPEN') throw new ConflictException({ statusCode: 409, code: 'RECALL_CLOSED', message: 'Kapanmış geri çağırmanın yapılacak işi silinemez.' });
      await tx.stockRecallTask.delete({ where: { id: taskId } });
      await audit(tx, access, { action: 'stock.recall_task_removed', entityType: 'STOCK_RECALL', entityId: id, meta: { product: r.product.name, lotNo: r.lotNo, title: task.title } });
      return this.recallDetailIn(tx, access, id);
    });
  }

  private taskTitle(raw: string) {
    const title = raw.trim();
    if (title.length < 2) throw new BadRequestException('Yapılacak işi yazın (en az 2 karakter).');
    return title;
  }

  private async taskFor(tx: Tx, access: Access, id: string, taskId: string) {
    await lockRows(tx, 'stock_recalls', [id]);
    const r = await this.recallFor(tx, access, id, true, 'Bu geri çağırmayı değiştirme yetkiniz yok.');
    const task = await tx.stockRecallTask.findUnique({ where: { id: taskId } });
    if (!task || task.recallId !== id) throw new NotFoundException('Yapılacak iş bulunamadı.');
    return { r, task };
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
  private async recallFor(tx: Tx, access: Access, id: string, manage: boolean, denied = 'Bu geri çağırmanın belgelerini yönetme yetkiniz yok.') {
    const r = await tx.stockRecall.findUnique({ where: { id }, select: { id: true, businessId: true, productId: true, status: true, lotNo: true, product: { select: { name: true } } } });
    if (!r) throw new NotFoundException('Geri çağırma bulunamadı.');
    const branches = await visibleBranches(tx, access, STOCK_READERS, { includeArchived: true });
    // Kapanınca partiler geri çağırmadan ayrılır; hangi şubelerde olduğu kapanış kaydından okunur.
    const lotBranches = await tx.stockLot.findMany({ where: { OR: [{ recallId: r.id }, { recallLots: { some: { recallId: r.id } } }] }, select: { branchId: true, businessId: true }, distinct: ['branchId'] });
    const ids = new Set(branches.map((b) => b.id));
    if (!branches.some((b) => b.businessId === r.businessId) && !lotBranches.some((l) => ids.has(l.branchId))) throw new NotFoundException('Geri çağırma bulunamadı.');
    if (manage && !access.coversBusiness('STOCK_MANAGE', r.businessId) && !lotBranches.some((l) => access.coversBranch('STOCK_MANAGE', { id: l.branchId, businessId: l.businessId }))) {
      throw new ForbiddenException(denied);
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
        await lockRows(tx, 'stock_recalls', [id]);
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
      await lockRows(tx, 'stock_recalls', [id]);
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
      await lockRows(tx, 'stock_recalls', [recallId]);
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
        await lockRows(tx, 'stock_recalls', [recallId]);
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
          const day = dbDay(workDay(branch));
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
