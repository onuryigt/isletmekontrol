import { BadRequestException, ConflictException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { PrismaService, Tx } from '../db/prisma.service';
import { onCommit } from '../db/request-context';
import { PosEventsService } from '../pos/events.service';
import { askOpenOrders, openOrdersFor } from '../purchasing/open-orders';
import { CsvColumn } from '../reports/csv';
import { baseCostOf, convertQuantity, convertUnitPrice, Dec, dec, num, splitPrice, UnitMismatchError } from './stock';
import { seesCost, seesRecipeCost } from './cost-access';
import { actorName, coveredWarehouse, documentDay, documentTotal, iso, requireAny, resolveRange, stockReportDay, StockBranch, unitMap, UnitRow, unitsFor, visibleBranches, WarehouseRow } from './stock-common';
import { CostChange, StockCostsService } from './stock-costs.service';
import { LedgerActor, MovementInput, StockLedger } from './stock-ledger';
import { lockRows } from './stock-locks';
import { syncLotBlocks } from './stock-lot-blocks';
import { autoLotNo, shelfLifeExpiry } from './stock-lots';
import { type EntryRow, usualBySupplier, usualRanges } from './entry-usual';
import { entryKey, findRepeat, refuseReused, rememberRequest } from './stock-repeat';
import { ExportFile, exportFile } from './stock-products.service';
import { CancelDto, CreateEntryDto, EntryLineDto, EntryQueryDto } from './stock.dto';
import { tmsg } from '../i18n/msg';
import { t, type Lang } from '../i18n/dictionary';
import { trContains } from '../db/tr-search';

export interface EntryInput {
  warehouse: Pick<WarehouseRow, 'id' | 'businessId'>;
  branchId: string;
  entryDate: Date;
  supplierName?: string | null;
  supplierId?: string | null;
  invoiceId?: string | null;
  invoiceNo?: string | null;
  note?: string | null;
  /** Zaten depodaki mal sonradan yazılıyor (sipariş teslimi): kartın arşivde olması engellemez. */
  allowArchived?: boolean;
  /** `Dec` fiyat: birim çevrimiyle hesaplanmış, kuruşun altını taşıyan fiyat (sipariş teslimi). */
  lines: (Pick<EntryLineDto, 'productId' | 'quantity' | 'unitId' | 'brand' | 'lotNo' | 'expiryDate'> & { unitPrice?: number | Dec | null })[];
}

/**
 * Girişte son alış fiyatından sapma: eşiği (yüzde) aşan satırlar. Fiyatı ya da önceki maliyeti olmayan
 * satır sayılmaz. Ürünün kendi sınırı (`limit`) genel eşikten önce gelir; 0 o üründe denetimi kapatır.
 */
export function priceDeviations(
  lines: { index: number; productId: string; name: string; baseCost: Dec | null; lastCost: Dec | null; unit: string; limit?: number | null }[],
  thresholdPct: number | null,
) {
  const out: { line: number; productId: string; name: string; unit: string; lastCost: number; newCost: number; pct: number; threshold: number }[] = [];
  for (const l of lines) {
    const limit = l.limit ?? thresholdPct;
    if (!limit || !l.baseCost || !l.lastCost || l.lastCost.lte(0)) continue;
    const pct = Number(l.baseCost.sub(l.lastCost).div(l.lastCost).mul(100).toDecimalPlaces(1));
    if (Math.abs(pct) >= limit) out.push({ line: l.index + 1, productId: l.productId, name: l.name, unit: l.unit, lastCost: Number(l.lastCost.toDecimalPlaces(2)), newCost: Number(l.baseCost.toDecimalPlaces(2)), pct, threshold: limit });
  }
  return out;
}

/**
 * Maliyeti görmeyene dönen uyarı. Hangi satırların sapan sayıldığı, kaç satır
 * olduğu ve eşik, son alış fiyatını hesaplatırdı; yalnız bakılacak ürün söylenir.
 * Yazılan fiyat ancak ürün istekte tek satırsa ve fiyatı kişi yazdıysa
 * (`storedPrice` değilse: siparişten geldi) geri döner.
 */
function hiddenDeviation(deviations: ReturnType<typeof priceDeviations>, lines: { productId: string; storedPrice?: boolean }[]) {
  const products = [...new Map(deviations.map((d) => [d.productId, d])).values()];
  return {
    statusCode: 409,
    code: 'PRICE_DEVIATION',
    message: tmsg('Bazı fiyatlar son alış fiyatından belirgin biçimde farklı; kontrol edip onaylayın.'),
    deviations: products.map(({ productId, name, unit, newCost }) => {
      const mine = lines.filter((l) => l.productId === productId);
      return { productId, name, unit, lastCost: null, newCost: mine.length === 1 && !mine[0].storedPrice ? newCost : null, pct: null };
    }),
  };
}

const PAGE_SIZE = 100;
/** Alışılmış mal için bakılan süre (gün) ve en çok satır. */
const USUAL_WINDOW = 180;
const USUAL_ROWS = 5_000;
const EXPORT_LIMIT = 20_000;
const tl = (kurus: number | null) => (kurus === null ? '' : kurus / 100);

const LINE_INCLUDE = {
  product: { select: { name: true, code: true, unit: { select: { abbreviation: true } } } },
  unit: { select: { abbreviation: true } },
  entry: { include: { warehouse: { select: { name: true } } } },
} satisfies Prisma.StockEntryLineInclude;
type LineRow = Prisma.StockEntryLineGetPayload<{ include: typeof LINE_INCLUDE }>;

export { unitsFor };

/**
 * Stok girişi (mal kabul). Tedarikçi adı ve fatura numarası serbest metindir:
 * tedarikçi kartına ve faturaya bağlama 50. aşamanın işidir.
 */
@Injectable()
export class StockEntriesService {
  constructor(
    private readonly db: PrismaService,
    private readonly ledger: StockLedger,
    private readonly costs: StockCostsService,
    @Optional() private readonly events?: PosEventsService,
  ) {}

  /**
   * Parti engelini eşitler; satış ekranında tükendi işareti değişen şubelere
   * işlem kaydedilince canlı "menu" olayı gönderilir (terminal hemen tazeler).
   */
  private async syncBlocks(tx: Tx, accountId: string, branchId: string) {
    const blocks = await syncLotBlocks(tx, accountId, { branchIds: [branchId] });
    if (blocks.changedBranchIds.length) onCommit(() => this.events?.publish(blocks.changedBranchIds, { type: 'menu' }));
    return blocks;
  }

  /**
   * Elle girişte alışılmış mal: bu depoya tedarikçi başına genelde alınanlar ve ürünlerin olağan miktar aralığı.
   * Fiyat dönmez. Arşivdeki ürün önerilmez.
   */
  usual(access: Access, warehouseId: string) {
    return this.db.run(access, async (tx) => {
      const { warehouse } = await coveredWarehouse(tx, access, warehouseId, ['STOCK_ENTRY']);
      const lines = await tx.stockEntryLine.findMany({
        where: { entry: { warehouseId: warehouse.id, status: 'ACTIVE', entryDate: { gte: new Date(Date.now() - USUAL_WINDOW * 86_400_000) } }, product: { archivedAt: null } },
        select: { productId: true, unitId: true, quantity: true, baseQuantity: true, unit: { select: { archivedAt: true } }, product: { select: { unitId: true } }, entry: { select: { entryDate: true, supplierName: true } } },
        orderBy: [{ entry: { entryDate: 'desc' } }, { id: 'asc' }],
        take: USUAL_ROWS,
      });
      // Arşivlenen birimle artık giriş yapılamaz: o satırlar stok birimiyle sayılır.
      const rows = lines.map((l): EntryRow => ({ day: iso(l.entry.entryDate), supplier: l.entry.supplierName, productId: l.productId, ...(l.unit.archivedAt ? { unitId: l.product.unitId, quantity: Number(l.baseQuantity) } : { unitId: l.unitId, quantity: Number(l.quantity) }), base: Number(l.baseQuantity) }));
      return { warehouseId: warehouse.id, suppliers: usualBySupplier(rows), ranges: usualRanges(rows) };
    });
  }

  create(access: Access, dto: CreateEntryDto) {
    const key = entryKey(dto);
    return refuseReused(this.db.run(access, async (tx) => {
      if (key) {
        // Kimlik, yetki denetiminden sonra aranır: yetkisi olmayan kullanıldığını öğrenmez.
        const { branch } = await coveredWarehouse(tx, access, dto.warehouseId, ['STOCK_ENTRY']);
        const [saved] = (await findRepeat(tx, branch.id, key)) ?? [];
        if (saved) return { ...(await this.detailIn(tx, access, saved)), openOrderWarning: null, duplicate: true };
      }
      const { warehouse, branch } = await coveredWarehouse(tx, access, dto.warehouseId, ['STOCK_ENTRY'], { active: true });
      const entryDate = documentDay(dto.entryDate, branch);
      const openOrderWarning = await openOrdersFor(tx, access, { businessId: warehouse.businessId, branchId: branch.id, productIds: dto.lines.map((l) => l.productId), supplierName: dto.supplierName });
      askOpenOrders(openOrderWarning, dto.confirmOpenOrder, 'Bu malın ya da tedarikçinin teslim bekleyen onaylı siparişi var. Malı siparişten teslim alın; ayrı bir mal ise bilerek devam edin.');
      const deviations = await this.checkPrices(tx, warehouse.businessId, dto, seesCost(access, [branch]));
      const name = await actorName(tx, access);
      const entry = await this.createIn(tx, { accountId: access.accountId, userId: access.userId, name }, { warehouse, branchId: branch.id, entryDate, supplierName: dto.supplierName, invoiceNo: dto.invoiceNo, note: dto.note, lines: dto.lines });
      await audit(tx, access, {
        action: 'stock.entry_created',
        entityType: 'STOCK_ENTRY',
        entityId: entry.id,
        meta: { branchId: branch.id, warehouse: warehouse.name, entryDate: iso(entryDate), lineCount: dto.lines.length, totalAmount: entry.totalAmount, supplierName: entry.supplierName, invoiceNo: entry.invoiceNo, ...(deviations.length ? { priceDeviations: deviations } : {}), ...(openOrderWarning ? { openOrders: openOrderWarning.orders.map((o) => o.no), openOrdersSeen: dto.confirmOpenOrder === true } : {}) },
      });
      if (key) await rememberRequest(tx, access.accountId, branch.id, key, [entry.id]);
      return { ...(await this.detailIn(tx, access, entry.id)), openOrderWarning };
    }));
  }

  /**
   * Son alış fiyatından sapma denetimi (satın alma ayarındaki yüzde eşiği).
   * Eşiği aşan satır varsa giriş onaysız yazılmaz: 409 `PRICE_DEVIATION` ve
   * satırlar döner; kullanıcı görüp `confirmPriceDeviation` ile yineler.
   * Satın alma siparişinin teslim alımı da aynı denetimi çağırır (k4-muhasebe C6).
   */
  async checkPrices(tx: Tx, businessId: string, dto: { lines: { productId: string; unitId: string; unitPrice?: number | Dec | null; storedPrice?: boolean }[]; confirmPriceDeviation?: boolean }, showCost = true) {
    const settings = await tx.purchaseSettings.findUnique({ where: { businessId }, select: { entryPriceAlert: true } });
    const threshold = settings ? settings.entryPriceAlert : 20;
    const cards = await tx.stockProduct.findMany({ where: { id: { in: [...new Set(dto.lines.map((l) => l.productId))] }, businessId }, select: { id: true, name: true, unitId: true, lastCost: true, priceDeviationPct: true } });
    if (!threshold && !cards.some((c) => c.priceDeviationPct)) return [];
    const units = await unitMap(tx);
    const cardOf = new Map(cards.map((c) => [c.id, c]));
    const rows = dto.lines.flatMap((l, index) => {
      const p = cardOf.get(l.productId);
      const from = units.get(l.unitId);
      const to = p ? units.get(p.unitId) : undefined;
      if (!p || !from || !to || from.family !== to.family || l.unitPrice === null || l.unitPrice === undefined) return [];
      return [{ index, productId: p.id, name: p.name, unit: to.abbreviation, baseCost: convertUnitPrice(l.unitPrice, from, to), lastCost: p.lastCost, limit: p.priceDeviationPct }];
    });
    const deviations = priceDeviations(rows, threshold);
    if (deviations.length && !dto.confirmPriceDeviation) {
      if (!showCost) throw new ConflictException(hiddenDeviation(deviations, dto.lines));
      throw new ConflictException({
        statusCode: 409,
        code: 'PRICE_DEVIATION',
        message: deviations.every((d) => d.threshold === threshold)
          ? tmsg('{sayi} satırda fiyat son alış fiyatından %{threshold} ya da daha fazla sapıyor; kontrol edip onaylayın.', { sayi: deviations.length, threshold })
          : tmsg('{sayi} satırda fiyat, ürünün son alış fiyatından sapma sınırını aşıyor; kontrol edip onaylayın.', { sayi: deviations.length }),
        threshold,
        deviations,
      });
    }
    return deviations;
  }

  /**
   * Girişi yazar (yetki denetimi çağıranda). 50. aşamada onaylanan alış
   * faturası da buradan stoğa girer (`invoiceId`, `supplierId` ile).
   */
  async createIn(tx: Tx, actor: LedgerActor, input: EntryInput) {
    const { warehouse, entryDate } = input;
    const units = await unitMap(tx);
    const ids = [...new Set(input.lines.map((l) => l.productId))];
    const cards = await tx.stockProduct.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, businessId: true, unitId: true, brand: true, lastCost: true, archivedAt: true, trackLots: true, shelfLifeDays: true } });
    const cardOf = new Map(cards.map((p) => [p.id, p]));
    const prepared = input.lines.map((l, i) => {
      const p = cardOf.get(l.productId);
      if (!p || p.businessId !== warehouse.businessId) throw new BadRequestException(tmsg('{sira}. satır: ürün bulunamadı.', { sira: i + 1 }));
      if (p.archivedAt && !input.invoiceId && !input.allowArchived) throw new BadRequestException(tmsg('{ad} arşivde; giriş yapılamaz.', { ad: p.name }));
      const { from, to } = unitsFor(units, l.unitId, p.unitId, p.name);
      let base: Dec;
      try {
        base = convertQuantity(l.quantity, from, to);
      } catch (e) {
        if (e instanceof UnitMismatchError) throw new BadRequestException(tmsg('{ad}: birim çevrilemedi.', { ad: p.name }));
        throw e;
      }
      if (base.isZero()) throw new BadRequestException(tmsg('{ad}: miktar stok birimine çevrilince 0 kalıyor.', { ad: p.name }));
      const price = l.unitPrice === null || l.unitPrice === undefined ? null : dec(l.unitPrice);
      return {
        index: i,
        line: l,
        product: p,
        base,
        price: price && splitPrice(price),
        baseCost: price && baseCostOf(price, from, to, typeof l.unitPrice === 'number' ? null : p.lastCost),
        lineTotal: price && Number(dec(l.quantity).mul(price).toDecimalPlaces(0, Prisma.Decimal.ROUND_HALF_UP)),
      };
    });
    const totalAmount = documentTotal(prepared.map((p) => ({ name: p.product.name, price: p.price && dec(p.price.unitPrice), total: p.lineTotal ?? 0, baseCost: p.baseCost })));
    const entry = await tx.stockEntry.create({
      data: {
        accountId: actor.accountId,
        businessId: warehouse.businessId,
        branchId: input.branchId,
        warehouseId: warehouse.id,
        entryDate,
        supplierName: input.supplierName?.trim().replace(/\s+/g, ' ') || null,
        supplierId: input.supplierId ?? null,
        invoiceId: input.invoiceId ?? null,
        invoiceNo: input.invoiceNo?.trim() || null,
        note: input.note?.trim() || null,
        totalAmount,
        createdById: actor.userId ?? null,
        createdByName: actor.name,
      },
    });
    // Hareketler ürün kartlarını kilitler: son alış fiyatı bundan sonra okunur ve yazılır.
    await this.ledger.post(
      tx,
      actor,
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
        lot: p.product.trackLots
          ? {
              lotNo: p.line.lotNo?.trim() || autoLotNo(entryDate, p.index + 1),
              autoNo: !p.line.lotNo?.trim(),
              expiryDate: p.line.expiryDate ? new Date(`${p.line.expiryDate}T00:00:00Z`) : shelfLifeExpiry(entryDate, p.product.shelfLifeDays),
              expiryComputed: !p.line.expiryDate,
            }
          : null,
      })),
    );
    // Satış ekranı parti engeli: yeni stok kullanılabilir miktarı artırmış olabilir.
    await this.syncBlocks(tx, actor.accountId, input.branchId);
    const costs = await tx.stockProduct.findMany({ where: { id: { in: ids } }, select: { id: true, lastCost: true, lastCostAt: true } });
    const costOf = new Map(costs.map((c) => [c.id, c]));
    await tx.stockEntryLine.createMany({
      data: prepared.map((p, i) => ({
        accountId: actor.accountId,
        entryId: entry.id,
        productId: p.product.id,
        brand: p.line.brand?.trim() || p.product.brand || null,
        quantity: p.line.quantity,
        unitId: p.line.unitId,
        baseQuantity: p.base,
        unitPrice: p.price?.unitPrice ?? null,
        exactUnitPrice: p.price?.exactUnitPrice ?? null,
        lineTotal: p.lineTotal,
        baseCost: p.baseCost,
        previousCost: costOf.get(p.product.id)?.lastCost ?? null,
        sortOrder: i,
      })),
    });
    // Son alış fiyatı: daha yeni tarihli bir girişin fiyatını eski tarihli giriş ezmez.
    const newCost = new Map<string, Dec>();
    for (const p of prepared) if (p.baseCost) newCost.set(p.product.id, p.baseCost);
    const changes: CostChange[] = [];
    for (const [productId, cost] of newCost) {
      const cur = costOf.get(productId);
      if (!cur?.lastCostAt || cur.lastCostAt.getTime() <= entryDate.getTime()) {
        await tx.stockProduct.update({ where: { id: productId }, data: { lastCost: cost, lastCostAt: entryDate } });
        changes.push({ productId, before: cur?.lastCost ?? null, after: cost });
      }
    }
    // 50. aşama: maliyet geçmişi ve reçete maliyetleri.
    const source = input.invoiceId ? 'INVOICE' : 'ENTRY';
    await this.costs.record(
      tx,
      actor,
      [...newCost].map(([productId, cost]) => ({ businessId: warehouse.businessId, productId, unitCost: cost, previousCost: costOf.get(productId)?.lastCost ?? null, effectiveDate: entryDate, source, sourceId: input.invoiceId ?? entry.id, note: input.invoiceNo ?? null })),
    );
    await this.costs.afterCostChange(tx, actor.accountId, warehouse.businessId, changes);
    return entry;
  }

  private async where(tx: Tx, access: Access, q: EntryQueryDto) {
    const branches = await visibleBranches(tx, access, ['STOCK_VIEW', 'STOCK_ENTRY'], { businessId: q.businessId, branchId: q.branchId, includeArchived: true });
    const range = resolveRange(q.from, q.to, stockReportDay(branches), 30);
    const text = q.q?.trim();
    const supplier = q.supplier?.trim();
    const entry: Prisma.StockEntryWhereInput = {
      branchId: { in: branches.map((b) => b.id) },
      entryDate: { gte: range.from, lte: range.to },
      ...(q.warehouseId ? { warehouseId: q.warehouseId } : {}),
      ...(q.status ? { status: q.status } : {}),
      ...(supplier ? trContains('supplierName', supplier) : {}),
    };
    const where: Prisma.StockEntryLineWhereInput = {
      entry,
      ...(q.productId ? { productId: q.productId } : {}),
      ...(text
        ? {
            OR: [
              { product: trContains('name', text) },
              { product: trContains('code', text) },
              trContains('brand', text),
              { entry: trContains('invoiceNo', text) },
              { entry: trContains('supplierName', text) },
            ],
          }
        : {}),
    };
    return { where, entry, branches, range };
  }

  private view(l: LineRow, branches: Map<string, StockBranch>, access: Access) {
    const branch = branches.get(l.entry.branchId);
    const show = !!branch && seesCost(access, [branch]);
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
      unitPrice: show ? l.unitPrice : null,
      /** Fiyat kuruşa tam oturmuyorsa asıl değeri. */
      exactUnitPrice: show ? num(l.exactUnitPrice) : null,
      lineTotal: show ? l.lineTotal : null,
      baseCost: show ? num(l.baseCost) : null,
      previousCost: show ? num(l.previousCost) : null,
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
      const [rows, count, sum, unpriced, entryIds, suppliers] = await Promise.all([
        tx.stockEntryLine.findMany({ where, include: LINE_INCLUDE, orderBy: [{ entry: { entryDate: 'desc' } }, { entry: { createdAt: 'desc' } }, { sortOrder: 'asc' }], skip: (page - 1) * PAGE_SIZE, take: PAGE_SIZE }),
        tx.stockEntryLine.count({ where }),
        tx.stockEntryLine.aggregate({ where: active, _sum: { lineTotal: true }, _count: { _all: true } }),
        tx.stockEntryLine.count({ where: { AND: [active, { lineTotal: null }] } }),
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
        items: rows.map((l) => this.view(l, branchOf, access)),
        total: { lineCount: sum._count._all, entryCount: entryIds.length, amount: seesCost(access, branches) ? (sum._sum.lineTotal ?? 0) : null, unpricedCount: seesCost(access, branches) ? unpriced : null },
        suppliers: suppliers.map((s) => s.supplierName!),
        canCreate: access.has('STOCK_ENTRY'),
      };
    });
  }

  async export(access: Access, q: EntryQueryDto, lang: Lang = 'tr'): Promise<ExportFile> {
    requireAny(access, ['STOCK_VIEW', 'STOCK_ENTRY']);
    const { rows, range, priced } = await this.db.run(access, async (tx) => {
      const { where, branches, range } = await this.where(tx, access, q);
      const lines = await tx.stockEntryLine.findMany({ where, include: LINE_INCLUDE, orderBy: [{ entry: { entryDate: 'desc' } }, { entry: { createdAt: 'desc' } }, { sortOrder: 'asc' }], take: EXPORT_LIMIT });
      const branchOf = new Map(branches.map((b) => [b.id, b]));
      return { rows: lines.map((l) => this.view(l, branchOf, access)), range, priced: !branches.length || seesRecipeCost(access, branches) };
    });
    type Row = (typeof rows)[number];
    const columns: CsvColumn<Row>[] = [
      { header: t(lang, 'Tarih'), value: (r) => r.entryDate },
      { header: t(lang, 'Şube'), value: (r) => r.branchName },
      { header: t(lang, 'Depo'), value: (r) => r.warehouseName },
      { header: t(lang, 'Stok kodu'), value: (r) => r.productCode },
      { header: t(lang, 'Ürün adı'), value: (r) => r.productName },
      { header: t(lang, 'Marka'), value: (r) => r.brand ?? '' },
      { header: t(lang, 'Miktar'), value: (r) => r.quantity },
      { header: t(lang, 'Birim'), value: (r) => r.unit },
      ...(priced
        ? [
            { header: t(lang, 'Birim fiyat (TL)'), value: (r: Row) => tl(r.exactUnitPrice ?? r.unitPrice) },
            { header: t(lang, 'Tutar (TL)'), value: (r: Row) => tl(r.lineTotal) },
          ]
        : []),
      { header: t(lang, 'Tedarikçi'), value: (r) => r.supplierName ?? '' },
      { header: t(lang, 'Fatura no'), value: (r) => r.invoiceNo ?? '' },
      { header: t(lang, 'Not'), value: (r) => r.note ?? '' },
      { header: t(lang, 'Durum'), value: (r) => (r.status === 'CANCELLED' ? t(lang, 'İptal') : t(lang, 'Geçerli')) },
      { header: t(lang, 'Kaydeden'), value: (r) => r.createdByName },
    ];
    return exportFile(`stok-girisleri-${range.fromDay}_${range.toDay}`, 'Stok girişleri', q.format, columns, rows, { from: range.fromDay, to: range.toDay }, lang);
  }

  private async detailIn(tx: Tx, access: Access, id: string) {
    const e = await tx.stockEntry.findUnique({
      where: { id },
      include: { warehouse: { select: { name: true } }, lines: { orderBy: { sortOrder: 'asc' }, include: { product: { select: { name: true, code: true, unit: { select: { abbreviation: true } } } }, unit: { select: { abbreviation: true } } } } },
    });
    if (!e) throw new NotFoundException('Stok girişi bulunamadı.');
    const branches = await visibleBranches(tx, access, ['STOCK_VIEW', 'STOCK_ENTRY'], { branchId: e.branchId });
    const branch = branches[0];
    const show = seesCost(access, [branch]);
    const entered = await tx.stockLotAllocation.groupBy({ by: ['lotId'], where: { sourceType: 'STOCK_ENTRY', sourceId: id, quantity: { gt: 0 } }, _sum: { quantity: true } });
    const lots = await tx.stockLot.findMany({ where: { id: { in: entered.map((a) => a.lotId) } }, select: { id: true, productId: true, lotNo: true, expiryDate: true, expiryComputed: true }, orderBy: [{ createdAt: 'asc' }, { lotNo: 'asc' }] });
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
      totalAmount: show ? e.totalAmount : null,
      /** Fiyatı girilmemiş satır sayısı; toplam bu satırları içermez. */
      unpricedCount: show ? e.lines.filter((l) => l.lineTotal === null).length : null,
      createdByName: e.createdByName,
      createdAt: e.createdAt,
      cancelledAt: e.cancelledAt,
      cancelledByName: e.cancelledByName,
      cancelReason: e.cancelReason,
      canCancel: e.status === 'ACTIVE' && access.coversBranch('STOCK_ENTRY', branch),
      /** Girişin yazıldığı partiler; `expiryComputed`: gün raf ömründen hesaplandı. */
      lots: lots.map((l) => ({ id: l.id, productId: l.productId, lotNo: l.lotNo, expiryDate: l.expiryDate ? iso(l.expiryDate) : null, expiryComputed: l.expiryComputed, quantity: Number(entered.find((a) => a.lotId === l.id)?._sum.quantity ?? 0) })),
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
        unitPrice: show ? l.unitPrice : null,
        exactUnitPrice: show ? num(l.exactUnitPrice) : null,
        lineTotal: show ? l.lineTotal : null,
        // Maliyete etki: bu girişten önceki ve bu girişteki stok birimi fiyatı.
        baseCost: show ? num(l.baseCost) : null,
        previousCost: show ? num(l.previousCost) : null,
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
   * gösterir). Son alış fiyatı kalan maliyet kayıtlarına göre yeniden belirlenir.
   */
  cancel(access: Access, id: string, dto: CancelDto) {
    return this.db.run(access, async (tx) => {
      const e = await tx.stockEntry.findUnique({ where: { id }, select: { warehouseId: true, invoiceId: true } });
      if (!e) throw new NotFoundException('Stok girişi bulunamadı.');
      await coveredWarehouse(tx, access, e.warehouseId, ['STOCK_ENTRY']);
      if (e.invoiceId) throw new ConflictException('Bu giriş onaylı bir alış faturasından geldi; faturanın onayını kaldırın.');
      const name = await actorName(tx, access);
      await this.cancelIn(tx, { accountId: access.accountId, userId: access.userId, name }, id, dto.reason, access);
      return this.detailIn(tx, access, id);
    });
  }

  /** Belgesi giriş olmayan stok hareketleri (geri çevrilen mal); bakiye eksiye düşebilir. */
  async postMovements(tx: Tx, actor: LedgerActor, inputs: MovementInput[]) {
    if (!inputs.length) return;
    await this.ledger.post(tx, actor, inputs, { allowNegative: true });
    const branches = await tx.stockWarehouse.findMany({ where: { id: { in: inputs.map((i) => i.warehouseId) } }, select: { branchId: true }, distinct: ['branchId'] });
    for (const b of branches) await this.syncBlocks(tx, actor.accountId, b.branchId);
  }

  /**
   * Girişi iptal eder: satırlar ters hareketle stoktan düşülür. Mal o arada
   * kullanıldıysa bakiye eksiye düşebilir (iptal engellenmez, bakiye gerçeği
   * gösterir). Son alış fiyatı kalan maliyet kayıtlarına göre yeniden belirlenir.
   */
  async cancelIn(tx: Tx, actor: LedgerActor, id: string, reason: string, access?: Access) {
    await lockRows(tx, 'stock_entries', [id]);
    const e = await tx.stockEntry.findUnique({ where: { id }, include: { lines: { orderBy: { sortOrder: 'asc' } }, warehouse: { select: { name: true } } } });
    if (!e) throw new NotFoundException('Stok girişi bulunamadı.');
    if (e.status !== 'ACTIVE') throw new ConflictException('Bu giriş zaten iptal edilmiş.');
    await this.ledger.post(
      tx,
      actor,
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
        note: reason,
      })),
      { allowNegative: true },
    );
    // Satış ekranı parti engeli: iptal kullanılabilir miktarı azaltmış olabilir.
    await this.syncBlocks(tx, actor.accountId, e.branchId);
    await tx.stockEntry.update({ where: { id }, data: { status: 'CANCELLED', cancelledAt: new Date(), cancelledById: actor.userId ?? null, cancelledByName: actor.name, cancelReason: reason.trim() } });
    const priced = e.lines.flatMap((l) => (l.baseCost ? [{ productId: l.productId, unitCost: l.baseCost, previousCost: l.previousCost, effectiveDate: e.entryDate }] : []));
    await this.costs.revertSource(tx, actor.accountId, e.businessId, e.invoiceId ? 'INVOICE' : 'ENTRY', e.invoiceId ?? e.id, priced);
    if (access) await audit(tx, access, { action: 'stock.entry_cancelled', entityType: 'STOCK_ENTRY', entityId: id, meta: { branchId: e.branchId, warehouse: e.warehouse.name, entryDate: iso(e.entryDate), lineCount: e.lines.length, totalAmount: e.totalAmount, reason: reason.trim(), invoiceId: e.invoiceId } });
  }
}
