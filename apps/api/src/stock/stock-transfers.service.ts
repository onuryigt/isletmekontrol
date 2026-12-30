/**
 * Stok 2 (50. aşama): depo transferi.
 *
 * Hazırlanan sevkiyat (PREPARING) stoğa dokunmaz: satırları düzeltilir, plan
 * yazılır, gönderilince (`dispatch`) aşağıdaki akışa girer. Kararı gönderene
 * bırakılan teslim farkı (`sourceDecides`) onun kararıyla kapanır; o güne dek
 * eksik miktar iki depoda da görünmez.
 *
 * Kaynak depodan çıkış gönderimde, hedef depoya giriş teslim alınınca
 * yazılır (aynı şubede varsayılan olarak hemen teslim alınır). Yolda olan
 * transfer düzeltilebilir; teslim alınmış ya da yoldaki transfer iptal
 * edilebilir (hareketler ters çevrilir). Satırlarda birim fiyat (varsayılan:
 * kartın maliyeti) ve indirim vardır; tutar transferin değeridir.
 *
 * Aynı hesaptaki başka bir işletmeye gönderimde hedefteki kart stok kodu,
 * yoksa adıyla eşlenir; hedef kartın maliyeti transfer fiyatıyla
 * güncellenir. Faturalı transferde (Gider ve kasa modülü açıksa) kaynak
 * şubede satış faturası ve irsaliye, hedef şubede alış faturası onaylı
 * olarak oluşur; bu belgeler yalnızca transferden yönetilir ve stoğa ikinci
 * kez dokunmaz (karşı taraf şube olan belge stok hareketi yazmaz).
 */
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, type StockTransfer } from '@prisma/client';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { PrismaService, Tx } from '../db/prisma.service';
import { priceDeviations } from '../finance/controls/controls.service';
import { computeInvoice, LineInput } from '../finance/ledger';
import { isModuleEnabled } from '../modules/module-state';
import { CsvColumn } from '../reports/csv';
import { baseCostOf, convertQuantity, convertUnitPrice, Dec, dec, formatQty, nameKey, num, roundCost, splitPrice, UnitMismatchError, ZERO } from './stock';
import { transferLineTotal, transferNo } from './stock-calc';
import { seesRecipeCost, seesTransferCost } from './cost-access';
import { actorName, coveredBranch, coveredWarehouse, documentDay, iso, requireAny, resolveRange, stockReportDay, StockBranch, unitMap, unitsFor, visibleBranches } from './stock-common';
import { StockCostsService } from './stock-costs.service';
import { lockUnits } from './stock-unit-change';
import { lockDocumentNumbers, lockProducts, lockRows } from './stock-locks';
import { keepStoredPrices, PricedTransferLine } from './stock-transfer-prices';
import { NO_ORIGIN, originOf, PRICE_CARD, PriceOrigin, loadPairRule, suggestPrice, TransferSide } from './stock-transfer-suggestions';
import { LedgerActor, MovementInput, StockLedger } from './stock-ledger';
import { daysUntil, LotShare, sentLots } from './stock-lots';
import { findRepeat, refuseReused, rememberRequest, transferKey } from './stock-repeat';
import { closeNextShipment, nextShipmentIds, nextShipmentOf, openNextShipment } from './stock-request-carry';
import { reopenRequestsForTransfer, requestsOfTransfer } from './stock-request-shipments';
import { ExportFile, exportFile } from './stock-products.service';
import { CreateTransferDto, ReasonDto, TransferBodyDto, TransferLotOptionsDto, TransferPricesDto, TransferQueryDto, TransferTargetsQueryDto } from './stock2.dto';
import { type CountedLine, countReceipt, decisionOf, isLate, lossValue, PENDING_DECISION, PROPOSAL_LABEL, REASON_LABEL, SHORTAGE_LABEL } from './stock-shipping';
import type { DifferenceDecisionDto, DispatchTransferDto, ReceiveTransferDto, ShipmentPlanDto, ShortageAction } from './stock-shipping.dto';
import { tmsg } from '../i18n/msg';
import { t, type Lang } from '../i18n/dictionary';
import { trContains } from '../db/tr-search';
import { labelText } from '../i18n/label-text';

const READERS = ['STOCK_VIEW', 'STOCK_TRANSFER'] as const;
const STATUS_LABEL = { PREPARING: 'Hazırlanıyor', IN_TRANSIT: 'Yolda', RECEIVED: 'Teslim alındı', CANCELLED: 'İptal' } as const;
const tl = (kurus: number | null) => (kurus === null ? '' : kurus / 100);

const TRANSFER_INCLUDE = {
  sourceWarehouse: { select: { name: true } },
  targetWarehouse: { select: { name: true } },
  lines: {
    orderBy: { sortOrder: 'asc' },
    include: {
      product: { select: { name: true, code: true, unitId: true } },
      targetProduct: { select: { name: true, code: true, unitId: true } },
      unit: { select: { abbreviation: true } },
    },
  },
} satisfies Prisma.StockTransferInclude;
type TransferRow = Prisma.StockTransferGetPayload<{ include: typeof TRANSFER_INCLUDE }>;

interface Prepared extends PriceOrigin {
  /** Düzeltilen satır kimliğini korur. */
  id?: string;
  productId: string;
  targetProductId: string;
  quantity: Dec;
  unitId: string;
  baseQuantity: Dec;
  targetQuantity: Dec;
  unitPrice: number;
  exactUnitPrice: Dec | null;
  unpriced: boolean;
  discountBp: number;
  lineTotal: number;
  baseCost: Dec | null;
  targetCost: Dec | null;
  name: string;
  unitAbbr: string;
  /** Elle seçilen kaynak parti. */
  lotId: string | null;
}

/** Tutar sütunları 32 bitliktir. */
const MAX_AMOUNT = 2_147_483_647;

/**
 * Tutarı sütuna sığmayan belge. Maliyeti görmeyen kişiye hata dönseydi hangi
 * miktarda döndüğünden fiyat hesaplanabilirdi; onun satırları fiyatsız yazılır.
 */
function fitAmounts(lines: Prepared[], seesCost: boolean): Prepared[] {
  const total = lines.reduce((s, l) => s + l.lineTotal, 0);
  if (total <= MAX_AMOUNT && lines.every((l) => l.unitPrice <= MAX_AMOUNT)) return lines;
  if (seesCost) throw new BadRequestException('Tutar çok büyük.');
  return lines.map((l) => ({ ...l, unitPrice: 0, exactUnitPrice: null, unpriced: true, lineTotal: 0, baseCost: null, targetCost: null, ...NO_ORIGIN }));
}

/** Fiyatı değişmeyen satır, fiyatının kaynağını korur: sonradan değişen kart ya da kural eski satıra yansımaz. Fiyatı yeni olan satırları döner. */
function keepOrigins(lines: Prepared[], old: TransferRow['lines']): Prepared[] {
  return lines.filter((l) => {
    const price = l.exactUnitPrice ?? dec(l.unitPrice);
    const prev = old.find((o) => (l.id ? o.id === l.id : true) && o.productId === l.productId && o.unitId === l.unitId && o.discountBp === l.discountBp && o.unpriced === l.unpriced && (o.exactUnitPrice ?? dec(o.unitPrice)).eq(price));
    if (prev) Object.assign(l, storedOrigin(prev));
    return !prev;
  });
}

const storedOrigin = (l: { priceSource: string | null; suggestedPrice: Dec | null; suggestedDiscountBp: number | null }): PriceOrigin => ({ priceSource: l.priceSource as PriceOrigin['priceSource'], suggestedPrice: l.suggestedPrice, suggestedDiscountBp: l.suggestedDiscountBp });

/** Öneriden elle ayrılan fiyatlar, işlem geçmişi için. */
function priceChanges(lines: Prepared[]) {
  const items = lines.filter((l) => l.suggestedPrice).map((l) => ({ product: l.name, suggested: Number(l.suggestedPrice), suggestedDiscountBp: l.suggestedDiscountBp, price: l.unitPrice, discountBp: l.discountBp }));
  return items.length ? { priceChanges: items } : {};
}

/** Planlanan teslim anı; bugünden en çok bir yıl uzak olabilir. */
function plannedTime(value: string): Date {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) throw new BadRequestException('Planlanan teslim zamanı geçersiz.');
  if (Math.abs(d.getTime() - Date.now()) > 366 * 86_400_000) throw new BadRequestException('Planlanan teslim bugünden en çok bir yıl uzak olabilir.');
  return d;
}

/** Yalnız gönderilen plan alanları. */
const planData = (dto: ShipmentPlanDto) => ({
  ...(dto.plannedAt !== undefined ? { plannedAt: dto.plannedAt === null ? null : plannedTime(dto.plannedAt) } : {}),
  ...(dto.vehicle !== undefined ? { vehicle: dto.vehicle?.trim() || null } : {}),
  ...(dto.route !== undefined ? { route: dto.route?.trim() || null } : {}),
});

/** Fiyatı bilinmeyen satır sayısı; toplam bu satırları içermez. */
const unpricedIn = (lines: readonly { unpriced: boolean }[]) => lines.filter((l) => l.unpriced).length;

/**
 * Faturaya yazılacak birim fiyat: faturada kuruşun iki hanesi durur. Yukarı
 * yuvarlanır; satır tutarını aşan kısım satır iskontosuna gider, tutar değişmez.
 */
export const invoiceUnitPrice = (l: { unitPrice: number; exactUnitPrice: Dec | number | null }): number =>
  l.exactUnitPrice === null ? l.unitPrice : Number(dec(l.exactUnitPrice).toDecimalPlaces(2, Prisma.Decimal.ROUND_UP));

export function canHandover(access: Access, t: Pick<StockTransfer,
  'accountId' | 'status' | 'sourceBranchId' | 'sourceBusinessId' | 'targetBranchId' | 'targetBusinessId'>, seen: Set<string>) {
  if (access.accountId !== t.accountId || t.status === 'CANCELLED' || t.status === 'PREPARING') return false;
  const allowed = (id: string, businessId: string) => seen.has(id) && access.coversBranch('STOCK_HANDOVER', { id, businessId });
  return allowed(t.sourceBranchId, t.sourceBusinessId) || allowed(t.targetBranchId, t.targetBusinessId);
}

@Injectable()
export class StockTransfersService {
  constructor(
    private readonly db: PrismaService,
    private readonly ledger: StockLedger,
    private readonly costs: StockCostsService,
  ) {}

  // -------------------------------------------------------------------------
  // Hedefler
  // -------------------------------------------------------------------------

