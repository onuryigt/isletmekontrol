/**
 * Parçalama: bütün et, karkas ya da bütün balık parçalara ayrılır. Girdi
 * kaynak depodan düşer, parçalar ürün deposuna girer, girdinin maliyeti
 * parçalara dağıtılır, çıkmayan kısım fire olarak yazılır.
 *
 * Hareketler üretimle aynı türde ve `PRODUCTION` kaynağıyla, parçalamanın
 * kimliğiyle yazılır: parti düşümü, geri çağırma zinciri, ortalama maliyet ve
 * stok raporları olduğu gibi çalışır. Geri alma bütün hareketleri ters çevirir.
 *
 * Kilit sırası (`stock-locks`): istek kimliği, belge numarası, ürün kartları.
 */
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import type { Access } from '../access/access';
import { audit } from '../audit/audit';
import { PrismaService, Tx } from '../db/prisma.service';
import { tmsg } from '../i18n/msg';
import { seesCost } from '../stock/cost-access';
import { convertQuantity, Dec, dec, num, roundCost, ZERO } from '../stock/stock';
import { actorName, assertSeesBusiness, coveredBranch, coveredWarehouse, dbDay, documentDay, iso, requireAny, resolveRange, type StockBranch, stockReportDay, unitMap, type UnitRow, unitsFor, visibleBranches } from '../stock/stock-common';
import { type CostChange, StockCostsService } from '../stock/stock-costs.service';
import { MovementInput, StockLedger } from '../stock/stock-ledger';
import { lockProducts } from '../stock/stock-locks';
import { normalizeLotNo, shelfLifeExpiry } from '../stock/stock-lots';
import { requestReused } from '../stock/stock-repeat';
import { allocateCost, comparable, cuttingLotNo, type CuttingProblem, cuttingProblem, percent, wasteOf } from './cutting';
import { type CutFact, excessBranches, excessCuts, HABIT_DAYS } from './cutting-shortfall';
import type { CreateCuttingDto, CuttingQueryDto, CuttingYieldQueryDto } from './cutting.dto';
import { unitCostOf } from './production';
import type { ReasonDto } from './production.dto';
import { PRODUCTION_SOURCE, refuseArchivedWarehouse, refuseBlockedLots, refuseUsedLots } from './production-lots';
import { PRODUCTION_READERS } from './production-setup.service';

const PAGE_SIZE = 50;
/** Bir kerede gösterilen olağan dışı kayıt ve şube. */
const SHOWN_EXCESS = 30;
const INCLUDE = { lines: { orderBy: { sortOrder: 'asc' } } } satisfies Prisma.StockCuttingInclude;
type Row = Prisma.StockCuttingGetPayload<{ include: typeof INCLUDE }>;
type Card = { id: string; name: string };

const PROBLEMS: Record<CuttingProblem, string> = {
  SHARES_PARTIAL: 'Maliyet payını ya bütün parçalara yazın ya da hiçbirine yazmayın.',
  SHARES_TOTAL: 'Parçaların maliyet payları toplamı yüzde 100 olmalı.',
  SHARES_NEEDED: 'Birimi parçalanan ürünle kıyaslanamayan parça var. Bütün parçalara maliyet payı yazın.',
  OUTPUT_EXCEEDS_INPUT: 'Parçaların toplamı parçalanan miktardan fazla olamaz.',
};

const lower = (v?: string | null) => v?.toLowerCase() ?? null;
const text = (v?: string | null) => v?.trim() || null;
/** Kaydı belirleyen alanlar; `force` onaydır, karşılaştırılmaz. Yazılmayan gün boş kalır. */
const contentOf = (d: CreateCuttingDto) => [
  lower(d.sourceWarehouseId), lower(d.outputWarehouseId ?? d.sourceWarehouseId), lower(d.productId), d.quantity, lower(d.unitId), lower(d.lotId), d.day ?? null, text(d.note),
  d.lines.map((l) => [lower(l.productId), l.quantity, lower(l.unitId), l.costShareBp ?? null, text(l.lotNo), l.expiryDate ?? null]),
];

@Injectable()
export class CuttingService {
  constructor(
    private readonly db: PrismaService,
    private readonly ledger: StockLedger,
    private readonly costs: StockCostsService,
  ) {}

