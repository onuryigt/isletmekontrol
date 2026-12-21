/**
 * Satın alma içgörüleri: sipariş önerisi (ve öneriden tek tıkla sipariş),
 * tedarikçi özeti ve karnesi, dışa aktarma, sipariş PDF'i ve tedarikçiye
 * gönderilecek e-posta metni (gönderim yapılmaz; metin kopyalanır).
 */
import { BadRequestException, Injectable } from '@nestjs/common';

import { Access } from '../access/access';
import { PrismaService, Tx } from '../db/prisma.service';
import { fileSlug, pdfDate, pdfMoney, PdfReport } from '../pdf/pdf';
import { CsvColumn } from '../reports/csv';
import { convertQuantity, dec, ZERO } from '../stock/stock';
import { lineRemaining } from '../stock/stock-request-shipments';
import { actorName, coveredWarehouse, dbDay, iso, requireAny, resolveRange, stockReportDay, todayIn, unitMap, visibleBranches } from '../stock/stock-common';
import { ExportFile, exportFile } from '../stock/stock-products.service';
import { OrderQueryDto, PeriodQueryDto, StockRequestOrderDto, SuggestionOrderDto, SuggestionQueryDto } from './purchasing.dto';
import { addDays, nextDeliveries, OPEN_ORDER, orderNo, OrderStatus, scorecard, ScoreOrder, suggest } from './purchasing';
import { SCORE_INCLUDE, scoreOrderOf } from './purchasing-score';
import { PURCHASE_READERS, PurchasingService } from './purchasing.service';

/** Tüketim sayılan hareketler (satış, zayi, şubeye/depoya transfer çıkışı) ve ters kayıtları. */
const CONSUMPTION_TYPES = ['SALE', 'SALE_REVERSAL', 'WASTE', 'WASTE_REVERSAL', 'TRANSFER_OUT'];
const tl = (kurus: number | null) => (kurus === null ? '' : kurus / 100);
const pct = (v: number | null) => (v === null ? '' : Math.round(v * 1000) / 10);

@Injectable()
export class PurchasingInsightsService {
  constructor(
    private readonly db: PrismaService,
    private readonly purchasing: PurchasingService,
  ) {}

  // ---------------------------------------------------------------------------
  // Sipariş önerisi
  // ---------------------------------------------------------------------------

  suggestions(access: Access, q: SuggestionQueryDto) {
    return this.db.run(access, (tx) => this.suggestionsIn(tx, access, q));
  }