  /** Kaynak depodan gönderilebilecek depolar. */
  targets(access: Access, q: TransferTargetsQueryDto) {
    requireAny(access, ['STOCK_TRANSFER']);
    return this.db.run(access, async (tx) => {
      const { warehouse, branch } = await coveredWarehouse(tx, access, q.sourceWarehouseId, ['STOCK_TRANSFER']);
      const all = await tx.stockWarehouse.findMany({
        where: { archivedAt: null, id: { not: warehouse.id } },
        select: { id: true, name: true, branchId: true, businessId: true, branch: { select: { name: true, archivedAt: true, business: { select: { name: true, archivedAt: true } } } } },
        orderBy: [{ isSales: 'desc' }, { sortOrder: 'asc' }, { createdAt: 'asc' }],
      });
      const ruled = new Set((await tx.stockTransferPriceRule.findMany({ where: { sourceWarehouseId: warehouse.id }, select: { targetWarehouseId: true } })).map((r) => r.targetWarehouseId));
      const items = [];
      for (const w of all) {
        if (w.branch.archivedAt || w.branch.business.archivedAt) continue;
        const b = { id: w.branchId, businessId: w.businessId };
        const covers = access.coversBranch('STOCK_TRANSFER', b);
        if (w.businessId !== warehouse.businessId && !covers) continue;
        items.push({
          id: w.id,
          name: w.name,
          branchId: w.branchId,
          branchName: w.branch.name,
          businessId: w.businessId,
          businessName: w.branch.business.name,
          sameBranch: w.branchId === branch.id,
          crossBusiness: w.businessId !== warehouse.businessId,
          canReceive: covers,
          hasPriceRule: ruled.has(w.id),
        });
      }
      return { items, financeActive: await isModuleEnabled(tx, 'FINANCE'), acceptsLots: true, acceptsPreparing: true, acceptsPriceSuggestions: true, acceptsPriceRules: true };
    });
  }

  // -------------------------------------------------------------------------
  // Hazırlık
  // -------------------------------------------------------------------------

  private async resolveTarget(tx: Tx, access: Access, source: { id: string; businessId: string }, targetWarehouseId: string) {
    if (targetWarehouseId === source.id) throw new BadRequestException('Kaynak ve hedef depo aynı olamaz.');
    const w = await tx.stockWarehouse.findUnique({ where: { id: targetWarehouseId }, select: { id: true, name: true, branchId: true, businessId: true, archivedAt: true } });
    if (!w) throw new NotFoundException('Hedef depo bulunamadı.');
    if (w.archivedAt) throw new BadRequestException('Arşivlenmiş depoya transfer yapılamaz.');
    const branch = await tx.branch.findUnique({ where: { id: w.branchId }, select: { id: true, name: true, businessId: true, timezone: true, archivedAt: true, business: { select: { name: true, timezone: true, archivedAt: true } } } });
    if (!branch) throw new NotFoundException('Hedef depo bulunamadı.');
    if (branch.archivedAt || branch.business.archivedAt) throw new BadRequestException('Arşivlenmiş şubeye transfer yapılamaz.');
    const tb: StockBranch = { id: branch.id, name: branch.name, businessId: branch.businessId, businessName: branch.business.name, tz: branch.timezone ?? branch.business.timezone, archived: false };
    if (w.businessId !== source.businessId && !access.coversBranch('STOCK_TRANSFER', tb)) throw new ForbiddenException('Başka işletmeye transfer için o şubede de transfer yetkiniz olmalı.');
    return { warehouse: w, branch: tb };
  }

  private async prepare(tx: Tx, source: TransferSide, target: TransferSide, day: string, dto: { lines: readonly PricedTransferLine[] }): Promise<Prepared[]> {
    const units = await unitMap(tx);
    const ids = [...new Set(dto.lines.map((l) => l.productId))];
    // Miktar kartın birimiyle saklanır: birim, transfer yazılana kadar değişmesin.
    await lockUnits(tx, ids);
    const cards = await tx.stockProduct.findMany({ where: { id: { in: ids } }, select: { ...PRICE_CARD, name: true, code: true, businessId: true, unitId: true, archivedAt: true } });
    const cardOf = new Map(cards.map((c) => [c.id, c]));
    const rule = await loadPairRule(tx, source, target, day, ids);
    const cross = source.businessId !== target.businessId;
    const targetCards = cross ? await tx.stockProduct.findMany({ where: { businessId: target.businessId, archivedAt: null }, select: { id: true, name: true, code: true, unitId: true } }) : [];
    return dto.lines.map((l, i) => {
      const p = cardOf.get(l.productId);
      if (!p || p.businessId !== source.businessId) throw new BadRequestException(tmsg('{sira}. satır: ürün bulunamadı.', { sira: i + 1 }));
      if (p.archivedAt) throw new BadRequestException(tmsg('{ad} arşivde; transfer edilemez.', { ad: p.name }));
      const { from, to } = unitsFor(units, l.unitId, p.unitId, p.name);
      let base: Dec;
      try {
        base = convertQuantity(l.quantity, from, to);
      } catch (e) {
        if (e instanceof UnitMismatchError) throw new BadRequestException(tmsg('{ad}: birim çevrilemedi.', { ad: p.name }));
        throw e;
      }
      if (base.isZero()) throw new BadRequestException(tmsg('{ad}: miktar stok birimine çevrilince 0 kalıyor.', { ad: p.name }));
      let targetId = p.id;
      let targetQty = base;
      let targetUnit = to;
      if (cross) {
        const match = targetCards.find((t) => t.code.toLocaleLowerCase('tr-TR') === p.code.toLocaleLowerCase('tr-TR')) ?? targetCards.find((t) => nameKey(t.name) === nameKey(p.name));
        if (!match) throw new BadRequestException(tmsg('{ad}: hedef işletmede aynı stok kodlu ya da aynı adlı kart yok. Önce hedef işletmede kartı açın.', { ad: p.name }));
        targetUnit = units.get(match.unitId)!;
        if (targetUnit.family !== to.family) throw new BadRequestException(tmsg('{ad}: hedef işletmedeki kartın birimi ({ad2}) bu birime çevrilemez.', { ad: p.name, ad2: targetUnit.name }));
        targetId = match.id;
        targetQty = convertQuantity(base, to, targetUnit);
      }
      // Satırın kayıtlı fiyatı, yoksa yazılan fiyat, yoksa öneri; hiçbiri yoksa fiyat bilinmiyordur.
      const suggestion = suggestPrice(p, source, target, rule);
      const offered = suggestion.price ? convertUnitPrice(suggestion.price, to, from) : null;
      const typed = l.stored === undefined && l.unitPrice !== null && l.unitPrice !== undefined;
      const price = l.stored !== undefined ? l.stored : typed ? dec(l.unitPrice!) : offered;
      const discountBp = l.discountBp ?? (l.stored === undefined && !typed ? suggestion.discountBp : 0);
      const lineTotal = price ? transferLineTotal(l.quantity, price, discountBp) : 0;
      // Maliyet yuvarlanmış tutardan değil fiyattan gelir: küçük miktarda da kartın maliyeti kaymaz.
      const net = price ? roundCost(baseCostOf(price, from, to, typed ? null : l.stored !== undefined ? p.lastCost : suggestion.price).mul(10_000 - discountBp).div(10_000)) : ZERO;
      const baseCost = net.gt(0) ? net : null;
      return {
        id: l.id,
        productId: p.id,
        targetProductId: targetId,
        quantity: dec(l.quantity),
        unitId: l.unitId,
        baseQuantity: base,
        targetQuantity: targetQty,
        ...splitPrice(price ?? ZERO),
        unpriced: price === null,
        ...originOf({ price, discountBp }, suggestion, offered),
        discountBp,
        lineTotal,
        baseCost,
        targetCost: baseCost ? roundCost(convertUnitPrice(baseCost, to, targetUnit)) : null,
        name: p.name,
        unitAbbr: from.abbreviation,
        lotId: l.lotId ?? null,
      };
    });
  }

  private async nextNo(tx: Tx, day: string) {
    const prefix = transferNo(day, 0).slice(0, -3);
    const last = await tx.stockTransfer.findFirst({ where: { documentNo: { startsWith: prefix } }, orderBy: { documentNo: 'desc' }, select: { documentNo: true } });
    const seq = last ? Number(last.documentNo.slice(prefix.length)) + 1 : 1;
    return transferNo(day, seq);
  }

  private outMovements(t: { id: string; sourceWarehouseId: string; documentNo: string }, lines: Prepared[], day: Date): MovementInput[] {
    // Seçilen partiler önce düşer: sırası gelen öteki satır onları tüketmez.
    return [...lines].sort((a, b) => Number(!a.lotId) - Number(!b.lotId)).map((l) => ({
      warehouseId: t.sourceWarehouseId,
      productId: l.productId,
      type: 'TRANSFER_OUT' as const,
      quantity: l.baseQuantity.neg(),
      enteredQuantity: l.quantity,
      enteredUnitId: l.unitId,
      businessDate: day,
      sourceType: 'STOCK_TRANSFER',
      sourceId: t.id,
      note: t.documentNo,
      lotId: l.lotId,
    }));
  }

  /**
   * Elle seçilen partiler bu depoda, bu üründe ve kullanılabilir olmalı, miktarı da yetmeli
   * (`force` partiyi eksiye düşürmez). Kalan, ürün kilidi altında okunur.
   */
  private async checkLots(tx: Tx, warehouseId: string, lines: Prepared[]) {
    const picked = lines.filter((l) => l.lotId);
    if (!picked.length) return;
    await lockProducts(tx, lines.map((l) => l.productId));
    // Karantina yalnız parti satırını kilitler: o sırada karantinaya alınan parti eski haliyle okunmaz.
    await lockRows(tx, 'stock_lots', picked.map((l) => l.lotId!));
    const lots = await tx.stockLot.findMany({
      where: { id: { in: [...new Set(picked.map((l) => l.lotId!))] }, warehouseId },
      select: { id: true, lotNo: true, productId: true, remaining: true, recallId: true, quarantinedAt: true, product: { select: { trackLots: true, unit: { select: { abbreviation: true } } } } },
    });
    const lotOf = new Map(lots.map((l) => [l.id, l]));
    const wanted = new Map<string, Dec>();
    for (const l of picked) {
      const lot = lotOf.get(l.lotId!);
      if (!lot || lot.productId !== l.productId) throw new BadRequestException({ statusCode: 400, code: 'LOT_NOT_FOUND', message: tmsg('{ad}: seçilen parti bu depoda bulunamadı.', { ad: l.name }), productId: l.productId, lotId: l.lotId });
      if (!lot.product.trackLots) throw new BadRequestException({ statusCode: 400, code: 'LOT_NOT_TRACKED', message: tmsg('{ad} parti takipli değil; parti seçilemez.', { ad: l.name }), productId: l.productId });
      if (lot.recallId || lot.quarantinedAt)
        throw new ConflictException({
          statusCode: 409,
          code: 'LOT_BLOCKED',
          message: lot.recallId ? tmsg('{ad}: {lotNo} partisi geri çağrıldı; gönderilemez.', { ad: l.name, lotNo: lot.lotNo }) : tmsg('{ad}: {lotNo} partisi karantinada; gönderilemez.', { ad: l.name, lotNo: lot.lotNo }),
          productId: l.productId,
          lotId: lot.id,
        });
      const sum = (wanted.get(lot.id) ?? ZERO).add(l.baseQuantity);
      wanted.set(lot.id, sum);
      if (sum.gt(lot.remaining))
        throw new ConflictException({
          statusCode: 409,
          code: 'LOT_INSUFFICIENT',
          message: tmsg('{ad}: {lotNo} partisinde {miktar} {birim} var.', { ad: l.name, lotNo: lot.lotNo, miktar: formatQty(lot.remaining), birim: lot.product.unit.abbreviation }),
          productId: l.productId,
          lotId: lot.id,
          available: Number(lot.remaining),
        });
    }
  }