  create(access: Access, dto: CreateCuttingDto) {
    return this.db.run(access, async (tx) => {
      requireAny(access, ['PRODUCTION_MANAGE']);
      const requestId = lower(dto.clientRequestId);
      const content = contentOf(dto);
      if (requestId) {
        const { branch } = await coveredWarehouse(tx, access, dto.sourceWarehouseId, ['PRODUCTION_MANAGE']);
        await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`stock-cutting:${access.accountId}:${requestId}`}, 0))`);
        const saved = await tx.stockCutting.findFirst({ where: { requestId }, include: INCLUDE });
        if (saved) {
          if (saved.branchId !== branch.id || JSON.stringify(saved.requestContent) !== JSON.stringify(content)) requestReused();
          return { ...(await this.view(tx, access, [saved]))[0], duplicate: true };
        }
      }
      const { warehouse: source, branch } = await coveredWarehouse(tx, access, dto.sourceWarehouseId, ['PRODUCTION_MANAGE'], { active: true });
      const output = dto.outputWarehouseId ? (await coveredWarehouse(tx, access, dto.outputWarehouseId, ['PRODUCTION_MANAGE'], { active: true })).warehouse : source;
      if (output.businessId !== source.businessId) throw new BadRequestException('Ürün deposu aynı işletmede olmalı.');
      if (dto.force && !access.coversBranch('STOCK_ADJUST', branch)) throw new ForbiddenException('Malzeme yetmeden kaydetmek için stok düzeltme yetkisi gerekir.');
      const day = documentDay(dto.day, branch);

      const inputId = dto.productId.toLowerCase();
      const outputIds = dto.lines.map((l) => l.productId.toLowerCase());
      if (outputIds.includes(inputId)) throw new BadRequestException('Parçalanan ürün parçaların arasında olamaz.');
      if (new Set(outputIds).size !== outputIds.length) throw new BadRequestException('Aynı parça iki kez yazılmış. Miktarlarını toplayıp tek satır yapın.');

      const no = await this.nextNo(tx, source.businessId);
      // Kartlar kilitliyken okunur: maliyet ve stok birimi kayıt bitene kadar değişmez.
      await lockProducts(tx, [inputId, ...outputIds]);
      const cards = new Map(
        (await tx.stockProduct.findMany({
          where: { id: { in: [inputId, ...outputIds] }, businessId: source.businessId },
          select: { id: true, name: true, unitId: true, lastCost: true, lastCostAt: true, trackLots: true, shelfLifeDays: true, archivedAt: true },
        })).map((p) => [p.id, p]),
      );
      const units = await unitMap(tx);
      const card = (id: string) => {
        const p = cards.get(id);
        if (!p) throw new BadRequestException('Ürün ya da depo bulunamadı.');
        if (p.archivedAt) throw new BadRequestException(tmsg('{ad} arşivde; parçalamada kullanılamaz.', { ad: p.name }));
        return p;
      };
      const based = (id: string, quantity: number, unitId: string) => {
        const p = card(id);
        const { from, to } = unitsFor(units, unitId.toLowerCase(), p.unitId, p.name);
        const base = convertQuantity(quantity, from, to);
        if (base.isZero()) throw new BadRequestException(tmsg('{ad}: miktar stok birimine çevrilince 0 kalıyor.', { ad: p.name }));
        return { product: p, base, from, to };
      };
      const input = based(inputId, dto.quantity, dto.unitId);
      const cuts = dto.lines.map((l) => {
        const cut = based(l.productId.toLowerCase(), l.quantity, l.unitId);
        return { ...cut, line: l, shareBp: l.costShareBp ?? null, measured: comparable(cut.from.family, input.to.family) ? convertQuantity(l.quantity, cut.from, input.to) : null };
      });
      const problem = cuttingProblem(input.base, cuts);
      if (problem) throw new BadRequestException({ statusCode: 400, code: `CUTTING_${problem}`, message: PROBLEMS[problem] });
      await refuseBlockedLots(tx, source.id, [{ product: input.product, quantity: input.base, lotId: lower(dto.lotId) }]);

      const known = input.product.lastCost !== null;
      const total = known ? roundCost(input.base.mul(input.product.lastCost!)) : ZERO;
      const costs = allocateCost(total, cuts);
      const name = await actorName(tx, access);
      const lines = cuts.map((c, i) => ({
        ...c,
        cost: costs[i],
        unitCost: known ? unitCostOf(costs[i], c.base) : null,
        lotNo: c.product.trackLots ? (text(c.line.lotNo) ? normalizeLotNo(c.line.lotNo!) : cuttingLotNo(day, no)) : null,
      }));

      const saved = await tx.stockCutting.create({
        data: {
          accountId: access.accountId, businessId: source.businessId, branchId: branch.id, no,
          sourceWarehouseId: source.id, outputWarehouseId: output.id,
          productId: inputId, quantity: dto.quantity, unitId: input.from.id, baseQuantity: input.base, baseUnitId: input.to.id,
          wasteQuantity: wasteOf(input.base, cuts), totalCost: total, costIncomplete: !known, businessDate: day, note: text(dto.note),
          ...(requestId ? { requestId, requestContent: content as Prisma.InputJsonValue } : {}),
          createdById: access.userId, createdByName: name,
        },
      });
      await tx.stockCuttingLine.createMany({
        data: lines.map((l, i) => ({
          accountId: access.accountId, cuttingId: saved.id, sortOrder: i, productId: l.product.id,
          quantity: l.line.quantity, unitId: l.from.id, baseQuantity: l.base, baseUnitId: l.to.id, costShareBp: l.shareBp, cost: l.cost, lotNo: l.lotNo,
        })),
      });

      const common = { businessDate: day, sourceType: PRODUCTION_SOURCE, sourceId: saved.id, note: `Parçalama #${no}${text(dto.note) ? `: ${text(dto.note)}` : ''}`.slice(0, 300) };
      const inputs: MovementInput[] = [
        { ...common, warehouseId: source.id, productId: inputId, type: 'PRODUCTION_CONSUME', quantity: input.base.neg(), enteredQuantity: dec(dto.quantity), enteredUnitId: input.from.id, lotId: lower(dto.lotId) },
        ...lines.map((l): MovementInput => {
          const expiry = l.line.expiryDate ? dbDay(l.line.expiryDate, 'Son kullanma tarihi') : null;
          return {
            ...common, warehouseId: output.id, productId: l.product.id, type: 'PRODUCTION_OUTPUT', quantity: l.base, enteredQuantity: dec(l.line.quantity), enteredUnitId: l.from.id,
            ...(l.unitCost ? { unitCost: l.unitCost } : {}),
            lot: l.lotNo ? { lotNo: l.lotNo, expiryDate: expiry ?? shelfLifeExpiry(day, l.product.shelfLifeDays), expiryComputed: !expiry } : null,
          };
        }),
      ];
      await this.ledger.post(tx, { accountId: access.accountId, userId: access.userId, name }, inputs, { allowNegative: !!dto.force });
      const changes: CostChange[] = [];
      for (const l of lines) {
        // Değeri olmayan parçanın (0 pay) fiyatı ve daha yeni bir alışın fiyatı ezilmez.
        if (!l.unitCost?.gt(0) || (l.product.lastCostAt && l.product.lastCostAt > day)) continue;
        await tx.stockProduct.update({ where: { id: l.product.id }, data: { lastCost: l.unitCost, lastCostAt: day } });
        changes.push({ productId: l.product.id, before: l.product.lastCost, after: l.unitCost });
      }
      await this.costs.afterCostChange(tx, access.accountId, source.businessId, changes);
      await audit(tx, access, {
        action: 'production.cutting_recorded', entityType: 'STOCK_CUTTING', entityId: saved.id,
        meta: { no, product: input.product.name, quantity: Number(input.base), pieces: lines.length, waste: num(saved.wasteQuantity), cost: Number(total), costIncomplete: !known, forced: !!dto.force },
      });
      return (await this.view(tx, access, [await tx.stockCutting.findUniqueOrThrow({ where: { id: saved.id }, include: INCLUDE })]))[0];
    });
  }

  /** İşletmenin sıradaki numarası; aynı anda gelen ikinci kayıt birincinin bitmesini bekler. */
  private async nextNo(tx: Tx, businessId: string): Promise<number> {
    await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`stock-cutting-no:${businessId}`}, 0))`);
    const last = await tx.stockCutting.aggregate({ where: { businessId }, _max: { no: true } });
    return (last._max.no ?? 0) + 1;
  }

  list(access: Access, q: CuttingQueryDto) {
    return this.db.run(access, async (tx) => {
      const { branches, range } = await this.scope(tx, access, q, 31);
      const where: Prisma.StockCuttingWhereInput = {
        branchId: { in: branches.map((b) => b.id) },
        businessDate: { gte: range.from, lte: range.to },
        ...(q.productId ? { productId: q.productId } : {}),
        ...(q.status ? { status: q.status } : {}),
      };
      const page = q.page ?? 1;
      const [rows, total] = await Promise.all([
        tx.stockCutting.findMany({ where, include: INCLUDE, orderBy: [{ businessDate: 'desc' }, { no: 'desc' }], skip: (page - 1) * PAGE_SIZE, take: PAGE_SIZE }),
        tx.stockCutting.count({ where }),
      ]);
      return { from: range.fromDay, to: range.toDay, page, pageSize: PAGE_SIZE, total, canCreate: branches.some((b) => !b.archived && access.coversBranch('PRODUCTION_MANAGE', b)), items: await this.view(tx, access, rows) };
    });
  }

  detail(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      requireAny(access, [...PRODUCTION_READERS]);
      const row = await tx.stockCutting.findUnique({ where: { id }, include: INCLUDE });
      if (!row) throw new NotFoundException('Parçalama bulunamadı.');
      await coveredBranch(tx, access, row.branchId, PRODUCTION_READERS);
      return (await this.view(tx, access, [row]))[0];
    });
  }

  /**
   * Ürün başına verim: geri alınmamış parçalamaların toplam girdisi, ortalama
   * fire ve her parçanın girdiye oranı. Ekran yeni kaydı bununla karşılaştırır.
   * Oranlar o günkü birimlerle hesaplanır; stok birimi sonradan değişse de doğrudur.
   */
  yields(access: Access, q: CuttingYieldQueryDto) {
    return this.db.run(access, async (tx) => {
      const { branches, range } = await this.scope(tx, access, q, 90);
      const chosen = Prisma.sql`c.branch_id = ANY(${branches.map((b) => b.id)}::uuid[]) AND c.status = 'DONE' AND c.business_date BETWEEN ${range.fromDay}::date AND ${range.toDay}::date
        ${q.productId ? Prisma.sql`AND c.product_id = ${q.productId}::uuid` : Prisma.empty}`;
      const inputs = await tx.$queryRaw<{ product_id: string; family: string; count: number; measured: Dec | null; waste: Dec | null }[]>(Prisma.sql`
        SELECT c.product_id::text, u.family::text, count(*)::int AS count,
               SUM(c.base_quantity * u.ratio) FILTER (WHERE c.waste_quantity IS NOT NULL) AS measured, SUM(c.waste_quantity * u.ratio) AS waste
        FROM stock_cuttings c JOIN stock_units u ON u.id = c.base_unit_id
        WHERE ${chosen} GROUP BY 1, 2 ORDER BY 3 DESC, 1 LIMIT 500`);
      const pieces = await tx.$queryRaw<{ product_id: string; family: string; piece_id: string; piece_family: string; count: number; quantity: Dec; input: Dec }[]>(Prisma.sql`
        SELECT c.product_id::text, u.family::text, l.product_id::text AS piece_id, pu.family::text AS piece_family, count(*)::int AS count, SUM(l.base_quantity * pu.ratio) AS quantity, SUM(c.base_quantity * u.ratio) AS input
        FROM stock_cuttings c JOIN stock_units u ON u.id = c.base_unit_id
        JOIN stock_cutting_lines l ON l.cutting_id = c.id JOIN stock_units pu ON pu.id = l.base_unit_id
        WHERE ${chosen} GROUP BY 1, 2, 3, 4 ORDER BY 6 DESC, 3`);
      const names = await this.names(tx, [...inputs.map((i) => i.product_id), ...pieces.map((p) => p.piece_id)]);
      return {
        from: range.fromDay,
        to: range.toDay,
        items: inputs.map((i) => ({
          product: names.get(i.product_id)!,
          cuttings: i.count,
          wastePercent: i.waste && i.measured ? percent(dec(i.waste), dec(i.measured)) : null,
          pieces: pieces
            .filter((p) => p.product_id === i.product_id && p.family === i.family)
            .map((p) => ({ product: names.get(p.piece_id)!, cuttings: p.count, yieldPercent: comparable(p.piece_family, i.family) ? percent(dec(p.quantity), dec(p.input)) : null })),
        })),
      };
    });
  }

  /** Olağandan çok fire veren kayıtlar ve şubeler (`cutting-shortfall.ts`). Şube süzülse de kıyas, kişinin gördüğü bütün şubelerledir. */
  shortfalls(access: Access, q: CuttingYieldQueryDto) {
    return this.db.run(access, async (tx) => {
      const { branches, range } = await this.scope(tx, access, { ...q, branchId: undefined }, 30);
      if (q.branchId && !branches.some((b) => b.id === q.branchId)) await coveredBranch(tx, access, q.branchId, PRODUCTION_READERS);
      const rows = await tx.$queryRaw<(Omit<CutFact, 'id' | 'cost'> & { id: string; no: number; cost: number | null; out_branch: string; ratio: number; unit: string; by: string })[]>(Prisma.sql`
        SELECT c.id::text, c.no, c.branch_id::text AS "branchId", w.branch_id::text AS out_branch, c.product_id::text AS "productId", c.business_date::text AS day,
          (c.base_quantity * u.ratio)::float8 AS input, (c.waste_quantity / c.base_quantity)::float8 AS waste,
          CASE WHEN c.cost_incomplete THEN NULL ELSE c.total_cost::float8 END AS cost, u.ratio::float8 AS ratio, u.abbreviation AS unit, c.created_by_name AS by,
          (SELECT jsonb_object_agg(l.product_id, (l.base_quantity * pu.ratio / (c.base_quantity * u.ratio))::float8) FROM stock_cutting_lines l JOIN stock_units pu ON pu.id = l.base_unit_id WHERE l.cutting_id = c.id) AS pieces
        FROM stock_cuttings c JOIN stock_units u ON u.id = c.base_unit_id JOIN stock_warehouses w ON w.id = c.output_warehouse_id
        WHERE c.branch_id = ANY(${branches.map((b) => b.id)}::uuid[]) AND c.status = 'DONE' AND c.waste_quantity IS NOT NULL AND c.base_quantity > 0
          AND c.business_date BETWEEN ${range.fromDay}::date - ${HABIT_DAYS}::int AND ${range.toDay}::date
          ${q.productId ? Prisma.sql`AND c.product_id = ${q.productId}::uuid` : Prisma.empty}
        ORDER BY c.business_date DESC, c.no DESC LIMIT 50000`);
      const ref = (id: string) => ({ id, businessId: q.businessId });
      const facts = rows.map((r) => ({ ...r, cost: seesCost(access, [ref(r.branchId), ref(r.out_branch)]) ? r.cost : null }));
      const wanted = <T extends { branchId: string }>(x: T) => !q.branchId || x.branchId === q.branchId;
      const byId = new Map(facts.map((f) => [f.id, f]));
      const cuts = excessCuts(facts, range.fromDay).map((e) => ({ ...e, fact: byId.get(e.id)! })).filter((e) => wanted(e.fact));
      const places = excessBranches(facts, range.fromDay).filter(wanted);
      const order = (a: { amount: number | null; extra: number }, b: { amount: number | null; extra: number }) => (b.amount ?? -1) - (a.amount ?? -1) || b.extra - a.extra;
      const names = await this.names(tx, [...cuts.flatMap((c) => [c.fact.productId, ...(c.piece ? [c.piece.productId] : [])]), ...places.map((p) => p.productId)]);
      const branchOf = new Map(branches.map((b) => [b.id, { id: b.id, name: b.name }]));
      const inUnit = (n: number, ratio: number) => Number((n / ratio).toPrecision(3));
      const share = (n: number) => Math.round(n * 1000) / 10;
      return {
        from: range.fromDay,
        to: range.toDay,
        count: cuts.length,
        amount: cuts.some((c) => c.amount === null) ? null : cuts.reduce((a, c) => a + c.amount!, 0),
        items: cuts.sort(order).slice(0, SHOWN_EXCESS).map(({ fact: f, ...c }) => ({
          id: c.id, no: f.no, day: f.day, branch: branchOf.get(f.branchId)!, product: names.get(f.productId)!, createdByName: f.by, unit: f.unit,
          wastePercent: share(c.waste), usualPercent: share(c.usual), extra: inUnit(c.extra, f.ratio), amount: c.amount,
          piece: c.piece && { product: names.get(c.piece.productId)!, missing: inUnit(c.piece.missing, f.ratio) },
        })),
        branches: places.sort(order).slice(0, SHOWN_EXCESS).map((p) => {
          const last = facts.find((f) => f.branchId === p.branchId && f.productId === p.productId)!;
          return { branch: branchOf.get(p.branchId)!, product: names.get(p.productId)!, wastePercent: share(p.waste), othersPercent: share(p.others), cuttings: p.cuttings, extra: inUnit(p.extra, last.ratio), unit: last.unit, amount: p.amount };
        }),
      };
    });
  }

  /** Bütün hareketleri ters çevirir. Kullanılmış parça varsa 409 döner; başka parçalamanın malı düşülmez. */
  reverse(access: Access, id: string, dto: ReasonDto) {
    return this.db.run(access, async (tx) => {
      requireAny(access, ['PRODUCTION_APPROVE']);
      await tx.$queryRaw(Prisma.sql`SELECT id FROM stock_cuttings WHERE id = ${id}::uuid FOR UPDATE`);
      const row = await tx.stockCutting.findUnique({ where: { id }, include: INCLUDE });
      if (!row) throw new NotFoundException('Parçalama bulunamadı.');
      const branch = await coveredBranch(tx, access, row.branchId, ['PRODUCTION_APPROVE']);
      const { warehouse: output } = await coveredWarehouse(tx, access, row.outputWarehouseId, ['PRODUCTION_APPROVE']);
      const { warehouse: source } = await coveredWarehouse(tx, access, row.sourceWarehouseId, ['PRODUCTION_APPROVE']);
      if (row.status !== 'DONE') throw new ConflictException({ statusCode: 409, code: 'CUTTING_REVERSED', message: 'Bu parçalama zaten geri alınmış.' });
      refuseArchivedWarehouse([source, output]);
      await lockProducts(tx, [row.productId, ...row.lines.map((l) => l.productId)]);
      await refuseUsedLots(tx, row.id, row.lines.map((l) => l.productId));
      const name = await actorName(tx, access);
      const reason = dto.reason.trim();
      const day = documentDay(undefined, branch);
      const sums = await tx.stockMovement.groupBy({ by: ['warehouseId', 'productId'], where: { sourceType: PRODUCTION_SOURCE, sourceId: id }, _sum: { quantity: true } });
      const inputs = sums
        .map((s) => ({ ...s, net: s._sum.quantity ?? ZERO }))
        .filter((s) => !s.net.isZero())
        // Önce parçalar çıkar: kullanılmış parça varsa girdi geri konmadan hata verir.
        .sort((a, b) => Number(a.productId === row.productId) - Number(b.productId === row.productId))
        .map((s): MovementInput => ({ warehouseId: s.warehouseId, productId: s.productId, type: 'PRODUCTION_REVERSAL', quantity: s.net.neg(), businessDate: day, sourceType: PRODUCTION_SOURCE, sourceId: id, note: `Parçalama #${row.no} geri alındı: ${reason}`.slice(0, 300) }));
      await this.ledger.post(tx, { accountId: access.accountId, userId: access.userId, name }, inputs);
      const saved = await tx.stockCutting.update({ where: { id }, data: { status: 'REVERSED', reversedAt: new Date(), reversedByName: name, reverseReason: reason }, include: INCLUDE });
      await audit(tx, access, { action: 'production.cutting_reversed', entityType: 'STOCK_CUTTING', entityId: id, meta: { no: row.no, reason, movements: inputs.length } });
      return (await this.view(tx, access, [saved]))[0];
    });
  }

  private async scope(tx: Tx, access: Access, q: CuttingYieldQueryDto, days: number): Promise<{ branches: StockBranch[]; range: ReturnType<typeof resolveRange> }> {
    requireAny(access, [...PRODUCTION_READERS]);
    await assertSeesBusiness(tx, access, q.businessId, PRODUCTION_READERS);
    const branches = await visibleBranches(tx, access, PRODUCTION_READERS, { businessId: q.businessId, branchId: q.branchId, includeArchived: true });
    return { branches, range: resolveRange(q.from, q.to, stockReportDay(branches), days) };
  }

  private async names(tx: Tx, ids: string[]): Promise<Map<string, Card>> {
    const rows = await tx.stockProduct.findMany({ where: { id: { in: [...new Set(ids)] } }, select: { id: true, name: true } });
    return new Map(rows.map((r) => [r.id, r]));
  }

  private async view(tx: Tx, access: Access, rows: Row[]) {
    if (!rows.length) return [];
    const names = await this.names(tx, rows.flatMap((r) => [r.productId, ...r.lines.map((l) => l.productId)]));
    const units = await unitMap(tx);
    const warehouses = new Map(
      (await tx.stockWarehouse.findMany({ where: { id: { in: rows.flatMap((r) => [r.sourceWarehouseId, r.outputWarehouseId]) } }, select: { id: true, name: true, branchId: true, businessId: true } })).map((w) => [w.id, w]),
    );
    const branches = new Map((await tx.branch.findMany({ where: { id: { in: [...warehouses.values()].map((w) => w.branchId) } }, select: { id: true, name: true } })).map((b) => [b.id, b]));
    const measure = (quantity: Dec, unitId: string) => ({ quantity: Number(quantity), unit: units.get(unitId)!.abbreviation });
    const inUnit = (quantity: Dec, from: UnitRow, to: UnitRow) => (comparable(from.family, to.family) ? quantity.mul(from.ratio).div(to.ratio) : null);
    return rows.map((r) => {
      const inputUnit = units.get(r.baseUnitId)!;
      const [source, output] = [warehouses.get(r.sourceWarehouseId)!, warehouses.get(r.outputWarehouseId)!];
      const showCost = seesCost(access, [source, output].map((w) => ({ id: w.branchId, businessId: w.businessId })));
      return {
        id: r.id,
        no: r.no,
        status: r.status,
        businessDate: iso(r.businessDate),
        branch: branches.get(r.branchId)!,
        sourceWarehouse: { id: source.id, name: source.name },
        outputBranch: branches.get(output.branchId)!,
        outputWarehouse: { id: output.id, name: output.name },
        product: names.get(r.productId)!,
        ...measure(r.quantity, r.unitId),
        waste: r.wasteQuantity === null ? null : { ...measure(r.wasteQuantity, r.baseUnitId), percent: percent(r.wasteQuantity, r.baseQuantity) },
        /** Kuruş; stok değerini göremeyende ve ürünün fiyatı bilinmiyorken boş. */
        totalCost: showCost && !r.costIncomplete ? Math.round(Number(r.totalCost)) : null,
        costIncomplete: r.costIncomplete,
        costHidden: !showCost,
        lines: r.lines.map((l) => {
          const measured = inUnit(l.baseQuantity, units.get(l.baseUnitId)!, inputUnit);
          return {
            product: names.get(l.productId)!,
            ...measure(l.quantity, l.unitId),
            unitId: l.unitId,
            yieldPercent: measured && percent(measured, r.baseQuantity),
            costShareBp: l.costShareBp,
            cost: showCost && !r.costIncomplete ? Math.round(Number(l.cost)) : null,
            lotNo: l.lotNo,
          };
        }),
        note: r.note,
        createdByName: r.createdByName,
        createdAt: r.createdAt,
        reversed: r.status === 'REVERSED' ? { at: r.reversedAt, byName: r.reversedByName, reason: r.reverseReason } : null,
        canReverse: r.status === 'DONE' && [source, output].every((w) => access.coversBranch('PRODUCTION_APPROVE', { id: w.branchId, businessId: w.businessId })),
      };
    });
  }
}
