/**
 * Satın alma zinciri: talep → sipariş → siparişe karşı teslim alma → alış
 * faturasıyla eşleme.
 *
 * Yetki (mevcut stok izinleriyle):
 * - Görmek: stok görme, stok girişi ya da stok yönetimi izninden biri (şube kapsamı).
 *   Fiyat ve tutarları yalnız stok görme ya da yönetim izni olan görür.
 * - Talep açmak: stok girişi ya da yönetimi. Talebi onaylamak/reddetmek: stok
 *   yönetimi ve talebi açan kişiden başkası (dört göz).
 * - Sipariş açmak, düzeltmek, onaylamak, gönderildi işaretlemek, kapatmak,
 *   faturayla eşlemek: stok yönetimi. Ayarlardaki onay sınırının üstündeki
 *   siparişi açan kişi onaylayamaz (dört göz).
 * - Teslim almak ve teslimi geri almak: stok girişi. Teslim, deponun stok
 *   girişi olarak yazılır (son alış fiyatı, parti, maliyet geçmişi aynı yoldan).
 *
 * Mükerrer stok girişine karşı: teslim alınmış siparişle eşlenen alış faturası
 * onaylandığında stoğa ikinci kez girmez (bkz. `stock-invoices.ts`); fatura
 * eşlemeden önce onaylanıp stoğa girmişse eşleme anında o giriş iptal edilir.
 * Faturası stoğa girmiş siparişe yapılan teslim stok hareketi yazmaz.
 */
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { Access } from '../access/access';
import type { PermissionKey } from '../access/permissions';
import { audit } from '../audit/audit';
import { refuseReused, requestKey, requestReused, seenRequest, type RequestKey } from '../db/request-repeat';
import { PrismaService, Tx } from '../db/prisma.service';
import { seesCost } from '../stock/cost-access';
import { convertQuantity, convertUnitPrice, Dec, dec } from '../stock/stock';
import { actorName, coveredBranch, coveredWarehouse, dbDay, documentDay, documentTotal, iso, requireAny, StockBranch, stockReportDay, todayIn, unitMap, UnitRow, unitsFor, visibleBranches, workDay } from '../stock/stock-common';
import { DEFAULT_HISTORY_DAYS } from '../stock/stock-consumption';
import { StockEntriesService } from '../stock/stock-entries.service';
import { LedgerActor } from '../stock/stock-ledger';
import { lockProducts, lockRows } from '../stock/stock-locks';
import { NotificationsService } from '../notifications/notifications.service';
import { checkScoreAlert } from './purchasing-score';
import { CloseOrderDto, CreateOrderDto, CreateRequestDto, DecisionDto, MatchDto, OrderEditLineDto, OrderLineDto, OrderQueryDto, ReceiptLineDto, ReceiveDto, RequestQueryDto, RequestsToOrdersDto, ScheduleDto, ScopeQueryDto, SettingsDto, UnmatchQueryDto, UpdateOrderDto } from './purchasing.dto';
import {
  compareInvoice,
  CompareInvoiceLine,
  CompareOrderLine,
  nextDeliveries,
  OPEN_ORDER,
  ORDER_SOURCES,
  EXTERNAL_STATUSES,
  type ExternalStatus,
  ORDER_STATUSES,
  orderNo,
  OrderSource,
  OrderStatus,
  RECEIVABLE,
  REQUEST_STATUSES,
  requestNo,
  RequestStatus,
  statusAfterReceipt,
} from './purchasing';
import { preferredSuppliers } from './preferred-supplier';
import { mailStatus } from './order-mail';
import { orderLineUnits, refusedOnly } from './order-line-links';
import { enterUnbackedReceipts, freeInvoiceStock, removeRefused, restoreRefused, settleRefused, lockSettled } from './unbacked-receipts';
import { loadPriceBook, priceIn } from './supplier-prices';
import { tmsg } from '../i18n/msg';
import { trContains } from '../db/tr-search';

export const PURCHASE_READERS = ['STOCK_VIEW', 'STOCK_ENTRY', 'STOCK_MANAGE'] as const satisfies readonly PermissionKey[];
export const PRICE_READERS = ['STOCK_VIEW', 'STOCK_MANAGE'] as const satisfies readonly PermissionKey[];
const LIST_LIMIT = 500;
const EPS = 1e-6;

/** Malı gelmiş, faturası eşlenmemiş sipariş. Tamamı geri çevrilen malın faturası beklenmez. */
const UNMATCHED_WHERE = {
  status: { in: ['PARTIAL', 'RECEIVED', 'CLOSED'] },
  matches: { none: {} },
  invoiceLinks: { none: {} },
  receipts: { some: { status: 'ACTIVE', lines: { some: { quantity: { gt: 0 } } } } },
} satisfies Prisma.PurchaseOrderWhereInput;

export const ORDER_INCLUDE = {
  lines: { orderBy: { sortOrder: 'asc' } },
  receipts: { include: { lines: true }, orderBy: { createdAt: 'asc' } },
  matches: { orderBy: { matchedAt: 'asc' } },
  invoiceLinks: { orderBy: { createdAt: 'asc' } },
  /** E-posta denemeleri, en yenisi üstte. */
  mails: { orderBy: { createdAt: 'desc' }, take: 5 },
} satisfies Prisma.PurchaseOrderInclude;
export type OrderRow = Prisma.PurchaseOrderGetPayload<{ include: typeof ORDER_INCLUDE }>;

export const DEFAULT_SETTINGS = { approvalLimit: null as number | null, coverDays: 7, historyDays: DEFAULT_HISTORY_DAYS, priceTolerance: 20, scoreAlert: null as number | null, entryPriceAlert: 20 as number | null };

type SettingsRow = { approvalLimit: number | null; coverDays: number; historyDays: number; priceTolerance: number; scoreAlert: number | null; entryPriceAlert: number | null };
export const settingsView = (s: SettingsRow | null) => (s ? { approvalLimit: s.approvalLimit, coverDays: s.coverDays, historyDays: s.historyDays, priceTolerance: s.priceTolerance, scoreAlert: s.scoreAlert, entryPriceAlert: s.entryPriceAlert } : { ...DEFAULT_SETTINGS });

const money = (qty: Dec | number, price: Dec | number | null) => (price === null ? 0 : Number(dec(qty).mul(price).toDecimalPlaces(0, Prisma.Decimal.ROUND_HALF_UP)));
/** Satırın asıl fiyatı: yuvarlanmışı değil, kuruşun altını taşıyanı. */
export const linePrice = (l: { unitPrice: Dec | null; exactUnitPrice: Dec | null }): Dec | null => l.exactUnitPrice ?? l.unitPrice;
/** Kayıt: fiyat sütunu kuruşun iki hanesini tutar, sığmayan fiyatın aslı yanında durur. */
const priceColumns = (price: Dec | null) => {
  const unitPrice = price && price.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
  return { unitPrice, exactUnitPrice: price && unitPrice && !price.eq(unitPrice) ? price : null };
};
/**
 * Teslimde yazılan fiyat siparişinkinden farklı mı. Yarım kuruşa kadar fark,
 * fiyatın yüzde 1'inden azsa yuvarlamadır; küçük fiyatta gerçek değişimdir
 * (0,4 kuruştan 0'a inmek gibi).
 */
const priceDiffers = (ordered: Dec, received: number): boolean => {
  const diff = dec(received).sub(ordered).abs();
  return diff.gt(0.5) || (diff.gt(0) && diff.gte(ordered.mul(0.01)));
};
/** Fiyatı girilmemiş satır sayısı (tutarı toplama girmeyenler). */
export const unpricedLines = (lines: readonly { unitPrice: Dec | null }[]): number => lines.filter((l) => l.unitPrice === null).length;
const n = (v: Dec | null | undefined) => (v === null || v === undefined ? null : Number(v));

@Injectable()
export class PurchasingService {
  constructor(
    private readonly db: PrismaService,
    private readonly entries: StockEntriesService,
    @Optional() private readonly notifications?: NotificationsService,
  ) {}

  // ---------------------------------------------------------------------------
  // Ortak yardımcılar
  // ---------------------------------------------------------------------------