  private async suggestionsIn(tx: Tx, access: Access, q: SuggestionQueryDto) {
    requireAny(access, ['STOCK_VIEW', 'STOCK_MANAGE']);
    const { warehouse, branch } = await coveredWarehouse(tx, access, q.warehouseId, ['STOCK_VIEW', 'STOCK_MANAGE']);
    const settings = await this.purchasing.settingsOf(tx, warehouse.businessId);
    const today = todayIn(branch.tz);
    const historyDays = settings.historyDays;
    const coverDays = q.coverDays ?? settings.coverDays;
    const branchWarehouses = await tx.stockWarehouse.findMany({ where: { branchId: branch.id }, select: { id: true } });
    const whIds = branchWarehouses.map((w) => w.id);
    const products = await tx.stockProduct.findMany({
      where: { businessId: warehouse.businessId, archivedAt: null },
      select: { id: true, name: true, code: true, unitId: true, criticalLevel: true, maxLevel: true, lastCost: true },
      orderBy: { name: 'asc' },
    });
    const ids = products.map((p) => p.id);
    const levels = ids.length ? await tx.stockLevel.groupBy({ by: ['productId'], where: { warehouseId: { in: whIds }, productId: { in: ids } }, _sum: { quantity: true } }) : [];
    const levelOf = new Map(levels.map((l) => [l.productId, Number(l._sum.quantity ?? ZERO)]));
    const since = dbDay(addDays(today, -historyDays + 1));
    const recentSince = dbDay(addDays(today, -6));
    const used = ids.length
      ? await tx.stockMovement.groupBy({ by: ['productId'], where: { warehouseId: { in: whIds }, type: { in: CONSUMPTION_TYPES as never }, businessDate: { gte: since } }, _sum: { quantity: true } })
      : [];
    const recent = ids.length
      ? await tx.stockMovement.groupBy({ by: ['productId'], where: { warehouseId: { in: whIds }, type: { in: CONSUMPTION_TYPES as never }, businessDate: { gte: recentSince } }, _sum: { quantity: true } })
      : [];
    const usedOf = new Map(used.map((u) => [u.productId, Math.max(0, -Number(u._sum.quantity ?? ZERO))]));
    const recentOf = new Map(recent.map((u) => [u.productId, Math.max(0, -Number(u._sum.quantity ?? ZERO))]));
    // Açık siparişlerde gelmeyi bekleyen ve taslaktaki miktar (stok biriminde).
    const units = await unitMap(tx);
    const openLines = await tx.purchaseOrderLine.findMany({
      where: { order: { branchId: branch.id, status: { in: ['DRAFT', ...OPEN_ORDER] } } },
      select: { productId: true, unitId: true, quantity: true, receivedQuantity: true, order: { select: { status: true, id: true, number: true } } },
    });
    const incomingOf = new Map<string, number>();
    const draftOf = new Map<string, { quantity: number; orders: string[] }>();
    const productOf = new Map(products.map((p) => [p.id, p]));
    for (const l of openLines) {
      const p = productOf.get(l.productId);
      if (!p) continue;
      const from = units.get(l.unitId);
      const to = units.get(p.unitId)!;
      if (!from || from.family !== to.family) continue;
      const rest = Number(convertQuantity(l.quantity.sub(l.receivedQuantity), from, to));
      if (rest <= 0) continue;
      if (l.order.status === 'DRAFT') {
        const cur = draftOf.get(l.productId) ?? { quantity: 0, orders: [] };
        cur.quantity += rest;
        cur.orders.push(orderNo(l.order.number));
        draftOf.set(l.productId, cur);
      } else incomingOf.set(l.productId, (incomingOf.get(l.productId) ?? 0) + rest);
    }
    // Bu şubenin depolarından sevk bekleyen onaylı ürün talepleri (kalan, stok biriminde).
    const requestRows = await tx.stockProductRequest.findMany({ where: { supplyWarehouseId: { in: whIds }, status: { in: ['APPROVED', 'PARTIAL'] } }, select: { id: true, documentNo: true } });
    const requestLines = requestRows.length ? await tx.stockProductRequestLine.findMany({ where: { requestId: { in: requestRows.map((r) => r.id) }, productId: { in: ids } } }) : [];
    const docOf = new Map(requestRows.map((r) => [r.id, r.documentNo]));
    const requestedOf = new Map<string, { quantity: number; nos: Set<string> }>();
    for (const l of requestLines) {
      const p = productOf.get(l.productId);
      const from = units.get(l.unitId);
      const to = p ? units.get(p.unitId) : undefined;
      if (!p || !from || !to || from.family !== to.family) continue;
      const rest = Number(convertQuantity(lineRemaining(l), from, to));
      if (rest <= 0) continue;
      const cur = requestedOf.get(l.productId) ?? { quantity: 0, nos: new Set<string>() };
      cur.quantity += rest;
      cur.nos.add(docOf.get(l.requestId) ?? '');
      requestedOf.set(l.productId, cur);
    }
    const preferred = await this.purchasing.preferredSuppliers(tx, warehouse.businessId, ids);
    const supplierIds = [...new Set([...preferred.values()].map((p) => p.supplierId))];
    const suppliers = supplierIds.length ? await tx.ledgerParty.findMany({ where: { id: { in: supplierIds } }, select: { id: true, name: true, archivedAt: true } }) : [];
    const schedules = await tx.supplierDeliverySchedule.findMany({ where: { businessId: warehouse.businessId } });
    const seesPrices = access.coversBranch('STOCK_VIEW', branch) || access.coversBranch('STOCK_MANAGE', branch);
    const items = [];
    for (const p of products) {
      const unit = units.get(p.unitId)!;
      const pref = preferred.get(p.id);
      const supplier = pref ? suppliers.find((s) => s.id === pref.supplierId && !s.archivedAt) : undefined;
      if (q.supplierId && supplier?.id !== q.supplierId) continue;
      const sch = supplier ? schedules.find((s) => s.supplierId === supplier.id) : undefined;
      const delivery = nextDeliveries(today, sch ? { weekdays: sch.weekdays, leadDays: sch.leadDays } : null, coverDays);
      const daily = (usedOf.get(p.id) ?? 0) / historyDays;
      const s = suggest({
        stock: levelOf.get(p.id) ?? 0,
        incoming: incomingOf.get(p.id) ?? 0,
        critical: p.criticalLevel === null ? null : Number(p.criticalLevel),
        max: p.maxLevel === null ? null : Number(p.maxLevel),
        daily,
        recentDaily: (recentOf.get(p.id) ?? 0) / 7,
        historyDays,
        today,
        delivery,
        supplierName: supplier?.name ?? null,
        unit: unit.abbreviation,
        wholeUnits: unit.family === 'PIECE',
        requested: requestedOf.get(p.id)?.quantity ?? 0,
        requestNos: [...(requestedOf.get(p.id)?.nos ?? [])].filter(Boolean).sort(),
      });
      if (!s) continue;
      const draft = draftOf.get(p.id);
      const deviations = [...s.deviations];
      if (draft) deviations.push(`Taslak siparişte zaten ${draft.quantity.toLocaleString('tr-TR', { maximumFractionDigits: 2 })} ${unit.abbreviation} var (${[...new Set(draft.orders)].join(', ')}); onaylanmadığı için hesaba katılmadı.`);
      const unitCost = p.lastCost ? Number(p.lastCost) : null;
      items.push({
        product: { id: p.id, name: p.name, code: p.code },
        unit: { id: unit.id, abbreviation: unit.abbreviation },
        supplier: supplier ? { id: supplier.id, name: supplier.name } : null,
        stock: levelOf.get(p.id) ?? 0,
        incoming: incomingOf.get(p.id) ?? 0,
        requested: Math.round((requestedOf.get(p.id)?.quantity ?? 0) * 10000) / 10000,
        requestNos: [...(requestedOf.get(p.id)?.nos ?? [])].filter(Boolean).sort(),
        critical: p.criticalLevel === null ? null : Number(p.criticalLevel),
        max: p.maxLevel === null ? null : Number(p.maxLevel),
        dailyUse: Math.round(daily * 1000) / 1000,
        deliveryDate: delivery.first,
        ...s,
        deviations,
        unitCost: seesPrices ? unitCost : null,
        estimatedAmount: seesPrices && unitCost !== null ? Math.round(unitCost * s.quantity) : null,
      });
    }
    items.sort((a, b) => (a.urgency === b.urgency ? a.product.name.localeCompare(b.product.name, 'tr') : a.urgency === 'CRITICAL' ? -1 : 1));
    const groups = new Map<string, { supplier: { id: string; name: string } | null; count: number; amount: number | null; minOrderAmount: number | null; deliveryDate: string | null }>();
    for (const i of items) {
      const key = i.supplier?.id ?? '';
      const g = groups.get(key) ?? { supplier: i.supplier, count: 0, amount: seesPrices ? 0 : null, minOrderAmount: schedules.find((s) => s.supplierId === key)?.minOrderAmount ?? null, deliveryDate: i.supplier ? i.deliveryDate : null };
      g.count += 1;
      if (g.amount !== null) g.amount += i.estimatedAmount ?? 0;
      groups.set(key, g);
    }
    return {
      warehouse: { id: warehouse.id, name: warehouse.name },
      branch: { id: branch.id, name: branch.name },
      today,
      historyDays,
      coverDays,
      canOrder: access.coversBranch('STOCK_MANAGE', branch),
      items,
      suppliers: [...groups.values()].map((g) => ({ ...g, belowMinimum: g.amount !== null && g.minOrderAmount !== null && g.amount < g.minOrderAmount })),
    };
  }

