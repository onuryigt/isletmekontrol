/**
 * Kardo üstünlük turu (sevkiyat): şubeden ürün talebi.
 *
 * Şube (talep eden depo) tedarik deposundan (merkez depo, merkez mutfak ya
 * da başka şubenin deposu) "talep edilebilir" işaretli kartları ister.
 * Tedarik eden taraf onaylar (miktarı düşürebilir), reddeder ya da kararını
 * geri alır. Onaylı talepler tek tıkla sevk edilir: aynı tedarik deposundan
 * aynı depoya giden talepler tek transferde birleşir ve transfer yolda olarak
 * gönderilir; şube satır satır sayarak teslim alır. Transfer iptal edilirse
 * talep yeniden onaylı duruma döner. Onay bekleyen talepler birleştirilebilir.
 *
 * Yetki: talep açmak, düzeltmek ve geri çekmek talep eden şubede
 * STOCK_REQUEST (ya da STOCK_TRANSFER); onay, ret, geri alma ve sevk tedarik
 * eden şubede STOCK_TRANSFER ister. Her adım denetim kaydına yazılır.
 */
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { Access } from '../access/access';
import type { PermissionKey } from '../access/permissions';
import { audit } from '../audit/audit';
import { refuseReused, requestKey, requestReused, seenRequest } from '../db/request-repeat';
import { BARCODE_ORDER } from '../db/barcodes';
import { zonedInstant } from '../common/clock';
import { PrismaService, Tx } from '../db/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { membersCoveringBranch } from '../notifications/recipients';
import { CsvColumn } from '../reports/csv';
import { localDay } from '../reports/local-stamp';
import { convertQuantity, Dec, dec, num, ZERO } from './stock';
import { actorName, coveredBranch, coveredWarehouse, iso, neededDay, requireAny, resolveRange, stockReportDay, unitMap, unitsFor, visibleBranches, todayIn } from './stock-common';
import { lockDocumentNumbers, lockProducts, lockRows } from './stock-locks';
import { ExportFile, exportFile } from './stock-products.service';
import { closeNextShipment, nextRequestNo, nextShipmentIds, nextShipmentOf, openNextShipment } from './stock-request-carry';
import { combineLines } from './stock-request-lines';
import { type Violation, violationView } from './stock-request-rules';
import { orderCalendar, orderCheck, type OrderSides, refuseOrder, seesOrderCost } from './stock-request-rules.service';
import { NO_PRICE, requestPrices } from './stock-request-prices';
import { requestShares } from './stock-request-share';
import { lineRemaining, shipmentLines } from './stock-request-shipments';
import { WAITING_REQUESTS } from './stock-shipping.dto';
import type { ApproveRequestDto, CreateRequestDto, DispatchTransferDto, PendingDemandQueryDto, RequestBodyDto, RequestCatalogQueryDto, RequestIdsDto, RequestNoteDto, RequestQueryDto, RequestShareQueryDto, RequestSourcesQueryDto, ShipRequestsDto } from './stock-shipping.dto';
import { StockTransfersService } from './stock-transfers.service';
import type { ReasonDto } from './stock2.dto';
import { tmsg } from '../i18n/msg';
import { NoticeText, requestApprovedNotice, requestRejectedNotice, requestShippedNotice } from './stock-notices';
import { t, type Lang } from '../i18n/dictionary';
import { currentLanguage, requestLanguage } from '../i18n/language';
import { trContains } from '../db/tr-search';
import { labelText } from '../i18n/label-text';

const REQUESTERS = ['STOCK_REQUEST', 'STOCK_TRANSFER'] as const satisfies readonly PermissionKey[];
const SUPPLIERS = ['STOCK_TRANSFER'] as const satisfies readonly PermissionKey[];
const READERS = ['STOCK_VIEW', 'STOCK_TRANSFER', 'STOCK_REQUEST'] as const satisfies readonly PermissionKey[];

export const REQUEST_STATUS_LABEL = {
  PENDING: 'Onay bekliyor',
  APPROVED: 'Onaylandı',
  PARTIAL: 'Kısmen sevk edildi',
  REJECTED: 'Reddedildi',
  CANCELLED: 'Geri çekildi',
  SHIPPED: 'Sevk edildi',
  RECEIVED: 'Teslim alındı',
} as const;
type ViewStatus = keyof typeof REQUEST_STATUS_LABEL;

type RequestRow = Prisma.StockProductRequestGetPayload<object>;
type LineRow = Prisma.StockProductRequestLineGetPayload<object>;

/** Arşivlenebilen durumlar: iki tarafın da işi bitmiş talep. */
const ARCHIVABLE: readonly ViewStatus[] = ['RECEIVED', 'REJECTED', 'CANCELLED'];
const warningsJson = (v: readonly Violation[]) => (v.length ? (v as unknown as Prisma.InputJsonValue) : Prisma.DbNull);
const warningsOf = (r: RequestRow): Violation[] => (Array.isArray(r.ruleWarnings) ? (r.ruleWarnings as unknown as Violation[]) : []);
const round4 = (n: number) => Math.round(n * 10_000) / 10_000;

@Injectable()
export class StockRequestsService {
  constructor(
    private readonly db: PrismaService,
    private readonly transfers: StockTransfersService,
    @Optional() private readonly notifications?: NotificationsService,
  ) {}

  /**
   * Talep eden tarafa bildirim: talebi açan kişi ve talep eden şubede talep
   * izni olanlar (işlemi yapan hariç).
   */
  private async notifyRequester(tx: Tx, access: Access, r: RequestRow, kind: string, text: (lang: Lang) => NoticeText) {
    if (!this.notifications) return;
    const branch = await tx.branch.findUnique({ where: { id: r.branchId }, select: { id: true, businessId: true } });
    if (!branch) return;
    const opener = r.requestedById ? await tx.membership.findFirst({ where: { userId: r.requestedById, status: 'ACTIVE' }, select: { id: true } }) : null;
    const covering = await membersCoveringBranch(tx, access.accountId, 'STOCK_REQUEST', branch);
    await this.notifications.notifyLocalized(tx, access.accountId, {
      kind,
      title: (lang) => text(lang).title,
      body: (lang) => text(lang).body,
      link: `/panel/stok/urun-talepleri?talep=${r.id}`,
      branchId: r.branchId,
      recipients: [opener?.id, ...covering],
      exclude: access.membershipId,
    });
  }

  // -------------------------------------------------------------------------
  // Seçenekler: tedarik depoları ve talep edilebilir ürünler
  // -------------------------------------------------------------------------

  /** Talep eden depodan istenebilecek depolar. */
  sources(access: Access, q: RequestSourcesQueryDto) {
    requireAny(access, REQUESTERS);
    return this.db.run(access, async (tx) => {
      const { warehouse, branch } = await coveredWarehouse(tx, access, q.warehouseId, REQUESTERS);
      const all = await tx.stockWarehouse.findMany({
        where: { archivedAt: null, id: { not: warehouse.id } },
        select: { id: true, name: true, branchId: true, businessId: true, branch: { select: { name: true, archivedAt: true, business: { select: { name: true, archivedAt: true } } } } },
        orderBy: [{ isSales: 'asc' }, { sortOrder: 'asc' }, { createdAt: 'asc' }],
      });
      const counts = await tx.stockProduct.groupBy({ by: ['businessId'], where: { requestable: true, archivedAt: null }, _count: { _all: true } });
      const countOf = new Map(counts.map((c) => [c.businessId, c._count._all]));
      return {
        items: all
          .filter((w) => !w.branch.archivedAt && !w.branch.business.archivedAt)
          .map((w) => ({
            id: w.id,
            name: w.name,
            branchId: w.branchId,
            branchName: w.branch.name,
            businessId: w.businessId,
            businessName: w.branch.business.name,
            sameBranch: w.branchId === branch.id,
            crossBusiness: w.businessId !== warehouse.businessId,
            requestableCount: countOf.get(w.businessId) ?? 0,
          })),
      };
    });
  }