  private async nextNumber(tx: Tx, kind: 'order' | 'request', businessId: string) {
    await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${`purchase-${kind}:${businessId}`}))`);
    const agg = kind === 'order' ? await tx.purchaseOrder.aggregate({ where: { businessId }, _max: { number: true } }) : await tx.purchaseRequest.aggregate({ where: { businessId }, _max: { number: true } });
    return (agg._max.number ?? 0) + 1;
  }

  async settingsOf(tx: Tx, businessId: string) {
    const s = await tx.purchaseSettings.findUnique({ where: { businessId } });
    return settingsView(s);
  }

  async supplier(tx: Tx, businessId: string, supplierId: string) {
    const p = await tx.ledgerParty.findUnique({ where: { id: supplierId }, select: { id: true, name: true, businessId: true, isSupplier: true, archivedAt: true, email: true } });
    if (!p || p.businessId !== businessId) throw new BadRequestException('Tedarikçi bulunamadı.');
    if (!p.isSupplier) throw new BadRequestException(tmsg('{ad} tedarikçi olarak işaretli değil.', { ad: p.name }));
    return p;
  }

  /** Ürünlerin son tedarikçisi: en son stok girişi ya da siparişi. */
  preferredSuppliers(tx: Tx, businessId: string, productIds: string[]) {
    return preferredSuppliers(tx, businessId, productIds);
  }

  private async products(tx: Tx, ids: string[]) {
    const rows = ids.length
      ? await tx.stockProduct.findMany({ where: { id: { in: [...new Set(ids)] } }, select: { id: true, name: true, code: true, businessId: true, unitId: true, lastCost: true, archivedAt: true, trackLots: true } })
      : [];
    return new Map(rows.map((p) => [p.id, p]));
  }

  /**
   * Sipariş satırlarını doğrular; fiyatsız satıra tedarikçinin sipariş günü
   * geçerli fiyatını, yoksa son alış fiyatını koyar.
   * Ekran fiyatı tam kuruş gösterir: düzeltmede değişmeden dönen yuvarlanmış
   * fiyat, eski satırın (`old`) asıl fiyatını silmez. Satır `priceMode` ile
   * geldiyse tahmin yapılmaz: KEEP kimliği verilen satırın fiyatını korur, NEW
   * yazılan fiyatı alır. Yalnız kimliği verilen satırda tahmin o satırla sınırlıdır.
   */
  private async prepareLines(tx: Tx, businessId: string, supplierId: string, day: string, lines: OrderEditLineDto[], old: OrderRow['lines'] = []) {
    const oldOf = new Map(old.map((o) => [o.id, o]));
    const named = new Set<string>();
    for (const { id } of lines) {
      if (!id) continue;
      if (named.has(id)) throw new BadRequestException('Aynı satır iki kez girilmiş.');
      // Satırlar her düzeltmede yeniden yazılır: tanınmayan kimlik eski ekrandan gelir.
      if (!oldOf.has(id)) throw new ConflictException('Belge bu arada değişti; sayfayı yenileyip yeniden deneyin.');
      named.add(id);
    }
    const left = old.filter((o) => linePrice(o)?.isInteger() === false);
    const keptPrice = (l: OrderEditLineDto): Dec | null => {
      const same = left.filter((o) => (l.id ? o.id === l.id : !named.has(o.id))).filter((o) => o.productId === l.productId && o.unitId === l.unitId && Math.round(Number(linePrice(o))) === l.unitPrice);
      const o = same.find((x) => x.quantity.eq(l.quantity)) ?? same[0];
      if (!o) return null;
      left.splice(left.indexOf(o), 1);
      return linePrice(o);
    };
    const units = await unitMap(tx);
    const products = await this.products(tx, lines.map((l) => l.productId));
    const book = await loadPriceBook(tx, { businessIds: [businessId], supplierIds: [supplierId], productIds: lines.filter((l) => (l.unitPrice ?? null) === null).map((l) => l.productId) });
    const prepared = lines.map((l, i) => {
      const p = products.get(l.productId);
      if (!p || p.businessId !== businessId) throw new BadRequestException(tmsg('{sira}. satır: ürün bulunamadı.', { sira: i + 1 }));
      if (p.archivedAt) throw new BadRequestException(tmsg('{ad} arşivde; siparişe eklenemez.', { ad: p.name }));
      const { from, to } = unitsFor(units, l.unitId, p.unitId, p.name);
      const given = (l.unitPrice ?? null) !== null;
      if (l.priceMode && (l.priceMode === 'NEW' ? !given : given || !l.id)) throw new BadRequestException(tmsg('{sira}. satır: fiyat ya korunur ya da yeni fiyat yazılır; birini seçin.', { sira: i + 1 }));
      const row = { productId: p.id, unitId: l.unitId, quantity: dec(l.quantity), note: l.note?.trim() || null, sortOrder: i };
      if (l.priceMode === 'NEW') return { ...row, ...priceColumns(dec(l.unitPrice!)) };
      if (l.priceMode === 'KEEP') {
        const o = oldOf.get(l.id!)!;
        if (o.productId !== l.productId || o.unitId !== l.unitId) throw new BadRequestException(tmsg('{sira}. satır: ürünü ya da birimi değişen satırın eski fiyatı korunamaz; yeni fiyat yazın.', { sira: i + 1 }));
        return { ...row, unitPrice: o.unitPrice, exactUnitPrice: o.exactUnitPrice };
      }
      const agreed = book.on(supplierId, p.id, day);
      const price = given ? (keptPrice(l) ?? dec(l.unitPrice!)) : ((agreed && priceIn(agreed, units, l.unitId)) ?? (p.lastCost ? convertUnitPrice(p.lastCost, to, from) : null));
      return { ...row, ...priceColumns(price) };
    });
    documentTotal(prepared.map((l) => ({ name: products.get(l.productId)!.name, price: linePrice(l), total: money(l.quantity, linePrice(l)) })));
    return prepared;
  }

  private seesPrices(access: Access, branch: Pick<StockBranch, 'id' | 'businessId'>) {
    return PRICE_READERS.some((p) => access.coversBranch(p, branch as StockBranch));
  }

  private async orderBranch(tx: Tx, access: Access, order: { branchId: string }, perms: readonly PermissionKey[] = PURCHASE_READERS) {
    const branches = await visibleBranches(tx, access, perms, { includeArchived: true });
    return branches.find((b) => b.id === order.branchId) ?? null;
  }

  async loadOrder(tx: Tx, access: Access, id: string, perms: readonly PermissionKey[], lock = false) {
    if (lock) await tx.$executeRaw(Prisma.sql`SELECT 1 FROM "purchase_orders" WHERE "id" = ${id}::uuid FOR UPDATE`);
    const order = await tx.purchaseOrder.findUnique({ where: { id }, include: ORDER_INCLUDE });
    if (!order) throw new NotFoundException('Sipariş bulunamadı.');
    const visible = await this.orderBranch(tx, access, order);
    if (!visible) throw new NotFoundException('Sipariş bulunamadı.');
    if (perms !== PURCHASE_READERS) {
      requireAny(access, perms);
      if (!perms.some((p) => access.coversBranch(p, visible))) throw new ForbiddenException('Bu şubede bu işlem için yetkiniz yok.');
    }
    return { order, branch: visible };
  }

  // ---------------------------------------------------------------------------
  // Meta ve ayarlar
  // ---------------------------------------------------------------------------

  meta(access: Access, q: ScopeQueryDto) {
    return this.db.run(access, async (tx) => {
      requireAny(access, PURCHASE_READERS);
      const branches = await visibleBranches(tx, access, PURCHASE_READERS, { businessId: q.businessId });
      const businessIds = [...new Set(branches.map((b) => b.businessId))];
      const warehouses = await tx.stockWarehouse.findMany({
        where: { branchId: { in: branches.map((b) => b.id) }, archivedAt: null },
        select: { id: true, name: true, branchId: true, businessId: true, isSales: true },
        orderBy: [{ isSales: 'desc' }, { sortOrder: 'asc' }],
      });
      const suppliers = await tx.ledgerParty.findMany({
        where: { businessId: { in: businessIds }, isSupplier: true, archivedAt: null },
        select: { id: true, name: true, businessId: true, email: true, phone: true },
        orderBy: { name: 'asc' },
        take: 2000,
      });
      const schedules = await tx.supplierDeliverySchedule.findMany({ where: { businessId: { in: businessIds } } });
      const settings = await tx.purchaseSettings.findMany({ where: { businessId: { in: businessIds } } });
      const settingsOf = new Map(settings.map((s) => [s.businessId, s]));
      return {
        businesses: businessIds.map((id) => {
          const s = settingsOf.get(id);
          const b = branches.find((x) => x.businessId === id)!;
          return {
            id,
            name: b.businessName,
            settings: settingsView(s ?? null),
            canManage: access.coversBusiness('STOCK_MANAGE', id),
          };
        }),
        branches: branches.map((b) => ({ id: b.id, name: b.name, businessId: b.businessId })),
        warehouses: warehouses.map((w) => ({ ...w, branchName: branches.find((b) => b.id === w.branchId)?.name ?? '' })),
        suppliers: suppliers.map((s) => {
          const sch = schedules.find((x) => x.supplierId === s.id);
          return {
            id: s.id,
            name: s.name,
            businessId: s.businessId,
            email: sch?.email || s.email || null,
            phone: s.phone ?? null,
            schedule: sch ? { weekdays: sch.weekdays, leadDays: sch.leadDays, minOrderAmount: sch.minOrderAmount, email: sch.email, note: sch.note } : null,
          };
        }),
        statuses: { request: REQUEST_STATUSES, order: ORDER_STATUSES, source: ORDER_SOURCES },
        can: {
          request: access.has('STOCK_ENTRY') || access.has('STOCK_MANAGE'),
          manage: access.has('STOCK_MANAGE'),
          receive: access.has('STOCK_ENTRY'),
          prices: PRICE_READERS.some((p) => access.has(p)),
        },
      };
    });
  }

  saveSettings(access: Access, dto: SettingsDto) {
    return this.db.run(access, async (tx) => {
      requireAny(access, ['STOCK_MANAGE']);
      if (!access.coversBusiness('STOCK_MANAGE', dto.businessId)) throw new ForbiddenException('Ayarlar işletmenin tamamını kapsayan stok yönetimi izni ister.');
      const name = await actorName(tx, access);
      const before = await this.settingsOf(tx, dto.businessId);
      const data = {
        approvalLimit: dto.approvalLimit === undefined ? before.approvalLimit : dto.approvalLimit,
        coverDays: dto.coverDays ?? before.coverDays,
        historyDays: dto.historyDays ?? before.historyDays,
        priceTolerance: dto.priceTolerance ?? before.priceTolerance,
        scoreAlert: dto.scoreAlert === undefined ? before.scoreAlert : dto.scoreAlert,
        entryPriceAlert: dto.entryPriceAlert === undefined ? before.entryPriceAlert : dto.entryPriceAlert,
        updatedByName: name,
      };
      await tx.purchaseSettings.upsert({ where: { businessId: dto.businessId }, create: { accountId: access.accountId, businessId: dto.businessId, ...data }, update: data });
      await audit(tx, access, { action: 'purchase.settings_saved', entityType: 'PURCHASE_SETTINGS', entityId: dto.businessId, meta: { before, after: { ...data, updatedByName: undefined } } });
      return this.settingsOf(tx, dto.businessId);
    });
  }

  saveSchedule(access: Access, supplierId: string, dto: ScheduleDto) {
    return this.db.run(access, async (tx) => {
      requireAny(access, ['STOCK_MANAGE']);
      if (!access.coversBusiness('STOCK_MANAGE', dto.businessId)) throw new ForbiddenException('Teslim takvimi işletmenin tamamını kapsayan stok yönetimi izni ister.');
      const s = await this.supplier(tx, dto.businessId, supplierId);
      const email = dto.email?.trim() || null;
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new BadRequestException('E-posta adresi geçersiz.');
      const name = await actorName(tx, access);
      const data = { weekdays: [...new Set(dto.weekdays)].sort(), leadDays: dto.leadDays, minOrderAmount: dto.minOrderAmount ?? null, email, note: dto.note?.trim() || null, updatedByName: name };
      const row = await tx.supplierDeliverySchedule.upsert({
        where: { businessId_supplierId: { businessId: dto.businessId, supplierId } },
        create: { accountId: access.accountId, businessId: dto.businessId, supplierId, ...data },
        update: data,
      });
      await audit(tx, access, { action: 'purchase.settings_saved', entityType: 'SUPPLIER_SCHEDULE', entityId: row.id, meta: { supplier: s.name, weekdays: data.weekdays, leadDays: data.leadDays } });
      return { supplierId, weekdays: row.weekdays, leadDays: row.leadDays, minOrderAmount: row.minOrderAmount, email: row.email, note: row.note };
    });
  }

  // ---------------------------------------------------------------------------
  // Talepler
  // ---------------------------------------------------------------------------

  requests(access: Access, q: RequestQueryDto) {
    return this.db.run(access, async (tx) => {
      requireAny(access, PURCHASE_READERS);
      const branches = await visibleBranches(tx, access, PURCHASE_READERS, { businessId: q.businessId, branchId: q.branchId, includeArchived: true });
      const status = q.status ?? 'OPEN';
      const statusWhere = status === 'ALL' ? {} : status === 'OPEN' ? { status: { in: ['SUBMITTED', 'APPROVED'] } } : { status };
      const rows = await tx.purchaseRequest.findMany({
        where: { branchId: { in: branches.map((b) => b.id) }, ...statusWhere },
        include: { lines: { orderBy: { sortOrder: 'asc' } } },
        orderBy: { createdAt: 'desc' },
        take: LIST_LIMIT,
      });
      const counts = await tx.purchaseRequest.groupBy({ by: ['status'], where: { branchId: { in: branches.map((b) => b.id) } }, _count: { _all: true } });
      const view = await this.requestViews(tx, access, rows, branches);
      return { items: view, counts: Object.fromEntries(counts.map((c) => [c.status, c._count._all])) };
    });
  }

  private async requestViews(tx: Tx, access: Access, rows: Prisma.PurchaseRequestGetPayload<{ include: { lines: true } }>[], branches: StockBranch[]) {
    const products = await this.products(tx, rows.flatMap((r) => r.lines.map((l) => l.productId)));
    const units = await unitMap(tx);
    const warehouses = await tx.stockWarehouse.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.warehouseId))] } }, select: { id: true, name: true } });
    const orderIds = [...new Set(rows.flatMap((r) => r.lines.map((l) => l.orderId)).filter((x): x is string => !!x))];
    const orders = orderIds.length ? await tx.purchaseOrder.findMany({ where: { id: { in: orderIds } }, select: { id: true, number: true, status: true } }) : [];
    const orderOf = new Map(orders.map((o) => [o.id, o]));
    return rows.map((r) => {
      const branch = branches.find((b) => b.id === r.branchId);
      return {
        id: r.id,
        no: requestNo(r.number),
        businessId: r.businessId,
        status: r.status as RequestStatus,
        statusLabel: REQUEST_STATUSES[r.status as RequestStatus] ?? r.status,
        branch: { id: r.branchId, name: branch?.name ?? '' },
        warehouse: warehouses.find((w) => w.id === r.warehouseId) ?? { id: r.warehouseId, name: '' },
        neededBy: r.neededBy ? iso(r.neededBy) : null,
        note: r.note,
        requestedByName: r.requestedByName,
        createdAt: r.createdAt.toISOString(),
        decidedByName: r.decidedByName,
        decidedAt: r.decidedAt?.toISOString() ?? null,
        decisionNote: r.decisionNote,
        lines: r.lines.map((l) => {
          const p = products.get(l.productId);
          const o = l.orderId ? orderOf.get(l.orderId) : null;
          return {
            id: l.id,
            product: { id: l.productId, name: p?.name ?? '', code: p?.code ?? '' },
            unit: { id: l.unitId, abbreviation: units.get(l.unitId)?.abbreviation ?? '' },
            quantity: Number(l.quantity),
            note: l.note,
            order: o ? { id: o.id, no: orderNo(o.number), status: o.status } : null,
          };
        }),
        can: {
          decide: r.status === 'SUBMITTED' && !!branch && access.coversBranch('STOCK_MANAGE', branch) && (!r.requestedById || r.requestedById !== access.userId),
          cancel: r.status === 'SUBMITTED' && (r.requestedById === access.userId || (!!branch && access.coversBranch('STOCK_MANAGE', branch))),
          order: r.status === 'APPROVED' && !!branch && access.coversBranch('STOCK_MANAGE', branch),
        },
      };
    });
  }

  createRequest(access: Access, dto: CreateRequestDto) {
    const request = requestKey(access, ['purchase-request'], dto);
    return refuseReused(request, this.db.run(access, async (tx) => {
      requireAny(access, ['STOCK_ENTRY', 'STOCK_MANAGE']);
      const { warehouse, branch } = await coveredWarehouse(tx, access, dto.warehouseId, ['STOCK_ENTRY', 'STOCK_MANAGE'], { active: true });
      if (request && (await seenRequest(tx, access, request))) {
        const old = await tx.purchaseRequest.findUnique({ where: { id: request.id }, include: { lines: true } });
        if (!old || old.status === 'CANCELLED') requestReused();
        return { ...(await this.requestViews(tx, access, [old], [branch]))[0], duplicate: true };
      }
      const units = await unitMap(tx);
      const products = await this.products(tx, dto.lines.map((l) => l.productId));
      const lines = dto.lines.map((l, i) => {
        const p = products.get(l.productId);
        if (!p || p.businessId !== warehouse.businessId) throw new BadRequestException(tmsg('{sira}. satır: ürün bulunamadı.', { sira: i + 1 }));
        if (p.archivedAt) throw new BadRequestException(tmsg('{ad} arşivde; talep edilemez.', { ad: p.name }));
        unitsFor(units, l.unitId, p.unitId, p.name);
        return { productId: p.id, unitId: l.unitId, quantity: dec(l.quantity), note: l.note?.trim() || null, sortOrder: i };
      });
      const neededBy = dto.neededBy ? dbDay(dto.neededBy, 'İhtiyaç tarihi') : null;
      if (neededBy && iso(neededBy) < todayIn(branch.tz)) throw new BadRequestException('İhtiyaç tarihi geçmişte olamaz.');
      const name = await actorName(tx, access);
      const number = await this.nextNumber(tx, 'request', warehouse.businessId);
      const req = await tx.purchaseRequest.create({
        data: {
          id: request?.id,
          accountId: access.accountId,
          businessId: warehouse.businessId,
          branchId: branch.id,
          warehouseId: warehouse.id,
          number,
          neededBy,
          note: dto.note?.trim() || null,
          requestedById: access.userId,
          requestedByName: name,
          lines: { createMany: { data: lines } },
        },
        include: { lines: true },
      });
      await audit(tx, access, { action: 'purchase.request_created', entityType: 'PURCHASE_REQUEST', entityId: req.id, meta: { no: requestNo(number), branchId: branch.id, lineCount: lines.length }, request });
      return (await this.requestViews(tx, access, [req], [branch]))[0];
    }));
  }

  private async loadRequest(tx: Tx, access: Access, id: string) {
    await tx.$executeRaw(Prisma.sql`SELECT 1 FROM "purchase_requests" WHERE "id" = ${id}::uuid FOR UPDATE`);
    const r = await tx.purchaseRequest.findUnique({ where: { id }, include: { lines: { orderBy: { sortOrder: 'asc' } } } });
    if (!r) throw new NotFoundException('Talep bulunamadı.');
    const branch = await this.orderBranch(tx, access, r);
    if (!branch) throw new NotFoundException('Talep bulunamadı.');
    return { r, branch };
  }

  requestDetail(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      requireAny(access, PURCHASE_READERS);
      const { r, branch } = await this.loadRequest(tx, access, id);
      return (await this.requestViews(tx, access, [r], [branch]))[0];
    });
  }

  decideRequest(access: Access, id: string, approve: boolean, dto: DecisionDto) {
    return this.db.run(access, async (tx) => {
      requireAny(access, ['STOCK_MANAGE']);
      const { r, branch } = await this.loadRequest(tx, access, id);
      if (!access.coversBranch('STOCK_MANAGE', branch)) throw new ForbiddenException('Bu şubenin taleplerini onaylama yetkiniz yok.');
      if (r.status !== 'SUBMITTED') throw new ConflictException('Bu talep artık onay beklemiyor.');
      if (r.requestedById && r.requestedById === access.userId) throw new ForbiddenException('Kendi açtığınız talebi onaylayamaz ya da reddedemezsiniz; başka bir yetkili karar vermeli.');
      const note = dto.note?.trim() || null;
      if (!approve && !note) throw new BadRequestException('Reddetme gerekçesini yazın.');
      const name = await actorName(tx, access);
      const updated = await tx.purchaseRequest.update({
        where: { id },
        data: { status: approve ? 'APPROVED' : 'REJECTED', decidedById: access.userId, decidedByName: name, decidedAt: new Date(), decisionNote: note },
        include: { lines: { orderBy: { sortOrder: 'asc' } } },
      });
      await audit(tx, access, { action: 'purchase.request_decided', entityType: 'PURCHASE_REQUEST', entityId: id, meta: { no: requestNo(r.number), decision: approve ? 'APPROVED' : 'REJECTED', note } });
      return (await this.requestViews(tx, access, [updated], [branch]))[0];
    });
  }

  cancelRequest(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      requireAny(access, ['STOCK_ENTRY', 'STOCK_MANAGE']);
      const { r, branch } = await this.loadRequest(tx, access, id);
      if (r.status !== 'SUBMITTED') throw new ConflictException('Yalnız onay bekleyen talep geri çekilebilir.');
      if (r.requestedById !== access.userId && !access.coversBranch('STOCK_MANAGE', branch)) throw new ForbiddenException('Bu talebi yalnız açan kişi ya da şube yöneticisi geri çekebilir.');
      const updated = await tx.purchaseRequest.update({ where: { id }, data: { status: 'CANCELLED' }, include: { lines: { orderBy: { sortOrder: 'asc' } } } });
      await audit(tx, access, { action: 'purchase.request_cancelled', entityType: 'PURCHASE_REQUEST', entityId: id, meta: { no: requestNo(r.number) } });
      return (await this.requestViews(tx, access, [updated], [branch]))[0];
    });
  }

  /**
   * Onaylı taleplerden sipariş: satırlar tedarikçi ve teslim deposuna göre
   * gruplanır, aynı ürün ve birim birleşir. Her grup bir taslak sipariş olur.
   */
  requestsToOrders(access: Access, dto: RequestsToOrdersDto) {
    return this.db.run(access, async (tx) => {
      requireAny(access, ['STOCK_MANAGE']);
      const ids = [...new Set(dto.requestIds)].sort();
      await tx.$executeRaw(Prisma.sql`SELECT 1 FROM "purchase_requests" WHERE "id" IN (${Prisma.join(ids.map((id) => Prisma.sql`${id}::uuid`))}) ORDER BY "id" FOR UPDATE`);
      const reqs = await tx.purchaseRequest.findMany({ where: { id: { in: ids } }, include: { lines: { orderBy: { sortOrder: 'asc' } } } });
      if (reqs.length !== ids.length) throw new NotFoundException('Talep bulunamadı.');
      const branches = await visibleBranches(tx, access, ['STOCK_MANAGE'], { includeArchived: true });
      for (const r of reqs) {
        if (!branches.some((b) => b.id === r.branchId)) throw new ForbiddenException(tmsg('{no}: bu şubede sipariş açma yetkiniz yok.', { no: requestNo(r.number) }));
        if (r.status !== 'APPROVED') throw new ConflictException(tmsg('{no} onaylı değil; yalnız onaylı talepler siparişe dönüşür.', { no: requestNo(r.number) }));
      }
      const businessIds = new Set(reqs.map((r) => r.businessId));
      if (businessIds.size > 1) throw new BadRequestException('Farklı işletmelerin talepleri aynı anda siparişe dönüştürülemez.');
      const businessId = reqs[0].businessId;
      const open = reqs.flatMap((r) => r.lines.filter((l) => !l.orderId).map((l) => ({ ...l, warehouseId: r.warehouseId, branchId: r.branchId, requestId: r.id })));
      if (!open.length) throw new ConflictException('Seçilen taleplerin bütün satırları zaten siparişte.');
      const chosen = new Map((dto.suppliers ?? []).map((s) => [s.requestLineId, s.supplierId]));
      const preferred = await this.preferredSuppliers(tx, businessId, open.map((l) => l.productId));
      const products = await this.products(tx, open.map((l) => l.productId));
      const missing = open.filter((l) => !chosen.get(l.id) && !preferred.get(l.productId));
      if (missing.length) {
        throw new BadRequestException({ statusCode: 400, code: 'SUPPLIER_REQUIRED', message: tmsg('Tedarikçisi seçilmemiş ürünler: {liste}.', { liste: [...new Set(missing.map((l) => products.get(l.productId)?.name ?? ''))].join(', ') }), lineIds: missing.map((l) => l.id) });
      }
      const groups = new Map<string, typeof open>();
      for (const l of open) {
        const supplierId = chosen.get(l.id) ?? preferred.get(l.productId)!.supplierId;
        const key = `${supplierId}|${l.warehouseId}`;
        groups.set(key, [...(groups.get(key) ?? []), l]);
      }
      const name = await actorName(tx, access);
      const created: string[] = [];
      for (const [key, lines] of groups) {
        const [supplierId, warehouseId] = key.split('|');
        await this.supplier(tx, businessId, supplierId);
        const merged = new Map<string, OrderLineDto & { ids: string[] }>();
        for (const l of lines) {
          const k = `${l.productId}|${l.unitId}`;
          const cur = merged.get(k);
          if (cur) {
            cur.quantity = Number(dec(cur.quantity).add(l.quantity));
            cur.ids.push(l.id);
          } else merged.set(k, { productId: l.productId, unitId: l.unitId, quantity: Number(l.quantity), ids: [l.id] });
        }
        const order = await this.createOrderIn(tx, access, name, { warehouseId, supplierId, lines: [...merged.values()].map(({ ids: _ids, ...l }) => l) }, 'REQUEST', ['STOCK_MANAGE']);
        await tx.purchaseRequestLine.updateMany({ where: { id: { in: lines.map((l) => l.id) } }, data: { orderId: order.id } });
        created.push(order.id);
      }
      for (const r of reqs) {
        const left = await tx.purchaseRequestLine.count({ where: { requestId: r.id, orderId: null } });
        if (!left) await tx.purchaseRequest.update({ where: { id: r.id }, data: { status: 'ORDERED' } });
      }
      const orders = await tx.purchaseOrder.findMany({ where: { id: { in: created } }, include: ORDER_INCLUDE });
      return { orders: await Promise.all(orders.map((o) => this.orderView(tx, access, o))) };
    });
  }

  // ---------------------------------------------------------------------------
  // Siparişler
  // ---------------------------------------------------------------------------

  /** Beklenen teslim günü şubenin kendi gününe göre geçmiş siparişler. */
  private overdueWhere(branches: StockBranch[]): Prisma.PurchaseOrderWhereInput {
    const zones = new Map<string, string[]>();
    for (const b of branches) zones.set(b.tz, [...(zones.get(b.tz) ?? []), b.id]);
    return {
      status: { in: [...OPEN_ORDER] },
      AND: [{ OR: [...zones].map(([tz, ids]) => ({ branchId: { in: ids }, expectedDate: { lt: dbDay(todayIn(tz)) } })) }],
    };
  }

  private orderWhere(branches: StockBranch[], q: OrderQueryDto): Prisma.PurchaseOrderWhereInput {
    const status = q.status ?? 'ALL';
    const text = q.q?.trim();
    const numeric = text ? Number(text.replace(/^S-?/i, '')) : NaN;
    return {
      branchId: { in: branches.map((b) => b.id) },
      ...(q.supplierId ? { supplierId: q.supplierId } : {}),
      ...(q.from || q.to ? { orderDate: { ...(q.from ? { gte: dbDay(q.from) } : {}), ...(q.to ? { lte: dbDay(q.to) } : {}) } } : {}),
      ...(status === 'ALL'
        ? {}
        : status === 'OPEN'
          ? { status: { in: ['DRAFT', ...OPEN_ORDER] } }
          : status === 'OVERDUE'
            ? this.overdueWhere(branches)
            : status === 'UNMATCHED'
              ? UNMATCHED_WHERE
              : status === 'TO_RECEIVE'
                ? { status: { in: [...RECEIVABLE] } }
                : { status }),
      ...(text
        ? {
            OR: [
              ...(Number.isInteger(numeric) && numeric > 0 ? [{ number: numeric }] : []),
              trContains('note', text),
              { lines: { some: trContains('note', text) } },
            ],
          }
        : {}),
    };
  }

  orders(access: Access, q: OrderQueryDto) {
    return this.db.run(access, async (tx) => {
      requireAny(access, PURCHASE_READERS);
      const branches = await visibleBranches(tx, access, PURCHASE_READERS, { businessId: q.businessId, branchId: q.branchId, includeArchived: true });
      const rows = await tx.purchaseOrder.findMany({ where: this.orderWhere(branches, q), include: ORDER_INCLUDE, orderBy: [{ orderDate: 'desc' }, { number: 'desc' }], take: LIST_LIMIT });
      const items = await this.orderViews(tx, access, rows, branches);
      const all = { branchId: { in: branches.map((b) => b.id) } };
      const [open, overdue, unmatched, drafts] = await Promise.all([
        tx.purchaseOrder.count({ where: { ...all, status: { in: [...OPEN_ORDER] } } }),
        tx.purchaseOrder.count({ where: { ...all, ...this.overdueWhere(branches) } }),
        tx.purchaseOrder.count({ where: { ...all, ...UNMATCHED_WHERE } }),
        tx.purchaseOrder.count({ where: { ...all, status: 'DRAFT' } }),
      ]);
      return { items, counts: { open, overdue, unmatched, drafts } };
    });
  }

  async orderViews(tx: Tx, access: Access, rows: OrderRow[], branches?: StockBranch[]) {
    const ctx = await this.viewContext(tx, access, rows, branches);
    return rows.map((o) => this.orderViewWith(ctx, access, o));
  }

  async orderView(tx: Tx, access: Access, o: OrderRow) {
    return (await this.orderViews(tx, access, [o]))[0];
  }

  private async viewContext(tx: Tx, access: Access, rows: OrderRow[], branches?: StockBranch[]) {
    const bs = branches ?? (await visibleBranches(tx, access, PURCHASE_READERS, { includeArchived: true }));
    const products = await this.products(tx, rows.flatMap((o) => o.lines.map((l) => l.productId)));
    const units = await unitMap(tx);
    const suppliers = await tx.ledgerParty.findMany({ where: { id: { in: [...new Set(rows.map((o) => o.supplierId))] } }, select: { id: true, name: true, email: true } });
    const warehouses = await tx.stockWarehouse.findMany({ where: { id: { in: [...new Set(rows.map((o) => o.warehouseId))] } }, select: { id: true, name: true } });
    const invoiceIds = rows.flatMap((o) => [...o.matches, ...o.invoiceLinks].map((m) => m.invoiceId));
    const invoices = invoiceIds.length ? await tx.ledgerInvoice.findMany({ where: { id: { in: invoiceIds } }, select: { id: true, documentNo: true, documentDate: true, grandTotal: true, status: true } }) : [];
    const requests = rows.length
      ? await tx.purchaseRequestLine.findMany({ where: { orderId: { in: rows.map((o) => o.id) } }, select: { orderId: true, request: { select: { id: true, number: true } } } })
      : [];
    const settings = new Map<string, Awaited<ReturnType<PurchasingService['settingsOf']>>>();
    for (const b of new Set(rows.map((o) => o.businessId))) settings.set(b, await this.settingsOf(tx, b));
    const today = new Map(bs.map((b) => [b.id, todayIn(b.tz)]));
    const book = await loadPriceBook(tx, { businessIds: [...settings.keys()], supplierIds: suppliers.map((s) => s.id), productIds: [...products.keys()] });
    return { branches: bs, products, units, suppliers, warehouses, invoices, requests, settings, today, book };
  }

  private orderViewWith(ctx: Awaited<ReturnType<PurchasingService['viewContext']>>, access: Access, o: OrderRow) {
    const branch = ctx.branches.find((b) => b.id === o.branchId);
    const prices = !!branch && this.seesPrices(access, branch);
    const manage = !!branch && access.coversBranch('STOCK_MANAGE', branch);
    const receive = !!branch && access.coversBranch('STOCK_ENTRY', branch);
    const status = o.status as OrderStatus;
    const today = ctx.today.get(o.branchId) ?? stockReportDay(ctx.branches);
    const expected = o.expectedDate ? iso(o.expectedDate) : null;
    const settings = ctx.settings.get(o.businessId) ?? DEFAULT_SETTINGS;
    const needsSecond = settings.approvalLimit !== null && o.totalAmount > settings.approvalLimit;
    const activeReceipts = o.receipts.filter((r) => r.status === 'ACTIVE');
    const supplier = ctx.suppliers.find((s) => s.id === o.supplierId);
    const lines = o.lines.map((l) => {
      const p = ctx.products.get(l.productId);
      const remaining = Math.max(0, Number(l.quantity.sub(l.receivedQuantity)));
      const agreed = prices ? ctx.book.on(o.supplierId, l.productId, iso(o.orderDate)) : null;
      const agreedPrice = agreed && priceIn(agreed, ctx.units, l.unitId);
      return {
        id: l.id,
        product: { id: l.productId, name: p?.name ?? '', code: p?.code ?? '', trackLots: !!p?.trackLots },
        unit: { id: l.unitId, abbreviation: ctx.units.get(l.unitId)?.abbreviation ?? '' },
        quantity: Number(l.quantity),
        receivedQuantity: Number(l.receivedQuantity),
        remaining,
        over: Number(l.receivedQuantity) > Number(l.quantity) + EPS,
        unitPrice: prices ? n(linePrice(l)) : null,
        lineTotal: prices && l.unitPrice !== null ? money(l.quantity, linePrice(l)) : null,
        /** Tedarikçinin sipariş günü geçerli fiyatı (satır birimiyle); yoksa ya da fiyat görülmüyorsa null. */
        agreedPrice: agreedPrice && Number(agreedPrice),
        // Ekran fiyatı tam kuruş gönderir: anlaşmanın yuvarlanmış hali pahalı sayılmaz.
        overAgreement: !!agreedPrice && !!linePrice(l)?.gt(agreedPrice) && !linePrice(l)!.eq(agreedPrice.toDecimalPlaces(0)),
        note: l.note,
      };
    });
    const reqs = new Map<string, { id: string; no: string }>();
    for (const r of ctx.requests.filter((x) => x.orderId === o.id)) reqs.set(r.request.id, { id: r.request.id, no: requestNo(r.request.number) });
    return {
      id: o.id,
      no: orderNo(o.number),
      number: o.number,
      businessId: o.businessId,
      status,
      statusLabel: ORDER_STATUSES[status] ?? o.status,
      source: o.source as OrderSource,
      sourceLabel: ORDER_SOURCES[o.source as OrderSource] ?? o.source,
      supplier: { id: o.supplierId, name: supplier?.name ?? '', email: supplier?.email ?? null },
      branch: { id: o.branchId, name: branch?.name ?? '' },
      warehouse: ctx.warehouses.find((w) => w.id === o.warehouseId) ?? { id: o.warehouseId, name: '' },
      orderDate: iso(o.orderDate),
      expectedDate: expected,
      /** Şimdi teslim alınırsa yazılacak gün: şubenin süren iş günü, sipariş gününden önce değil. */
      receiptDay: branch ? [iso(o.orderDate), workDay(branch)].sort()[1] : undefined,
      overdue: !!expected && expected < today && OPEN_ORDER.includes(status),
      note: o.note,
      totalAmount: prices ? o.totalAmount : null,
      /** Fiyatı girilmemiş satır sayısı; toplam bu satırları içermez. */
      unpricedCount: prices ? unpricedLines(o.lines) : null,
      receivedAmount: prices ? activeReceipts.reduce((s, r) => s + r.lines.reduce((t, l) => t + money(l.quantity, linePrice(l)), 0), 0) : null,
      receivedUnpricedCount: prices ? activeReceipts.reduce((s, r) => s + unpricedLines(r.lines.filter((l) => l.quantity.gt(0))), 0) : null,
      createdByName: o.createdByName,
      createdAt: o.createdAt.toISOString(),
      approvedByName: o.approvedByName,
      approvedAt: o.approvedAt?.toISOString() ?? null,
      sentAt: o.sentAt?.toISOString() ?? null,
      sentByName: o.sentByName,
      closedAt: o.closedAt?.toISOString() ?? null,
      closedByName: o.closedByName,
      closeReason: o.closeReason,
      /** Dış programın bildirdiği durum (docs/sozlesme/dis-satinalma.md); bildirim yoksa null. */
      external: o.externalStatus && {
        status: o.externalStatus, statusLabel: EXTERNAL_STATUSES[o.externalStatus as ExternalStatus] ?? o.externalStatus,
        reference: o.externalReference, note: o.externalNote, source: o.externalSource, at: o.externalAt?.toISOString() ?? null,
      },
      lines,
      receipts: o.receipts.map((r) => ({
        id: r.id,
        receiptDate: iso(r.receiptDate),
        status: r.status,
        receivedByName: r.receivedByName,
        note: r.note,
        stockEntryId: r.stockEntryId,
        late: !!expected && iso(r.receiptDate) > expected,
        cancelledAt: r.cancelledAt?.toISOString() ?? null,
        cancelledByName: r.cancelledByName,
        lines: r.lines.map((l) => {
          const ol = o.lines.find((x) => x.id === l.orderLineId);
          return { orderLineId: l.orderLineId, productName: ctx.products.get(l.productId)?.name ?? '', unit: ol ? (ctx.units.get(ol.unitId)?.abbreviation ?? '') : '', quantity: Number(l.quantity), unitPrice: prices ? n(linePrice(l)) : null, rejectedQuantity: Number(l.rejectedQuantity), rejectReason: l.rejectReason };
        }),
      })),
      matches: o.matches.map((m) => {
        const inv = ctx.invoices.find((i) => i.id === m.invoiceId);
        return {
          id: m.id,
          invoiceId: m.invoiceId,
          documentNo: inv?.documentNo ?? '',
          documentDate: inv ? iso(inv.documentDate) : null,
          invoiceStatus: inv?.status ?? null,
          total: prices ? (inv?.grandTotal ?? null) : null,
          quantityDiff: m.quantityDiff,
          priceDiff: m.priceDiff,
          note: m.note,
          matchedByName: m.matchedByName,
          matchedAt: m.matchedAt.toISOString(),
          summary: prices ? m.summary : null,
        };
      }),
      /** Bu siparişin satırlarına bağlanan fatura satırları (bir fatura birden çok siparişe bölünebilir). */
      invoiceLinks: o.invoiceLinks.map((l) => {
        const inv = ctx.invoices.find((i) => i.id === l.invoiceId);
        return {
          id: l.id,
          invoiceId: l.invoiceId,
          documentNo: inv?.documentNo ?? '',
          invoiceStatus: inv?.status ?? null,
          orderLineId: l.orderLineId,
          /** Stok kartının birimiyle. */
          quantity: Number(l.baseQuantity),
          unit: ctx.units.get(ctx.products.get(o.lines.find((x) => x.id === l.orderLineId)?.productId ?? '')?.unitId ?? '')?.abbreviation ?? '',
          priceDiffPermille: prices ? l.priceDiffPermille : null,
          note: l.note,
          linkedByName: l.linkedByName,
          linkedAt: l.createdAt.toISOString(),
        };
      }),
      requests: [...reqs.values()],
      mails: o.mails.map((m) => {
        const state = mailStatus(m);
        return { id: m.id, to: m.toEmail, status: state, errorCode: state === 'UNKNOWN' ? 'NO_ANSWER' : m.errorCode, requestedByName: m.requestedByName, createdAt: m.createdAt.toISOString(), finishedAt: m.finishedAt?.toISOString() ?? null };
      }),
      approvalNeedsSecondPerson: needsSecond,
      can: {
        edit: manage && status === 'DRAFT',
        approve: manage && status === 'DRAFT' && !(needsSecond && o.createdById === access.userId),
        send: manage && status === 'APPROVED',
        /** E-postayla gönderilebilir (gönderim açık mı: `/purchasing/meta` içinde `orderMail`). */
        email: manage && OPEN_ORDER.includes(status),
        receive: receive && RECEIVABLE.includes(status),
        close: manage && ['DRAFT', 'APPROVED', 'SENT', 'PARTIAL'].includes(status),
        match: manage && !o.invoiceLinks.length && ['APPROVED', 'SENT', 'PARTIAL', 'RECEIVED', 'CLOSED'].includes(status),
        cancelReceipt: receive && !o.matches.length && !o.invoiceLinks.length && !['CLOSED', 'CANCELLED'].includes(status),
      },
    };
  }

  orderDetail(access: Access, id: string) {
    return this.db.run(access, (tx) => this.orderDetailIn(tx, access, id));
  }

  async orderDetailIn(tx: Tx, access: Access, id: string) {
    requireAny(access, PURCHASE_READERS);
    const { order } = await this.loadOrder(tx, access, id, PURCHASE_READERS);
    return this.orderView(tx, access, order);
  }

  createOrder(access: Access, dto: CreateOrderDto) {
    const request = requestKey(access, ['purchase-order'], dto);
    return refuseReused(request, this.db.run(access, async (tx) => {
      requireAny(access, ['STOCK_MANAGE']);
      if (request) {
        await coveredWarehouse(tx, access, dto.warehouseId, ['STOCK_MANAGE'], { active: true });
        if (await seenRequest(tx, access, request)) return { ...(await this.repeatedOrders(tx, access, [request.id]))[0], duplicate: true };
      }
      const name = await actorName(tx, access);
      const order = await this.createOrderIn(tx, access, name, dto, 'MANUAL', ['STOCK_MANAGE'], { id: request?.id, request });
      return this.orderView(tx, access, order);
    }));
  }

  /** Tekrarlanan isteğin ilk seferde açtığı siparişler; biri iptal edildiyse tekrar onu açılmış gibi göstermez. */
  async repeatedOrders(tx: Tx, access: Access, ids: string[]) {
    const rows = await tx.purchaseOrder.findMany({ where: { id: { in: ids } }, include: ORDER_INCLUDE });
    if (rows.length !== ids.length || rows.some((o) => o.status === 'CANCELLED')) requestReused();
    return this.orderViews(tx, access, ids.map((id) => rows.find((o) => o.id === id)!));
  }

  async createOrderIn(tx: Tx, access: Access, name: string, dto: Pick<CreateOrderDto, 'warehouseId' | 'supplierId' | 'lines'> & { expectedDate?: string | null; note?: string | null }, source: OrderSource, perms: readonly PermissionKey[], row: { id?: string; request?: RequestKey } = {}) {
    const { warehouse, branch } = await coveredWarehouse(tx, access, dto.warehouseId, perms, { active: true });
    const supplier = await this.supplier(tx, warehouse.businessId, dto.supplierId);
    if (supplier.archivedAt) throw new BadRequestException(tmsg('{ad} arşivde; sipariş açılamaz.', { ad: supplier.name }));
    const today = todayIn(branch.tz);
    const lines = await this.prepareLines(tx, warehouse.businessId, supplier.id, today, dto.lines);
    let expected = dto.expectedDate ?? null;
    if (expected && expected < today) throw new BadRequestException('Beklenen teslim tarihi geçmişte olamaz.');
    if (!expected) {
      const sch = await tx.supplierDeliverySchedule.findUnique({ where: { businessId_supplierId: { businessId: warehouse.businessId, supplierId: supplier.id } } });
      if (sch) expected = nextDeliveries(today, { weekdays: sch.weekdays, leadDays: sch.leadDays }, 7).first;
    }
    const number = await this.nextNumber(tx, 'order', warehouse.businessId);
    const order = await tx.purchaseOrder.create({
      data: {
        id: row.id,
        accountId: access.accountId,
        businessId: warehouse.businessId,
        branchId: branch.id,
        warehouseId: warehouse.id,
        number,
        supplierId: supplier.id,
        source,
        orderDate: dbDay(today),
        expectedDate: expected ? dbDay(expected) : null,
        note: dto.note?.trim() || null,
        totalAmount: lines.reduce((s, l) => s + money(l.quantity, linePrice(l)), 0),
        createdById: access.userId,
        createdByName: name,
        lines: { createMany: { data: lines } },
      },
      include: ORDER_INCLUDE,
    });
    await audit(tx, access, { action: 'purchase.order_created', entityType: 'PURCHASE_ORDER', entityId: order.id, meta: { no: orderNo(number), supplier: supplier.name, source, lineCount: lines.length, totalAmount: order.totalAmount }, request: row.request });
    return order;
  }

  updateOrder(access: Access, id: string, dto: UpdateOrderDto) {
    return this.db.run(access, async (tx) => {
      const { order, branch } = await this.loadOrder(tx, access, id, ['STOCK_MANAGE'], true);
      if (order.status !== 'DRAFT') throw new ConflictException('Yalnız taslak sipariş düzeltilebilir.');
      const data: Prisma.PurchaseOrderUpdateInput = {};
      if (dto.supplierId && dto.supplierId !== order.supplierId) {
        const s = await this.supplier(tx, order.businessId, dto.supplierId);
        if (s.archivedAt) throw new BadRequestException(tmsg('{ad} arşivde.', { ad: s.name }));
        data.supplierId = s.id;
      }
      if (dto.expectedDate !== undefined) {
        if (dto.expectedDate && dto.expectedDate < todayIn(branch.tz)) throw new BadRequestException('Beklenen teslim tarihi geçmişte olamaz.');
        data.expectedDate = dto.expectedDate ? dbDay(dto.expectedDate) : null;
      }
      if (dto.note !== undefined) data.note = dto.note?.trim() || null;
      if (dto.lines) {
        const lines = await this.prepareLines(tx, order.businessId, dto.supplierId ?? order.supplierId, iso(order.orderDate), dto.lines, order.lines);
        await tx.purchaseOrderLine.deleteMany({ where: { orderId: id } });
        await tx.purchaseOrderLine.createMany({ data: lines.map((l) => ({ ...l, accountId: access.accountId, orderId: id })) });
        data.totalAmount = lines.reduce((s, l) => s + money(l.quantity, linePrice(l)), 0);
      }
      await tx.purchaseOrder.update({ where: { id }, data });
      await audit(tx, access, { action: 'purchase.order_updated', entityType: 'PURCHASE_ORDER', entityId: id, meta: { no: orderNo(order.number), fields: Object.keys(data) } });
      const fresh = await tx.purchaseOrder.findUniqueOrThrow({ where: { id }, include: ORDER_INCLUDE });
      return this.orderView(tx, access, fresh);
    });
  }

  approveOrder(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const { order, branch } = await this.loadOrder(tx, access, id, ['STOCK_MANAGE'], true);
      if (order.status !== 'DRAFT') throw new ConflictException('Bu sipariş onay beklemiyor.');
      if (!order.lines.length) throw new BadRequestException('Satırı olmayan sipariş onaylanamaz.');
      const settings = await this.settingsOf(tx, order.businessId);
      if (settings.approvalLimit !== null && order.totalAmount > settings.approvalLimit && order.createdById === access.userId) {
        throw new ForbiddenException({ statusCode: 403, code: 'FOUR_EYES', message: 'Tutar onay sınırının üstünde; siparişi açan kişi onaylayamaz. Başka bir yetkili onaylamalı.' });
      }
      const name = await actorName(tx, access);
      let expected = order.expectedDate;
      if (!expected) {
        const sch = await tx.supplierDeliverySchedule.findUnique({ where: { businessId_supplierId: { businessId: order.businessId, supplierId: order.supplierId } } });
        if (sch) expected = dbDay(nextDeliveries(todayIn(branch.tz), { weekdays: sch.weekdays, leadDays: sch.leadDays }, 7).first);
      }
      await tx.purchaseOrder.update({ where: { id }, data: { status: 'APPROVED', approvedById: access.userId, approvedByName: name, approvedAt: new Date(), expectedDate: expected } });
      await audit(tx, access, { action: 'purchase.order_approved', entityType: 'PURCHASE_ORDER', entityId: id, meta: { no: orderNo(order.number), totalAmount: order.totalAmount, createdBy: order.createdByName } });
      return this.orderView(tx, access, await tx.purchaseOrder.findUniqueOrThrow({ where: { id }, include: ORDER_INCLUDE }));
    });
  }

  markSent(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const { order } = await this.loadOrder(tx, access, id, ['STOCK_MANAGE'], true);
      if (order.status !== 'APPROVED') throw new ConflictException('Yalnız onaylı sipariş gönderildi olarak işaretlenebilir.');
      const name = await actorName(tx, access);
      await tx.purchaseOrder.update({ where: { id }, data: { status: 'SENT', sentAt: new Date(), sentByName: name } });
      await audit(tx, access, { action: 'purchase.order_sent', entityType: 'PURCHASE_ORDER', entityId: id, meta: { no: orderNo(order.number) } });
      return this.orderView(tx, access, await tx.purchaseOrder.findUniqueOrThrow({ where: { id }, include: ORDER_INCLUDE }));
    });
  }

  closeOrder(access: Access, id: string, dto: CloseOrderDto) {
    return this.db.run(access, async (tx) => {
      const { order } = await this.loadOrder(tx, access, id, ['STOCK_MANAGE'], true);
      const status = order.status as OrderStatus;
      if (!['DRAFT', 'APPROVED', 'SENT', 'PARTIAL'].includes(status)) throw new ConflictException('Bu sipariş zaten kapanmış.');
      const received = order.receipts.some((r) => r.status === 'ACTIVE');
      const next: OrderStatus = received ? 'CLOSED' : 'CANCELLED';
      const name = await actorName(tx, access);
      await tx.purchaseOrder.update({ where: { id }, data: { status: next, closedAt: new Date(), closedByName: name, closeReason: dto.reason.trim() } });
      if (next === 'CANCELLED' || refusedOnly(order.receipts.filter((r) => r.status === 'ACTIVE'))) {
        // Talepten gelen satırlar yeniden siparişe dönüştürülebilsin.
        const lines = await tx.purchaseRequestLine.findMany({ where: { orderId: id }, select: { requestId: true } });
        await tx.purchaseRequestLine.updateMany({ where: { orderId: id }, data: { orderId: null } });
        await tx.purchaseRequest.updateMany({ where: { id: { in: [...new Set(lines.map((l) => l.requestId))] }, status: 'ORDERED' }, data: { status: 'APPROVED' } });
      }
      await audit(tx, access, { action: 'purchase.order_closed', entityType: 'PURCHASE_ORDER', entityId: id, meta: { no: orderNo(order.number), status: next, reason: dto.reason.trim() } });
      return this.orderView(tx, access, await tx.purchaseOrder.findUniqueOrThrow({ where: { id }, include: ORDER_INCLUDE }));
    });
  }

  // ---------------------------------------------------------------------------
  // Teslim alma
  // ---------------------------------------------------------------------------

  /** Ürünün sınırını aşan fazla teslim; siparişin bütün teslimleri birlikte ölçülür. Onaysızsa hiçbir şey yazılmaz. */
  private async checkQuantities(tx: Tx, lines: ReceiptLineDto[], lineOf: Map<string, { id: string; productId: string; unitId: string; quantity: Dec; receivedQuantity: Dec }>, confirmed: boolean) {
    const over = lines.flatMap((l) => {
      const ol = lineOf.get(l.orderLineId)!;
      const received = ol.receivedQuantity.add(l.quantity);
      return l.quantity > 0 && received.gt(ol.quantity) && ol.quantity.gt(0) ? [{ ol, received }] : [];
    });
    if (!over.length) return [];
    const cards = new Map((await tx.stockProduct.findMany({ where: { id: { in: over.map(({ ol }) => ol.productId) }, quantityDeviationPct: { not: null } }, select: { id: true, name: true, quantityDeviationPct: true } })).map((c) => [c.id, c]));
    if (!cards.size) return [];
    const units = await unitMap(tx);
    const deviations = over.flatMap(({ ol, received }) => {
      const card = cards.get(ol.productId);
      const pct = received.sub(ol.quantity).mul(100).div(ol.quantity);
      return card && pct.gt(card.quantityDeviationPct!)
        ? [{ orderLineId: ol.id, productId: ol.productId, name: card.name, unit: units.get(ol.unitId)?.abbreviation ?? '', ordered: Number(ol.quantity), received: Number(received), excess: Number(received.sub(ol.quantity)), changePct: Number(pct.toDecimalPlaces(1)), threshold: card.quantityDeviationPct! }]
        : [];
    });
    if (deviations.length && !confirmed) {
      throw new ConflictException({ statusCode: 409, code: 'QUANTITY_DEVIATION', message: tmsg('Teslim alınan miktar siparişten fazla ve ürünün sapma sınırını aşıyor. Kontrol edip onaylayın.'), deviations });
    }
    return deviations;
  }

  receive(access: Access, id: string, dto: ReceiveDto) {
    return this.db.run(access, async (tx) => {
      requireAny(access, ['STOCK_ENTRY']);
      const receivedOf = async () => new Map((await tx.purchaseOrderLine.findMany({ where: { orderId: id }, select: { id: true, receivedQuantity: true } })).map((l) => [l.id, Number(l.receivedQuantity)]));
      const before = await receivedOf();
      const { order } = await this.loadOrder(tx, access, id, ['STOCK_ENTRY'], true);
      const { warehouse, branch } = await coveredWarehouse(tx, access, order.warehouseId, ['STOCK_ENTRY'], { active: true });
      if (!RECEIVABLE.includes(order.status as OrderStatus)) throw new ConflictException(order.status === 'DRAFT' ? 'Taslak sipariş teslim alınamaz; önce onaylanmalı.' : 'Bu sipariş artık teslim alınamaz.');
      const lineOf = new Map(order.lines.map((l) => [l.id, l]));
      const refused = (l: ReceiptLineDto) => l.rejectedQuantity ?? 0;
      const lines = dto.lines.filter((l) => l.quantity > 0 || refused(l) > 0);
      if (!lines.length) throw new BadRequestException('Teslim alınan en az bir satır girin.');
      if (dto.lines.some((l) => refused(l) > 0 !== !!l.rejectReason)) throw new BadRequestException('Geri çevrilen miktarla nedeni birlikte girin.');
      if (dto.receiptCount === undefined && lines.some((l) => refused(l) > 0)) throw new BadRequestException('Geri çevrilen mal için ekrandaki teslim sayısı (receiptCount) gönderilmeli.');
      const seen = new Set<string>();
      for (const l of lines) {
        if (!lineOf.has(l.orderLineId)) throw new BadRequestException('Satır bu siparişe ait değil.');
        if (seen.has(l.orderLineId)) throw new BadRequestException('Aynı satır iki kez girilmiş.');
        seen.add(l.orderLineId);
      }
      // Beklerken başka bir teslim işlendiyse ya da ekrandaki teslim miktarı eskiyse aynı mal ikinci kez alınmaz.
      const shown = new Map(dto.lines.map((l) => [l.orderLineId, l.receivedBefore]));
      if ((dto.receiptCount ?? order.receipts.length) !== order.receipts.length || order.lines.some((l) => Number(l.receivedQuantity) !== (before.get(l.id) ?? 0) || Number(l.receivedQuantity) !== (shown.get(l.id) ?? Number(l.receivedQuantity))))
        throw new ConflictException('Belge bu arada değişti; sayfayı yenileyip yeniden deneyin.');
      const surplus = await this.checkQuantities(tx, lines, lineOf, dto.confirmQuantityDeviation === true);
      // Sipariş gece yarısından sonra takvim günüyle verilmiş olabilir: gün yazılmadıysa teslim siparişten öncesine düşmez.
      const receiptDate = !dto.receiptDate && dbDay(workDay(branch)) < order.orderDate ? order.orderDate : documentDay(dto.receiptDate, branch);
      if (receiptDate < order.orderDate) throw new BadRequestException('Teslim tarihi sipariş tarihinden önce olamaz.');
      const name = await actorName(tx, access);
      const actor: LedgerActor = { accountId: access.accountId, userId: access.userId, name };
      const supplier = await tx.ledgerParty.findUnique({ where: { id: order.supplierId }, select: { name: true } });
      const prepared = lines.map((l) => {
        const ol = lineOf.get(l.orderLineId)!;
        const price = l.unitPrice ?? linePrice(ol);
        return { l, ol, price };
      });
      // Mal onaylı faturayla girdiyse o kadarı ikinci kez girmez; kabul edilen önce, geri çevrilen sonra düşülür.
      const free = await freeInvoiceStock(tx, id);
      const unitsOf = free.any ? await orderLineUnits(tx, prepared.map(({ ol }) => ol.id)) : new Map<string, never>();
      const coverOf = (ol: { id: string; productId: string }, quantity: number) => {
        const u = unitsOf.get(ol.id);
        if (!u || !quantity) return { base: dec(0), quantity: dec(0) };
        const want = convertQuantity(quantity, u.from, u.to);
        const base = free.take({ orderLineId: ol.id, productId: ol.productId }, want);
        return { base, quantity: base.eq(want) ? dec(quantity) : convertQuantity(base, u.to, u.from) };
      };
      const skipped = new Map(prepared.map(({ l, ol }) => [ol.id, coverOf(ol, l.quantity).quantity]));
      const rejects = prepared.filter(({ l }) => refused(l) > 0);
      const removed = new Map(rejects.map(({ l, ol }) => [ol.id, coverOf(ol, refused(l))]));
      const toStock = prepared.flatMap((p) => {
        const quantity = Number(dec(p.l.quantity).sub(skipped.get(p.ol.id) ?? 0));
        return quantity > EPS ? [{ ...p, quantity }] : [];
      });
      const skipStock = !toStock.length && prepared.some(({ l }) => l.quantity > 0);
      // k4-muhasebe C6: elle stok girişindeki son alış fiyatı sapma denetimi teslim alımında da.
      // Fatura kalemleri zaten stoğa girdiyse (fatura onayında A8 sordu) yeniden sorulmaz.
      const deviations = !toStock.length
        ? []
        : await this.entries.checkPrices(tx, order.businessId, {
            lines: toStock.map(({ l, ol, price }) => ({ productId: ol.productId, unitId: ol.unitId, unitPrice: price, storedPrice: (l.unitPrice ?? null) === null })),
            confirmPriceDeviation: dto.confirmPriceDeviation === true,
          }, seesCost(access, [branch]));
      // Stoğa giren ve geri çevrilen ürünler bir seferde, sırayla kilitlenir: aynı ürünleri tersine alan iki teslim birbirini beklemez.
      if (rejects.length) await lockProducts(tx, prepared.map(({ ol }) => ol.productId));
      let entryId: string | null = null;
      if (toStock.length) {
        const entry = await this.entries.createIn(tx, actor, {
          warehouse,
          branchId: branch.id,
          entryDate: receiptDate,
          supplierName: supplier?.name ?? null,
          supplierId: order.supplierId,
          note: `Sipariş ${orderNo(order.number)}${dto.note?.trim() ? ` · ${dto.note.trim()}` : ''}`,
          lines: toStock.map(({ l, ol, price, quantity }) => ({ productId: ol.productId, quantity, unitId: ol.unitId, unitPrice: price, lotNo: l.lotNo ?? null, expiryDate: l.expiryDate ?? null })),
        });
        entryId = entry.id;
      }
      const receipt = await tx.purchaseReceipt.create({
        data: {
          accountId: access.accountId,
          orderId: id,
          branchId: branch.id,
          warehouseId: warehouse.id,
          stockEntryId: entryId,
          receiptDate,
          note: dto.note?.trim() || null,
          receivedById: access.userId,
          receivedByName: name,
          lines: { createMany: { data: prepared.map(({ l, ol, price }) => ({ orderLineId: ol.id, productId: ol.productId, quantity: dec(l.quantity), stockSkipped: skipped.get(ol.id) ?? 0, rejectedQuantity: refused(l), rejectedStocked: removed.get(ol.id)?.quantity ?? 0, rejectReason: l.rejectReason ?? null, ...priceColumns(price === null ? null : dec(price)) })) } },
        },
      });
      // Geri çevrilen mal faturayla stoğa girmişse depoda yok: teslim stoktan düşer.
      const saved = new Map((await tx.purchaseReceiptLine.findMany({ where: { receiptId: receipt.id }, select: { id: true, orderLineId: true } })).map((x) => [x.orderLineId, x.id]));
      const gone = rejects.filter(({ ol }) => removed.get(ol.id)!.base.gt(0));
      await removeRefused(tx, this.entries, actor, id, gone.map(({ ol }) => ({ lineId: saved.get(ol.id)!, productId: ol.productId, base: removed.get(ol.id)!.base, date: receiptDate, note: `Sipariş ${orderNo(order.number)} tesliminde geri çevrildi` })));
      for (const { l, ol } of prepared) await tx.purchaseOrderLine.update({ where: { id: ol.id }, data: { receivedQuantity: { increment: dec(l.quantity) } } });
      const fresh = await tx.purchaseOrderLine.findMany({ where: { orderId: id } });
      const next = statusAfterReceipt(fresh.map((x) => ({ quantity: Number(x.quantity), received: Number(x.receivedQuantity) })), order.sentAt ? 'SENT' : 'APPROVED');
      await tx.purchaseOrder.update({ where: { id }, data: { status: next } });
      const short = fresh.filter((x) => Number(x.receivedQuantity) + EPS < Number(x.quantity)).length;
      const over = fresh.filter((x) => Number(x.receivedQuantity) > Number(x.quantity) + EPS).length;
      const priceChanged = prepared.filter(({ l, ol }) => {
        const ordered = linePrice(ol);
        return ordered !== null && l.unitPrice !== undefined && l.unitPrice !== null && priceDiffers(ordered, l.unitPrice);
      }).length;
      await audit(tx, access, {
        action: 'purchase.received',
        entityType: 'PURCHASE_ORDER',
        entityId: id,
        meta: { no: orderNo(order.number), receiptId: receipt.id, lineCount: prepared.length, status: next, shortLines: short, overLines: over, priceChanged, stockEntryId: entryId, stockSkipped: skipStock, ...(rejects.length ? { rejectedLines: rejects.length, rejectedRemoved: gone.length } : {}), ...(deviations.length ? { priceDeviations: deviations } : {}), ...(surplus.length ? { quantityDeviations: surplus.map((d) => ({ product: d.name, ordered: d.ordered, received: d.received, changePct: d.changePct })) } : {}) },
      });
      // Karne uyarısı: teslim puanı değiştirir (zamanında teslim, karşılama, fiyat).
      await checkScoreAlert(tx, access.accountId, order.businessId, order.supplierId, this.notifications, access.membershipId);
      const view = await this.orderView(tx, access, await tx.purchaseOrder.findUniqueOrThrow({ where: { id }, include: ORDER_INCLUDE }));
      return { ...view, receipt: { id: receipt.id, stockEntryId: entryId, stockSkipped: skipStock, rejectedRemoved: gone.map(({ ol }) => ({ orderLineId: ol.id, quantity: Number(removed.get(ol.id)!.quantity) })) } };
    });
  }

  cancelReceipt(access: Access, receiptId: string, dto: CloseOrderDto) {
    return this.db.run(access, async (tx) => {
      requireAny(access, ['STOCK_ENTRY']);
      const found = await tx.purchaseReceipt.findUnique({ where: { id: receiptId }, select: { orderId: true } });
      if (!found) throw new NotFoundException('Teslim kaydı bulunamadı.');
      const { order } = await this.loadOrder(tx, access, found.orderId, ['STOCK_ENTRY'], true);
      // Teslimin durumu sipariş kilitlendikten sonra okunur.
      const r = await tx.purchaseReceipt.findUniqueOrThrow({ where: { id: receiptId }, include: { lines: true } });
      if (r.status !== 'ACTIVE') throw new ConflictException('Bu teslim zaten geri alınmış.');
      if (['CLOSED', 'CANCELLED'].includes(order.status)) throw new ConflictException('Kapanmış siparişin teslimi geri alınamaz.');
      if (order.matches.length) throw new ConflictException('Sipariş faturayla eşlenmiş; önce eşlemeyi kaldırın.');
      if (order.invoiceLinks.length) throw new ConflictException('Siparişin satırları faturaya bağlı; önce bağları kaldırın.');
      const name = await actorName(tx, access);
      const entryIds = [...(r.stockEntryId ? [r.stockEntryId] : []), ...r.lateEntryIds];
      // Giriş iptali ve geri çevrilenin dönüşü ayrı yazılır; ürünler baştan birlikte kilitlenmezse ters sıralı iki istek birbirini bekler.
      await lockRows(tx, 'stock_entries', entryIds);
      await lockProducts(tx, r.lines.map((l) => l.productId));
      for (const entryId of entryIds) {
        const entry = await tx.stockEntry.findUnique({ where: { id: entryId }, select: { status: true } });
        if (entry?.status === 'ACTIVE') await this.entries.cancelIn(tx, { accountId: access.accountId, userId: access.userId, name }, entryId, `Sipariş ${orderNo(order.number)} teslimi geri alındı: ${dto.reason.trim()}`, access);
      }
      await restoreRefused(tx, this.entries, { accountId: access.accountId, userId: access.userId, name }, r.lines.filter((l) => l.rejectedStocked.gt(0)).map((l) => l.id), `Sipariş ${orderNo(order.number)} teslimi geri alındı: ${dto.reason.trim()}`);
      for (const l of r.lines) await tx.purchaseOrderLine.update({ where: { id: l.orderLineId }, data: { receivedQuantity: { decrement: l.quantity } } });
      await tx.purchaseReceipt.update({ where: { id: receiptId }, data: { status: 'CANCELLED', cancelledAt: new Date(), cancelledByName: name } });
      const fresh = await tx.purchaseOrderLine.findMany({ where: { orderId: order.id } });
      const next = statusAfterReceipt(fresh.map((x) => ({ quantity: Number(x.quantity), received: Number(x.receivedQuantity) })), order.sentAt ? 'SENT' : 'APPROVED');
      await tx.purchaseOrder.update({ where: { id: order.id }, data: { status: next } });
      await audit(tx, access, { action: 'purchase.receipt_cancelled', entityType: 'PURCHASE_ORDER', entityId: order.id, meta: { no: orderNo(order.number), receiptId, reason: dto.reason.trim() } });
      return this.orderView(tx, access, await tx.purchaseOrder.findUniqueOrThrow({ where: { id: order.id }, include: ORDER_INCLUDE }));
    });
  }

  // ---------------------------------------------------------------------------
  // Fatura eşleme
  // ---------------------------------------------------------------------------

  private async compareLines(tx: Tx, order: OrderRow, units: Map<string, UnitRow>) {
    const products = await this.products(tx, order.lines.map((l) => l.productId));
    const out: CompareOrderLine[] = [];
    for (const l of order.lines) {
      const p = products.get(l.productId);
      if (!p) continue;
      const { from, to } = unitsFor(units, l.unitId, p.unitId, p.name);
      out.push({
        productId: p.id,
        name: p.name,
        unit: to.abbreviation,
        ordered: Number(convertQuantity(l.quantity, from, to)),
        received: Number(convertQuantity(l.receivedQuantity, from, to)),
        orderPrice: l.unitPrice === null ? null : Number(convertUnitPrice(linePrice(l)!, from, to)),
      });
    }
    return out;
  }

  private async invoiceLines(tx: Tx, invoiceId: string, units: Map<string, UnitRow>): Promise<CompareInvoiceLine[]> {
    const lines = await tx.ledgerInvoiceLine.findMany({ where: { invoiceId }, orderBy: { sortOrder: 'asc' } });
    const products = await this.products(tx, lines.map((l) => l.stockProductId).filter((x): x is string => !!x));
    return lines.map((l) => {
      const p = l.stockProductId ? products.get(l.stockProductId) : undefined;
      const qty = Number(l.quantity);
      if (!p || qty <= 0) return { productId: null, name: l.productName, quantity: qty, unitPrice: qty > 0 ? l.base / qty : 0 };
      const from = units.get(l.stockUnitId ?? p.unitId);
      const to = units.get(p.unitId)!;
      const base = from && from.family === to.family ? Number(convertQuantity(qty, from, to)) : qty;
      return { productId: p.id, name: l.productName, quantity: base, unitPrice: base > 0 ? l.base / base : 0 };
    });
  }

  matchCandidates(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const { order } = await this.loadOrder(tx, access, id, ['STOCK_MANAGE']);
      const settings = await this.settingsOf(tx, order.businessId);
      const units = await unitMap(tx);
      const orderLines = await this.compareLines(tx, order, units);
      const anyReceipt = order.receipts.some((r) => r.status === 'ACTIVE');
      const since = new Date(order.orderDate.getTime() - 15 * 86_400_000);
      const invoices = await tx.ledgerInvoice.findMany({
        where: { businessId: order.businessId, deletedAt: null, kind: 'PURCHASE', partyType: 'SUPPLIER', partyId: order.supplierId, isReturn: false, status: { in: ['DRAFT', 'PENDING', 'APPROVED'] }, documentDate: { gte: since } },
        select: { id: true, documentNo: true, documentDate: true, grandTotal: true, subtotal: true, lineDiscountTotal: true, status: true, branchId: true },
        orderBy: { documentDate: 'desc' },
        take: 50,
      });
      const taken = new Set((await tx.purchaseInvoiceMatch.findMany({ where: { invoiceId: { in: invoices.map((i) => i.id) } }, select: { invoiceId: true } })).map((m) => m.invoiceId));
      for (const l of await tx.purchaseInvoiceLineLink.findMany({ where: { invoiceId: { in: invoices.map((i) => i.id) } }, select: { invoiceId: true } })) taken.add(l.invoiceId);
      const items = [];
      for (const inv of invoices) {
        if (taken.has(inv.id)) continue;
        const cmp = compareInvoice(orderLines, await this.invoiceLines(tx, inv.id, units), settings.priceTolerance, anyReceipt);
        if (cmp.coverage === 0) continue;
        const amountGap = order.totalAmount > 0 ? Math.abs(inv.subtotal - inv.lineDiscountTotal - order.totalAmount) / order.totalAmount : 1;
        const score = Math.round((cmp.coverage * 0.7 + Math.max(0, 1 - amountGap) * 0.3) * 100);
        items.push({ invoiceId: inv.id, documentNo: inv.documentNo, documentDate: iso(inv.documentDate), status: inv.status, total: inv.grandTotal, net: inv.subtotal - inv.lineDiscountTotal, sameBranch: inv.branchId === order.branchId, score, ...cmp });
      }
      items.sort((a, b) => b.score - a.score);
      return { order: { id: order.id, no: orderNo(order.number), totalAmount: order.totalAmount }, tolerance: settings.priceTolerance, items };
    });
  }

  match(access: Access, id: string, dto: MatchDto) {
    return this.db.run(access, async (tx) => {
      // Fatura siparişten önce kilitlenir (fatura onayı da bu sırayı izler).
      await lockRows(tx, 'ledger_invoices', [dto.invoiceId]);
      const guard = await tx.purchaseInvoiceStockGuard.findUnique({ where: { invoiceId: dto.invoiceId }, select: { orderId: true } });
      await lockRows(tx, 'purchase_orders', guard ? [id, guard.orderId] : [id]);
      const { order } = await this.loadOrder(tx, access, id, ['STOCK_MANAGE'], true);
      if (['DRAFT', 'CANCELLED'].includes(order.status)) throw new ConflictException('Taslak ya da iptal edilmiş sipariş faturayla eşlenemez.');
      const inv = await tx.ledgerInvoice.findUnique({ where: { id: dto.invoiceId }, select: { id: true, businessId: true, kind: true, partyType: true, partyId: true, isReturn: true, status: true, documentNo: true, deletedAt: true } });
      if (!inv || inv.businessId !== order.businessId || inv.deletedAt) throw new NotFoundException('Fatura bulunamadı.');
      if (inv.kind !== 'PURCHASE' || inv.partyType !== 'SUPPLIER' || inv.isReturn) throw new BadRequestException('Yalnız tedarikçiden alış faturası eşlenebilir.');
      if (inv.partyId !== order.supplierId) throw new BadRequestException('Fatura başka bir tedarikçiye ait.');
      if (['CANCELLED', 'REJECTED'].includes(inv.status)) throw new BadRequestException('İptal edilmiş ya da reddedilmiş fatura eşlenemez.');
      const existing = await tx.purchaseInvoiceMatch.findUnique({ where: { invoiceId: inv.id }, select: { orderId: true } });
      if (existing) throw new ConflictException('Bu fatura zaten bir siparişle eşli.');
      if (order.invoiceLinks.length || (await tx.purchaseInvoiceLineLink.count({ where: { invoiceId: inv.id } }))) throw new ConflictException({ statusCode: 409, code: 'LINE_LINKS_EXIST', message: 'Fatura ya da sipariş satır satır bağlanmış; bütün olarak eşlemek için önce bağları kaldırın.' });
      const settings = await this.settingsOf(tx, order.businessId);
      const units = await unitMap(tx);
      const anyReceipt = order.receipts.some((r) => r.status === 'ACTIVE');
      const cmp = compareInvoice(await this.compareLines(tx, order, units), await this.invoiceLines(tx, inv.id, units), settings.priceTolerance, anyReceipt);
      const note = dto.note?.trim() || null;
      if ((cmp.quantityDiff || cmp.priceDiff) && !note) {
        throw new BadRequestException({ statusCode: 400, code: 'DIFF_NOTE_REQUIRED', message: 'Faturada miktar ya da fiyat farkı var; eşlemek için farkın nedenini not olarak yazın.', comparison: cmp });
      }
      const name = await actorName(tx, access);
      const m = await tx.purchaseInvoiceMatch.create({
        data: {
          accountId: access.accountId,
          orderId: id,
          invoiceId: inv.id,
          quantityDiff: cmp.quantityDiff,
          priceDiff: cmp.priceDiff,
          summary: cmp as unknown as Prisma.InputJsonValue,
          note,
          matchedById: access.userId,
          matchedByName: name,
        },
      });
      // Eşleme yeniden kurulunca önceki kaldırmanın stok koruması gereksizdir (eşleme kendisi korur).
      await tx.purchaseInvoiceStockGuard.deleteMany({ where: { invoiceId: inv.id } });
      // İki siparişin ve faturanın girişinin ürünleri baştan birlikte kilitlenir.
      await lockSettled(tx, guard ? [id, guard.orderId] : [id], inv.id);
      // Koruma başka bir siparişindi: o siparişin teslimini artık bu fatura karşılamaz.
      if (guard && guard.orderId !== id) await enterUnbackedReceipts(tx, this.entries, { accountId: access.accountId, userId: access.userId, name }, [guard.orderId], `${inv.documentNo} faturası ${orderNo(order.number)} siparişine eşlendi`);
      // Mal teslimle stoğa girdiyse, faturanın kendi stok girişi mükerrerdir.
      let stockEntryCancelled = false;
      const received = order.receipts.some((r) => r.status === 'ACTIVE' && r.stockEntryId);
      if (received) {
        const dup = await tx.stockEntry.findFirst({ where: { invoiceId: inv.id, status: 'ACTIVE' }, select: { id: true } });
        if (dup) {
          // Bu faturanın karşıladığı mal: geri çevrilenin düşümü girişten önce geri alınır, teslim alınan ardından yazılır.
          const who = { accountId: access.accountId, userId: access.userId, name }, reason = `Fatura ${inv.documentNo} yeniden eşlendi`;
          await enterUnbackedReceipts(tx, this.entries, who, [id], reason, { refusedOnly: true, except: inv.id });
          await this.entries.cancelIn(tx, { accountId: access.accountId, userId: access.userId, name }, dup.id, `Fatura ${inv.documentNo} sipariş ${orderNo(order.number)} ile eşlendi; mal teslimle stoğa girmişti`, access);
          await enterUnbackedReceipts(tx, this.entries, who, [id], reason);
          stockEntryCancelled = true;
        }
      }
      // Önceden geri çevrilmiş mal bu faturayla stoktaysa düşülür.
      const refusedRemoved = stockEntryCancelled ? 0 : await settleRefused(tx, this.entries, { accountId: access.accountId, userId: access.userId, name }, id, `Fatura ${inv.documentNo} sipariş ${orderNo(order.number)} ile eşlendi; mal teslimde geri çevrilmişti`);
      await audit(tx, access, {
        action: 'purchase.invoice_matched',
        entityType: 'PURCHASE_ORDER',
        entityId: id,
        meta: { no: orderNo(order.number), invoiceId: inv.id, documentNo: inv.documentNo, quantityDiff: cmp.quantityDiff, priceDiff: cmp.priceDiff, note, stockEntryCancelled, ...(refusedRemoved ? { refusedRemoved } : {}) },
      });
      // Karne uyarısı: fatura fiyat sapması puanı değiştirir.
      await checkScoreAlert(tx, access.accountId, order.businessId, order.supplierId, this.notifications, access.membershipId);
      const view = await this.orderView(tx, access, await tx.purchaseOrder.findUniqueOrThrow({ where: { id }, include: ORDER_INCLUDE }));
      return { ...view, match: { id: m.id, comparison: cmp, stockEntryCancelled, refusedRemoved } };
    });
  }

  /**
   * Eşlemeyi kaldırır. Sipariş teslimle stoğa girmişse (mal faturadan değil
   * teslimden girdi) kaldırma önce uyarı döner (409 `UNMATCH_STOCK_WARNING`);
   * `confirm` ile yinelenir. `stock` KEEP (varsayılan) ise faturaya stok
   * koruması yazılır: fatura yeniden onaylansa da mal ikinci kez girmez.
   * RELEASE ise koruma yazılmaz (fatura bu siparişin malı değildir). Mal
   * faturayla girmiş, teslim onu atlamışsa aynı seçim geçerlidir: KEEP stoğu
   * olduğu gibi bırakır, RELEASE teslim alınan malı ayrıca yazar.
   */
  unmatch(access: Access, matchId: string, q: UnmatchQueryDto = {}) {
    return this.db.run(access, async (tx) => {
      const m = await tx.purchaseInvoiceMatch.findUnique({ where: { id: matchId } });
      if (!m) throw new NotFoundException('Eşleme bulunamadı.');
      await lockRows(tx, 'ledger_invoices', [m.invoiceId]);
      const { order } = await this.loadOrder(tx, access, m.orderId, ['STOCK_MANAGE'], true);
      if (!(await tx.purchaseInvoiceMatch.count({ where: { id: matchId } }))) throw new NotFoundException('Eşleme bulunamadı.');
      const received = order.receipts.some((r) => r.status === 'ACTIVE' && r.stockEntryId);
      const inv = await tx.ledgerInvoice.findUnique({ where: { id: m.invoiceId }, select: { documentNo: true, status: true } });
      const refused = !received && order.receipts.some((r) => r.status === 'ACTIVE' && r.lines.some((l) => l.rejectedQuantity.gt(0)));
      const stock = q.stock ?? 'KEEP';
      if (refused && !q.confirm) {
        throw new ConflictException({ statusCode: 409, code: 'UNMATCH_STOCK_WARNING', message: tmsg('{no} siparişinde mal geri çevrildi. Koruma açık kalırsa geri çevrilen mal bu faturayla stoğa girmez; fatura bu siparişin malı değilse korumayı kaldırarak devam edin.', { no: orderNo(order.number) }), invoiceStatus: inv?.status ?? null });
      }
      if (received && !q.confirm) {
        throw new ConflictException({
          statusCode: 409,
          code: 'UNMATCH_STOCK_WARNING',
          message:
            inv?.documentNo != null
              ? tmsg('{no} siparişinin malı teslimle stoğa girdi. Eşleme kaldırılınca {belge} faturası onaylandığında (ya da onayı kaldırılıp yeniden onaylandığında) mal ikinci kez stoğa girebilir. Koruma açık kalırsa girmez; fatura bu siparişin malı değilse korumayı kaldırarak devam edin.', { no: orderNo(order.number), belge: inv.documentNo })
              : tmsg('{no} siparişinin malı teslimle stoğa girdi. Eşleme kaldırılınca fatura faturası onaylandığında (ya da onayı kaldırılıp yeniden onaylandığında) mal ikinci kez stoğa girebilir. Koruma açık kalırsa girmez; fatura bu siparişin malı değilse korumayı kaldırarak devam edin.', { no: orderNo(order.number) }),
          invoiceStatus: inv?.status ?? null,
        });
      }
      const name = await actorName(tx, access);
      await tx.purchaseInvoiceMatch.delete({ where: { id: matchId } });
      const taken = order.receipts.some((r) => r.status === 'ACTIVE');
      const guarded = taken && stock === 'KEEP';
      const reason = received ? 'teslimle stoğa girdi' : refused ? 'malı teslimde geri çevrildi' : 'malı bu faturayla stoğa girdi, teslim yeniden yazmadı';
      if (guarded) {
        await tx.purchaseInvoiceStockGuard.upsert({
          where: { invoiceId: m.invoiceId },
          create: { accountId: access.accountId, invoiceId: m.invoiceId, orderId: order.id, reason: `${orderNo(order.number)} ${reason}; eşleme kaldırıldı.`, createdById: access.userId, createdByName: name },
          update: { orderId: order.id, reason: `${orderNo(order.number)} ${reason}; eşleme kaldırıldı.`, createdById: access.userId, createdByName: name },
        });
      } else {
        await tx.purchaseInvoiceStockGuard.deleteMany({ where: { invoiceId: m.invoiceId } });
        if (taken) await enterUnbackedReceipts(tx, this.entries, { accountId: access.accountId, userId: access.userId, name }, [order.id], `${inv?.documentNo ?? ''} faturasıyla eşleme kaldırıldı`);
      }
      await audit(tx, access, { action: 'purchase.invoice_unmatched', entityType: 'PURCHASE_ORDER', entityId: order.id, meta: { no: orderNo(order.number), invoiceId: m.invoiceId, documentNo: inv?.documentNo ?? null, received, stockGuard: guarded } });
      return { ...(await this.orderView(tx, access, await tx.purchaseOrder.findUniqueOrThrow({ where: { id: order.id }, include: ORDER_INCLUDE }))), stockGuard: guarded };
    });
  }

  /** Şube kapsamı denetimi (içgörü servisi kullanır). */
  async branchFor(tx: Tx, access: Access, branchId: string, perms: readonly PermissionKey[]) {
    return coveredBranch(tx, access, branchId, perms);
  }
}