  /** Seçilen önerilerden tedarikçi başına birer taslak sipariş. */
  orderFromSuggestions(access: Access, dto: SuggestionOrderDto, source: 'SUGGESTION' | 'REQUEST' = 'SUGGESTION', note?: (tx: Tx) => Promise<string | null>) {
    return this.db.run(access, async (tx) => {
      requireAny(access, ['STOCK_MANAGE']);
      const { warehouse } = await coveredWarehouse(tx, access, dto.warehouseId, ['STOCK_MANAGE'], { active: true });
      const products = await tx.stockProduct.findMany({ where: { id: { in: dto.lines.map((l) => l.productId) } }, select: { id: true, unitId: true, businessId: true } });
      const unitOf = new Map(products.filter((p) => p.businessId === warehouse.businessId).map((p) => [p.id, p.unitId]));
      const bySupplier = new Map<string, { productId: string; unitId: string; quantity: number }[]>();
      for (const l of dto.lines) {
        const unitId = unitOf.get(l.productId);
        if (!unitId) throw new BadRequestException('Ürün bulunamadı.');
        const list = bySupplier.get(l.supplierId) ?? [];
        const same = list.find((x) => x.productId === l.productId);
        if (same) same.quantity = Number(dec(same.quantity).add(l.quantity));
        else list.push({ productId: l.productId, unitId, quantity: l.quantity });
        bySupplier.set(l.supplierId, list);
      }
      const name = await actorName(tx, access);
      const created = [];
      for (const [supplierId, lines] of bySupplier) {
        created.push(await this.purchasing.createOrderIn(tx, access, name, { warehouseId: warehouse.id, supplierId, lines, note: note ? await note(tx) : null }, source, ['STOCK_MANAGE']));
      }
      return { orders: await this.purchasing.orderViews(tx, access, created) };
    });
  }