  /** Sevkte seçilebilecek partiler, ilk biten önce; seçilemeyenler sonda nedeniyle. */
  lotOptions(access: Access, q: TransferLotOptionsDto) {
    requireAny(access, ['STOCK_TRANSFER']);
    return this.db.run(access, async (tx) => {
      const { warehouse, branch } = await coveredWarehouse(tx, access, q.warehouseId, ['STOCK_TRANSFER']);
      const product = await tx.stockProduct.findUnique({ where: { id: q.productId }, select: { id: true, name: true, businessId: true, trackLots: true, minShipDays: true, unit: { select: { abbreviation: true } } } });
      if (!product || product.businessId !== warehouse.businessId) throw new NotFoundException('Ürün bulunamadı.');
      const today = new Date(`${stockReportDay([branch])}T00:00:00Z`);
      const rows = product.trackLots
        ? await tx.stockLot.findMany({ where: { warehouseId: warehouse.id, productId: product.id, remaining: { gt: 0 } }, orderBy: [{ expiryDate: { sort: 'asc', nulls: 'last' } }, { createdAt: 'asc' }], select: { id: true, lotNo: true, expiryDate: true, remaining: true, recallId: true, quarantinedAt: true }, take: 500 })
        : [];
      const items = rows.map((l) => {
        const daysLeft = l.expiryDate ? daysUntil(l.expiryDate, today) : null;
        return {
          lotId: l.id,
          lotNo: l.lotNo,
          expiryDate: l.expiryDate ? iso(l.expiryDate) : null,
          daysLeft,
          remaining: Number(l.remaining),
          /** Kalan gün ürünün sevk sınırından az (sınır yoksa yalnız günü geçmişse). */
          shortLife: daysLeft !== null && daysLeft < (product.minShipDays ?? 0),
          blocked: l.recallId ? ('RECALLED' as const) : l.quarantinedAt ? ('QUARANTINED' as const) : null,
        };
      });
      return { today: iso(today), product: { id: product.id, name: product.name, unit: product.unit.abbreviation, trackLots: product.trackLots, minShipDays: product.minShipDays }, items: [...items.filter((i) => !i.blocked), ...items.filter((i) => i.blocked)] };
    });
  }

  /** Sevk edilen partilerden son kullanmasına ürünün sevk sınırından az kalanlar. Elle seçilen partide günü geçmiş olan da söylenir. */
  private async lotWarnings(tx: Tx, t: { id: string; targetWarehouseId: string; transferDate: Date; lines: readonly { productId: string; lotId: string | null }[] }) {
    const productIds = [...new Set(t.lines.map((l) => l.productId))];
    const picked = new Set(t.lines.map((l) => l.lotId));
    const products = await tx.stockProduct.findMany({ where: { id: { in: productIds }, trackLots: true }, select: { id: true, name: true, minShipDays: true } });
    const out = [];
    for (const p of products) {
      if (p.minShipDays === null && !t.lines.some((l) => l.productId === p.id && l.lotId)) continue;
      const sent = new Map((await sentLots(tx, t.id, p.id, t.targetWarehouseId)).map((s) => [s.lotId, s.quantity]));
      const lots = await tx.stockLot.findMany({ where: { id: { in: [...sent.keys()] }, expiryDate: { not: null } }, select: { id: true, lotNo: true, expiryDate: true }, orderBy: [{ expiryDate: 'asc' }, { lotNo: 'asc' }] });
      for (const lot of lots) {
        const min = p.minShipDays ?? (picked.has(lot.id) ? 0 : null);
        const daysLeft = daysUntil(lot.expiryDate!, t.transferDate);
        if (min !== null && daysLeft < min) out.push({ productId: p.id, productName: p.name, lotId: lot.id, lotNo: lot.lotNo, expiryDate: iso(lot.expiryDate!), daysLeft, minDays: min, quantity: Number(sent.get(lot.id)) });
      }
    }
    return out;
  }

  /** Sorulmasını isteyen ekrana (`confirmShortLife: false`) sevk yazılmadan uyarı döner; işlem bütünüyle geri alınır. */
  private async askShortLife(tx: Tx, transferId: string, confirm: boolean | undefined) {
    if (confirm !== false) return;
    const lotWarnings = await this.lotWarnings(tx, await tx.stockTransfer.findUniqueOrThrow({ where: { id: transferId }, include: { lines: true } }));
    if (lotWarnings.length)
      throw new ConflictException({ statusCode: 409, code: 'LOT_SHORT_LIFE', message: tmsg('{sayi} partinin son kullanma tarihine sevk sınırından az gün kaldı; kontrol edip onaylayın.', { sayi: lotWarnings.length }), lotWarnings });
  }

  /**
   * Satırların kaynak partileri. Partisi seçilen satır yalnız o partiyi, aynı ürünün öteki
   * satırları kalan partileri taşır. Üründe seçim yoksa boş: belgenin bütün partileri geçerlidir.
   */
  private async lotSharesOf(tx: Tx, t: { id: string; targetWarehouseId: string }, lines: Prepared[]): Promise<(LotShare[] | null)[]> {
    const rest = new Map<string, LotShare[]>();
    for (const productId of new Set(lines.filter((l) => l.lotId).map((l) => l.productId))) {
      const used = (lotId: string) => lines.filter((l) => l.lotId === lotId).reduce((s, l) => s.add(l.baseQuantity), ZERO);
      rest.set(productId, (await sentLots(tx, t.id, productId, t.targetWarehouseId)).map((s) => ({ lotId: s.lotId, quantity: s.quantity.sub(used(s.lotId)) })).filter((s) => s.quantity.gt(0)));
    }
    return lines.map((l) => (l.lotId ? [{ lotId: l.lotId, quantity: l.baseQuantity }] : (rest.get(l.productId) ?? null)));
  }

  /** Teslim alma: hedef depoya giriş; başka işletmeye gönderimde hedef kartın maliyeti güncellenir. */
  private async receiveIn(tx: Tx, actor: LedgerActor, t: { id: string; documentNo: string; targetWarehouseId: string; targetBusinessId: string; sourceBusinessId: string }, all: Prepared[], day: Date) {
    const shares = await this.lotSharesOf(tx, t, all);
    // Sıfır kalan satır (hiç sağlam gelmedi) yazılmaz.
    const received = all.map((l, i) => ({ l, shares: shares[i] })).filter(({ l }) => !l.targetQuantity.isZero());
    const lines = received.map((r) => r.l);
    const cross = t.targetBusinessId !== t.sourceBusinessId;
    await this.ledger.post(
      tx,
      actor,
      received.map(({ l, shares: lotShares }) => ({
        warehouseId: t.targetWarehouseId,
        productId: l.targetProductId,
        type: 'TRANSFER_IN' as const,
        quantity: l.targetQuantity,
        lotSourceProductId: l.productId,
        lotShares,
        unitCost: cross ? (l.targetCost ?? undefined) : undefined,
        businessDate: day,
        sourceType: 'STOCK_TRANSFER',
        sourceId: t.id,
        note: t.documentNo,
      })),
    );
    if (!cross) return;
    // Aynı ürün birkaç satırdaysa son satırın fiyatı geçerlidir; geçmişe de yalnız o yazılır.
    const priced = [...new Map(lines.filter((l) => l.targetCost).map((l) => [l.targetProductId, l])).values()];
    if (!priced.length) return;
    const current = await tx.stockProduct.findMany({ where: { id: { in: priced.map((l) => l.targetProductId) } }, select: { id: true, lastCost: true, lastCostAt: true } });
    const curOf = new Map(current.map((c) => [c.id, c]));
    const changes = [];
    const records = [];
    for (const l of priced) {
      const cur = curOf.get(l.targetProductId)!;
      records.push({ businessId: t.targetBusinessId, productId: l.targetProductId, unitCost: l.targetCost!, previousCost: cur.lastCost, effectiveDate: day, source: 'TRANSFER' as const, sourceId: t.id, note: t.documentNo });
      if (!cur.lastCostAt || cur.lastCostAt.getTime() <= day.getTime()) {
        await tx.stockProduct.update({ where: { id: l.targetProductId }, data: { lastCost: l.targetCost, lastCostAt: day } });
        changes.push({ productId: l.targetProductId, before: cur.lastCost, after: l.targetCost });
      }
    }
    await this.costs.record(tx, actor, records);
    await this.costs.afterCostChange(tx, actor.accountId, t.targetBusinessId, changes);
  }

  private preparedOf(t: TransferRow): Prepared[] {
    return t.lines.map((l) => ({
      productId: l.productId,
      targetProductId: l.targetProductId,
      quantity: l.quantity,
      unitId: l.unitId,
      baseQuantity: l.baseQuantity,
      targetQuantity: l.targetQuantity,
      unitPrice: l.unitPrice,
      exactUnitPrice: l.exactUnitPrice,
      unpriced: l.unpriced,
      discountBp: l.discountBp,
      lineTotal: l.lineTotal,
      baseCost: l.baseCost,
      targetCost: null,
      name: l.product.name,
      unitAbbr: l.unit.abbreviation,
      lotId: l.lotId,
      ...storedOrigin(l),
    }));
  }

  /** Yeni transfer formuna önerilen fiyat ve indirim. Maliyeti göremeyene fiyat gelmez. */
  prices(access: Access, dto: TransferPricesDto) {
    requireAny(access, ['STOCK_TRANSFER']);
    return this.db.run(access, async (tx) => {
      const { warehouse: source, branch: sb } = await coveredWarehouse(tx, access, dto.sourceWarehouseId, ['STOCK_TRANSFER']);
      const { warehouse: target } = await this.resolveTarget(tx, access, source, dto.targetWarehouseId);
      const day = iso(documentDay(dto.transferDate, sb.tz));
      const units = await unitMap(tx);
      const cards = new Map((await tx.stockProduct.findMany({ where: { id: { in: dto.lines.map((l) => l.productId) }, businessId: source.businessId }, select: { ...PRICE_CARD, name: true, unitId: true } })).map((c) => [c.id, c]));
      const show = seesTransferCost(access, { sourceBranchId: source.branchId, sourceBusinessId: source.businessId, targetBranchId: target.branchId, targetBusinessId: target.businessId });
      const showCost = seesRecipeCost(access, [{ id: source.branchId, businessId: source.businessId }]);
      const rule = await loadPairRule(tx, source, target, day, [...cards.keys()]);
      return {
        /** Bu depo çiftinin oranı (on binde); yalnız gönderen şubenin maliyetini görene. */
        markupBp: showCost ? (rule?.markupBp ?? null) : null,
        /** Kişi fiyatı göremez: alanlar boştur, gönderimde öneri yine uygulanır. */
        priceHidden: !show,
        items: dto.lines.map((l, i) => {
          const p = cards.get(l.productId);
          if (!p) throw new BadRequestException(tmsg('{sira}. satır: ürün bulunamadı.', { sira: i + 1 }));
          const { from, to } = unitsFor(units, l.unitId, p.unitId, p.name);
          const s = suggestPrice(p, source, target, rule);
          if (!show || !s.price) return { productId: p.id, unitId: l.unitId, source: null, unitPrice: null, exactUnitPrice: null, discountBp: null, unitCost: null };
          const price = splitPrice(convertUnitPrice(s.price, to, from));
          return { productId: p.id, unitId: l.unitId, source: s.source, unitPrice: price.unitPrice, exactUnitPrice: num(price.exactUnitPrice), discountBp: s.discountBp, unitCost: showCost && s.cost ? Number(roundCost(convertUnitPrice(s.cost, to, from))) : null };
        }),
      };
    });
  }