  /** Tedarik deposunun işletmesindeki talep edilebilir kartlar ve o depodaki mevcut. */
  catalog(access: Access, q: RequestCatalogQueryDto) {
    requireAny(access, REQUESTERS);
    return this.db.run(access, async (tx) => {
      const w = await tx.stockWarehouse.findUnique({ where: { id: q.supplyWarehouseId }, select: { id: true, branchId: true, businessId: true, archivedAt: true } });
      if (!w || w.archivedAt) throw new NotFoundException('Tedarik deposu bulunamadı.');
      const asking = q.warehouseId ? await coveredWarehouse(tx, access, q.warehouseId, REQUESTERS) : null;
      const order = asking ? await orderCalendar(tx, w, asking.branch) : null;
      const products = await tx.stockProduct.findMany({
        where: { businessId: w.businessId, requestable: true, archivedAt: null },
        select: { id: true, name: true, code: true, unitId: true, displayUnitId: true, requestPackQuantity: true, category: { select: { name: true } }, barcodes: { select: { barcode: true }, orderBy: BARCODE_ORDER } },
        orderBy: [{ category: { sortOrder: 'asc' } }, { name: 'asc' }],
        take: 2000,
      });
      const levels = products.length ? await tx.stockLevel.findMany({ where: { warehouseId: w.id, productId: { in: products.map((p) => p.id) } }, select: { productId: true, quantity: true } }) : [];
      const levelOf = new Map(levels.map((l) => [l.productId, Number(l.quantity)]));
      const units = await unitMap(tx);
      const target = asking && { id: asking.warehouse.id, branchId: asking.branch.id, businessId: asking.warehouse.businessId };
      const prices = target && seesOrderCost(access, { supplyBranchId: w.branchId, supplyBusinessId: w.businessId, branchId: target.branchId, businessId: target.businessId }) ? await requestPrices(tx, w, target, products.map((p) => p.id)) : null;
      return {
        /** Fiyatların para birimi; kişi fiyatı göremiyorsa ya da talep eden depo verilmediyse boş. */
        pricesCurrency: prices?.currency ?? null,
        items: products.map((p) => ({
          id: p.id,
          name: p.name,
          code: p.code,
          categoryName: p.category.name,
          barcodes: p.barcodes.map((b) => b.barcode),
          unitId: p.displayUnitId ?? p.unitId,
          stockUnitId: p.unitId,
          stockUnit: units.get(p.unitId)?.abbreviation ?? '',
          family: units.get(p.unitId)?.family ?? null,
          available: levelOf.get(p.id) ?? 0,
          /** Talep kolisi (stok birimiyle); boşsa serbest. */
          packQuantity: num(p.requestPackQuantity),
          /** Bugün sevk edilse uygulanacak fiyat, `unitId` birimiyle. */
          ...(prices?.of(p.id, p.displayUnitId ?? p.unitId) ?? NO_PRICE),
        })),
        /** Depo verildiyse geçerli sipariş kuralı ve yetişilecek teslim günleri; kural yoksa boş. */
        order,
        units: [...units.values()].filter((u) => !u.archivedAt).map((u) => ({ id: u.id, name: u.name, abbreviation: u.abbreviation, family: u.family })),
      };
    });
  }

  // -------------------------------------------------------------------------
  // Talep aç, düzelt, geri çek
  // -------------------------------------------------------------------------