  /**
   * Bekleyen ürün taleplerinden satın alma: tedarik deposundaki eksik için
   * tedarikçi başına taslak sipariş açılır (kaynak "Talepten"); notta talep
   * numaraları yazar. Sipariş taslaktır; onay ve gönderim olağan akıştadır.
   */
  orderFromStockRequests(access: Access, dto: StockRequestOrderDto) {
    const ids = [...new Set(dto.requestIds ?? [])];
    return this.orderFromSuggestions(access, dto, 'REQUEST', async (tx) => {
      if (!ids.length) return 'Bekleyen ürün taleplerinin eksiği';
      const rows = await tx.stockProductRequest.findMany({ where: { id: { in: ids } }, select: { documentNo: true }, orderBy: { documentNo: 'asc' } });
      return `Ürün taleplerinin eksiği: ${rows.map((r) => r.documentNo).join(', ')}`.slice(0, 500);
    });
  }

  // ---------------------------------------------------------------------------
  // Tedarikçi özeti ve karnesi
  // ---------------------------------------------------------------------------

  private async scoreRows(tx: Tx, access: Access, q: PeriodQueryDto) {
    requireAny(access, ['STOCK_VIEW', 'STOCK_MANAGE']);
    const branches = await visibleBranches(tx, access, ['STOCK_VIEW', 'STOCK_MANAGE'], { businessId: q.businessId, branchId: q.branchId, includeArchived: true });
    const range = resolveRange(q.from, q.to, stockReportDay(branches), 90);
    const orders = await tx.purchaseOrder.findMany({
      where: { branchId: { in: branches.map((b) => b.id) }, status: { notIn: ['DRAFT', 'CANCELLED'] }, orderDate: { gte: range.from, lte: range.to } },
      include: SCORE_INCLUDE,
    });
    const units = await unitMap(tx);
    const products = await tx.stockProduct.findMany({ where: { id: { in: [...new Set(orders.flatMap((o) => o.lines.map((l) => l.productId)))] } }, select: { id: true, unitId: true } });
    const baseOf = new Map(products.map((p) => [p.id, p.unitId]));
    const suppliers = await tx.ledgerParty.findMany({ where: { id: { in: [...new Set(orders.map((o) => o.supplierId))] } }, select: { id: true, name: true } });
    const today = new Map(branches.map((b) => [b.id, todayIn(b.tz)]));
    const bySupplier = new Map<string, { score: ScoreOrder[]; ordered: number; received: number; open: number; overdue: number; unmatched: number; diffMatches: number }>();
    for (const o of orders) {
      const g = bySupplier.get(o.supplierId) ?? { score: [], ordered: 0, received: 0, open: 0, overdue: 0, unmatched: 0, diffMatches: 0 };
      for (const m of o.matches) if (m.quantityDiff || m.priceDiff) g.diffMatches += 1;
      g.score.push(scoreOrderOf(o, units, baseOf));
      g.ordered += o.totalAmount;
      g.received += o.receipts.reduce((s, r) => s + r.lines.reduce((t, l) => t + (l.unitPrice === null ? 0 : Math.round(Number(l.quantity) * Number(l.unitPrice))), 0), 0);
      const st = o.status as OrderStatus;
      if (OPEN_ORDER.includes(st)) {
        g.open += 1;
        if (o.expectedDate && iso(o.expectedDate) < (today.get(o.branchId) ?? '')) g.overdue += 1;
      }
      if (['PARTIAL', 'RECEIVED', 'CLOSED'].includes(st) && !o.matches.length) g.unmatched += 1;
      bySupplier.set(o.supplierId, g);
    }
    const seesPrices = branches.some((b) => access.coversBranch('STOCK_VIEW', b) || access.coversBranch('STOCK_MANAGE', b));
    // Karne uyarı eşiği: tek işletme görülüyorsa onun ayarı (birden çok işletmede en yükseği).
    const alertRows = await tx.purchaseSettings.findMany({ where: { businessId: { in: [...new Set(branches.map((b) => b.businessId))] } }, select: { scoreAlert: true } });
    const scoreAlert = alertRows.reduce<number | null>((m, r) => (r.scoreAlert === null ? m : Math.max(m ?? 0, r.scoreAlert)), null);
    const rows = [...bySupplier.entries()].map(([id, g]) => ({
      supplier: { id, name: suppliers.find((s) => s.id === id)?.name ?? '' },
      orderedAmount: seesPrices ? g.ordered : null,
      receivedAmount: seesPrices ? g.received : null,
      openOrders: g.open,
      overdueOrders: g.overdue,
      unmatchedOrders: g.unmatched,
      diffMatches: g.diffMatches,
      ...scorecard(g.score),
    })).map((r) => ({ ...r, belowAlert: scoreAlert !== null && r.score !== null && r.score < scoreAlert }));
    rows.sort((a, b) => (b.orderedAmount ?? 0) - (a.orderedAmount ?? 0) || a.supplier.name.localeCompare(b.supplier.name, 'tr'));
    return { range: { from: iso(range.from), to: iso(range.to) }, rows, scoreAlert };
  }