  // -------------------------------------------------------------------------
  // Gönder, düzelt, teslim al, iptal
  // -------------------------------------------------------------------------

  create(access: Access, dto: CreateTransferDto) {
    requireAny(access, ['STOCK_TRANSFER']);
    const key = transferKey(dto);
    return refuseReused(this.db.run(access, async (tx) => {
      if (key) {
        // Kimlik, yetki denetiminden sonra aranır: yetkisi olmayan kullanıldığını öğrenmez.
        const { branch } = await coveredWarehouse(tx, access, dto.sourceWarehouseId, ['STOCK_TRANSFER']);
        const [saved] = (await findRepeat(tx, branch.id, key)) ?? [];
        if (saved) return { ...(await this.viewIn(tx, access, saved)), duplicate: true };
      }
      const { id } = await this.createIn(tx, access, dto);
      const view = await this.viewIn(tx, access, id);
      if (key) await rememberRequest(tx, access.accountId, view.sourceBranchId, key, [id]);
      return view;
    }));
  }

  /** İşlem içinde transfer gönderir (ürün talebinden sevk de bunu kullanır). */
  async createIn(tx: Tx, access: Access, dto: CreateTransferDto): Promise<{ id: string; documentNo: string }> {
    const { warehouse: source, branch: sb } = await coveredWarehouse(tx, access, dto.sourceWarehouseId, ['STOCK_TRANSFER'], { active: true });
    const { warehouse: target, branch: tb } = await this.resolveTarget(tx, access, source, dto.targetWarehouseId);
    const prepare = !!dto.prepare;
    if (prepare && (dto.receiveNow || dto.invoiced)) throw new BadRequestException('Hazırlanan sevkiyat henüz teslim alınamaz ve faturalanamaz; önce gönderin.');
    const receiveNow = !prepare && this.receivesNow(access, sb, tb, dto.receiveNow);
    if (dto.invoiced) await this.assertInvoiceable(tx, sb.id, tb.id);
    const day = documentDay(dto.transferDate, sb.tz);
    const seesCost = seesTransferCost(access, { sourceBranchId: sb.id, sourceBusinessId: source.businessId, targetBranchId: tb.id, targetBusinessId: target.businessId });
    const lines = fitAmounts(await this.prepare(tx, source, target, iso(day), { lines: dto.lines.map(({ id: _id, ...l }) => l) }), seesCost);
    const name = await actorName(tx, access);
    const actor: LedgerActor = { accountId: access.accountId, userId: access.userId, name };
    await lockDocumentNumbers(tx, 'transfer', access.accountId);
    const documentNo = await this.nextNo(tx, iso(day));
    const t = await tx.stockTransfer.create({
      data: {
        accountId: access.accountId,
        documentNo,
        sourceBusinessId: source.businessId,
        sourceBranchId: sb.id,
        sourceWarehouseId: source.id,
        targetBusinessId: target.businessId,
        targetBranchId: tb.id,
        targetWarehouseId: target.id,
        transferDate: day,
        note: dto.note?.trim() || null,
        vatRate: dto.vatRate ?? 0,
        totalAmount: lines.reduce((s, l) => s + l.lineTotal, 0),
        sentById: access.userId,
        sentByName: name,
        ...planData(dto),
        sourceDecides: dto.sourceDecides ?? (prepare && tb.id !== sb.id),
        ...(prepare ? { status: 'PREPARING' as const, preparedByName: name } : { sentAt: new Date() }),
      },
    });
    await this.writeLines(tx, access.accountId, t.id, lines);
    if (prepare) await this.checkLots(tx, source.id, lines);
    else await this.sendOut(tx, actor, t, lines, day, { ...dto, receiveNow });
    await audit(tx, access, {
      action: prepare ? 'stock.transfer_prepared' : 'stock.transfer_sent',
      entityType: 'STOCK_TRANSFER',
      entityId: t.id,
      meta: { documentNo, from: `${sb.name} / ${source.name}`, to: `${tb.name} / ${target.name}`, lineCount: lines.length, totalAmount: t.totalAmount, received: receiveNow, ...priceChanges(lines) },
    });
    if (dto.invoiced) await this.createInvoices(tx, access, t.id, name);
    return { id: t.id, documentNo };
  }

  /** Aynı şubede mal hemen teslim alınır; istenirse başka şubede de. */
  private receivesNow(access: Access, sb: StockBranch, tb: StockBranch, wanted: boolean | undefined): boolean {
    const canReceive = access.coversBranch('STOCK_TRANSFER', tb);
    const receiveNow = wanted ?? (tb.id === sb.id && canReceive);
    if (receiveNow && !canReceive) throw new ForbiddenException('Hedef şubede teslim alma yetkiniz yok; transfer yolda olarak gönderilsin.');
    return receiveNow;
  }

  /** Mal kaynaktan çıkar; istenirse aynı anda hedefe girer. */
  private async sendOut(tx: Tx, actor: LedgerActor, t: StockTransfer, lines: Prepared[], day: Date, o: { force?: boolean; confirmShortLife?: boolean; receiveNow: boolean }) {
    // Hemen teslim alınacaksa iki tarafın kartları birlikte, sırayla kilitlenir.
    if (o.receiveNow) await lockProducts(tx, lines.flatMap((l) => [l.productId, l.targetProductId]));
    await this.checkLots(tx, t.sourceWarehouseId, lines);
    await this.ledger.post(tx, actor, this.outMovements(t, lines, day), { allowNegative: !!o.force });
    await this.askShortLife(tx, t.id, o.confirmShortLife);
    if (!o.receiveNow) return;
    await this.receiveIn(tx, actor, t, lines, day);
    await tx.stockTransfer.update({ where: { id: t.id }, data: { status: 'RECEIVED', receivedAt: new Date(), receivedByName: actor.name } });
  }

  /**
   * Hazırlanan sevkiyatı gönderir: stok bu anda düşer. Kartlar, depolar ve
   * birimler hazırlandığından beri değişmiş olabilir; satırlar kayıtlı
   * fiyatlarıyla yeniden hazırlanır.
   */
  async dispatchIn(tx: Tx, access: Access, id: string, dto: DispatchTransferDto) {
    requireAny(access, ['STOCK_TRANSFER']);
    const { t, sb } = await this.loadEditable(tx, access, id);
    if (t.status !== 'PREPARING') throw new ConflictException({ statusCode: 409, code: 'TRANSFER_NOT_PREPARING', message: tmsg('Sevkiyat hazırlanıyor durumunda değil; sayfayı yenileyin.') });
    const { warehouse: source } = await coveredWarehouse(tx, access, t.sourceWarehouseId, ['STOCK_TRANSFER'], { active: true });
    const { warehouse: target, branch: tb } = await this.resolveTarget(tx, access, source, t.targetWarehouseId);
    const receiveNow = this.receivesNow(access, sb, tb, dto.receiveNow);
    if (dto.invoiced) await this.assertInvoiceable(tx, sb.id, tb.id);
    const day = documentDay(dto.transferDate, sb.tz);
    const stored = t.lines.map((l) => ({ id: l.id, productId: l.productId, quantity: Number(l.quantity), unitId: l.unitId, discountBp: l.unpriced && !l.discountBp ? undefined : l.discountBp, lotId: l.lotId, ...(l.unpriced ? {} : { stored: l.exactUnitPrice ?? dec(l.unitPrice) }) }));
    const lines = fitAmounts(await this.prepare(tx, source, target, iso(day), { lines: stored }), seesTransferCost(access, t));
    keepOrigins(lines, t.lines);
    const name = await actorName(tx, access);
    await tx.stockTransferLine.deleteMany({ where: { transferId: id } });
    await this.writeLines(tx, access.accountId, id, lines);
    const totalAmount = lines.reduce((s, l) => s + l.lineTotal, 0);
    const sent = await tx.stockTransfer.update({ where: { id }, data: { status: 'IN_TRANSIT', transferDate: day, sentAt: new Date(), sentById: access.userId, sentByName: name, totalAmount } });
    await this.sendOut(tx, { accountId: access.accountId, userId: access.userId, name }, sent, lines, day, { ...dto, receiveNow });
    await audit(tx, access, {
      action: 'stock.transfer_sent',
      entityType: 'STOCK_TRANSFER',
      entityId: id,
      meta: { documentNo: t.documentNo, from: `${sb.name} / ${source.name}`, to: `${tb.name} / ${target.name}`, lineCount: lines.length, totalAmount, received: receiveNow, preparedBy: t.preparedByName },
    });
    if (dto.invoiced) await this.createInvoices(tx, access, id, name);
    return this.viewIn(tx, access, id);
  }

  /** Teslim alınmamış sevkiyatın planı: zaman, araç, rota. Faturalı sevkiyatta da değişir. */
  plan(access: Access, id: string, dto: ShipmentPlanDto) {
    requireAny(access, ['STOCK_TRANSFER']);
    return this.db.run(access, async (tx) => {
      const { t } = await this.loadEditable(tx, access, id);
      if (t.status !== 'PREPARING' && t.status !== 'IN_TRANSIT') throw new ConflictException('Plan yalnız hazırlanan ya da yoldaki sevkiyatta değişir.');
      const data = planData(dto);
      if (Object.keys(data).length) {
        await tx.stockTransfer.update({ where: { id }, data });
        await audit(tx, access, { action: 'stock.transfer_plan_changed', entityType: 'STOCK_TRANSFER', entityId: id, meta: { documentNo: t.documentNo, old: { plannedAt: t.plannedAt, vehicle: t.vehicle, route: t.route }, new: data } as unknown as Prisma.InputJsonObject });
      }
      return this.viewIn(tx, access, id);
    });
  }

  private async writeLines(tx: Tx, accountId: string, transferId: string, lines: Prepared[]) {
    await tx.stockTransferLine.createMany({
      data: lines.map((l, i) => ({
        ...(l.id ? { id: l.id } : {}),
        accountId,
        transferId,
        productId: l.productId,
        targetProductId: l.targetProductId,
        quantity: l.quantity,
        unitId: l.unitId,
        baseQuantity: l.baseQuantity,
        targetQuantity: l.targetQuantity,
        unitPrice: l.unitPrice,
        exactUnitPrice: l.exactUnitPrice,
        unpriced: l.unpriced,
        discountBp: l.discountBp,
        lineTotal: l.lineTotal,
        baseCost: l.baseCost,
        lotId: l.lotId,
        priceSource: l.priceSource,
        suggestedPrice: l.suggestedPrice,
        suggestedDiscountBp: l.suggestedDiscountBp,
        sortOrder: i,
      })),
    });
  }