  private async validLines(tx: Tx, supplyBusinessId: string, dto: RequestBodyDto) {
    const units = await unitMap(tx);
    const ids = [...new Set(dto.lines.map((l) => l.productId))];
    if (ids.length !== dto.lines.length) throw new BadRequestException('Aynı ürün talepte iki kez geçiyor; miktarı tek satırda toplayın.');
    const cards = await tx.stockProduct.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, businessId: true, unitId: true, requestable: true, archivedAt: true } });
    const cardOf = new Map(cards.map((c) => [c.id, c]));
    return dto.lines.map((l, i) => {
      const p = cardOf.get(l.productId);
      if (!p || p.businessId !== supplyBusinessId) throw new BadRequestException(tmsg('{sira}. satır: ürün tedarik deposunun kartlarında yok.', { sira: i + 1 }));
      if (p.archivedAt) throw new BadRequestException(tmsg('{ad} arşivde; talep edilemez.', { ad: p.name }));
      if (!p.requestable) throw new BadRequestException(tmsg('{ad} talep edilebilir olarak işaretli değil.', { ad: p.name }));
      unitsFor(units, l.unitId, p.unitId, p.name);
      return { productId: p.id, unitId: l.unitId, quantity: dec(l.quantity), note: l.note?.trim() || null, sortOrder: i };
    });
  }

  /** Yeni talebin iki tarafı ve satırları: yetki, arşiv ve ürün denetimleriyle. */
  private async draft(tx: Tx, access: Access, dto: CreateRequestDto) {
    const { warehouse, branch } = await coveredWarehouse(tx, access, dto.warehouseId, REQUESTERS, { active: true });
    if (dto.supplyWarehouseId === warehouse.id) throw new BadRequestException('Talep eden ve tedarik eden depo aynı olamaz.');
    const supply = await tx.stockWarehouse.findUnique({ where: { id: dto.supplyWarehouseId }, select: { id: true, name: true, branchId: true, businessId: true, archivedAt: true, branch: { select: { archivedAt: true } } } });
    if (!supply) throw new NotFoundException('Tedarik deposu bulunamadı.');
    if (supply.archivedAt || supply.branch.archivedAt) throw new BadRequestException('Arşivlenmiş depodan talep edilemez.');
    const lines = await this.validLines(tx, supply.businessId, dto);
    const sides: OrderSides = { supplyWarehouseId: supply.id, supplyBranchId: supply.branchId, supplyBusinessId: supply.businessId, branchId: branch.id, businessId: warehouse.businessId, tz: branch.tz };
    const order = await orderCheck(tx, sides, dto.neededDate ? neededDay(dto.neededDate, branch.tz) : null, lines);
    return { warehouse, branch, supply, lines, sides, order };
  }

  /** Talebi yazmadan kurala göre denetler: ekran tutarı, ilerlemeyi ve uyarıları bununla gösterir. */
  async check(access: Access, dto: CreateRequestDto) {
    requireAny(access, REQUESTERS);
    const lang = await requestLanguage();
    return this.db.run(access, async (tx) => {
      const { warehouse, supply, lines, sides, order } = await this.draft(tx, access, dto);
      const seesCost = seesOrderCost(access, sides);
      return {
        ok: order.violations.length === 0,
        mode: order.rule?.mode ?? null,
        neededDate: order.neededDate,
        amount: seesCost ? order.amount : null,
        /** Bugün sevk edilse uygulanacak fiyatlar; kişi fiyatı göremiyorsa boş. */
        pricing: seesCost ? (await requestPrices(tx, supply, { id: warehouse.id, branchId: sides.branchId, businessId: sides.businessId }, lines.map((l) => l.productId))).lines(lines) : null,
        unpricedCount: order.unpricedCount,
        minAmount: order.rule?.minAmount ?? null,
        /** Tutarların birimi: tedarik eden işletmenin para birimi. */
        currency: order.currency,
        violations: order.violations.map((v) => violationView(lang, v, seesCost)),
      };
    });
  }

  async create(access: Access, dto: CreateRequestDto) {
    requireAny(access, REQUESTERS);
    const lang = await requestLanguage();
    // Kural onayı isteğin içeriği değildir: onaydan sonra gelen tekrar da aynı istektir.
    const request = requestKey(access, ['stock-request'], { ...dto, confirmRules: undefined } as CreateRequestDto);
    return refuseReused(request, this.db.run(access, async (tx) => {
      if (request) {
        await coveredWarehouse(tx, access, dto.warehouseId, REQUESTERS, { active: true });
        if (await seenRequest(tx, access, request)) {
          const old = await tx.stockProductRequest.findUnique({ where: { id: request.id }, select: { status: true } });
          if (!old || old.status === 'CANCELLED') requestReused();
          return { ...(await this.detailIn(tx, access, request.id)), duplicate: true };
        }
      }
      const { warehouse, branch, supply, lines, sides, order } = await this.draft(tx, access, dto);
      refuseOrder(lang, order.violations, dto.confirmRules, seesOrderCost(access, sides));
      const name = await actorName(tx, access);
      const today = todayIn(branch.tz);
      await lockDocumentNumbers(tx, 'request', access.accountId);
      const documentNo = await nextRequestNo(tx, today);
      const r = await tx.stockProductRequest.create({
        data: {
          id: request?.id,
          accountId: access.accountId,
          documentNo,
          businessId: warehouse.businessId,
          branchId: branch.id,
          warehouseId: warehouse.id,
          supplyBusinessId: supply.businessId,
          supplyBranchId: supply.branchId,
          supplyWarehouseId: supply.id,
          neededDate: order.neededDate ? new Date(`${order.neededDate}T00:00:00.000Z`) : null,
          ruleWarnings: warningsJson(order.violations),
          note: dto.note?.trim() || null,
          requestedById: access.userId,
          requestedByName: name,
        },
      });
      await tx.stockProductRequestLine.createMany({ data: lines.map((l) => ({ ...l, accountId: access.accountId, requestId: r.id })) });
      await audit(tx, access, { action: 'stock.request_created', entityType: 'STOCK_PRODUCT_REQUEST', entityId: r.id, meta: { documentNo, from: `${branch.name} / ${warehouse.name}`, supply: supply.name, lineCount: lines.length, ...(order.violations.length ? { ruleWarnings: order.violations.map((v) => v.code) } : {}) }, request });
      return this.detailIn(tx, access, r.id);
    }));
  }

  private async load(tx: Tx, id: string, lock = false) {
    // Taslağı da değiştiren işlemler (geri alma, ret, geri çekme) ikisini birlikte kilitler.
    if (lock) await lockRows(tx, 'stock_product_requests', [id, ...(await nextShipmentIds(tx, { carriedFromRequestId: id }))]);
    const r = await tx.stockProductRequest.findUnique({ where: { id } });
    if (!r) throw new NotFoundException('Ürün talebi bulunamadı.');
    return r;
  }

  async update(access: Access, id: string, dto: RequestBodyDto) {
    requireAny(access, REQUESTERS);
    const lang = await requestLanguage();
    return this.db.run(access, async (tx) => {
      const r = await this.load(tx, id, true);
      const branch = await coveredBranch(tx, access, r.branchId, REQUESTERS, { active: true });
      if (r.status !== 'PENDING') throw new ConflictException('Yalnız onay bekleyen talep düzeltilir.');
      const lines = await this.validLines(tx, r.supplyBusinessId, dto);
      const order = await orderCheck(tx, { ...r, tz: branch.tz }, dto.neededDate !== undefined ? neededDay(dto.neededDate, branch.tz) : r.neededDate, lines);
      refuseOrder(lang, order.violations, dto.confirmRules, seesOrderCost(access, r));
      await tx.stockProductRequestLine.deleteMany({ where: { requestId: id } });
      await tx.stockProductRequestLine.createMany({ data: lines.map((l) => ({ ...l, accountId: access.accountId, requestId: id })) });
      await tx.stockProductRequest.update({
        where: { id },
        data: { note: dto.note !== undefined ? dto.note.trim() || null : r.note, neededDate: order.neededDate ? new Date(`${order.neededDate}T00:00:00.000Z`) : null, ruleWarnings: warningsJson(order.violations) },
      });
      await audit(tx, access, { action: 'stock.request_updated', entityType: 'STOCK_PRODUCT_REQUEST', entityId: id, meta: { documentNo: r.documentNo, lineCount: lines.length } });
      return this.detailIn(tx, access, id);
    });
  }

  /** Talep eden taraf talebini geri çeker (sevk edilmemişse). */
  cancel(access: Access, id: string, dto: RequestNoteDto) {
    requireAny(access, REQUESTERS);
    return this.db.run(access, async (tx) => {
      const r = await this.load(tx, id, true);
      await coveredBranch(tx, access, r.branchId, REQUESTERS);
      if (r.status !== 'PENDING' && r.status !== 'APPROVED') throw new ConflictException(r.status === 'SHIPPED' ? 'Sevk edilmiş talep geri çekilemez; önce transferi iptal edin.' : 'Bu talep zaten kapanmış.');
      const name = await actorName(tx, access);
      await tx.stockProductRequest.update({ where: { id }, data: { status: 'CANCELLED', decidedAt: new Date(), decidedByName: name, decisionNote: dto.note?.trim() || null } });
      await closeNextShipment(tx, access, { carriedFromRequestId: id }, { strict: false, actor: name, documentNo: r.documentNo });
      await audit(tx, access, { action: 'stock.request_cancelled', entityType: 'STOCK_PRODUCT_REQUEST', entityId: id, meta: { documentNo: r.documentNo, from: r.status } });
      return this.detailIn(tx, access, id);
    });
  }

  // -------------------------------------------------------------------------
  // Tedarik eden taraf: onay, ret, geri alma
  // -------------------------------------------------------------------------

  approve(access: Access, id: string, dto: ApproveRequestDto) {
    requireAny(access, SUPPLIERS);
    return this.db.run(access, async (tx) => {
      const r = await this.load(tx, id, true);
      await coveredBranch(tx, access, r.supplyBranchId, SUPPLIERS);
      if (r.status !== 'PENDING') throw new ConflictException('Yalnız onay bekleyen talep onaylanır.');
      const lines = await tx.stockProductRequestLine.findMany({ where: { requestId: id }, orderBy: { sortOrder: 'asc' } });
      const given = new Map((dto.lines ?? []).map((l) => [l.lineId, l.approvedQuantity]));
      for (const lineId of given.keys()) if (!lines.some((l) => l.id === lineId)) throw new BadRequestException('Onay satırı bu talebe ait değil.');
      const approved = lines.map((l) => ({ id: l.id, qty: given.has(l.id) ? dec(given.get(l.id)!) : l.quantity }));
      if (approved.every((a) => a.qty.isZero())) throw new BadRequestException('En az bir satırda onaylanan miktar sıfırdan büyük olmalı; hiçbiri verilmeyecekse talebi reddedin.');
      for (const a of approved) await tx.stockProductRequestLine.update({ where: { id: a.id }, data: { approvedQuantity: a.qty } });
      const name = await actorName(tx, access);
      await tx.stockProductRequest.update({ where: { id }, data: { status: 'APPROVED', decidedAt: new Date(), decidedByName: name, decisionNote: dto.note?.trim() || null } });
      const rest = approved.map((a, i) => ({ productId: lines[i].productId, unitId: lines[i].unitId, quantity: lines[i].quantity.sub(a.qty), note: lines[i].note })).filter((l) => l.quantity.gt(0));
      if (dto.deferShortage && rest.length) {
        const branch = await tx.branch.findUniqueOrThrow({ where: { id: r.branchId }, select: { timezone: true, business: { select: { timezone: true } } } });
        await openNextShipment(tx, access, { carriedFromRequestId: id }, { route: r, documentNo: r.documentNo, tz: branch.timezone ?? branch.business.timezone, actor: name, requestedById: r.requestedById, requestedByName: r.requestedByName, lines: rest });
      }
      const reduced = approved.filter((a, i) => !a.qty.eq(lines[i].quantity)).length;
      await audit(tx, access, { action: 'stock.request_approved', entityType: 'STOCK_PRODUCT_REQUEST', entityId: id, meta: { documentNo: r.documentNo, lineCount: lines.length, changedLines: reduced } });
      await this.notifyRequester(tx, access, r, 'STOCK_REQUEST_APPROVED', (lang) => requestApprovedNotice(lang, { documentNo: r.documentNo, actor: name, reduced }));
      return this.detailIn(tx, access, id);
    });
  }

  reject(access: Access, id: string, dto: ReasonDto) {
    requireAny(access, SUPPLIERS);
    return this.db.run(access, async (tx) => {
      const r = await this.load(tx, id, true);
      await coveredBranch(tx, access, r.supplyBranchId, SUPPLIERS);
      if (r.status !== 'PENDING' && r.status !== 'APPROVED') throw new ConflictException('Yalnız onay bekleyen ya da onaylı (sevk edilmemiş) talep reddedilir.');
      const name = await actorName(tx, access);
      const reason = dto.reason.trim();
      await tx.stockProductRequest.update({ where: { id }, data: { status: 'REJECTED', decidedAt: new Date(), decidedByName: name, decisionNote: reason } });
      await closeNextShipment(tx, access, { carriedFromRequestId: id }, { strict: false, actor: name, documentNo: r.documentNo });
      await audit(tx, access, { action: 'stock.request_rejected', entityType: 'STOCK_PRODUCT_REQUEST', entityId: id, meta: { documentNo: r.documentNo, from: r.status, reason } });
      await this.notifyRequester(tx, access, r, 'STOCK_REQUEST_REJECTED', (lang) => requestRejectedNotice(lang, { documentNo: r.documentNo, actor: name, reason }));
      return this.detailIn(tx, access, id);
    });
  }

  /** Onay ya da ret kararını geri alır; talep yeniden onay bekler. */
  revert(access: Access, id: string) {
    requireAny(access, SUPPLIERS);
    return this.db.run(access, async (tx) => {
      const r = await this.load(tx, id, true);
      await coveredBranch(tx, access, r.supplyBranchId, SUPPLIERS);
      if (r.status !== 'APPROVED' && r.status !== 'REJECTED') throw new ConflictException(r.status === 'SHIPPED' ? 'Sevk edilmiş talebin kararı geri alınamaz; önce transferi iptal edin.' : 'Yalnız onaylanmış ya da reddedilmiş talebin kararı geri alınır.');
      // Bırakılan miktar yola çıktıysa karar geri alınamaz: yeniden onayda aynı mal ikinci kez onaylanırdı.
      await closeNextShipment(tx, access, { carriedFromRequestId: id }, { strict: true, actor: await actorName(tx, access), documentNo: r.documentNo });
      await tx.stockProductRequestLine.updateMany({ where: { requestId: id }, data: { approvedQuantity: null } });
      await tx.stockProductRequest.update({ where: { id }, data: { status: 'PENDING', decidedAt: null, decidedByName: null, decisionNote: null, archivedAt: null, archivedByName: null } });
      await audit(tx, access, { action: 'stock.request_reverted', entityType: 'STOCK_PRODUCT_REQUEST', entityId: id, meta: { documentNo: r.documentNo, from: r.status, decidedBy: r.decidedByName } });
      return this.detailIn(tx, access, id);
    });
  }

  /**
   * Kapanmış talepleri arşivler ya da arşivden çıkarır: kayıt silinmez, listede
   * ve dosyada görünmez. İki taraf da yapabilir; biri uygun değilse hiçbiri değişmez.
   */
  archive(access: Access, dto: RequestIdsDto, archived: boolean) {
    requireAny(access, READERS);
    return this.db.run(access, async (tx) => {
      const ids = [...new Set(dto.ids)];
      await lockRows(tx, 'stock_product_requests', ids);
      const rows = await tx.stockProductRequest.findMany({ where: { id: { in: ids } }, orderBy: { documentNo: 'asc' } });
      if (rows.length !== ids.length) throw new NotFoundException('Taleplerden biri bulunamadı.');
      const ctx = await this.context(tx, rows);
      const seen = rows.map((r) => ({ r, view: this.view(access, r, ctx) }));
      for (const { r, view } of seen) {
        const mine = REQUESTERS.some((p) => access.coversBranch(p, { id: r.branchId, businessId: r.businessId })) || SUPPLIERS.some((p) => access.coversBranch(p, { id: r.supplyBranchId, businessId: r.supplyBusinessId }));
        if (!mine) throw new ForbiddenException('Bu talep yetki alanınızda değil.');
        if (archived && !ARCHIVABLE.includes(view.status)) throw new ConflictException(tmsg('{documentNo} kapanmamış; yalnız teslim alınmış, reddedilmiş ya da geri çekilmiş talep arşivlenir.', { documentNo: r.documentNo }));
      }
      const name = await actorName(tx, access);
      const change = rows.filter((r) => !!r.archivedAt !== archived);
      await tx.stockProductRequest.updateMany({ where: { id: { in: change.map((r) => r.id) } }, data: archived ? { archivedAt: new Date(), archivedByName: name } : { archivedAt: null, archivedByName: null } });
      for (const r of change) await audit(tx, access, { action: archived ? 'stock.request_archived' : 'stock.request_unarchived', entityType: 'STOCK_PRODUCT_REQUEST', entityId: r.id, meta: { documentNo: r.documentNo } });
      return { ids, archived };
    });
  }

  // -------------------------------------------------------------------------
  // Birleştirme ve sevk
  // -------------------------------------------------------------------------

  /** Aynı depodan aynı tedarik deposuna açılmış onay bekleyen talepleri en eskisinde birleştirir. */
  merge(access: Access, dto: RequestIdsDto) {
    requireAny(access, READERS);
    return this.db.run(access, async (tx) => {
      const ids = [...new Set(dto.ids)];
      if (ids.length < 2) throw new BadRequestException('Birleştirmek için en az iki talep seçin.');
      await lockRows(tx, 'stock_product_requests', ids);
      const rows = await tx.stockProductRequest.findMany({ where: { id: { in: ids } }, orderBy: [{ createdAt: 'asc' }, { documentNo: 'asc' }] });
      if (rows.length !== ids.length) throw new NotFoundException('Taleplerden biri bulunamadı.');
      const [into, ...rest] = rows;
      if (rows.some((r) => r.status !== 'PENDING')) throw new ConflictException('Yalnız onay bekleyen talepler birleştirilir.');
      if (rows.some((r) => r.warehouseId !== into.warehouseId || r.supplyWarehouseId !== into.supplyWarehouseId)) throw new BadRequestException('Birleştirilecek talepler aynı depodan aynı tedarik deposuna açılmış olmalı.');
      const b = await tx.branch.findUniqueOrThrow({ where: { id: into.branchId }, select: { id: true, businessId: true, timezone: true, business: { select: { timezone: true } } } });
      const sb = await tx.branch.findUniqueOrThrow({ where: { id: into.supplyBranchId }, select: { id: true, businessId: true } });
      if (!REQUESTERS.some((p) => access.coversBranch(p, b)) && !SUPPLIERS.some((p) => access.coversBranch(p, sb))) throw new ForbiddenException('Bu talepler yetki alanınızda değil.');
      const lines = await tx.stockProductRequestLine.findMany({ where: { requestId: { in: ids } }, orderBy: { sortOrder: 'asc' } });
      const merged = combineLines(rows.flatMap((r) => lines.filter((x) => x.requestId === r.id)), await unitMap(tx));
      await tx.stockProductRequestLine.deleteMany({ where: { requestId: into.id } });
      await tx.stockProductRequestLine.createMany({
        data: merged.map((m, i) => ({ accountId: access.accountId, requestId: into.id, productId: m.productId, unitId: m.unitId, quantity: m.quantity, note: m.notes.join(' · ').slice(0, 200) || null, sortOrder: i })),
      });
      const name = await actorName(tx, access);
      // En erken istenen gün kalır: öteki talebin acelesi kaybolmasın.
      const neededDate = rows.map((r) => r.neededDate).filter((d): d is Date => !!d).sort((a, b) => a.getTime() - b.getTime())[0] ?? null;
      // Uyarılar yeni toplamla, son açılan talebin anına göre: birleştirme günü geç sayılmaz.
      const order = await orderCheck(tx, { ...into, tz: b.timezone ?? b.business.timezone }, neededDate, merged, new Date(Math.max(...rows.map((r) => r.createdAt.getTime()))));
      const notes = rows.map((r) => r.note).filter(Boolean).join(' · ');
      await tx.stockProductRequest.update({ where: { id: into.id }, data: { note: notes.slice(0, 500) || null, neededDate, ruleWarnings: warningsJson(order.violations) } });
      await tx.stockProductRequest.updateMany({
        where: { id: { in: rest.map((r) => r.id) } },
        data: { status: 'CANCELLED', mergedIntoId: into.id, decidedAt: new Date(), decidedByName: name, decisionNote: `${into.documentNo} numaralı talepte birleştirildi.` },
      });
      await audit(tx, access, { action: 'stock.request_merged', entityType: 'STOCK_PRODUCT_REQUEST', entityId: into.id, meta: { documentNo: into.documentNo, merged: rest.map((r) => r.documentNo), lineCount: merged.length } });
      return this.detailIn(tx, access, into.id);
    });
  }

  /**
   * Onaylı (ya da kısmen sevk edilmiş) talepleri sevk eder: aynı tedarik
   * deposundan aynı depoya giden talepler tek transferde birleşir (aynı ürünün
   * miktarları tek birimde toplanır). Transfer yolda olarak gönderilir.
   * Kısmi sevk: `lines` ile satır başına şimdi gönderilecek miktar verilir
   * (kalandan çok olamaz); verilmeyen satırın kalanının tamamı gider. Kalanı
   * olan talep "kısmen sevk edildi" olur ve yeniden sevk edilebilir.
   */
  ship(access: Access, dto: ShipRequestsDto) {
    requireAny(access, SUPPLIERS);
    return this.db.run(access, async (tx) => {
      const ids = [...new Set(dto.ids)];
      // Beklerken başka bir sevk işlendiyse kalan miktar değişmiştir: ekrandaki istek yeniden sevk edilmez.
      const shippedOf = async () => new Map((await tx.stockProductRequestLine.findMany({ where: { requestId: { in: ids } }, select: { id: true, shippedQuantity: true } })).map((l) => [l.id, Number(l.shippedQuantity)]));
      const before = await shippedOf();
      await lockRows(tx, 'stock_product_requests', ids);
      const rows = await tx.stockProductRequest.findMany({ where: { id: { in: ids } }, orderBy: [{ createdAt: 'asc' }, { documentNo: 'asc' }] });
      if (rows.length !== ids.length) throw new NotFoundException('Taleplerden biri bulunamadı.');
      const bad = rows.find((r) => r.status !== 'APPROVED' && r.status !== 'PARTIAL');
      if (bad) throw new ConflictException(tmsg('{documentNo} onaylı değil; yalnız onaylı talepler sevk edilir.', { documentNo: bad.documentNo }));
      for (const sb of new Set(rows.map((r) => r.supplyBranchId))) await coveredBranch(tx, access, sb, SUPPLIERS, { active: true });
      const lines = await tx.stockProductRequestLine.findMany({ where: { requestId: { in: ids } }, orderBy: { sortOrder: 'asc' } });
      const override = new Map((dto.lines ?? []).map((l) => [l.lineId, dec(l.quantity)]));
      for (const lineId of override.keys()) if (!lines.some((l) => l.id === lineId)) throw new BadRequestException('Sevk satırı seçilen taleplere ait değil.');
      const seenOf = new Map((dto.lines ?? []).map((l) => [l.lineId, l.shippedBefore]));
      if (lines.some((l) => Number(l.shippedQuantity) !== (before.get(l.id) ?? 0) || Number(l.shippedQuantity) !== (seenOf.get(l.id) ?? Number(l.shippedQuantity))))
        throw new ConflictException('Belge bu arada değişti; sayfayı yenileyip yeniden deneyin.');
      const sendOf = new Map<string, Dec>();
      for (const l of lines) {
        const remaining = lineRemaining(l);
        const qty = override.get(l.id) ?? remaining;
        if (qty.gt(remaining)) throw new BadRequestException(tmsg('Sevk miktarı kalandan ({miktar}) çok olamaz.', { miktar: Number(remaining) }));
        sendOf.set(l.id, qty);
      }
      // Satırın gidecek miktarı: elle seçilen partiler ve kalanı (parti seçilmedi).
      const picksOf = new Map((dto.lines ?? []).map((l) => [l.lineId, l.lots ?? []]));
      const partsOf = (l: { id: string }): { lotId: string | null; quantity: Dec }[] => {
        const picks = (picksOf.get(l.id) ?? []).map((p) => ({ lotId: p.lotId as string | null, quantity: dec(p.quantity) }));
        const rest = sendOf.get(l.id)!.sub(picks.reduce((s, p) => s.add(p.quantity), ZERO));
        if (rest.isNegative()) throw new BadRequestException({ statusCode: 400, code: 'LOT_PICK_TOO_MUCH', message: 'Seçilen partilerin toplamı sevk miktarından çok olamaz.', lineId: l.id });
        return [...picks, { lotId: null, quantity: rest }].filter((p) => p.quantity.gt(0));
      };
      const active = rows.filter((r) => lines.some((l) => l.requestId === r.id && sendOf.get(l.id)!.gt(0)));
      if (!active.length) throw new BadRequestException(tmsg('{liste}: sevk edilecek miktar yok.', { liste: rows.map((r) => r.documentNo).join(', ') }));
      const groups = new Map<string, RequestRow[]>();
      for (const r of active) groups.set(`${r.supplyWarehouseId}:${r.warehouseId}`, [...(groups.get(`${r.supplyWarehouseId}:${r.warehouseId}`) ?? []), r]);
      const name = await actorName(tx, access);
      // Birden çok transfer aynı işlemde yazılır: numara ve bütün ürünler baştan kilitlenir.
      await lockDocumentNumbers(tx, 'transfer', access.accountId);
      await lockProducts(tx, lines.filter((l) => sendOf.get(l.id)!.gt(0)).map((l) => l.productId));
      const units = await unitMap(tx);
      const out = [];
      for (const group of groups.values()) {
        const sum = combineLines(group.flatMap((r) => lines.filter((x) => x.requestId === r.id).flatMap((l) => partsOf(l).map((part) => ({ productId: l.productId, unitId: l.unitId, ...part })))), units);
        const docs = group.map((r) => r.documentNo).join(', ');
        const note = [dto.note?.trim(), `Ürün talebi: ${docs}`].filter(Boolean).join(' · ').slice(0, 500);
        const t = await this.transfers.createIn(tx, access, {
          sourceWarehouseId: group[0].supplyWarehouseId,
          targetWarehouseId: group[0].warehouseId,
          transferDate: dto.transferDate,
          note,
          receiveNow: false,
          force: dto.force,
          confirmShortLife: dto.confirmShortLife,
          prepare: dto.prepare,
          plannedAt: dto.plannedAt,
          vehicle: dto.vehicle,
          route: dto.route,
          sourceDecides: dto.sourceDecides,
          lines: sum.map((s) => ({ productId: s.productId, unitId: s.unitId, quantity: Number(s.quantity), lotId: s.lotId })),
        });
        const shipped: { id: string; documentNo: string; partial: boolean }[] = [];
        for (const r of group) {
          const mine = lines.filter((x) => x.requestId === r.id);
          const sent = mine.filter((l) => sendOf.get(l.id)!.gt(0));
          for (const l of sent) await tx.stockProductRequestLine.update({ where: { id: l.id }, data: { shippedQuantity: l.shippedQuantity.plus(sendOf.get(l.id)!) } });
          const partial = mine.some((l) => lineRemaining(l).sub(sendOf.get(l.id)!).gt(0));
          await tx.stockProductRequestShipment.create({
            data: { accountId: access.accountId, requestId: r.id, transferId: t.id, lines: sent.map((l) => ({ lineId: l.id, quantity: sendOf.get(l.id)!.toString() })), createdByName: name },
          });
          await tx.stockProductRequest.update({ where: { id: r.id }, data: { status: partial ? 'PARTIAL' : 'SHIPPED', transferId: t.id } });
          await audit(tx, access, { action: 'stock.request_shipped', entityType: 'STOCK_PRODUCT_REQUEST', entityId: r.id, meta: { documentNo: r.documentNo, transfer: t.documentNo, shippedBy: name, mergedWith: group.length - 1, partial, ...(dto.prepare ? { preparing: true } : {}) } });
          // Hazırlanan mal yola çıkmadı: bildirim gönderilince gider.
          if (!dto.prepare) await this.notifyShipped(tx, access, r, t.documentNo, partial);
          shipped.push({ id: r.id, documentNo: r.documentNo, partial });
        }
        out.push({ transferId: t.id, transferNo: t.documentNo, requests: shipped });
      }
      return { transfers: out };
    });
  }

  private notifyShipped(tx: Tx, access: Access, r: RequestRow, transferNo: string, partial: boolean) {
    return this.notifyRequester(tx, access, r, 'STOCK_REQUEST_SHIPPED', (lang) => requestShippedNotice(lang, { documentNo: r.documentNo, transferNo, partial }));
  }

  /** Hazırlanan sevkiyatı gönderir; talepten hazırlandıysa talep edene bildirir. */
  dispatch(access: Access, transferId: string, dto: DispatchTransferDto) {
    return this.db.run(access, async (tx) => {
      const sent = await this.transfers.dispatchIn(tx, access, transferId, dto);
      const rows = await tx.stockProductRequest.findMany({ where: { id: { in: sent.requests.map((r) => r.id) } }, orderBy: { documentNo: 'asc' } });
      for (const r of rows) await this.notifyShipped(tx, access, r, sent.documentNo, r.status === 'PARTIAL');
      return sent;
    });
  }

  // -------------------------------------------------------------------------
  // Liste, ayrıntı, bekleyen talepler, dışa aktarma
  // -------------------------------------------------------------------------

  private async scope(tx: Tx, access: Access, q: RequestQueryDto) {
    const branches = await visibleBranches(tx, access, READERS, { businessId: q.businessId, branchId: q.branchId, includeArchived: true });
    const ids = branches.map((b) => b.id);
    const range = resolveRange(q.from, q.to, stockReportDay(branches), 30);
    // Gün sınırı şubenin gece yarısıdır: 00.30'da açılan talep yeni güne aittir.
    const tz = branches[0]?.tz ?? 'Europe/Istanbul';
    const side = (dir: 'IN' | 'OUT'): Prisma.StockProductRequestWhereInput =>
      dir === 'IN' ? { branchId: { in: ids }, ...(q.warehouseId ? { warehouseId: q.warehouseId } : {}) } : { supplyBranchId: { in: ids }, ...(q.warehouseId ? { supplyWarehouseId: q.warehouseId } : {}) };
    const text = q.q?.trim();
    const status = q.status === 'RECEIVED' ? 'SHIPPED' : q.status === 'WAITING' ? { in: [...WAITING_REQUESTS] } : q.status;
    const where: Prisma.StockProductRequestWhereInput = {
      createdAt: { gte: zonedInstant(range.fromDay, 0, tz), lt: zonedInstant(range.toDay, 24 * 60, tz) },
      archivedAt: q.archived ? { not: null } : null,
      ...(status ? { status } : {}),
      ...(q.direction ? side(q.direction) : { OR: [side('IN'), side('OUT')] }),
      ...(text ? { AND: [{ OR: [trContains('documentNo', text), trContains('note', text), trContains('requestedByName', text)] }] } : {}),
    };
    return { where, branches, range, tz };
  }

  private async context(tx: Tx, rows: RequestRow[]) {
    const branchIds = [...new Set(rows.flatMap((r) => [r.branchId, r.supplyBranchId]))];
    const whIds = [...new Set(rows.flatMap((r) => [r.warehouseId, r.supplyWarehouseId]))];
    const shipments = rows.length ? await tx.stockProductRequestShipment.findMany({ where: { requestId: { in: rows.map((r) => r.id) } }, orderBy: { createdAt: 'asc' } }) : [];
    const trIds = [...new Set([...rows.map((r) => r.transferId), ...shipments.map((x) => x.transferId)].filter((x): x is string => !!x))];
    const [branches, whs, trs, lines] = await Promise.all([
      branchIds.length ? tx.branch.findMany({ where: { id: { in: branchIds } }, select: { id: true, name: true, businessId: true, business: { select: { name: true } } } }) : [],
      whIds.length ? tx.stockWarehouse.findMany({ where: { id: { in: whIds } }, select: { id: true, name: true } }) : [],
      trIds.length ? tx.stockTransfer.findMany({ where: { id: { in: trIds } }, select: { id: true, documentNo: true, status: true, hasDifference: true } }) : [],
      rows.length ? tx.stockProductRequestLine.findMany({ where: { requestId: { in: rows.map((r) => r.id) } }, orderBy: { sortOrder: 'asc' } }) : [],
    ]);
    return {
      branch: new Map(branches.map((b) => [b.id, b])),
      wh: new Map(whs.map((w) => [w.id, w.name])),
      tr: new Map(trs.map((t) => [t.id, t])),
      lines: lines as LineRow[],
      shipments,
    };
  }

  private view(access: Access, r: RequestRow, ctx: Awaited<ReturnType<StockRequestsService['context']>>) {
    const tr = r.transferId ? ctx.tr.get(r.transferId) : undefined;
    const ships = ctx.shipments.filter((x) => x.requestId === r.id);
    const shipTransfers = (ships.length ? ships.map((x) => ctx.tr.get(x.transferId)) : [tr]).filter((t): t is NonNullable<typeof t> => !!t);
    // Teslim alındı: bütün sevklerin transferleri teslim alınmış.
    const status: ViewStatus = r.status === 'SHIPPED' && shipTransfers.length > 0 && shipTransfers.every((t) => t.status === 'RECEIVED') ? 'RECEIVED' : (r.status as ViewStatus);
    const preparing = shipTransfers.some((t) => t.status === 'PREPARING');
    const b = ctx.branch.get(r.branchId);
    const sb = ctx.branch.get(r.supplyBranchId);
    const lines = ctx.lines.filter((l) => l.requestId === r.id);
    const isRequester = !!b && REQUESTERS.some((p) => access.coversBranch(p, { id: b.id, businessId: b.businessId }));
    const isSupplier = !!sb && SUPPLIERS.some((p) => access.coversBranch(p, { id: sb.id, businessId: sb.businessId }));
    return {
      id: r.id,
      documentNo: r.documentNo,
      status,
      // Mal hâlâ hazırlanıyorsa "Sevk edildi" yazılmaz.
      statusLabel: labelText(preparing && r.status === 'SHIPPED' ? 'Sevkiyat hazırlanıyor' : REQUEST_STATUS_LABEL[status]),
      /** Sevklerinden en az biri hazırlanıyor, henüz gönderilmedi. */
      preparing,
      createdAt: r.createdAt,
      neededDate: r.neededDate ? iso(r.neededDate) : null,
      branchId: r.branchId,
      branchName: b?.name ?? '',
      businessName: b?.business.name ?? '',
      warehouseId: r.warehouseId,
      warehouseName: ctx.wh.get(r.warehouseId) ?? '',
      supplyBranchId: r.supplyBranchId,
      supplyBranchName: sb?.name ?? '',
      supplyBusinessName: sb?.business.name ?? '',
      supplyWarehouseId: r.supplyWarehouseId,
      supplyWarehouseName: ctx.wh.get(r.supplyWarehouseId) ?? '',
      crossBusiness: r.businessId !== r.supplyBusinessId,
      note: r.note,
      requestedByName: r.requestedByName,
      decidedAt: r.decidedAt,
      decidedByName: r.decidedByName,
      decisionNote: r.decisionNote,
      mergedIntoId: r.mergedIntoId,
      archivedAt: r.archivedAt,
      archivedByName: r.archivedByName,
      transfer: tr ? { id: tr.id, documentNo: tr.documentNo, status: tr.status, hasDifference: tr.hasDifference } : null,
      /** Bütün sevkler (kısmi sevkte birden çok transfer). */
      shipments: ships.map((x) => {
        const t = ctx.tr.get(x.transferId);
        return { id: x.id, transferId: x.transferId, documentNo: t?.documentNo ?? '', status: t?.status ?? null, createdAt: x.createdAt, createdByName: x.createdByName, lineCount: shipmentLines(x.lines).length };
      }),
      lineCount: lines.length,
      /** Kaydedilirken uyarılan kural sayısı; cümleleri ayrıntıdadır. */
      ruleWarningCount: warningsOf(r).length,
      role: isSupplier ? (isRequester ? 'BOTH' : 'SUPPLIER') : 'REQUESTER',
      can: {
        edit: r.status === 'PENDING' && isRequester,
        cancel: (r.status === 'PENDING' || r.status === 'APPROVED') && isRequester,
        approve: r.status === 'PENDING' && isSupplier,
        reject: (r.status === 'PENDING' || r.status === 'APPROVED') && isSupplier,
        revert: (r.status === 'APPROVED' || r.status === 'REJECTED') && isSupplier,
        ship: (r.status === 'APPROVED' || r.status === 'PARTIAL') && isSupplier,
        merge: r.status === 'PENDING' && (isRequester || isSupplier),
        archive: !r.archivedAt && ARCHIVABLE.includes(status) && (isRequester || isSupplier),
        unarchive: !!r.archivedAt && (isRequester || isSupplier),
      },
    };
  }

  list(access: Access, q: RequestQueryDto) {
    requireAny(access, READERS);
    return this.db.run(access, async (tx) => {
      const { where, range } = await this.scope(tx, access, q);
      const rows = await tx.stockProductRequest.findMany({ where, orderBy: [{ createdAt: 'desc' }, { documentNo: 'desc' }], take: 1000 });
      const ctx = await this.context(tx, rows);
      let items = rows.map((r) => this.view(access, r, ctx));
      if (q.status === 'SHIPPED') items = items.filter((i) => i.status === 'SHIPPED');
      if (q.status === 'PARTIAL') items = items.filter((i) => i.status === 'PARTIAL');
      if (q.status === 'RECEIVED') items = items.filter((i) => i.status === 'RECEIVED');
      const count = (s: ViewStatus) => items.filter((i) => i.status === s).length;
      return {
        from: range.fromDay,
        to: range.toDay,
        items,
        total: { count: items.length, pending: count('PENDING'), approved: count('APPROVED'), partial: count('PARTIAL'), shipped: count('SHIPPED') },
        canCreate: REQUESTERS.some((p) => access.has(p)),
        canSupply: SUPPLIERS.some((p) => access.has(p)),
        /** Sipariş kuralı yazabilir; anahtarın varlığı sunucunun kuralları bildiğini gösterir. */
        canManageRules: access.has('STOCK_MANAGE'),
      };
    });
  }

  /** Onayda, sonraki sevkiyata bırakılmış miktar ayrılmış sayılmaz: o da mal için bekler (talep paylaşımıyla aynı kural).
   * Aynı tedarik deposundan onaylanıp sevk bekleyen öteki taleplerin kalanı ve hazırlanan sevkiyatlar (ürün başına, stok birimiyle). */
  private async reserved(tx: Tx, r: RequestRow, productIds: string[], unitOf: Map<string, string>, units: Awaited<ReturnType<typeof unitMap>>) {
    const others = await tx.stockProductRequest.findMany({ where: { supplyBranchId: r.supplyBranchId, supplyWarehouseId: r.supplyWarehouseId, status: { in: ['APPROVED', 'PARTIAL'] }, id: { not: r.id }, ...(r.status === 'PENDING' ? { carriedFromRequestId: null, carriedFromTransferId: null } : {}) }, select: { id: true } });
    const lines = others.length ? await tx.stockProductRequestLine.findMany({ where: { requestId: { in: others.map((o) => o.id) }, productId: { in: productIds } } }) : [];
    const prepared = await tx.stockTransferLine.findMany({ where: { productId: { in: productIds }, transfer: { status: 'PREPARING', sourceBranchId: r.supplyBranchId, sourceWarehouseId: r.supplyWarehouseId } }, select: { productId: true, baseQuantity: true } });
    const out = new Map<string, Dec>();
    for (const l of prepared) out.set(l.productId, (out.get(l.productId) ?? ZERO).plus(l.baseQuantity));
    for (const l of lines) out.set(l.productId, (out.get(l.productId) ?? ZERO).plus(convertQuantity(lineRemaining(l), units.get(l.unitId)!, units.get(unitOf.get(l.productId)!)!)));
    return out;
  }

  private async detailIn(tx: Tx, access: Access, id: string) {
    const r = await this.load(tx, id);
    const seen = new Set((await visibleBranches(tx, access, READERS, { includeArchived: true })).map((b) => b.id));
    if (!seen.has(r.branchId) && !seen.has(r.supplyBranchId)) throw new ForbiddenException('Bu talep yetki alanınızda değil.');
    const lang = currentLanguage();
    const ctx = await this.context(tx, [r]);
    const lines = ctx.lines;
    const products = lines.length ? await tx.stockProduct.findMany({ where: { id: { in: lines.map((l) => l.productId) } }, select: { id: true, name: true, code: true, unitId: true } }) : [];
    const productOf = new Map(products.map((p) => [p.id, p]));
    const levels = lines.length ? await tx.stockLevel.findMany({ where: { warehouseId: r.supplyWarehouseId, productId: { in: lines.map((l) => l.productId) } }, select: { productId: true, quantity: true } }) : [];
    const levelOf = new Map(levels.map((l) => [l.productId, Number(l.quantity)]));
    const units = await unitMap(tx);
    const view = this.view(access, r, ctx);
    const ready = r.status === 'APPROVED' || r.status === 'PARTIAL';
    // Onay bekleyende istenen, onaylıda sevk bekleyen miktar (stok birimiyle, ürün başına).
    const needOf = new Map<string, Dec>();
    if (ready || r.status === 'PENDING')
      for (const l of lines) {
        const to = units.get(productOf.get(l.productId)?.unitId ?? '');
        if (to) needOf.set(l.productId, (needOf.get(l.productId) ?? ZERO).plus(convertQuantity(ready ? lineRemaining(l) : l.quantity, units.get(l.unitId)!, to)));
      }
    // Sevk edilen talebin tutarı transferindedir; burada yalnız bekleyen miktar fiyatlanır.
    const priced = (ready || r.status === 'PENDING') && seesOrderCost(access, r)
      ? (await requestPrices(tx, { id: r.supplyWarehouseId, branchId: r.supplyBranchId, businessId: r.supplyBusinessId }, { id: r.warehouseId, branchId: r.branchId, businessId: r.businessId }, lines.map((l) => l.productId)))
          .lines(lines.map((l) => ({ ...l, quantity: ready ? lineRemaining(l) : l.quantity })))
      : null;
    const isSupplier = view.role !== 'REQUESTER';
    const reservedOf = isSupplier && needOf.size ? await this.reserved(tx, r, [...needOf.keys()], new Map(products.map((p) => [p.id, p.unitId])), units) : new Map<string, Dec>();
    const carriedRequest = r.carriedFromRequestId ? await tx.stockProductRequest.findUnique({ where: { id: r.carriedFromRequestId }, select: { id: true, documentNo: true } }) : null;
    const carriedTransfer = r.carriedFromTransferId ? await tx.stockTransfer.findUnique({ where: { id: r.carriedFromTransferId }, select: { id: true, documentNo: true } }) : null;
    const merged = await tx.stockProductRequest.findMany({ where: { mergedIntoId: id }, select: { id: true, documentNo: true }, orderBy: { documentNo: 'asc' } });
    const stockLeft = (l: LineRow) => {
      const p = productOf.get(l.productId);
      const from = units.get(l.unitId);
      const to = p ? units.get(p.unitId) : undefined;
      const need = needOf.get(l.productId);
      const left = need ? dec(levelOf.get(l.productId) ?? 0).sub(need) : null;
      const reserved = need && isSupplier ? (reservedOf.get(l.productId) ?? ZERO) : null;
      return {
        /** Satır biriminin stok birimi karşılığı: onaylanan miktar değişirken ekran kalanı bununla hesaplar. */
        stockRatio: from && to ? Number(dec(from.ratio).div(dec(to.ratio))) : 1,
        /** Aynı depodan onaylanmış, sevk edilmemiş öteki talepler (stok birimi). Yalnız tedarik eden görür. */
        reserved: num(reserved),
        /** Bu talep gidince depoda kalacak miktar (stok birimi, ürünün bütün satırlarıyla); talep kapandıysa boş. */
        stockAfter: num(left),
        stockAfterReserved: num(left && reserved ? left.sub(reserved) : null),
      };
    };
    return {
      ...view,
      /** Sunucu paylaşım önerisi verebilir (yalnız onaylayacak kişiye). */
      canShare: view.can.approve,
      ruleWarnings: warningsOf(r).map((v) => violationView(lang, v, seesOrderCost(access, r))),
      merged,
      /** Onayda düşürülüp sonraki sevkiyata bırakılan miktarın taslağı. */
      nextShipment: await nextShipmentOf(tx, { carriedFromRequestId: id }),
      /** Bu taslak hangi belgeden kaldı. */
      carriedFrom: carriedRequest ? { type: 'REQUEST' as const, ...carriedRequest } : carriedTransfer ? { type: 'TRANSFER' as const, ...carriedTransfer } : null,
      /** Bekleyen miktarın bugünkü tutarı; kişi fiyatı göremiyorsa ya da bekleyen miktar yoksa boş. */
      pricing: priced && { currency: priced.currency, total: priced.total, unpricedCount: priced.unpricedCount },
      lines: lines.map((l, i) => {
        const p = productOf.get(l.productId);
        const { productId: _priced, ...price } = priced?.lines[i] ?? { productId: l.productId, ...NO_PRICE, lineTotal: null };
        return {
          id: l.id,
          productId: l.productId,
          productName: p?.name ?? '',
          productCode: p?.code ?? '',
          unitId: l.unitId,
          unit: units.get(l.unitId)?.abbreviation ?? '',
          stockUnit: p ? (units.get(p.unitId)?.abbreviation ?? '') : '',
          quantity: Number(l.quantity),
          approvedQuantity: l.approvedQuantity === null ? null : Number(l.approvedQuantity),
          shippedQuantity: Number(l.shippedQuantity),
          remaining: r.status === 'APPROVED' || r.status === 'PARTIAL' ? Number(lineRemaining(l)) : 0,
          available: levelOf.get(l.productId) ?? 0,
          ...stockLeft(l),
          ...price,
          note: l.note,
        };
      }),
    };
  }

  async detail(access: Access, id: string) {
    requireAny(access, READERS);
    await requestLanguage();
    return this.db.run(access, (tx) => this.detailIn(tx, access, id));
  }

  async export(access: Access, q: RequestQueryDto, lang: Lang = 'tr'): Promise<ExportFile> {
    requireAny(access, READERS);
    const { rows, range, tz } = await this.db.run(access, async (tx) => {
      const { where, range, tz } = await this.scope(tx, access, q);
      const list = await tx.stockProductRequest.findMany({ where, orderBy: [{ createdAt: 'desc' }, { documentNo: 'desc' }], take: 5000 });
      const ctx = await this.context(tx, list);
      const products = ctx.lines.length ? await tx.stockProduct.findMany({ where: { id: { in: [...new Set(ctx.lines.map((l) => l.productId))] } }, select: { id: true, name: true, code: true } }) : [];
      const productOf = new Map(products.map((p) => [p.id, p]));
      const units = await unitMap(tx);
      const views = list.map((r) => this.view(access, r, ctx)).filter((v) => !q.status || v.status === q.status);
      return {
        rows: views.flatMap((v) =>
          ctx.lines
            .filter((l) => l.requestId === v.id)
            .map((l) => ({ v, l, product: productOf.get(l.productId), unit: units.get(l.unitId)?.abbreviation ?? '' })),
        ),
        range,
        tz,
      };
    });
    type Row = (typeof rows)[number];
    const columns: CsvColumn<Row>[] = [
      { header: t(lang, 'Tarih'), value: (r) => localDay(r.v.createdAt, tz) },
      { header: t(lang, 'Talep no'), value: (r) => r.v.documentNo },
      { header: t(lang, 'Durum'), value: (r) => t(lang, r.v.statusLabel) },
      { header: t(lang, 'Talep eden'), value: (r) => `${r.v.branchName} / ${r.v.warehouseName}` },
      { header: t(lang, 'Tedarik eden'), value: (r) => `${r.v.supplyBranchName} / ${r.v.supplyWarehouseName}` },
      { header: t(lang, 'İstenen tarih'), value: (r) => r.v.neededDate ?? '' },
      { header: t(lang, 'Stok kodu'), value: (r) => r.product?.code ?? '' },
      { header: t(lang, 'Ürün'), value: (r) => r.product?.name ?? '' },
      { header: t(lang, 'İstenen'), value: (r) => Number(r.l.quantity) },
      { header: t(lang, 'Onaylanan'), value: (r) => (r.l.approvedQuantity === null ? '' : Number(r.l.approvedQuantity)) },
      { header: t(lang, 'Birim'), value: (r) => r.unit },
      { header: t(lang, 'Talep eden kişi'), value: (r) => r.v.requestedByName },
      { header: t(lang, 'Karar veren'), value: (r) => r.v.decidedByName ?? '' },
      { header: t(lang, 'Transfer'), value: (r) => r.v.transfer?.documentNo ?? '' },
    ];
    return exportFile(`urun-talepleri-${range.fromDay}_${range.toDay}`, 'Ürün talepleri', q.format, columns, rows, { from: range.fromDay, to: range.toDay }, lang);
  }

  /**
   * Bekleyen talepler (tedarik eden taraf): sevk edilmemiş onaylı (isteğe
   * bağlı onay bekleyen) taleplerin tedarik deposu × ürün toplamı, depodaki
   * mevcut ve eksik.
   */
  private async demandRows(tx: Tx, access: Access, q: PendingDemandQueryDto) {
    const branches = await visibleBranches(tx, access, ['STOCK_VIEW', 'STOCK_TRANSFER'], { businessId: q.businessId, branchId: q.branchId });
    const requests = await tx.stockProductRequest.findMany({
      where: { supplyBranchId: { in: branches.map((b) => b.id) }, status: { in: q.includePending ? ['APPROVED', 'PARTIAL', 'PENDING'] : ['APPROVED', 'PARTIAL'] }, ...(q.supplyWarehouseId ? { supplyWarehouseId: q.supplyWarehouseId } : {}) },
      orderBy: { createdAt: 'asc' },
    });
    const ctx = await this.context(tx, requests);
    const products = ctx.lines.length ? await tx.stockProduct.findMany({ where: { id: { in: [...new Set(ctx.lines.map((l) => l.productId))] } }, select: { id: true, name: true, code: true, unitId: true } }) : [];
    const productOf = new Map(products.map((p) => [p.id, p]));
    const units = await unitMap(tx);
    const reqOf = new Map(requests.map((r) => [r.id, r]));
    const groups = new Map<string, { supplyWarehouseId: string; productId: string; quantity: Dec; approved: Dec; pending: Dec; requestIds: Set<string>; branches: Set<string>; neededDate: string | null }>();
    for (const l of ctx.lines) {
      const r = reqOf.get(l.requestId)!;
      const p = productOf.get(l.productId);
      if (!p) continue;
      const ready = r.status === 'APPROVED' || r.status === 'PARTIAL';
      const qty = ready ? lineRemaining(l) : l.quantity;
      if (qty.isZero()) continue;
      const base = convertQuantity(qty, units.get(l.unitId)!, units.get(p.unitId)!);
      const key = `${r.supplyWarehouseId}:${l.productId}`;
      const g = groups.get(key) ?? { supplyWarehouseId: r.supplyWarehouseId, productId: l.productId, quantity: ZERO, approved: ZERO, pending: ZERO, requestIds: new Set<string>(), branches: new Set<string>(), neededDate: null };
      g.quantity = g.quantity.plus(base);
      if (ready) g.approved = g.approved.plus(base);
      else g.pending = g.pending.plus(base);
      g.requestIds.add(r.id);
      g.branches.add(ctx.branch.get(r.branchId)?.name ?? '');
      const nd = r.neededDate ? iso(r.neededDate) : null;
      if (nd && (!g.neededDate || nd < g.neededDate)) g.neededDate = nd;
      groups.set(key, g);
    }
    const levels = groups.size
      ? await tx.stockLevel.findMany({ where: { OR: [...groups.values()].map((g) => ({ warehouseId: g.supplyWarehouseId, productId: g.productId })) }, select: { warehouseId: true, productId: true, quantity: true } })
      : [];
    const levelOf = new Map(levels.map((l) => [`${l.warehouseId}:${l.productId}`, Number(l.quantity)]));
    // Satın almaya geçiş için: ürünün son alındığı tedarikçi (son etkin stok girişinden).
    const productIds = [...new Set([...groups.values()].map((g) => g.productId))];
    const lastSupplier = productIds.length
      ? await tx.$queryRaw<{ product_id: string; supplier_id: string }[]>(Prisma.sql`
          SELECT DISTINCT ON (l."product_id") l."product_id"::text AS product_id, e."supplier_id"::text AS supplier_id
          FROM "stock_entry_lines" l JOIN "stock_entries" e ON e."id" = l."entry_id"
          WHERE l."product_id" = ANY(${productIds}::uuid[]) AND e."status" = 'ACTIVE' AND e."supplier_id" IS NOT NULL
          ORDER BY l."product_id", l."created_at" DESC`)
      : [];
    const supplierOf = new Map(lastSupplier.map((r) => [r.product_id, r.supplier_id]));
    return [...groups.entries()]
      .map(([key, g]) => {
        const p = productOf.get(g.productId)!;
        const available = levelOf.get(key) ?? 0;
        const quantity = round4(Number(g.quantity));
        return {
          supplyWarehouseId: g.supplyWarehouseId,
          supplyWarehouseName: ctx.wh.get(g.supplyWarehouseId) ?? '',
          productId: g.productId,
          productName: p.name,
          productCode: p.code,
          unit: units.get(p.unitId)?.abbreviation ?? '',
          quantity,
          approved: round4(Number(g.approved)),
          pending: round4(Number(g.pending)),
          available,
          shortage: round4(Math.max(quantity - available, 0)),
          requestCount: g.requestIds.size,
          requestIds: [...g.requestIds],
          branches: [...g.branches].filter(Boolean).sort((a, b) => a.localeCompare(b, 'tr')),
          neededDate: g.neededDate,
          lastSupplierId: supplierOf.get(g.productId) ?? null,
        };
      })
      .sort((a, b) => b.shortage - a.shortage || a.productName.localeCompare(b.productName, 'tr'));
  }

  /** Bekleyen talepler eldekinden çoksa kime ne kadar verileceğinin önerisi (yalnız tedarik eden). */
  share(access: Access, q: RequestShareQueryDto) {
    requireAny(access, ['STOCK_VIEW', 'STOCK_TRANSFER']);
    return this.db.run(access, async (tx) => {
      if (!q.requestId) {
        const { branch } = await coveredWarehouse(tx, access, q.supplyWarehouseId!, ['STOCK_VIEW', 'STOCK_TRANSFER']);
        return { items: await requestShares(tx, access, { supplyWarehouseId: q.supplyWarehouseId!, supplyBranchId: branch.id, productIds: [q.productId!] }) };
      }
      const r = await this.load(tx, q.requestId);
      await coveredBranch(tx, access, r.supplyBranchId, ['STOCK_VIEW', 'STOCK_TRANSFER']);
      if (r.status !== 'PENDING') return { items: [] };
      const lines = await tx.stockProductRequestLine.findMany({ where: { requestId: r.id }, select: { productId: true } });
      return { items: await requestShares(tx, access, { ...r, productIds: [...new Set(lines.map((l) => l.productId))] }) };
    });
  }

  pendingDemands(access: Access, q: PendingDemandQueryDto) {
    requireAny(access, ['STOCK_VIEW', 'STOCK_TRANSFER']);
    return this.db.run(access, async (tx) => {
      const items = await this.demandRows(tx, access, q);
      return { canShare: true, items, total: { products: items.length, short: items.filter((i) => i.shortage > 0).length, requests: new Set(items.flatMap((i) => i.requestIds)).size } };
    });
  }

  async exportDemands(access: Access, q: PendingDemandQueryDto, lang: Lang = 'tr'): Promise<ExportFile> {
    requireAny(access, ['STOCK_VIEW', 'STOCK_TRANSFER']);
    const items = await this.db.run(access, (tx) => this.demandRows(tx, access, q));
    type Row = (typeof items)[number];
    const columns: CsvColumn<Row>[] = [
      { header: t(lang, 'Tedarik deposu'), value: (r) => r.supplyWarehouseName },
      { header: t(lang, 'Stok kodu'), value: (r) => r.productCode },
      { header: t(lang, 'Ürün'), value: (r) => r.productName },
      { header: t(lang, 'Birim'), value: (r) => r.unit },
      { header: t(lang, 'Toplam istenen'), value: (r) => r.quantity },
      { header: t(lang, 'Onaylı'), value: (r) => r.approved },
      { header: t(lang, 'Onay bekleyen'), value: (r) => r.pending },
      { header: t(lang, 'Depodaki mevcut'), value: (r) => r.available },
      { header: t(lang, 'Eksik'), value: (r) => r.shortage },
      { header: t(lang, 'Talep sayısı'), value: (r) => r.requestCount },
      { header: t(lang, 'Şubeler'), value: (r) => r.branches.join(', ') },
      { header: t(lang, 'En erken istenen tarih'), value: (r) => r.neededDate ?? '' },
    ];
    return exportFile('bekleyen-urun-talepleri', 'Bekleyen ürün talepleri', q.format, columns, items, {}, lang);
  }
}