  scorecard(access: Access, q: PeriodQueryDto) {
    return this.db.run(access, (tx) => this.scoreRows(tx, access, q));
  }

  /** Genel özet: açık, geciken, eşlenmemiş siparişler, onay bekleyen talepler, en çok alım yapılan tedarikçiler. */
  summary(access: Access, q: PeriodQueryDto) {
    return this.db.run(access, async (tx) => {
      const { range, rows } = await this.scoreRows(tx, access, q);
      const branches = await visibleBranches(tx, access, PURCHASE_READERS, { businessId: q.businessId, branchId: q.branchId, includeArchived: true });
      const ids = branches.map((b) => b.id);
      const pendingRequests = await tx.purchaseRequest.count({ where: { branchId: { in: ids }, status: 'SUBMITTED' } });
      const approvedRequests = await tx.purchaseRequest.count({ where: { branchId: { in: ids }, status: 'APPROVED' } });
      const drafts = await tx.purchaseOrder.count({ where: { branchId: { in: ids }, status: 'DRAFT' } });
      const sum = (k: 'orderedAmount' | 'receivedAmount') => (rows.some((r) => r[k] !== null) ? rows.reduce((s, r) => s + (r[k] ?? 0), 0) : null);
      return {
        range,
        orderedAmount: sum('orderedAmount'),
        receivedAmount: sum('receivedAmount'),
        openOrders: rows.reduce((s, r) => s + r.openOrders, 0),
        overdueOrders: rows.reduce((s, r) => s + r.overdueOrders, 0),
        unmatchedOrders: rows.reduce((s, r) => s + r.unmatchedOrders, 0),
        pendingRequests,
        approvedRequests,
        draftOrders: drafts,
        topSuppliers: rows.slice(0, 5).map((r) => ({ supplier: r.supplier, orderedAmount: r.orderedAmount, score: r.score, grade: r.grade })),
        attention: rows.filter((r) => r.grade === 'C' || r.grade === 'D').map((r) => ({ supplier: r.supplier, score: r.score, grade: r.grade, late: r.late, shortOrders: r.shortOrders })),
      };
    });
  }