  /** Transferi kilitleyip okur: durum ve satırlar bu işlem bitene kadar değişmez. */
  private async loadEditable(tx: Tx, access: Access, id: string) {
    await lockRows(tx, 'stock_transfers', [id]);
    const t = await tx.stockTransfer.findUnique({ where: { id }, include: TRANSFER_INCLUDE });
    if (!t) throw new NotFoundException('Transfer bulunamadı.');
    const sb = await coveredBranch(tx, access, t.sourceBranchId, ['STOCK_TRANSFER']);
    return { t, sb };
  }

  /** Yoldaki transferi düzeltir: eski çıkış ters çevrilir, yeni satırlar yazılır. Hazırlanan sevkiyatta yalnız satırlar değişir. */
  update(access: Access, id: string, dto: TransferBodyDto) {
    requireAny(access, ['STOCK_TRANSFER']);
    return this.db.run(access, async (tx) => {
      const { t, sb } = await this.loadEditable(tx, access, id);
      const preparing = t.status === 'PREPARING';
      if (t.status !== 'IN_TRANSIT' && !preparing) throw new ConflictException('Yalnızca yoldaki transfer düzeltilir; teslim alınmış transferi iptal edip yeniden gönderin.');
      if (t.invoiced) throw new ConflictException('Faturalı transfer düzeltilemez; iptal edip yeniden gönderin.');
      const day = documentDay(dto.transferDate ?? iso(t.transferDate), sb.tz);
      const nameOf = (productId: string) => t.lines.find((l) => l.productId === productId)?.product.name ?? '';
      const seesCost = seesTransferCost(access, t);
      // Parti seçimini bilmeyen ekran satırı seçim alanı olmadan geri gönderir: kayıtlı seçim korunur.
      const chosen = dto.lines.map((l) => {
        const prev = l.lotId === undefined && l.id ? t.lines.find((o) => o.id === l.id && o.productId === l.productId) : undefined;
        return prev?.lotId ? { ...l, lotId: prev.lotId } : l;
      });
      const kept = keepStoredPrices(chosen, t.lines, await unitMap(tx), { seesCost, nameOf });
      const lines = fitAmounts(await this.prepare(tx, { id: t.sourceWarehouseId, branchId: t.sourceBranchId, businessId: t.sourceBusinessId }, { id: t.targetWarehouseId, branchId: t.targetBranchId, businessId: t.targetBusinessId }, iso(day), { lines: kept }), seesCost);
      const repriced = keepOrigins(lines, t.lines);
      const name = await actorName(tx, access);
      const actor: LedgerActor = { accountId: access.accountId, userId: access.userId, name };
      await lockProducts(tx, [...t.lines, ...lines].map((l) => l.productId));
      if (!preparing) await this.ledger.post(tx, actor, await this.sourceReversals(tx, t, 'Transfer düzeltildi'), { allowNegative: true });
      await this.checkLots(tx, t.sourceWarehouseId, lines);
      await tx.stockTransferLine.deleteMany({ where: { transferId: id } });
      await this.writeLines(tx, access.accountId, id, lines);
      await tx.stockTransfer.update({ where: { id }, data: { transferDate: day, ...planData(dto), note: dto.note !== undefined ? dto.note.trim() || null : t.note, vatRate: dto.vatRate ?? t.vatRate, totalAmount: lines.reduce((s, l) => s + l.lineTotal, 0) } });
      if (!preparing) {
        await this.ledger.post(tx, actor, this.outMovements(t, lines, day), { allowNegative: !!dto.force });
        await this.askShortLife(tx, id, dto.confirmShortLife);
      }
      await audit(tx, access, { action: 'stock.transfer_updated', entityType: 'STOCK_TRANSFER', entityId: id, meta: { documentNo: t.documentNo, lineCount: lines.length, before: t.totalAmount, after: lines.reduce((s, l) => s + l.lineTotal, 0), ...priceChanges(repriced) } });
      return this.viewIn(tx, access, id);
    });
  }

  /** Kaynak taraftaki hareketlerin tersi (kart başına net). */
  private async sourceReversals(tx: Tx, t: { id: string; documentNo: string; sourceWarehouseId: string; transferDate: Date }, note: string): Promise<MovementInput[]> {
    const net = await tx.stockMovement.groupBy({ by: ['productId'], where: { sourceType: 'STOCK_TRANSFER', sourceId: t.id, warehouseId: t.sourceWarehouseId }, _sum: { quantity: true } });
    return net
      .filter((n) => !(n._sum.quantity ?? ZERO).isZero())
      .map((n) => ({ warehouseId: t.sourceWarehouseId, productId: n.productId, type: 'TRANSFER_REVERSAL' as const, quantity: (n._sum.quantity ?? ZERO).neg(), businessDate: t.transferDate, sourceType: 'STOCK_TRANSFER', sourceId: t.id, note: `${t.documentNo}: ${note}` }));
  }