  scorecardExport(access: Access, q: PeriodQueryDto): Promise<ExportFile> {
    return this.db.run(access, async (tx) => {
      const { range, rows } = await this.scoreRows(tx, access, q);
      type R = (typeof rows)[number];
      const cols: CsvColumn<R>[] = [
        { header: 'Tedarikçi', value: (r) => r.supplier.name },
        { header: 'Sipariş', value: (r) => r.orders },
        { header: 'Sipariş tutarı (TL)', value: (r) => tl(r.orderedAmount) },
        { header: 'Teslim alınan (TL)', value: (r) => tl(r.receivedAmount) },
        { header: 'Zamanında (%)', value: (r) => pct(r.onTimeRate) },
        { header: 'Geç teslim', value: (r) => r.late },
        { header: 'Karşılama (%)', value: (r) => pct(r.fillRate) },
        { header: 'Eksik teslimli sipariş', value: (r) => r.shortOrders },
        { header: 'Ort. fiyat sapması (%)', value: (r) => (r.avgPriceDeviationPermille === null ? '' : r.avgPriceDeviationPermille / 10) },
        { header: 'Ort. teslim süresi (gün)', value: (r) => r.avgLeadDays ?? '' },
        { header: 'Açık sipariş', value: (r) => r.openOrders },
        { header: 'Geciken', value: (r) => r.overdueOrders },
        { header: 'Faturası eşlenmemiş', value: (r) => r.unmatchedOrders },
        { header: 'Puan', value: (r) => r.score ?? '' },
        { header: 'Not', value: (r) => r.grade ?? '' },
      ];
      return exportFile(`tedarikci-karnesi_${range.from}_${range.to}`, 'Tedarikçi karnesi', q.format, cols, rows, { from: range.from, to: range.to });
    });
  }

  async ordersExport(access: Access, q: OrderQueryDto): Promise<ExportFile> {
    {
      const res = await this.purchasing.orders(access, q);
      type R = (typeof res.items)[number];
      const cols: CsvColumn<R>[] = [
        { header: 'Sipariş no', value: (r) => r.no },
        { header: 'Tarih', value: (r) => r.orderDate },
        { header: 'Tedarikçi', value: (r) => r.supplier.name },
        { header: 'Şube', value: (r) => r.branch.name },
        { header: 'Depo', value: (r) => r.warehouse.name },
        { header: 'Durum', value: (r) => r.statusLabel },
        { header: 'Kaynak', value: (r) => r.sourceLabel },
        { header: 'Beklenen teslim', value: (r) => r.expectedDate ?? '' },
        { header: 'Gecikti', value: (r) => (r.overdue ? 'Evet' : '') },
        { header: 'Tutar (TL, KDV hariç)', value: (r) => tl(r.totalAmount) },
        { header: 'Teslim alınan (TL)', value: (r) => tl(r.receivedAmount) },
        { header: 'Fatura', value: (r) => r.matches.map((m) => m.documentNo).join(', ') },
        { header: 'Fatura farkı', value: (r) => (r.matches.some((m) => m.quantityDiff || m.priceDiff) ? 'Var' : '') },
        { header: 'Oluşturan', value: (r) => r.createdByName },
        { header: 'Onaylayan', value: (r) => r.approvedByName ?? '' },
      ];
      return exportFile(`satin-alma-siparisleri_${todayIn('Europe/Istanbul')}`, 'Siparişler', q.format, cols, res.items, { count: res.items.length });
    }
  }

  // ---------------------------------------------------------------------------
  // Sipariş belgesi ve tedarikçiye mesaj
  // ---------------------------------------------------------------------------

  private async document(tx: Tx, access: Access, id: string) {
    const view = await this.purchasing.orderDetailIn(tx, access, id);
    const business = await tx.business.findUnique({ where: { id: view.businessId }, select: { name: true, timezone: true } });
    const supplier = await tx.ledgerParty.findUnique({ where: { id: view.supplier.id }, select: { name: true, taxId: true, taxOffice: true, address: true, city: true, phone: true, email: true, contactName: true } });
    const schedule = await tx.supplierDeliverySchedule.findUnique({ where: { businessId_supplierId: { businessId: view.businessId, supplierId: view.supplier.id } } });
    return { view, business, supplier, schedule };
  }