  /**
   * Teslimin tersi: mal girdiği gün ve girdiği fiyatla geri çıkar. Böylece iptal
   * edilen teslim o günün stoğundan da ortalama maliyetinden de bütünüyle kalkar.
   */
  private async receiptReversals(tx: Tx, t: { id: string; documentNo: string; sourceBusinessId: string; targetBusinessId: string; targetWarehouseId: string }, note: string): Promise<MovementInput[]> {
    const cross = t.sourceBusinessId !== t.targetBusinessId;
    const received = await tx.stockMovement.findMany({ where: { sourceType: 'STOCK_TRANSFER', sourceId: t.id, warehouseId: t.targetWarehouseId, type: 'TRANSFER_IN' }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
    return received.map((m) => ({
      warehouseId: t.targetWarehouseId,
      productId: m.productId,
      type: 'TRANSFER_REVERSAL' as const,
      quantity: m.quantity.neg(),
      unitCost: cross && m.costGiven !== false ? (m.unitCost ?? undefined) : undefined,
      businessDate: m.businessDate,
      sourceType: 'STOCK_TRANSFER',
      sourceId: t.id,
      note: `${t.documentNo}: ${note}`,
    }));
  }

  /**
   * Teslim alma. Satır verilmezse gönderildiği gibi alınır. Satır satır
   * sayılan ve hasarlı miktar verilirse hedefe yalnız sağlam gelen girer;
   * eksik kısım kaynağa geri girer ya da yolda kayıp sayılır, fazla gelen
   * kaynaktan ek çıkış olarak yazılır. Fark kaydı denetime ve fark raporuna
   * düşer.
   */
  receive(access: Access, id: string, dto: ReceiveTransferDto = {}, by?: string) {
    requireAny(access, ['STOCK_TRANSFER']);
    return this.db.run(access, async (tx) => {
      await lockRows(tx, 'stock_transfers', [id]);
      const t = await tx.stockTransfer.findUnique({ where: { id }, include: TRANSFER_INCLUDE });
      if (!t) throw new NotFoundException('Transfer bulunamadı.');
      const tb = await coveredBranch(tx, access, t.targetBranchId, ['STOCK_TRANSFER']);
      if (t.status === 'PREPARING') throw new ConflictException('Sevkiyat hazırlanıyor; gönderilmeden teslim alınamaz.');
      if (t.status !== 'IN_TRANSIT') throw new ConflictException(t.status === 'RECEIVED' ? 'Transfer zaten teslim alındı.' : 'İptal edilen transfer teslim alınamaz.');
      const name = by ?? (await actorName(tx, access));
      const day = documentDay(undefined, tb.tz);
      const counted = countReceipt(t.lines, dto);
      const lines = this.preparedOf(t);
      for (const [i, c] of counted.entries()) lines[i].targetQuantity = c.targetIn;
      // Başka işletmeye gönderimde hedef maliyet: transfer fiyatı, hedef kartın birimine çevrilmiş.
      if (t.targetBusinessId !== t.sourceBusinessId) {
        const units = await unitMap(tx);
        for (const [i, l] of t.lines.entries()) {
          const from = units.get(l.product.unitId)!;
          const to = units.get(l.targetProduct.unitId)!;
          lines[i].targetCost = l.baseCost ? roundCost(convertUnitPrice(l.baseCost, from, to)) : null;
        }
      }
      const actor: LedgerActor = { accountId: access.accountId, userId: access.userId, name };
      const receiveDay = day.getTime() < t.transferDate.getTime() ? t.transferDate : day;
      const differs = counted.some((c) => c.differs);
      const short = counted.some((c) => c.short.gt(0));
      // Kararı gönderen verecekse teslim alanın seçimi yalnız öneridir.
      const wanted = dto.shortageAction === 'SOURCE_DECIDES' ? undefined : dto.shortageAction;
      const sourceDecides = t.sourceDecides || dto.shortageAction === 'SOURCE_DECIDES';
      if (short && !wanted && !sourceDecides) throw new BadRequestException('Eksik gelen ürün var: eksik miktarın kaynağa geri mi alınacağını yoksa yolda kayıp mı sayılacağını seçin.');
      const shortageAction = short && !sourceDecides ? await this.shortageResult(tx, access, t, counted, wanted!, tb.tz, name) : null;
      await lockProducts(tx, t.lines.flatMap((l) => [l.productId, l.targetProductId]));
      // Sağlam gelen miktar hedefe girer (sıfır kalan satır yazılmaz).
      const lotShares = await this.lotSharesOf(tx, t, lines);
      await this.receiveIn(tx, actor, t, lines, receiveDay);
      // Kaynak düzeltmesi: eksik geri alınırsa kaynağa giriş, fazla gelense kaynaktan ek çıkış.
      const fixes = this.sourceFixes(t, counted.map((c) => (shortageAction === 'RETURN_TO_SOURCE' ? c.shortBase : ZERO).minus(c.overBase)), lotShares, receiveDay);
      if (fixes.length) await this.ledger.post(tx, actor, fixes, { allowNegative: true });
      for (const [i, c] of counted.entries()) {
        if (!c.recorded) continue;
        await tx.stockTransferLine.update({
          where: { id: t.lines[i].id },
          data: { receivedQuantity: c.received, damagedQuantity: c.damaged, differenceReason: c.differs ? c.reason : null, differenceNote: c.note },
        });
      }
      await tx.stockTransfer.update({
        where: { id },
        data: { status: 'RECEIVED', receivedAt: new Date(), receivedByName: name, hasDifference: differs, shortageAction, receiveNote: dto.note?.trim() || null, ...(differs ? { sourceDecides, shortageProposal: sourceDecides && short ? (wanted ?? null) : null } : {}) },
      });
      await audit(tx, access, { action: 'stock.transfer_received', entityType: 'STOCK_TRANSFER', entityId: id, meta: { documentNo: t.documentNo, branchId: tb.id, lineCount: t.lines.length, difference: differs } });
      if (differs) {
        await audit(tx, access, {
          action: 'stock.transfer_difference',
          entityType: 'STOCK_TRANSFER',
          entityId: id,
          meta: {
            documentNo: t.documentNo,
            shortageAction,
            ...(sourceDecides ? { sourceDecides: true, proposal: wanted ?? null } : {}),
            lines: counted
              .map((c, i) => ({ c, l: t.lines[i] }))
              .filter(({ c }) => c.differs)
              .map(({ c, l }) => ({ product: l.product.name, sent: Number(l.quantity), received: Number(c.received), damaged: Number(c.damaged), reason: c.reason })),
          },
        });
      }
      return this.viewIn(tx, access, id);
    });
  }

  /** Kaynak deponun düzeltmesi, satır başına stok birimiyle: artı eksiğin geri girişi, eksi fazla gidenin çıkışı. */
  private sourceFixes(t: TransferRow, deltas: Dec[], lotShares: (LotShare[] | null)[], day: Date): MovementInput[] {
    return deltas.flatMap((delta, i) =>
      delta.isZero()
        ? []
        : [
            {
              warehouseId: t.sourceWarehouseId,
              productId: t.lines[i].productId,
              type: 'TRANSFER_REVERSAL' as const,
              quantity: delta,
              businessDate: day,
              sourceType: 'STOCK_TRANSFER',
              sourceId: t.id,
              note: `${t.documentNo}: ${delta.gt(0) ? 'eksik teslim kaynağa geri alındı' : 'fazla teslim kaynaktan düşüldü'}`,
              lotShares: delta.isPositive() ? lotShares[i] : null,
              lotId: delta.isNegative() ? t.lines[i].lotId : null,
            },
          ],
    );
  }

  /**
   * Eksiğin kaydedilecek akıbeti. Sonraki sevkiyatta gelecek eksik de önce
   * kaynağa döner; taslak sevk edilince yeniden çıkar.
   */
  private async shortageResult(tx: Tx, access: Access, t: TransferRow, counted: CountedLine[], action: ShortageAction, targetTz: string, name: string): Promise<'RETURN_TO_SOURCE' | 'WRITE_OFF'> {
    if (action !== 'NEXT_SHIPMENT') return action;
    const archived = await tx.stockWarehouse.count({ where: { id: { in: [t.sourceWarehouseId, t.targetWarehouseId] }, archivedAt: { not: null } } });
    if (archived) throw new ConflictException('Kaynak ya da hedef depo arşivde; eksik sonraki sevkiyata bırakılamaz.');
    await openNextShipment(tx, access, { carriedFromTransferId: t.id }, {
      route: { businessId: t.targetBusinessId, branchId: t.targetBranchId, warehouseId: t.targetWarehouseId, supplyBusinessId: t.sourceBusinessId, supplyBranchId: t.sourceBranchId, supplyWarehouseId: t.sourceWarehouseId },
      documentNo: t.documentNo, tz: targetTz, actor: name, requestedById: access.userId, requestedByName: name,
      lines: counted.map((c, i) => ({ productId: t.lines[i].productId, unitId: t.lines[i].unitId, quantity: c.short })).filter((l) => l.quantity.gt(0)),
    });
    return 'RETURN_TO_SOURCE';
  }

  /** Gönderenin teslim farkı kararı: farkı kapatır, eksik kaynağa döndüyse stoğa bugün girer. */
  decideDifference(access: Access, id: string, dto: DifferenceDecisionDto) {
    requireAny(access, ['STOCK_TRANSFER']);
    return this.db.run(access, async (tx) => {
      const { t, sb } = await this.loadEditable(tx, access, id);
      if (decisionOf(t) !== 'PENDING') throw new ConflictException({ statusCode: 409, code: 'DIFFERENCE_NOT_PENDING', message: tmsg('Bu transferde karar bekleyen teslim farkı yok; sayfayı yenileyin.') });
      const counted = countReceipt(t.lines, { lines: t.lines.filter((l) => l.receivedQuantity !== null).map((l) => ({ lineId: l.id, receivedQuantity: Number(l.receivedQuantity), damagedQuantity: Number(l.damagedQuantity ?? 0) })) });
      const short = counted.some((c) => c.short.gt(0));
      if (short && !dto.shortageAction) throw new BadRequestException('Eksik gelen ürün var: eksik miktarın kaynağa geri mi alınacağını yoksa yolda kayıp mı sayılacağını seçin.');
      const name = await actorName(tx, access);
      const target = await tx.branch.findUniqueOrThrow({ where: { id: t.targetBranchId }, select: { timezone: true, business: { select: { timezone: true } } } });
      const shortageAction = short ? await this.shortageResult(tx, access, t, counted, dto.shortageAction!, target.timezone ?? target.business.timezone, name) : null;
      if (shortageAction === 'RETURN_TO_SOURCE') {
        await lockProducts(tx, t.lines.map((l) => l.productId));
        const today = documentDay(undefined, sb.tz);
        const fixes = this.sourceFixes(t, counted.map((c) => c.shortBase), await this.lotSharesOf(tx, t, this.preparedOf(t)), today < t.transferDate ? t.transferDate : today);
        await this.ledger.post(tx, { accountId: access.accountId, userId: access.userId, name }, fixes, { allowNegative: true });
      }
      const note = dto.note?.trim() || null;
      await tx.stockTransfer.update({ where: { id }, data: { shortageAction, differenceDecidedAt: new Date(), differenceDecidedByName: name, differenceDecisionNote: note } });
      await audit(tx, access, { action: 'stock.transfer_difference_decided', entityType: 'STOCK_TRANSFER', entityId: id, meta: { documentNo: t.documentNo, shortageAction, nextShipment: dto.shortageAction === 'NEXT_SHIPMENT' && short, proposal: t.shortageProposal, note } });
      return this.viewIn(tx, access, id);
    });
  }

  /** İptal: iki taraftaki hareketler ters çevrilir, transferin belgeleri iptal edilir. */
  cancel(access: Access, id: string, dto: ReasonDto) {
    requireAny(access, ['STOCK_TRANSFER']);
    return this.db.run(access, async (tx) => {
      const { t } = await this.loadEditable(tx, access, id);
      if (t.status === 'CANCELLED') throw new ConflictException('Transfer zaten iptal edilmiş.');
      if (t.status === 'RECEIVED') await coveredBranch(tx, access, t.targetBranchId, ['STOCK_TRANSFER']);
      const name = await actorName(tx, access);
      const reason = dto.reason.trim();
      const actor: LedgerActor = { accountId: access.accountId, userId: access.userId, name };
      // Talep satırları ürünlerden önce kilitlenir (sevk de bu sırayı izler).
      await lockRows(tx, 'stock_product_requests', [...(await requestsOfTransfer(tx, id)).map((r) => r.id), ...(await nextShipmentIds(tx, { carriedFromTransferId: id }))]);
      // Teslimde sonraki sevkiyata bırakılan eksik de geri alınır; yola çıktıysa iptal reddedilir.
      await closeNextShipment(tx, access, { carriedFromTransferId: id }, { strict: true, actor: name, documentNo: t.documentNo });
      const inputs = [...(await this.sourceReversals(tx, t, reason)), ...(await this.receiptReversals(tx, t, reason))];
      await this.ledger.post(tx, actor, inputs, { allowNegative: true });
      if (t.status === 'RECEIVED' && t.targetBusinessId !== t.sourceBusinessId) await this.costs.revertSource(tx, access.accountId, t.targetBusinessId, 'TRANSFER', t.id);
      const invoices = await tx.ledgerInvoice.updateMany({
        where: { stockTransferId: id, status: { not: 'CANCELLED' } },
        data: { status: 'CANCELLED', decidedAt: new Date(), decidedById: access.membershipId, decidedByName: name, decisionReason: `Transfer iptal edildi: ${reason}`.slice(0, 300) },
      });
      await tx.stockTransfer.update({ where: { id }, data: { status: 'CANCELLED', cancelledAt: new Date(), cancelledByName: name, cancelReason: reason } });
      // Sevkiyat: bu transferle sevk edilen ürün talepleri yeniden sevk edilebilsin diye onaylı duruma döner.
      const reopened = { count: await reopenRequestsForTransfer(tx, id) };
      await audit(tx, access, { action: 'stock.transfer_cancelled', entityType: 'STOCK_TRANSFER', entityId: id, meta: { documentNo: t.documentNo, from: t.status, reason, invoicesCancelled: invoices.count, requestsReopened: reopened.count } });
      return this.viewIn(tx, access, id);
    });
  }

  // -------------------------------------------------------------------------
  // İrsaliye ve fatura
  // -------------------------------------------------------------------------

  private async assertInvoiceable(tx: Tx, sourceBranchId: string, targetBranchId: string) {
    if (!(await isModuleEnabled(tx, 'FINANCE'))) throw new BadRequestException('Faturalı transfer için Gider ve kasa modülü açık olmalı.');
    if (sourceBranchId === targetBranchId) throw new BadRequestException('Aynı şube içindeki transfer faturalanmaz.');
  }

  /** Mevcut transferi faturalandırır. */
  invoice(access: Access, id: string) {
    requireAny(access, ['STOCK_TRANSFER']);
    return this.db.run(access, async (tx) => {
      const { t } = await this.loadEditable(tx, access, id);
      if (t.status === 'CANCELLED') throw new ConflictException('İptal edilen transfer faturalanamaz.');
      if (t.status === 'PREPARING') throw new ConflictException('Sevkiyat hazırlanıyor; gönderilmeden faturalanamaz.');
      if (t.invoiced) throw new ConflictException('Transfer zaten faturalı.');
      await this.assertInvoiceable(tx, t.sourceBranchId, t.targetBranchId);
      await this.createInvoices(tx, access, id, await actorName(tx, access));
      return this.viewIn(tx, access, id);
    });
  }

  /** Kaynakta satış faturası ve irsaliye, hedefte alış faturası (onaylı). */
  private async createInvoices(tx: Tx, access: Access, id: string, name: string) {
    const t = await tx.stockTransfer.findUniqueOrThrow({ where: { id }, include: TRANSFER_INCLUDE });
    const inputs: LineInput[] = t.lines.map((l) => {
      const unitPrice = invoiceUnitPrice(l);
      const gross = Math.round(Number(l.quantity) * unitPrice);
      return { quantity: Number(l.quantity), unitPrice, vatRate: t.vatRate, discount: Math.max(0, gross - l.lineTotal) };
    });
    const calc = computeInvoice(inputs);
    const now = new Date();
    const make = async (kind: 'SALES' | 'PURCHASE' | 'DISPATCH', businessId: string, branchId: string, counterBranchId: string, side: 'source' | 'target') => {
      const inv = await tx.ledgerInvoice.create({
        data: {
          accountId: access.accountId,
          businessId,
          branchId,
          kind,
          status: 'APPROVED',
          partyType: 'BRANCH',
          counterBranchId,
          documentNo: t.documentNo,
          documentDate: t.transferDate,
          description: `Depo transferi ${t.documentNo}: ${t.sourceWarehouse.name} → ${t.targetWarehouse.name}`.slice(0, 300),
          stockTransferId: t.id,
          stockWarehouseId: side === 'source' ? t.sourceWarehouseId : t.targetWarehouseId,
          subtotal: calc.subtotal,
          lineDiscountTotal: calc.lineDiscountTotal,
          discount: calc.discount,
          otvTotal: calc.otvTotal,
          vatTotal: calc.vatTotal,
          grandTotal: calc.grandTotal,
          vatBreakdown: calc.vatBreakdown as unknown as Prisma.InputJsonValue,
          createdById: access.membershipId,
          createdByName: name,
          decidedAt: now,
          decidedById: access.membershipId,
          decidedByName: name,
        },
      });
      await tx.ledgerInvoiceLine.createMany({
        data: t.lines.map((l, i) => ({
          accountId: access.accountId,
          invoiceId: inv.id,
          sortOrder: i,
          productName: (side === 'source' ? l.product.name : l.targetProduct.name).slice(0, 200),
          quantity: l.quantity,
          unit: l.unit.abbreviation,
          unitPrice: inputs[i].unitPrice,
          vatRate: t.vatRate,
          stockProductId: side === 'source' ? l.productId : l.targetProductId,
          stockUnitId: l.unitId,
          ...calc.lines[i],
        })),
      });
      return inv.id;
    };
    const sales = await make('SALES', t.sourceBusinessId, t.sourceBranchId, t.targetBranchId, 'source');
    const dispatch = await make('DISPATCH', t.sourceBusinessId, t.sourceBranchId, t.targetBranchId, 'source');
    const purchase = await make('PURCHASE', t.targetBusinessId, t.targetBranchId, t.sourceBranchId, 'target');
    // u-muhasebe A8 (t-onarim): hedefteki alış faturası onay penceresinden geçmez ve fiyatı iç
    // transfer fiyatıdır; sapma kuralı burada onayı durdurmaz, eşiği aşan kalemler denetim kaydına düşer.
    const deviations = await priceDeviations(tx, purchase);
    if (deviations.items.length) {
      await audit(tx, access, {
        action: 'ledger.invoice_price_deviation_recorded',
        entityType: 'INVOICE',
        entityId: purchase,
        meta: { documentNo: t.documentNo, source: 'STOCK_TRANSFER', threshold: deviations.threshold, lines: deviations.items.map((d) => ({ product: d.productName, changePct: d.changePct })) },
      });
    }
    await tx.stockTransfer.update({ where: { id }, data: { invoiced: true } });
    await audit(tx, access, { action: 'stock.transfer_invoiced', entityType: 'STOCK_TRANSFER', entityId: id, meta: { documentNo: t.documentNo, grandTotal: calc.grandTotal, invoices: [sales, dispatch, purchase] } });
  }

  // -------------------------------------------------------------------------
  // Liste ve ayrıntı
  // -------------------------------------------------------------------------

  private async scope(tx: Tx, access: Access, q: TransferQueryDto) {
    const branches = await visibleBranches(tx, access, READERS, { businessId: q.businessId, branchId: q.branchId, includeArchived: true });
    const ids = branches.map((b) => b.id);
    // Bekleyen iş, tarih seçilmedikçe eskidi diye listeden düşmez.
    const open = q.late || q.decision || q.status === 'PREPARING';
    const range = open && !q.from && !q.to ? null : resolveRange(q.from, q.to, stockReportDay(branches), 30);
    const side = (dir: 'IN' | 'OUT'): Prisma.StockTransferWhereInput =>
      dir === 'OUT' ? { sourceBranchId: { in: ids }, ...(q.warehouseId ? { sourceWarehouseId: q.warehouseId } : {}) } : { targetBranchId: { in: ids }, ...(q.warehouseId ? { targetWarehouseId: q.warehouseId } : {}) };
    const text = q.q?.trim();
    const where: Prisma.StockTransferWhereInput = {
      ...(range ? { transferDate: { gte: range.from, lte: range.to } } : {}),
      ...(q.status ? { status: q.status } : q.includePreparing || q.late ? {} : { status: { not: 'PREPARING' } }),
      ...(q.direction ? side(q.direction) : { OR: [side('OUT'), side('IN')] }),
      AND: [
        ...(text ? [{ OR: [trContains('documentNo', text), trContains('note', text), trContains('despatchNo', text), { lines: { some: { product: trContains('name', text) } } }] }] : []),
        ...(q.late ? [{ plannedAt: { lt: new Date() }, status: { in: ['PREPARING' as const, 'IN_TRANSIT' as const] } }] : []),
        ...(q.decision ? [PENDING_DECISION] : []),
      ],
    };
    return { where, branches, range };
  }

  private async names(tx: Tx, rows: { sourceBranchId: string; targetBranchId: string }[]) {
    const ids = [...new Set(rows.flatMap((r) => [r.sourceBranchId, r.targetBranchId]))];
    const b = ids.length ? await tx.branch.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, business: { select: { name: true } } } }) : [];
    return new Map(b.map((x) => [x.id, x]));
  }

  private view(t: TransferRow, names: Map<string, { name: string; business: { name: string } }>, seen: Set<string>) {
    return {
      id: t.id,
      documentNo: t.documentNo,
      transferDate: iso(t.transferDate),
      status: t.status,
      statusLabel: labelText(STATUS_LABEL[t.status]),
      direction: seen.has(t.sourceBranchId) ? (seen.has(t.targetBranchId) ? 'BOTH' : 'OUT') : 'IN',
      sourceBusinessId: t.sourceBusinessId,
      sourceBranchId: t.sourceBranchId,
      sourceBranchName: names.get(t.sourceBranchId)?.name ?? '',
      sourceBusinessName: names.get(t.sourceBranchId)?.business.name ?? '',
      sourceWarehouseId: t.sourceWarehouseId,
      sourceWarehouseName: t.sourceWarehouse.name,
      targetBusinessId: t.targetBusinessId,
      targetBranchId: t.targetBranchId,
      targetBranchName: names.get(t.targetBranchId)?.name ?? '',
      targetBusinessName: names.get(t.targetBranchId)?.business.name ?? '',
      targetWarehouseId: t.targetWarehouseId,
      targetWarehouseName: t.targetWarehouse.name,
      crossBusiness: t.sourceBusinessId !== t.targetBusinessId,
      invoiced: t.invoiced,
      hasDifference: t.hasDifference,
      vatRate: t.vatRate,
      totalAmount: t.totalAmount as number | null,
      /** Fiyatı bilinmeyen satır sayısı; toplam bu satırları içermez. */
      unpricedCount: unpricedIn(t.lines) as number | null,
      lineCount: t.lines.length,
      note: t.note,
      plannedAt: t.plannedAt,
      vehicle: t.vehicle,
      route: t.route,
      /** Planlanan zamanı geçti, teslim alınmadı. */
      late: isLate(t),
      /** Planlanan zamandan sonra teslim alındı. */
      deliveredLate: !!t.plannedAt && !!t.receivedAt && t.status === 'RECEIVED' && t.receivedAt > t.plannedAt,
      sourceDecides: t.sourceDecides,
      differenceDecision: decisionOf(t),
      preparedByName: t.preparedByName,
      sentAt: t.sentAt,
      sentByName: t.status === 'PREPARING' || (t.status === 'CANCELLED' && t.preparedByName && !t.sentAt) ? null : t.sentByName,
      createdAt: t.createdAt,
      receivedAt: t.receivedAt,
      receivedByName: t.receivedByName,
      cancelledAt: t.cancelledAt,
      cancelledByName: t.cancelledByName,
      cancelReason: t.cancelReason,
      /** Dış programın yazdığı e-irsaliye numarası. */
      despatch: t.despatchNo ? { number: t.despatchNo, source: t.despatchSource, at: t.despatchAt } : null,
    };
  }

  list(access: Access, q: TransferQueryDto) {
    requireAny(access, READERS);
    return this.db.run(access, async (tx) => {
      const { where, branches, range } = await this.scope(tx, access, q);
      const rows = await tx.stockTransfer.findMany({ where, include: TRANSFER_INCLUDE, orderBy: [{ transferDate: 'desc' }, { createdAt: 'desc' }], take: 1000 });
      const names = await this.names(tx, rows);
      const seen = new Set(branches.map((b) => b.id));
      const items = rows.map((t) => this.view(t, names, seen)).map((v) => (seesTransferCost(access, v) ? v : { ...v, totalAmount: null, unpricedCount: null }));
      // Hazırlanan sevkiyat henüz gitmedi: tutarlara yalnız ayrıca istenince girer.
      const live = rows.filter((t) => t.status !== 'CANCELLED' && (t.status !== 'PREPARING' || q.status === 'PREPARING'));
      // Toplamlar yalnız bütün transferlerin fiyatını görebilene.
      const showAmounts = live.every((t) => seesTransferCost(access, t));
      // Ürüne göre gruplama: iptal edilmemiş transferlerin satırları.
      const units = await unitMap(tx);
      const byProduct = new Map<string, { productId: string; productName: string; productCode: string; unit: string; quantity: number; amount: number; unpricedCount: number; transfers: number }>();
      for (const t of live)
        for (const l of t.lines) {
          const g = byProduct.get(l.productId) ?? { productId: l.productId, productName: l.product.name, productCode: l.product.code, unit: units.get(l.product.unitId)?.abbreviation ?? '', quantity: 0, amount: 0, unpricedCount: 0, transfers: 0 };
          g.quantity = Math.round((g.quantity + Number(l.baseQuantity)) * 10_000) / 10_000;
          g.amount += l.lineTotal;
          if (l.unpriced) g.unpricedCount++;
          g.transfers++;
          byProduct.set(l.productId, g);
        }
      return {
        from: range?.fromDay ?? null,
        to: range?.toDay ?? null,
        items,
        groups: q.groupByProduct
          ? showAmounts
            ? [...byProduct.values()].sort((a, b) => b.amount - a.amount)
            : [...byProduct.values()].sort((a, b) => a.productName.localeCompare(b.productName, 'tr')).map((g) => ({ ...g, amount: null, unpricedCount: null }))
          : null,
        total: { count: items.length, amount: showAmounts ? live.reduce((s, t) => s + t.totalAmount, 0) : null, unpricedCount: showAmounts ? live.reduce((s, t) => s + unpricedIn(t.lines), 0) : null, inTransit: rows.filter((t) => t.status === 'IN_TRANSIT').length, preparing: rows.filter((t) => t.status === 'PREPARING').length, late: rows.filter((t) => isLate(t)).length, pendingDecisions: rows.filter((t) => decisionOf(t) === 'PENDING').length },
        canCreate: access.has('STOCK_TRANSFER'),
        /** Sunucu hazırlanan sevkiyatı, planı ve gönderenin fark kararını bilir. */
        acceptsPreparing: true,
      };
    });
  }

  async export(access: Access, q: TransferQueryDto, lang: Lang = 'tr'): Promise<ExportFile> {
    requireAny(access, READERS);
    const { rows, range } = await this.db.run(access, async (tx) => {
      const { where, branches, range } = await this.scope(tx, access, q);
      const list = await tx.stockTransfer.findMany({ where, include: TRANSFER_INCLUDE, orderBy: [{ transferDate: 'desc' }, { createdAt: 'desc' }], take: 5000 });
      const names = await this.names(tx, list);
      const seen = new Set(branches.map((b) => b.id));
      return { rows: list.flatMap((t) => t.lines.map((l) => ({ t: this.view(t, names, seen), l, show: seesTransferCost(access, t) }))), range };
    });
    type Row = (typeof rows)[number];
    const priced = !rows.length || rows.some((r) => r.show);
    const columns: CsvColumn<Row>[] = [
      { header: t(lang, 'Tarih'), value: (r) => r.t.transferDate },
      { header: t(lang, 'Belge no'), value: (r) => r.t.documentNo },
      { header: t(lang, 'Durum'), value: (r) => t(lang, r.t.statusLabel) },
      { header: t(lang, 'Kaynak'), value: (r) => `${r.t.sourceBranchName} / ${r.t.sourceWarehouseName}` },
      { header: t(lang, 'Hedef'), value: (r) => `${r.t.targetBranchName} / ${r.t.targetWarehouseName}` },
      { header: t(lang, 'Stok kodu'), value: (r) => r.l.product.code },
      { header: t(lang, 'Ürün'), value: (r) => r.l.product.name },
      { header: t(lang, 'Miktar'), value: (r) => Number(r.l.quantity) },
      { header: t(lang, 'Birim'), value: (r) => r.l.unit.abbreviation },
      ...(priced ? [{ header: t(lang, 'Birim fiyat (TL)'), value: (r: Row) => (r.show && !r.l.unpriced ? tl(r.l.exactUnitPrice ? Number(r.l.exactUnitPrice) : r.l.unitPrice) : '') }] : []),
      { header: t(lang, 'İndirim (%)'), value: (r) => r.l.discountBp / 100 },
      ...(priced ? [{ header: t(lang, 'Tutar (TL)'), value: (r: Row) => (r.show && !r.l.unpriced ? tl(r.l.lineTotal) : '') }] : []),
      { header: t(lang, 'Faturalı'), value: (r) => (r.t.invoiced ? t(lang, 'Evet') : t(lang, 'Hayır')) },
    ];
    return exportFile(`depo-transferleri-${range ? `${range.fromDay}_${range.toDay}` : 'acik'}`, 'Depo transferleri', q.format, columns, rows, range ? { from: range.fromDay, to: range.toDay } : {}, lang);
  }

  private async detailIn(tx: Tx, access: Access, id: string) {
    const t = await tx.stockTransfer.findUnique({ where: { id }, include: TRANSFER_INCLUDE });
    if (!t) throw new NotFoundException('Transfer bulunamadı.');
    const visible = await visibleBranches(tx, access, READERS, { includeArchived: true });
    const seen = new Set(visible.map((b) => b.id));
    if (!seen.has(t.sourceBranchId) && !seen.has(t.targetBranchId)) throw new ForbiddenException('Bu transfer yetki alanınızda değil.');
    const names = await this.names(tx, [t]);
    const units = await unitMap(tx);
    const invoices = await tx.ledgerInvoice.findMany({ where: { stockTransferId: id }, select: { id: true, kind: true, status: true, documentNo: true, branchId: true, grandTotal: true }, orderBy: { createdAt: 'asc' } });
    const lineLots = new Map((await tx.stockLot.findMany({ where: { id: { in: t.lines.map((l) => l.lotId).filter((x): x is string => !!x) } }, select: { id: true, lotNo: true, expiryDate: true } })).map((l) => [l.id, l]));
    const coversSource = access.coversBranch('STOCK_TRANSFER', { id: t.sourceBranchId, businessId: t.sourceBusinessId });
    const coversTarget = access.coversBranch('STOCK_TRANSFER', { id: t.targetBranchId, businessId: t.targetBusinessId });
    return {
      ...this.view(t, names, seen),
      handover: canHandover(access, t, seen),
      lines: t.lines.map((l) => ({
        id: l.id,
        productId: l.productId,
        productName: l.product.name,
        productCode: l.product.code,
        targetProductId: l.targetProductId,
        targetProductName: l.targetProduct.name,
        quantity: Number(l.quantity),
        unitId: l.unitId,
        unit: l.unit.abbreviation,
        baseQuantity: Number(l.baseQuantity),
        baseUnit: units.get(l.product.unitId)?.abbreviation ?? '',
        targetQuantity: Number(l.targetQuantity),
        targetUnit: units.get(l.targetProduct.unitId)?.abbreviation ?? '',
        /** Fiyat bilinmiyorsa boş; yazılmış 0 gerçek sıfırdır. */
        unpriced: l.unpriced,
        unitPrice: l.unpriced ? null : l.unitPrice,
        /** Kuruşun altı varsa asıl birim fiyat (ör. 11,1 kuruş/g); yoksa boş. */
        exactUnitPrice: num(l.exactUnitPrice),
        discountBp: l.discountBp,
        /** Fiyat nereden geldi (RULE depo çiftinin kuralı, CARD şube fiyatı, COST maliyet, MANUAL elle); elle değiştirildiyse önerilen. Yalnız gönderen taraf görür. */
        priceSource: l.priceSource as PriceOrigin['priceSource'],
        suggestedUnitPrice: num(l.suggestedPrice),
        suggestedDiscountBp: l.suggestedDiscountBp,
        lineTotal: l.unpriced ? null : l.lineTotal,
        baseCost: num(l.baseCost),
        /** Elle seçilen kaynak parti; boşsa kendiliğinden seçildi. */
        lotId: l.lotId,
        lotNo: lineLots.get(l.lotId ?? '')?.lotNo ?? null,
        lotExpiryDate: lineLots.get(l.lotId ?? '')?.expiryDate ? iso(lineLots.get(l.lotId!)!.expiryDate!) : null,
        receivedQuantity: l.receivedQuantity === null ? null : Number(l.receivedQuantity),
        damagedQuantity: l.damagedQuantity === null ? null : Number(l.damagedQuantity),
        differenceReason: l.differenceReason,
        differenceReasonLabel: l.differenceReason ? labelText(REASON_LABEL[l.differenceReason as keyof typeof REASON_LABEL]) : null,
        differenceNote: l.differenceNote,
        lossAmount: t.status === 'RECEIVED' ? lossValue(l, t.shortageAction) : 0,
      })),
      shortageAction: t.shortageAction,
      shortageActionLabel: t.shortageAction ? labelText(SHORTAGE_LABEL[t.shortageAction as keyof typeof SHORTAGE_LABEL]) : null,
      /** Teslimde sonraki sevkiyata bırakılan eksiğin taslağı (sevke hazır ürün talebi). */
      nextShipment: await nextShipmentOf(tx, { carriedFromTransferId: id }),
      receiveNote: t.receiveNote,
      /** Teslim alanın eksik için önerisi; karar gönderenindir. */
      shortageProposal: t.shortageProposal as ShortageAction | null,
      shortageProposalLabel: t.shortageProposal ? labelText(PROPOSAL_LABEL[t.shortageProposal as ShortageAction]) : null,
      differenceDecidedAt: t.differenceDecidedAt,
      differenceDecidedByName: t.differenceDecidedByName,
      differenceDecisionNote: t.differenceDecisionNote,
      /** Son kullanmasına ürünün sevk sınırından az kalan partiler (ürünün bugünkü sınırıyla). */
      lotWarnings: t.status === 'CANCELLED' ? [] : await this.lotWarnings(tx, t),
      photos: await tx.stockTransferPhoto.findMany({ where: { transferId: id }, select: { id: true, lineId: true, createdByName: true, createdAt: true }, orderBy: { createdAt: 'asc' } }),
      requests: await requestsOfTransfer(tx, id),
      invoices: invoices.filter((i) => seen.has(i.branchId)),
      /** Teslim farkından açılmış fark (iade) faturası taslakları. */
      differenceInvoices: (await tx.ledgerInvoice.findMany({ where: { differenceOfTransferId: id }, select: { id: true, kind: true, status: true, documentNo: true, branchId: true, grandTotal: true }, orderBy: { createdAt: 'asc' } })).filter((i) => seen.has(i.branchId)),
      can: {
        edit: (t.status === 'IN_TRANSIT' || t.status === 'PREPARING') && !t.invoiced && coversSource,
        dispatch: t.status === 'PREPARING' && coversSource,
        plan: (t.status === 'IN_TRANSIT' || t.status === 'PREPARING') && coversSource,
        decideDifference: decisionOf(t) === 'PENDING' && coversSource,
        receive: t.status === 'IN_TRANSIT' && coversTarget,
        addPhoto: t.status === 'RECEIVED' && coversTarget,
        cancel: t.status !== 'CANCELLED' && coversSource && (t.status !== 'RECEIVED' || coversTarget),
        invoice: t.status !== 'CANCELLED' && t.status !== 'PREPARING' && !t.invoiced && coversSource && t.sourceBranchId !== t.targetBranchId,
        differenceInvoice: t.status === 'RECEIVED' && t.invoiced && t.hasDifference && decisionOf(t) !== 'PENDING' && coversTarget,
      },
    };
  }

  detail(access: Access, id: string) {
    requireAny(access, READERS);
    return this.db.run(access, (tx) => this.viewIn(tx, access, id));
  }

  /** Fiyatlarıyla birlikte ayrıntı: yalnız sunucuda belge (tutanak, fark faturası) hazırlamak için. */
  fullDetail(access: Access, id: string) {
    requireAny(access, READERS);
    return this.db.run(access, (tx) => this.detailIn(tx, access, id));
  }

  /** Kişiye dönen ayrıntı: maliyet yetkisi yoksa fiyat ve tutarlar boş gelir. */
  private async viewIn(tx: Tx, access: Access, id: string) {
    const d = await this.detailIn(tx, access, id);
    const show = seesTransferCost(access, d);
    const m = <T>(v: T): T | null => (show ? v : null);
    // Önerinin kaynağı gönderenin iç bilgisidir: alan şube fiyatı görür, öneriyi görmez.
    const sender = show && READERS.some((p) => access.coversBranch(p, { id: d.sourceBranchId, businessId: d.sourceBusinessId }));
    const s = <T>(v: T): T | null => (sender ? v : null);
    const bill = <T extends { grandTotal: number }>(i: T) => ({ ...i, grandTotal: m(i.grandTotal) });
    return {
      ...d,
      totalAmount: m(d.totalAmount),
      unpricedCount: m(d.unpricedCount),
      lines: d.lines.map((l) => ({ ...l, unpriced: m(l.unpriced), exactUnitPrice: m(l.exactUnitPrice), unitPrice: m(l.unitPrice), lineTotal: m(l.lineTotal), baseCost: m(l.baseCost), lossAmount: m(l.lossAmount), priceSource: s(l.priceSource), suggestedUnitPrice: s(l.suggestedUnitPrice), suggestedDiscountBp: s(l.suggestedDiscountBp) })),
      invoices: d.invoices.map(bill),
      differenceInvoices: d.differenceInvoices.map(bill),
    };
  }
}