  async pdf(access: Access, id: string): Promise<ExportFile> {
    return this.db.run(access, async (tx) => {
      const { view, business, supplier } = await this.document(tx, access, id);
      const pdf = new PdfReport({
        title: `Satın alma siparişi ${view.no}`,
        subtitle: business?.name ?? '',
        meta: [
          ['Tedarikçi', supplier?.name ?? view.supplier.name],
          ...(supplier?.taxId ? ([['Vergi no', `${supplier.taxOffice ? `${supplier.taxOffice} / ` : ''}${supplier.taxId}`]] as [string, string][]) : []),
          ['Teslim yeri', `${view.branch.name} · ${view.warehouse.name}`],
          ['Sipariş tarihi', pdfDate(view.orderDate)],
          ['Beklenen teslim', view.expectedDate ? pdfDate(view.expectedDate) : 'Belirtilmedi'],
          ['Durum', view.statusLabel],
        ],
        footerNote: 'Tutarlar KDV hariçtir',
        generatedAt: new Date(),
        timeZone: business?.timezone ?? 'Europe/Istanbul',
      });
      type L = (typeof view.lines)[number];
      const prices = view.totalAmount !== null;
      pdf.table<L>(
        [
          { header: 'Ürün', width: prices ? 200 : 300, value: (l) => l.product.name },
          { header: 'Kod', width: 60, value: (l) => l.product.code },
          { header: 'Miktar', width: 70, align: 'right', value: (l) => `${l.quantity.toLocaleString('tr-TR', { maximumFractionDigits: 4 })} ${l.unit.abbreviation}` },
          ...(prices
            ? [
                { header: 'Birim fiyat', width: 80, align: 'right' as const, value: (l: L) => (l.unitPrice === null ? '' : pdfMoney(Math.round(l.unitPrice))) },
                { header: 'Tutar', width: 80, align: 'right' as const, value: (l: L) => (l.lineTotal === null ? '' : pdfMoney(l.lineTotal)) },
              ]
            : []),
        ],
        view.lines,
        { totals: prices ? ['Toplam', '', '', '', pdfMoney(view.totalAmount ?? 0)] : undefined, empty: 'Satır yok' },
      );
      if (view.note) {
        pdf.heading('Not');
        pdf.paragraph(view.note);
      }
      if (view.approvedByName) pdf.paragraph(`Onaylayan: ${view.approvedByName}`, { muted: true });
      return { filename: `siparis_${view.no}_${fileSlug(view.supplier.name)}.pdf`, mime: 'application/pdf', body: await pdf.toBuffer(), meta: { orderId: view.id, no: view.no } };
    });
  }

  /** Tedarikçiye gönderilecek e-posta metni. Gönderim yapılmaz; kullanıcı kopyalayıp kendi e-postasından gönderir. */
  message(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const { view, business, supplier, schedule } = await this.document(tx, access, id);
      const qty = (x: number) => x.toLocaleString('tr-TR', { maximumFractionDigits: 4 });
      const lines = view.lines.map((l, i) => `${i + 1}. ${l.product.name}${l.product.code ? ` (${l.product.code})` : ''}: ${qty(l.quantity)} ${l.unit.abbreviation}${l.unitPrice !== null ? ` × ${pdfMoney(Math.round(l.unitPrice))}` : ''}`);
      const greeting = supplier?.contactName ? `Merhaba ${supplier.contactName},` : 'Merhaba,';
      const body = [
        greeting,
        '',
        `${business?.name ?? ''} olarak aşağıdaki ürünleri sipariş ediyoruz.`,
        '',
        `Sipariş no: ${view.no}`,
        `Teslim yeri: ${view.branch.name} (${view.warehouse.name})`,
        `İstenen teslim tarihi: ${view.expectedDate ? pdfDate(view.expectedDate) : 'en kısa sürede'}`,
        '',
        ...lines,
        ...(view.totalAmount !== null ? ['', `Tahmini toplam (KDV hariç): ${pdfMoney(view.totalAmount)}`] : []),
        ...(view.note ? ['', `Not: ${view.note}`] : []),
        '',
        'Lütfen faturada sipariş numarasını belirtin. Teslim edemeyeceğiniz ya da fiyatı değişen ürün varsa bize önceden bildirin.',
        '',
        'Teşekkürler.',
      ].join('\n');
      return {
        to: schedule?.email || supplier?.email || null,
        subject: `Sipariş ${view.no} · ${business?.name ?? ''}`,
        body,
        sent: !!view.sentAt,
        note: 'Bu metin gönderilmez; kopyalayıp kendi e-postanızdan gönderin, sonra siparişi "gönderildi" olarak işaretleyin.',
      };
    });
  }
}
