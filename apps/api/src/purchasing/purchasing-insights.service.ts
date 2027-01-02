/**
 * Satın alma içgörüleri: sipariş önerisi (ve öneriden tek tıkla sipariş),
 * tedarikçi özeti ve karnesi, dışa aktarma, sipariş PDF'i ve tedarikçiye
 * gidecek e-posta metni (gönderim `order-mail.service.ts` içindedir).
 */
import { intlLocale } from '../finance/finance-i18n';
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { Access } from '../access/access';
import { idList } from '../db/id-list';
import { PrismaService, Tx } from '../db/prisma.service';
import { fileSlug, pdfDate, pdfMoney, PdfReport } from '../pdf/pdf';
import { blockedStock, shortageOf, type ShortSource } from '../production/material-shortage';
import { CsvColumn } from '../reports/csv';
import { MixedCurrencyException } from '../sales/currency';
import { convertQuantity, convertUnitPrice, dec, nameKey, ZERO } from '../stock/stock';
import { effectiveLevels, levelCoverage, levelKey, levelState, loadBranchLevels } from '../stock/stock-branch-levels';
import { CONSUMPTION_TYPES, dailyUseOf } from '../stock/stock-consumption';
import { lineRemaining } from '../stock/stock-request-shipments';
import { refuseReused, requestKey, requestRowId, seenRequest } from '../db/request-repeat';
import { actorName, coveredWarehouse, dbDay, iso, requireAny, resolveRange, stockReportDay, todayIn, unitMap, visibleBranches } from '../stock/stock-common';
import { ExportFile, exportFile } from '../stock/stock-products.service';
import { OrderQueryDto, PeriodQueryDto, StockRequestOrderDto, SuggestionOrderDto, SuggestionQueryDto } from './purchasing.dto';
import { addDays, dayDiff, LONG_COVER_DAYS, nextDeliveries, OPEN_ORDER, orderNo, OrderStatus, scorecard, ScoreOrder, suggest, type SuggestionInput, trackedDays } from './purchasing';
import { type Arrival, arrivalOf, deliveryHabits, type Habit, type OpenOrder, OVERDUE_HORIZON, overdueDays, runsOutOn } from './delivery-risk';
import { productLinesOf, SCORE_INCLUDE, scoreOrderOf } from './purchasing-score';
import { changesOf, productProblems } from './supplier-change';
import { refusedOnly } from './order-line-links';
import { LOOKBACK_DAYS, savings } from './savings';
import { returnedOf } from './returned-goods';
import { PRICE_READERS, PURCHASE_READERS, PurchasingService, linePrice, unpricedLines } from './purchasing.service';
import { loadPriceBook, priceIn, rankOffers } from './supplier-prices';
import { t, type Lang } from '../i18n/dictionary';
import { accountLanguage, requestLanguage } from '../i18n/language';

const tl = (kurus: number | null) => (kurus === null ? '' : kurus / 100);
const pct = (v: number | null) => (v === null ? '' : Math.round(v * 1000) / 10);

/** Birim fiyat kuruşun altındaysa (₺0,003/g) belgede 0,00 görünmez. */
const unitFmt = new Intl.NumberFormat('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 6 });
const unitMoney = (kurus: number) => (Number.isInteger(kurus) ? pdfMoney(kurus) : `₺${unitFmt.format(kurus / 100)}`);
const unpricedNote = (lang: Lang, sayi: number) => t(lang, 'Fiyatı belli olmayan satır: {sayi}. Toplam bu satırları içermez.', { sayi });

type PricedReject = { rejectedQuantity: Prisma.Decimal; unitPrice: Prisma.Decimal | null; exactUnitPrice: Prisma.Decimal | null };
const rejectedAmount = (lines: readonly PricedReject[]) => lines.reduce((s, l) => s + Math.round(Number(l.rejectedQuantity) * Number(linePrice(l) ?? 0)), 0);
const DELIVERY_LIMIT = 10;
/** Karnede gösterilen sorunlu ürün ve ürün başına sipariş sayısı. */
const PROBLEM_LIMIT = 5;
const CASE_LIMIT = 5;

const shortDay = (day: string) => day.split('-').reverse().join('.');

interface OverdueOrder {
  id: string;
  no: string;
  supplierId: string;
  orderDate: string;
  expectedDate: string | null;
  days: number;
  sent: boolean;
  /** Tedarikçinin alışılmış gecikmesi. */
  delayDays: number;
  ignored: boolean;
  items: { product: { id: string; name: string }; unit: string; quantity: number; /** Gelmezse biteceği gün; 60 günde bitmiyorsa null. */ runsOut: string | null; needed: number; suggested: number; /** Aynı ürünü getirecek öteki geciken siparişler; `runsOut` ve `needed` hiçbiri gelmediğindedir. */ alsoLate: string[]; /** Ürün bu yanıtın önerilerinde var. */ listed: boolean }[];
}
const firstOut = (o: Pick<OverdueOrder, 'items'>) => o.items.map((i) => i.runsOut ?? '9999').sort()[0];

/** Tedarikçinin geçmişi başka bir gün gösteriyorsa öneri o güne göre hesaplanır; sipariş aralığı aynı kalır. */
function realDelivery(lang: Lang, today: string, delivery: ReturnType<typeof nextDeliveries>, timing: { habit: Habit | null; expectedArrival: string | null }, supplier: string) {
  const { habit, expectedArrival } = timing;
  if (!habit || !expectedArrival || expectedArrival === delivery.first) return delivery;
  const note = delivery.fromSchedule
    ? t(lang, '{tedarikci} takvime göre {gun} günü getirmeli; son teslimlerde genelde {n} gün geciktiği için {beklenen} beklenir.', { tedarikci: supplier, gun: shortDay(delivery.first), n: habit.delayDays, beklenen: shortDay(expectedArrival) })
    : t(lang, 'Teslim takvimi girilmemiş; {tedarikci} son siparişleri genelde {n} gün sonra getirdi, {beklenen} beklenir.', { tedarikci: supplier, n: dayDiff(today, expectedArrival), beklenen: shortDay(expectedArrival) });
  return { ...delivery, first: expectedArrival, next: addDays(expectedArrival, dayDiff(delivery.first, delivery.next)), note };
}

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
    const lang = await requestLanguage();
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
    const levelOverrides = await loadBranchLevels(tx, { branchIds: [branch.id] });
    // Satıştan düşüm pencerenin içinde başladıysa öncesinde tüketim görünmez: ortalama o günden hesaplanır.
    const windowStart = addDays(today, 1 - historyDays);
    const deduction = await tx.stockSettings.findUnique({ where: { businessId: warehouse.businessId }, select: { saleDeduction: true, deductSince: true } });
    const deductSince = deduction?.saleDeduction && deduction.deductSince ? iso(deduction.deductSince) : windowStart;
    const from = [windowStart, [deductSince, addDays(today, -6)].sort()[0]].sort()[1];
    const since = dbDay(from);
    const recentSince = dbDay(addDays(today, -6));
    const used = ids.length
      ? await tx.stockMovement.groupBy({ by: ['productId'], where: { warehouseId: { in: whIds }, type: { in: [...CONSUMPTION_TYPES] }, businessDate: { gte: since } }, _sum: { quantity: true } })
      : [];
    const recent = ids.length
      ? await tx.stockMovement.groupBy({ by: ['productId'], where: { warehouseId: { in: whIds }, type: { in: [...CONSUMPTION_TYPES] }, businessDate: { gte: recentSince } }, _sum: { quantity: true } })
      : [];
    // Ürünün şubedeki ilk hareket günü günlük toplamlardan okunur: hareket geçmişinin tamamı taranmaz.
    const first = await tx.$queryRaw<{ id: string; day: string }[]>(Prisma.sql`
      SELECT d.product_id::text AS id, min(d.day)::text AS day FROM ${idList(used.map((u) => u.productId))} JOIN stock_daily_totals d ON d.product_id = w.id
      WHERE d.branch_id = ${branch.id}::uuid GROUP BY d.product_id`);
    const trackedSince = new Map(first.map((f) => [f.id, f.day < from ? from : f.day]));
    const usedOf = new Map(used.map((u) => [u.productId, Math.max(0, -Number(u._sum.quantity ?? ZERO))]));
    const recentOf = new Map(recent.map((u) => [u.productId, Math.max(0, -Number(u._sum.quantity ?? ZERO))]));
    // Açık siparişlerde gelmeyi bekleyen ve taslaktaki miktar (stok biriminde).
    const units = await unitMap(tx);
    const openLines = await tx.purchaseOrderLine.findMany({
      where: { order: { branchId: branch.id, status: { in: ['DRAFT', ...OPEN_ORDER] } } },
      select: { productId: true, unitId: true, quantity: true, receivedQuantity: true, order: { select: { status: true, id: true, number: true, supplierId: true, orderDate: true, expectedDate: true, sentAt: true, approvedAt: true } } },
    });
    const incomingOf = new Map<string, number>();
    const comingOf = new Map<string, OpenOrder[]>();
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
      } else {
        incomingOf.set(l.productId, (incomingOf.get(l.productId) ?? 0) + rest);
        const list = comingOf.get(l.productId) ?? [];
        // Aynı ürün siparişte iki satırsa tek bekleyen sayılır.
        const same = list.find((o) => o.id === l.order.id);
        if (same) same.quantity += rest;
        else {
          // Günü yazılmamış siparişte beklenen gün verildiği günden sayılır; taslakta bekleyen sipariş onaylandığı gün verilmiştir.
          const approved = l.order.approvedAt && !l.order.expectedDate ? todayIn(branch.tz, l.order.approvedAt) : '';
          const written = iso(l.order.orderDate);
          list.push({ id: l.order.id, no: orderNo(l.order.number), supplierId: l.order.supplierId, quantity: rest, orderDate: approved > written ? approved : written, expectedDate: l.order.expectedDate && iso(l.order.expectedDate), sent: !!l.order.sentAt });
        }
        comingOf.set(l.productId, list);
      }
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
    const book = await loadPriceBook(tx, { businessIds: [warehouse.businessId], productIds: ids });
    for (const id of ids) for (const o of book.offers(id, today)) if (!supplierIds.includes(o.supplierId)) supplierIds.push(o.supplierId);
    const suppliers = supplierIds.length ? await tx.ledgerParty.findMany({ where: { id: { in: supplierIds }, isSupplier: true, archivedAt: null }, select: { id: true, name: true } }) : [];
    const activeSupplier = new Map(suppliers.map((s) => [s.id, s]));
    const schedules = await tx.supplierDeliverySchedule.findMany({ where: { businessId: warehouse.businessId } });
    const seesPrices = access.coversBranch('STOCK_VIEW', branch) || access.coversBranch('STOCK_MANAGE', branch);
    const habitBranches = await visibleBranches(tx, access, ['STOCK_VIEW', 'STOCK_MANAGE'], { businessId: warehouse.businessId, includeArchived: true });
    const habits = await deliveryHabits(tx, habitBranches.map((b) => b.id), [...new Set([...supplierIds, ...[...comingOf.values()].flat().map((o) => o.supplierId)])], today);
    const scheduleOf = (id: string) => { const s = schedules.find((x) => x.supplierId === id); return s ? { weekdays: s.weekdays, leadDays: s.leadDays } : null; };
    const round = (n: number) => Math.round(n * 10_000) / 10_000;
    const overdue = new Map<string, OverdueOrder>();
    const items = [];
    const considered: typeof products = [];
    for (const p of products) {
      const unit = units.get(p.unitId)!;
      const pref = preferred.get(p.id);
      const offers = rankOffers(book.offers(p.id, today).filter((o) => activeSupplier.has(o.supplierId)).map((o) => ({ supplierId: o.supplierId, basePrice: priceIn(o, units, p.unitId) })));
      const best = offers.find((o) => o.best);
      // Son alınan tedarikçi yoksa ya da artık sipariş açılamıyorsa en ucuz fiyatı veren önerilir.
      const supplier = activeSupplier.get(pref?.supplierId ?? '') ?? activeSupplier.get(best?.supplierId ?? '');
      if (q.supplierId && supplier?.id !== q.supplierId) continue;
      considered.push(p);
      const sch = supplier ? schedules.find((s) => s.supplierId === supplier.id) : undefined;
      const delivery = nextDeliveries(today, sch ? { weekdays: sch.weekdays, leadDays: sch.leadDays } : null, coverDays);
      const days = trackedDays(today, historyDays, trackedSince.get(p.id) ?? null);
      const daily = (usedOf.get(p.id) ?? 0) / days;
      const level = effectiveLevels(p, levelOverrides.get(levelKey(branch.id, p.id)));
      const [critical, max] = [level.critical && Number(level.critical), level.max && Number(level.max)];
      const coming = comingOf.get(p.id) ?? [];
      const late = coming.flatMap((o) => { const days = overdueDays(o, habits.get(o.supplierId) ?? null, today); return days === null ? [] : [{ ...o, days }]; });
      const ignored = late.filter((o) => q.withoutOrders?.includes(o.id));
      // Bu ürünü zaten geciktiren tedarikçi "daha erken getirir" diye önerilmez.
      const reliable = offers.filter((o) => !late.some((l) => l.supplierId === o.supplierId));
      const timing = this.risk({ today, supplierId: supplier?.id ?? null, stock: (levelOf.get(p.id) ?? 0) - (requestedOf.get(p.id)?.quantity ?? 0), daily, whole: unit.family === 'PIECE', coming, offers: reliable, habits, scheduleOf, nameOf: (id) => activeSupplier.get(id)?.name ?? '', seesPrices });
      const total = (list: { quantity: number }[]) => list.reduce((sum, o) => sum + o.quantity, 0);
      const incoming = (incomingOf.get(p.id) ?? 0) - total(ignored);
      const given: SuggestionInput = {
        stock: levelOf.get(p.id) ?? 0,
        incoming,
        critical,
        max,
        daily,
        recentDaily: (recentOf.get(p.id) ?? 0) / 7,
        historyDays: days,
        today,
        delivery: realDelivery(lang, today, delivery, timing, supplier?.name ?? ''),
        supplierName: supplier?.name ?? null,
        unit: unit.abbreviation,
        wholeUnits: unit.family === 'PIECE',
        requested: requestedOf.get(p.id)?.quantity ?? 0,
        requestNos: [...(requestedOf.get(p.id)?.nos ?? [])].filter(Boolean).sort(),
      };
      const s = suggest(given);
      if (late.length) {
        // Gecikmiş sipariş hiç gelmezse ne kadar gerekir; saymak bir şey değiştirmiyorsa söylenmez.
        const without = suggest({ ...given, incoming: (incomingOf.get(p.id) ?? 0) - total(late) });
        const counted = suggest({ ...given, incoming: incomingOf.get(p.id) ?? 0 });
        if (without && without.quantity > (counted?.quantity ?? 0)) {
          const arrivals = coming.filter((o) => o.expectedDate && !late.some((l) => l.id === o.id)).map((o) => ({ day: addDays(o.expectedDate!, habits.get(o.supplierId)?.delayDays ?? 0), quantity: o.quantity }));
          const runsOut = runsOutOn(today, addDays(today, OVERDUE_HORIZON), given.stock - (given.requested ?? 0), daily, arrivals);
          for (const o of late) {
            const out = ignored.some((x) => x.id === o.id);
            // Ötekiler gelmeyecek sayıldıysa listedeki öneri zaten onlarsızdır; bunun ekleyeceği yoksa söylenmez.
            const now = out ? (counted?.quantity ?? 0) : (s?.quantity ?? 0);
            if (!out && without.quantity <= now) continue;
            const row = overdue.get(o.id) ?? { id: o.id, no: o.no, supplierId: o.supplierId, expectedDate: o.expectedDate, orderDate: o.orderDate, days: o.days, sent: o.sent, delayDays: habits.get(o.supplierId)?.delayDays ?? 0, ignored: out, items: [] };
            row.items.push({ product: { id: p.id, name: p.name }, unit: unit.abbreviation, quantity: round(o.quantity), runsOut, needed: without.quantity, suggested: now, alsoLate: late.filter((x) => x.id !== o.id && (out || !ignored.some((i) => i.id === x.id))).map((x) => x.no).sort(), listed: !!s });
            overdue.set(o.id, row);
          }
        }
      }
      if (!s) continue;
      const draft = draftOf.get(p.id);
      const deviations = [...s.deviations];
      if (draft) deviations.push(`Taslak siparişte zaten ${draft.quantity.toLocaleString('tr-TR', { maximumFractionDigits: 2 })} ${unit.abbreviation} var (${[...new Set(draft.orders)].join(', ')}); onaylanmadığı için hesaba katılmadı.`);
      if (max && s.daysCovered !== null && s.daysCovered > LONG_COVER_DAYS) deviations.push(t(lang, 'Azami seviye ({miktar} {birim}) bu tüketimle {gun} gün yeter; miktarı ve seviyeyi gözden geçirin.', { miktar: max.toLocaleString(lang === 'ar' ? 'ar-u-nu-latn' : intlLocale(lang), { maximumFractionDigits: 2 }), birim: unit.abbreviation, gun: s.daysCovered }));
      const agreed = supplier ? book.on(supplier.id, p.id, today) : null;
      const agreedPrice = agreed && priceIn(agreed, units, p.unitId);
      // Siparişe yazılacak fiyatla aynı: anlaşma varsa o, yoksa son alış.
      const unitCost = agreedPrice ? Number(agreedPrice) : p.lastCost ? Number(p.lastCost) : null;
      // Gelmeyecek sayılan sipariş önerilen tedarikçininse aynı yere yazmamak için başkası gösterilir.
      const other = !timing.risk?.faster && ignored.some((o) => o.supplierId === supplier?.id)
        ? reliable.filter((o) => o.supplierId !== supplier?.id).map((o) => ({ ...o, arrival: arrivalOf(today, scheduleOf(o.supplierId), habits.get(o.supplierId) ?? null) })).sort((a, b) => (a.arrival ?? '9999').localeCompare(b.arrival ?? '9999') || (a.basePrice ?? Infinity) - (b.basePrice ?? Infinity))[0]
        : undefined;
      items.push({
        ...timing,
        alternative: other ? { supplier: { id: other.supplierId, name: activeSupplier.get(other.supplierId)!.name }, arrival: other.arrival, unitPrice: seesPrices ? other.basePrice : null } : null,
        product: { id: p.id, name: p.name, code: p.code },
        unit: { id: unit.id, abbreviation: unit.abbreviation },
        supplier: supplier ? { id: supplier.id, name: supplier.name } : null,
        stock: levelOf.get(p.id) ?? 0,
        incoming,
        /** Gelmeyecek sayılan siparişler; gelirlerse fazla mal olur. */
        withoutOrders: ignored.map((o) => ({ id: o.id, no: o.no, quantity: round(o.quantity) })),
        requested: Math.round((requestedOf.get(p.id)?.quantity ?? 0) * 10000) / 10000,
        requestNos: [...(requestedOf.get(p.id)?.nos ?? [])].filter(Boolean).sort(),
        critical,
        max,
        dailyUse: dailyUseOf(usedOf.get(p.id) ?? 0, days),
        deliveryDate: delivery.first,
        ...s,
        deviations,
        unitCost: seesPrices ? unitCost : null,
        priceSource: !seesPrices || unitCost === null ? null : agreedPrice ? ('AGREEMENT' as const) : ('LAST_COST' as const),
        /** Bugün en ucuz fiyatı veren tedarikçi (stok birimi başına kuruş). */
        bestOffer: seesPrices && best ? { supplier: { id: best.supplierId, name: activeSupplier.get(best.supplierId)!.name }, unitPrice: best.basePrice, offerCount: offers.length } : null,
        estimatedAmount: seesPrices && unitCost !== null ? Math.round(unitCost * s.quantity) : null,
      });
    }
    // Boşluğu kapatacak miktarı başka şube verebilir mi: bir kez, bütün riskli ürünler için.
    const risky = items.filter((i) => i.risk);
    if (risky.length) {
      const help = await shortageOf(tx, access, branch, warehouse.id, dec(1), false, risky.map((i) => ({ productId: i.product.id, need: dec(i.risk!.quantity), have: ZERO })), await blockedStock(tx, risky.map((i) => i.product.id)), { elsewhere: true });
      for (const i of risky) {
        const source = help.sources.find((x) => x.productId === i.product.id);
        i.risk!.warehouse = source?.warehouse ?? null;
        i.risk!.transfer = source?.transfer ?? null;
      }
      // Öteki şubeden onaylanmış, daha yola çıkmamış kendi talebi: günü belli değil ama gelecek.
      const asks = await tx.stockProductRequest.findMany({ where: { branchId: branch.id, supplyBranchId: { not: branch.id }, supplyBusinessId: warehouse.businessId, status: { in: ['APPROVED', 'PARTIAL'] } }, select: { id: true, documentNo: true } });
      const askLines = asks.length ? await tx.stockProductRequestLine.findMany({ where: { requestId: { in: asks.map((r) => r.id) }, productId: { in: risky.map((i) => i.product.id) } } }) : [];
      for (const i of risky) {
        const mine = askLines.filter((l) => l.productId === i.product.id && lineRemaining(l).gt(0));
        const quantity = mine.reduce((s, l) => s.add(convertQuantity(lineRemaining(l), units.get(l.unitId)!, units.get(i.unit.id)!)), ZERO);
        if (mine.length) i.risk!.requested = { quantity: Number(quantity), nos: asks.filter((r) => mine.some((l) => l.requestId === r.id)).map((r) => r.documentNo).sort() };
      }
    }
    const lateSuppliers = new Map(overdue.size ? (await tx.ledgerParty.findMany({ where: { id: { in: [...new Set([...overdue.values()].map((o) => o.supplierId))] } }, select: { id: true, name: true } })).map((s) => [s.id, s.name]) : []);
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
      // Öneri çıkmaması "stok yeterli" demek değildir: bu şubede kritik seviyesi girilmemiş ürün sayısı da döner.
      ...levelCoverage(considered.map((p) => levelState(p, [{ override: levelOverrides.get(levelKey(branch.id, p.id)), carried: true }]))),
      /** Günü geçtiği halde yolda sayılan siparişler; ürünü öneriden düşüren ya da miktarı azaltan. */
      overdue: [...overdue.values()]
        .map(({ supplierId, ...o }) => ({ ...o, items: o.items.sort((a, b) => (a.runsOut ?? '9999').localeCompare(b.runsOut ?? '9999')), supplier: { id: supplierId, name: lateSuppliers.get(supplierId) ?? '' } }))
        .sort((a, b) => firstOut(a).localeCompare(firstOut(b)) || b.days - a.days || a.no.localeCompare(b.no)),
      items,
      suppliers: [...groups.values()].map((g) => ({ ...g, belowMinimum: g.amount !== null && g.minOrderAmount !== null && g.amount < g.minOrderAmount })),
    };
  }

  /** Bugün sipariş verilse mal gelmeden biter mi; bitiyorsa daha erken getirecek tedarikçi. */
  private risk(i: {
    today: string;
    supplierId: string | null;
    stock: number;
    daily: number;
    whole: boolean;
    coming: OpenOrder[];
    offers: { supplierId: string; basePrice: number | null }[];
    habits: Map<string, Habit>;
    scheduleOf: (id: string) => { weekdays: number[]; leadDays: number } | null;
    nameOf: (id: string) => string;
    seesPrices: boolean;
  }) {
    const habit = (i.supplierId && i.habits.get(i.supplierId)) || null;
    const arrivalFrom = (id: string) => arrivalOf(i.today, i.scheduleOf(id), i.habits.get(id) ?? null);
    const expectedArrival = i.supplierId ? arrivalFrom(i.supplierId) : null;
    const delivery = { habit, expectedArrival };
    if (!expectedArrival) return { ...delivery, risk: null };
    // Günü geçmiş ya da yazılmamış açık siparişin ne zaman geleceği bilinmez: takvime konmaz, ayrıca söylenir.
    const dated = i.coming.filter((o) => o.expectedDate && o.expectedDate >= i.today);
    const arrivals: Arrival[] = dated.map((o) => ({ day: addDays(o.expectedDate!, i.habits.get(o.supplierId)?.delayDays ?? 0), quantity: o.quantity }));
    const day = runsOutOn(i.today, expectedArrival, i.stock, i.daily, arrivals);
    if (!day) return { ...delivery, risk: null };
    const gapDays = dayDiff(day, expectedArrival);
    const faster = i.offers
      .filter((o) => o.supplierId !== i.supplierId)
      .flatMap((o) => { const arrival = arrivalFrom(o.supplierId); return arrival && arrival < expectedArrival ? [{ ...o, arrival }] : []; })
      // Bitmeden getirenler arasında ucuz olan; yoksa en erken getiren.
      .sort((a, b) => Number(b.arrival <= day) - Number(a.arrival <= day) || (a.arrival <= day ? 0 : a.arrival.localeCompare(b.arrival)) || (a.basePrice ?? Infinity) - (b.basePrice ?? Infinity) || a.arrival.localeCompare(b.arrival))[0];
    return {
      ...delivery,
      risk: {
        day,
        gapDays,
        /** Boşlukta gereken miktar (stok birimi). */
        quantity: i.whole ? Math.ceil(i.daily * gapDays - 1e-6) : Math.ceil(i.daily * gapDays * 100 - 1e-6) / 100,
        uncounted: i.coming.filter((o) => !dated.includes(o)).map(({ id, no, quantity, expectedDate }) => ({ id, no, quantity: Math.round(quantity * 10_000) / 10_000, expectedDate })),
        faster: faster ? { supplier: { id: faster.supplierId, name: i.nameOf(faster.supplierId) }, arrival: faster.arrival, unitPrice: i.seesPrices ? faster.basePrice : null } : null,
        warehouse: null as ShortSource['warehouse'],
        transfer: null as ShortSource['transfer'],
        requested: null as { quantity: number; nos: string[] } | null,
      },
    };
  }

  /** Seçilen önerilerden tedarikçi başına birer taslak sipariş. */
  orderFromSuggestions(access: Access, dto: SuggestionOrderDto, source: 'SUGGESTION' | 'REQUEST' = 'SUGGESTION', note?: (tx: Tx) => Promise<string | null>) {
    const request = requestKey(access, ['purchase-suggestion', source], dto);
    return refuseReused(request, this.db.run(access, async (tx) => {
      requireAny(access, ['STOCK_MANAGE']);
      const { warehouse } = await coveredWarehouse(tx, access, dto.warehouseId, ['STOCK_MANAGE'], { active: true });
      if (request && (await seenRequest(tx, access, request))) {
        const ids = [...new Set(dto.lines.map((l) => l.supplierId))].map((_, i) => requestRowId(request, i));
        return { orders: await this.purchasing.repeatedOrders(tx, access, ids), duplicate: true };
      }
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
        created.push(await this.purchasing.createOrderIn(tx, access, name, { warehouseId: warehouse.id, supplierId, lines, note: note ? await note(tx) : null }, source, ['STOCK_MANAGE'], request && { id: requestRowId(request, created.length), request: created.length ? undefined : request }));
      }
      return { orders: await this.purchasing.orderViews(tx, access, created) };
    }));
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

  private async scoreRows(tx: Tx, access: Access, q: PeriodQueryDto, supplierId?: string) {
    requireAny(access, ['STOCK_VIEW', 'STOCK_MANAGE']);
    const branches = await visibleBranches(tx, access, ['STOCK_VIEW', 'STOCK_MANAGE'], { businessId: q.businessId, branchId: q.branchId, includeArchived: true });
    const range = resolveRange(q.from, q.to, stockReportDay(branches), 90);
    const orders = await tx.purchaseOrder.findMany({
      where: { branchId: { in: branches.map((b) => b.id) }, status: { notIn: ['DRAFT', 'CANCELLED'] }, orderDate: { gte: range.from, lte: range.to }, ...(supplierId && { supplierId }) },
      include: SCORE_INCLUDE,
    });
    const units = await unitMap(tx);
    const products = await tx.stockProduct.findMany({ where: { id: { in: [...new Set(orders.flatMap((o) => o.lines.map((l) => l.productId)))] } }, select: { id: true, unitId: true } });
    const baseOf = new Map(products.map((p) => [p.id, p.unitId]));
    const suppliers = await tx.ledgerParty.findMany({ where: { id: { in: [...new Set(orders.map((o) => o.supplierId))] } }, select: { id: true, name: true } });
    const today = new Map(branches.map((b) => [b.id, todayIn(b.tz)]));
    const bySupplier = new Map<string, { score: ScoreOrder[]; ordered: number; received: number; orderedUnpriced: number; receivedUnpriced: number; open: number; overdue: number; unmatched: number; diffMatches: number; rejected: number }>();
    for (const o of orders) {
      const g = bySupplier.get(o.supplierId) ?? { score: [], ordered: 0, received: 0, orderedUnpriced: 0, receivedUnpriced: 0, open: 0, overdue: 0, unmatched: 0, diffMatches: 0, rejected: 0 };
      for (const m of o.matches) if (m.quantityDiff || m.priceDiff) g.diffMatches += 1;
      g.score.push(scoreOrderOf(o, units, baseOf));
      g.ordered += o.totalAmount;
      g.orderedUnpriced += unpricedLines(o.lines);
      g.receivedUnpriced += o.receipts.reduce((s, r) => s + unpricedLines(r.lines.filter((l) => l.quantity.gt(0))), 0);
      g.received += o.receipts.reduce((s, r) => s + r.lines.reduce((t, l) => t + (l.unitPrice === null ? 0 : Math.round(Number(l.quantity) * Number(linePrice(l)))), 0), 0);
      for (const r of o.receipts) g.rejected += rejectedAmount(r.lines);
      const st = o.status as OrderStatus;
      if (OPEN_ORDER.includes(st)) {
        g.open += 1;
        if (o.expectedDate && iso(o.expectedDate) < (today.get(o.branchId) ?? '')) g.overdue += 1;
      }
      if (['PARTIAL', 'RECEIVED', 'CLOSED'].includes(st) && !o.matches.length && !o.invoiceLinks.length && !refusedOnly(o.receipts)) g.unmatched += 1;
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
      /** Fiyatı girilmemiş satır sayıları; tutarlar bu satırları içermez. */
      orderedUnpricedCount: seesPrices ? g.orderedUnpriced : null,
      receivedUnpricedCount: seesPrices ? g.receivedUnpriced : null,
      /** Teslimde geri çevrilen malın tutarı (fiyatı bilinen satırlar). */
      rejectedAmount: seesPrices ? g.rejected : null,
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

  /** Bir tedarikçinin karnesi, dönemdeki son teslimatları ve geri çevirme nedenleri. */
  supplierCard(access: Access, supplierId: string, q: PeriodQueryDto) {
    return this.db.run(access, async (tx) => {
      const { range, rows, scoreAlert } = await this.scoreRows(tx, access, q, supplierId);
      const branches = await visibleBranches(tx, access, ['STOCK_VIEW', 'STOCK_MANAGE'], { businessId: q.businessId, branchId: q.branchId, includeArchived: true });
      const supplier = await tx.ledgerParty.findFirst({ where: { id: supplierId, isSupplier: true, businessId: { in: [...new Set(branches.map((b) => b.businessId))] } }, select: { id: true, name: true } });
      if (!supplier) throw new NotFoundException('Tedarikçi bulunamadı.');
      const inPeriod = { status: 'ACTIVE', branchId: { in: branches.map((b) => b.id) }, receiptDate: { gte: dbDay(range.from), lte: dbDay(range.to) }, order: { supplierId } };
      const receipts = await tx.purchaseReceipt.findMany({
        where: inPeriod,
        include: { lines: { orderBy: { id: 'asc' } }, order: { select: { id: true, number: true, orderDate: true, expectedDate: true, lines: { select: { id: true, unitId: true } } } } },
        orderBy: [{ receiptDate: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
        take: DELIVERY_LIMIT,
      });
      const rejects = await tx.purchaseReceiptLine.findMany({ where: { rejectedQuantity: { gt: 0 }, receipt: inPeriod }, select: { rejectReason: true, rejectedQuantity: true, unitPrice: true, exactUnitPrice: true } });
      const units = await unitMap(tx);
      const products = new Map((await tx.stockProduct.findMany({ where: { id: { in: [...new Set(receipts.flatMap((r) => r.lines.map((l) => l.productId)))] } }, select: { id: true, name: true } })).map((p) => [p.id, p.name]));
      const why = await this.supplierWhy(tx, branches, supplier.id, range, rows[0]?.overdueOrders ?? 0, units);
      const byReason = new Map<string, typeof rejects>();
      for (const r of rejects) byReason.set(r.rejectReason!, [...(byReason.get(r.rejectReason!) ?? []), r]);
      return {
        range,
        supplier,
        scoreAlert,
        /** Dönemde siparişi yoksa null. */
        card: rows[0] ?? null,
        ...why,
        rejectReasons: [...byReason].map(([reason, list]) => ({ reason, lines: list.length, amount: rejectedAmount(list) })).sort((a, b) => b.lines - a.lines || (a.reason < b.reason ? -1 : 1)),
        deliveries: receipts.map((r) => {
          const day = iso(r.receiptDate), expected = r.order.expectedDate && iso(r.order.expectedDate);
          return {
            id: r.id,
            receiptDate: day,
            order: { id: r.order.id, no: orderNo(r.order.number), orderDate: iso(r.order.orderDate), expectedDate: expected },
            branch: { id: r.branchId, name: branches.find((b) => b.id === r.branchId)?.name ?? '' },
            receivedByName: r.receivedByName,
            late: expected ? day > expected : null,
            acceptedLines: r.lines.filter((l) => l.quantity.gt(0)).length,
            acceptedAmount: r.lines.reduce((s, l) => s + Math.round(Number(l.quantity) * Number(linePrice(l) ?? 0)), 0),
            rejectedAmount: rejectedAmount(r.lines),
            rejected: r.lines.filter((l) => l.rejectedQuantity.gt(0)).map((l) => ({
              product: { id: l.productId, name: products.get(l.productId) ?? '' },
              quantity: Number(l.rejectedQuantity),
              unit: units.get(r.order.lines.find((x) => x.id === l.orderLineId)?.unitId ?? '')?.abbreviation ?? '',
              reason: l.rejectReason,
            })),
          };
        }),
      };
    });
  }

  /**
   * Karnenin nedeni: önceki aynı uzunluktaki döneme göre değişenler ve sorunun
   * geldiği ürünler. Başka tedarikçi yalnız görünen şubelerin siparişlerinden aranır.
   */
  private async supplierWhy(tx: Tx, branches: Awaited<ReturnType<typeof visibleBranches>>, supplierId: string, range: { from: string; to: string }, overdue: number, units: Awaited<ReturnType<typeof unitMap>>) {
    const span = dayDiff(range.from, range.to) + 1;
    const previous = { from: addDays(range.from, -span), to: addDays(range.from, -1) };
    const where = (from: string) => ({ branchId: { in: branches.map((b) => b.id) }, status: { notIn: ['DRAFT', 'CANCELLED'] }, orderDate: { gte: dbDay(from), lte: dbDay(range.to) } });
    const orders = await tx.purchaseOrder.findMany({ where: { ...where(previous.from), supplierId }, include: SCORE_INCLUDE });
    const productIds = [...new Set(orders.flatMap((o) => o.lines.map((l) => l.productId)))];
    const products = new Map((await tx.stockProduct.findMany({ where: { id: { in: productIds } }, select: { id: true, name: true, unitId: true } })).map((p) => [p.id, p]));
    const baseOf = new Map([...products.values()].map((p) => [p.id, p.unitId]));
    const [now, before] = [orders.filter((o) => iso(o.orderDate) >= range.from), orders.filter((o) => iso(o.orderDate) < range.from)];
    const score = (list: typeof orders) => list.map((o) => scoreOrderOf(o, units, baseOf));
    const today = stockReportDay(branches);
    const own = now.flatMap((o) => productLinesOf(o, units, baseOf));
    const suspects = productProblems(own, [], today).map((p) => p.productId);
    // Arşivlenen tedarikçiden artık alınamaz; seçenek olarak gösterilmez.
    const active = suspects.length ? (await tx.ledgerParty.findMany({ where: { businessId: { in: [...new Set(branches.map((b) => b.businessId))] }, isSupplier: true, archivedAt: null, id: { not: supplierId } }, select: { id: true } })).map((s) => s.id) : [];
    const rivals = active.length
      ? await tx.purchaseOrder.findMany({ where: { ...where(range.from), supplierId: { in: active }, lines: { some: { productId: { in: suspects } } } }, include: { lines: { where: { productId: { in: suspects } } }, receipts: { where: { status: 'ACTIVE' }, include: { lines: { where: { productId: { in: suspects } } } } } } })
      : [];
    const problems = productProblems(own, rivals.flatMap((o) => productLinesOf(o, units, baseOf)), today);
    const shown = problems.slice(0, PROBLEM_LIMIT);
    const names = new Map((await tx.ledgerParty.findMany({ where: { id: { in: shown.flatMap((p) => (p.alternative ? [p.alternative.supplierId] : [])) } }, select: { id: true, name: true } })).map((s) => [s.id, s.name]));
    return {
      change: { previous, overdue, ...changesOf(score(now), score(before), overdue) },
      problems: {
        total: problems.length,
        items: shown.map(({ productId, alternative, cases, ...p }) => ({
          product: { id: productId, name: products.get(productId)?.name ?? '' },
          ...p,
          cases: cases.slice(0, CASE_LIMIT),
          alternative: alternative && { supplier: { id: alternative.supplierId, name: names.get(alternative.supplierId) ?? '' }, orders: alternative.orders, pricePct: alternative.pricePct },
        })),
      },
    };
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
      const sum = (k: 'orderedAmount' | 'receivedAmount' | 'orderedUnpricedCount' | 'receivedUnpricedCount') => (rows.some((r) => r[k] !== null) ? rows.reduce((s, r) => s + (r[k] ?? 0), 0) : null);
      return {
        range,
        orderedAmount: sum('orderedAmount'),
        receivedAmount: sum('receivedAmount'),
        orderedUnpricedCount: sum('orderedUnpricedCount'),
        receivedUnpricedCount: sum('receivedUnpricedCount'),
        openOrders: rows.reduce((s, r) => s + r.openOrders, 0),
        overdueOrders: rows.reduce((s, r) => s + r.overdueOrders, 0),
        unmatchedOrders: rows.reduce((s, r) => s + r.unmatchedOrders, 0),
        pendingRequests,
        approvedRequests,
        draftOrders: drafts,
        topSuppliers: rows.slice(0, 5).map((r) => ({ supplier: r.supplier, orderedAmount: r.orderedAmount, orderedUnpricedCount: r.orderedUnpricedCount, score: r.score, grade: r.grade })),
        attention: rows.filter((r) => r.grade === 'C' || r.grade === 'D').map((r) => ({ supplier: r.supplier, score: r.score, grade: r.grade, late: r.late, shortOrders: r.shortOrders })),
      };
    });
  }

  /**
   * Daha ucuza alabilirdiniz: dönemin mal girişleri, o gün başka tedarikçiden
   * alınabilecek fiyatla kıyaslanır. Yalnız görülebilen şubelerin alışları okunur.
   */
  savings(access: Access, q: PeriodQueryDto) {
    requireAny(access, PRICE_READERS);
    return this.db.run(access, async (tx) => {
      const seen = await visibleBranches(tx, access, PRICE_READERS, { businessId: q.businessId, branchId: q.branchId, includeArchived: true });
      // İşletme seçilmediyse bütünüyle arşivlenen işletme sorulmaz: başka para birimi bugünün hesabını durdurmasın.
      const live = new Set(seen.filter((b) => !b.archived).map((b) => b.businessId));
      const branches = q.businessId || q.branchId || !live.size ? seen : seen.filter((b) => live.has(b.businessId));
      // Şube seçilse de kıyas, işletmenin görülebilen öbür şubelerinin alışlarını da kullanır.
      const peers = q.branchId ? await visibleBranches(tx, access, PRICE_READERS, { businessId: branches[0]?.businessId, includeArchived: true }) : branches;
      const range = resolveRange(q.from, q.to, stockReportDay(branches), 90, 366);
      const businessIds = [...new Set(branches.map((b) => b.businessId))];
      const businesses = await tx.business.findMany({ where: { id: { in: businessIds } }, select: { currency: true } });
      const currencies = [...new Set(businesses.map((b) => b.currency))].sort();
      if (currencies.length > 1) throw new MixedCurrencyException(currencies);
      const head = { range: { from: iso(range.from), to: iso(range.to) }, lookbackDays: LOOKBACK_DAYS };
      type Row = { id: string; entry_id: string; branch_id: string; business_id: string; product_id: string; supplier_id: string | null; supplier_name: string | null; day: string; brand: string | null; quantity: number; cost: number };
      const rows = peers.length
        ? await tx.$queryRaw<Row[]>(Prisma.sql`
            SELECT l.id, l.entry_id, e.branch_id, e.business_id, l.product_id, e.supplier_id, e.supplier_name, to_char(e.entry_date, 'YYYY-MM-DD') AS day, l.brand, l.base_quantity::float8 AS quantity, l.base_cost::float8 AS cost
            FROM stock_entry_lines l JOIN stock_entries e ON e.id = l.entry_id
            WHERE e.status = 'ACTIVE' AND l.base_cost > 0 AND e.branch_id = ANY(${peers.map((b) => b.id)}::uuid[])
              AND e.entry_date BETWEEN ${new Date(range.from.getTime() - LOOKBACK_DAYS * 86_400_000)} AND ${range.to}`)
        : [];
      // Elle girişte tedarikçi yalnız ad olarak yazılır; aynı adlı kart onun yerine geçer.
      const parties = await tx.ledgerParty.findMany({ where: { businessId: { in: businessIds } }, select: { id: true, name: true, businessId: true, archivedAt: true, isSupplier: true }, orderBy: [{ archivedAt: { sort: 'desc', nulls: 'first' } }, { createdAt: 'asc' }] });
      const byId = new Map(parties.map((p) => [p.id, p]));
      const byName = new Map<string, string>();
      for (const p of parties) if (!byName.has(`${p.businessId}|${nameKey(p.name)}`)) byName.set(`${p.businessId}|${nameKey(p.name)}`, p.id);
      const lines = rows.map((r) => {
        const written = r.supplier_name?.trim() ?? '';
        const key = `${r.business_id}|${nameKey(written)}`;
        const supplier = r.supplier_id ?? (written ? (byName.get(key) ?? key) : null);
        return { id: r.id, entryId: r.entry_id, branchId: r.branch_id, line: { productId: r.product_id, supplier, supplierName: (supplier && byId.get(supplier)?.name) || written, day: r.day, brand: r.brand?.trim() ? nameKey(r.brand) : null, quantity: r.quantity, cost: r.cost } };
      });
      const own = new Set(branches.map((b) => b.id));
      const inRange = lines.filter((l) => own.has(l.branchId) && l.line.day >= head.range.from);
      // Geri giden mala ödenmiş sayılmaz; ödenen fiyat yine seçenektir.
      const returned = await returnedOf(tx, [...new Set(inRange.map((l) => l.entryId))]);
      const bought = inRange.map((l) => ({ ...l.line, quantity: Math.round((l.line.quantity - (returned.get(l.id) ?? 0)) * 10_000) / 10_000 }));
      // Arşivlenen tedarikçiden artık alınamaz; seçenek olarak gösterilmez.
      const history = lines.map((l) => l.line).filter((l) => !l.supplier || !byId.get(l.supplier)?.archivedAt);
      const productIds = [...new Set(bought.map((l) => l.productId))];
      const [units, book, products] = [await unitMap(tx), await loadPriceBook(tx, { businessIds, productIds }), await tx.stockProduct.findMany({ where: { id: { in: productIds } }, select: { id: true, name: true, unitId: true, displayUnitId: true } })];
      const productOf = new Map(products.map((p) => [p.id, p]));
      const result = savings(bought, history, (productId, day) =>
        book.offers(productId, day).flatMap((o) => {
          const party = byId.get(o.supplierId);
          const cost = priceIn(o, units, productOf.get(productId)!.unitId);
          return party && !party.archivedAt && party.isSupplier && cost ? [{ supplier: o.supplierId, supplierName: party.name, cost: Number(cost) }] : [];
        }),
      );
      return {
        ...head,
        currency: currencies[0] ?? null,
        ...result,
        items: result.items.map(({ productId, quantity, example, ...r }) => {
          const p = productOf.get(productId)!;
          const base = units.get(p.unitId)!;
          const shown = (p.displayUnitId && units.get(p.displayUnitId)?.family === base.family && units.get(p.displayUnitId)) || base;
          const price = (cost: number) => Number(convertUnitPrice(dec(cost), base, shown).toDecimalPlaces(4));
          const { supplier, ...alternative } = example.alternative;
          return { ...r, product: { id: p.id, name: p.name }, unit: shown.abbreviation, quantity: Number(convertQuantity(dec(quantity), base, shown)), example: { ...example, cost: price(example.cost), alternative: { ...alternative, supplierId: byId.has(supplier) ? supplier : null, cost: price(alternative.cost) } } };
        }),
      };
    });
  }

  scorecardExport(access: Access, q: PeriodQueryDto, lang: Lang = 'tr'): Promise<ExportFile> {
    return this.db.run(access, async (tx) => {
      const { range, rows } = await this.scoreRows(tx, access, q);
      type R = (typeof rows)[number];
      const cols: CsvColumn<R>[] = [
        { header: t(lang, 'Tedarikçi'), value: (r) => r.supplier.name },
        { header: t(lang, 'Sipariş'), value: (r) => r.orders },
        { header: t(lang, 'Sipariş tutarı (TL)'), value: (r) => tl(r.orderedAmount) },
        { header: t(lang, 'Teslim alınan (TL)'), value: (r) => tl(r.receivedAmount) },
        { header: t(lang, 'Zamanında (%)'), value: (r) => pct(r.onTimeRate) },
        { header: t(lang, 'Geç teslim'), value: (r) => r.late },
        { header: t(lang, 'Karşılama (%)'), value: (r) => pct(r.fillRate) },
        { header: t(lang, 'Eksik teslimli sipariş'), value: (r) => r.shortOrders },
        { header: t(lang, 'Ort. fiyat sapması (%)'), value: (r) => (r.avgPriceDeviationPermille === null ? '' : r.avgPriceDeviationPermille / 10) },
        { header: t(lang, 'Ort. teslim süresi (gün)'), value: (r) => r.avgLeadDays ?? '' },
        { header: t(lang, 'Açık sipariş'), value: (r) => r.openOrders },
        { header: t(lang, 'Geciken'), value: (r) => r.overdueOrders },
        { header: t(lang, 'Faturası eşlenmemiş'), value: (r) => r.unmatchedOrders },
        { header: t(lang, 'Puan'), value: (r) => r.score ?? '' },
        { header: t(lang, 'Not'), value: (r) => r.grade ?? '' },
        { header: t(lang, 'Geri çevrilen (%)'), value: (r) => pct(r.rejectRate) },
        { header: t(lang, 'Geri çevrilen (TL)'), value: (r) => tl(r.rejectedAmount) },
      ];
      return exportFile(`tedarikci-karnesi_${range.from}_${range.to}`, 'Tedarikçi karnesi', q.format, cols, rows, { from: range.from, to: range.to }, lang);
    });
  }

  async ordersExport(access: Access, q: OrderQueryDto, lang: Lang = 'tr'): Promise<ExportFile> {
    {
      const res = await this.purchasing.orders(access, q);
      type R = (typeof res.items)[number];
      const cols: CsvColumn<R>[] = [
        { header: t(lang, 'Sipariş no'), value: (r) => r.no },
        { header: t(lang, 'Tarih'), value: (r) => r.orderDate },
        { header: t(lang, 'Tedarikçi'), value: (r) => r.supplier.name },
        { header: t(lang, 'Şube'), value: (r) => r.branch.name },
        { header: t(lang, 'Depo'), value: (r) => r.warehouse.name },
        { header: t(lang, 'Durum'), value: (r) => t(lang, r.statusLabel) },
        { header: t(lang, 'Kaynak'), value: (r) => t(lang, r.sourceLabel) },
        { header: t(lang, 'Beklenen teslim'), value: (r) => r.expectedDate ?? '' },
        { header: t(lang, 'Gecikti'), value: (r) => (r.overdue ? t(lang, 'Evet') : '') },
        { header: t(lang, 'Tutar (TL, KDV hariç)'), value: (r) => tl(r.totalAmount) },
        { header: t(lang, 'Teslim alınan (TL)'), value: (r) => tl(r.receivedAmount) },
        { header: t(lang, 'Fiyatsız satır'), value: (r) => r.unpricedCount ?? '' },
        { header: t(lang, 'Fatura'), value: (r) => [...new Set([...r.matches, ...r.invoiceLinks].map((m) => m.documentNo))].join(', ') },
        { header: t(lang, 'Fatura farkı'), value: (r) => (r.matches.some((m) => m.quantityDiff || m.priceDiff) ? t(lang, 'Var') : '') },
        { header: t(lang, 'Oluşturan'), value: (r) => r.createdByName },
        { header: t(lang, 'Onaylayan'), value: (r) => r.approvedByName ?? '' },
      ];
      return exportFile(`satin-alma-siparisleri_${todayIn('Europe/Istanbul')}`, 'Siparişler', q.format, cols, res.items, { count: res.items.length }, lang);
    }
  }

  // ---------------------------------------------------------------------------
  // Sipariş belgesi ve tedarikçiye mesaj
  // ---------------------------------------------------------------------------

  /** Siparişin gideceği adres: teslim takvimindeki sipariş adresi, yoksa cari kartındaki. */
  async supplierEmail(tx: Tx, businessId: string, supplierId: string): Promise<string | null> {
    const schedule = await tx.supplierDeliverySchedule.findUnique({ where: { businessId_supplierId: { businessId, supplierId } }, select: { email: true } });
    return schedule?.email || (await tx.ledgerParty.findUnique({ where: { id: supplierId }, select: { email: true } }))?.email || null;
  }

  private async document(tx: Tx, access: Access, id: string) {
    const view = await this.purchasing.orderDetailIn(tx, access, id);
    const business = await tx.business.findUnique({ where: { id: view.businessId }, select: { name: true, timezone: true } });
    const supplier = await tx.ledgerParty.findUnique({ where: { id: view.supplier.id }, select: { name: true, taxId: true, taxOffice: true, address: true, city: true, phone: true, email: true, contactName: true } });
    return { view, business, supplier };
  }

  async pdf(access: Access, id: string, lang: Lang = 'tr'): Promise<ExportFile> {
    return this.db.run(access, async (tx) => {
      const { view, business, supplier } = await this.document(tx, access, id);
      const pdf = new PdfReport({
        title: t(lang, 'Satın alma siparişi {no}', { no: view.no }),
        subtitle: business?.name ?? '',
        meta: [
          [t(lang, 'Tedarikçi'), supplier?.name ?? view.supplier.name],
          ...(supplier?.taxId ? ([[t(lang, 'Vergi no'), `${supplier.taxOffice ? `${supplier.taxOffice} / ` : ''}${supplier.taxId}`]] as [string, string][]) : []),
          [t(lang, 'Teslim yeri'), `${view.branch.name} · ${view.warehouse.name}`],
          [t(lang, 'Sipariş tarihi'), pdfDate(view.orderDate)],
          [t(lang, 'Beklenen teslim'), view.expectedDate ? pdfDate(view.expectedDate) : t(lang, 'Belirtilmedi')],
          [t(lang, 'Durum'), t(lang, view.statusLabel)],
        ],
        footerNote: t(lang, 'Tutarlar KDV hariçtir'),
        generatedAt: new Date(),
        timeZone: business?.timezone ?? 'Europe/Istanbul',
      });
      type L = (typeof view.lines)[number];
      const prices = view.totalAmount !== null;
      pdf.table<L>(
        [
          { header: t(lang, 'Ürün'), width: prices ? 200 : 300, value: (l) => l.product.name },
          { header: t(lang, 'Kod'), width: 60, value: (l) => l.product.code },
          { header: t(lang, 'Miktar'), width: 70, align: 'right', value: (l) => `${l.quantity.toLocaleString('tr-TR', { maximumFractionDigits: 4 })} ${l.unit.abbreviation}` },
          ...(prices
            ? [
                { header: t(lang, 'Birim fiyat'), width: 80, align: 'right' as const, value: (l: L) => (l.unitPrice === null ? '' : unitMoney(l.unitPrice)) },
                { header: t(lang, 'Tutar'), width: 80, align: 'right' as const, value: (l: L) => (l.lineTotal === null ? '' : pdfMoney(l.lineTotal)) },
              ]
            : []),
        ],
        view.lines,
        { totals: prices ? [t(lang, 'Toplam'), '', '', '', pdfMoney(view.totalAmount ?? 0)] : undefined, empty: t(lang, 'Satır yok') },
      );
      if (view.unpricedCount) pdf.paragraph(unpricedNote(lang, view.unpricedCount));
      if (view.note) {
        pdf.heading(t(lang, 'Not'));
        pdf.paragraph(view.note);
      }
      if (view.approvedByName) pdf.paragraph(t(lang, 'Onaylayan: {ad}', { ad: view.approvedByName }), { muted: true });
      return { filename: `siparis_${view.no}_${fileSlug(view.supplier.name)}.pdf`, mime: 'application/pdf', body: await pdf.toBuffer(), meta: { orderId: view.id, no: view.no } };
    });
  }

  /** Tedarikçiye gidecek e-posta metni; e-postayla gönderim de bu metni kullanır. */
  message(access: Access, id: string, uiLang: Lang = 'tr') {
    return this.db.run(access, async (tx) => {
      const { view, business, supplier } = await this.document(tx, access, id);
      // Tedarikçiye giden metin işletmenin dilinde; ekrandaki açıklama isteğin dilinde.
      const lang = await accountLanguage(tx, access.accountId);
      const qty = (x: number) => x.toLocaleString('tr-TR', { maximumFractionDigits: 4 });
      const lines = view.lines.map((l, i) => `${i + 1}. ${l.product.name}${l.product.code ? ` (${l.product.code})` : ''}: ${qty(l.quantity)} ${l.unit.abbreviation}${l.unitPrice !== null ? ` × ${unitMoney(l.unitPrice)}` : ''}`);
      const greeting = supplier?.contactName ? t(lang, 'Merhaba {ad},', { ad: supplier.contactName }) : t(lang, 'Merhaba,');
      const body = [
        greeting,
        '',
        t(lang, '{isletme} olarak aşağıdaki ürünleri sipariş ediyoruz.', { isletme: business?.name ?? '' }),
        '',
        t(lang, 'Sipariş no: {no}', { no: view.no }),
        t(lang, 'Teslim yeri: {sube} ({depo})', { sube: view.branch.name, depo: view.warehouse.name }),
        view.expectedDate ? t(lang, 'İstenen teslim tarihi: {tarih}', { tarih: pdfDate(view.expectedDate) }) : t(lang, 'İstenen teslim tarihi: en kısa sürede'),
        '',
        ...lines,
        ...(view.totalAmount !== null ? ['', t(lang, 'Tahmini toplam (KDV hariç): {tutar}', { tutar: pdfMoney(view.totalAmount) })] : []),
        ...(view.unpricedCount ? [unpricedNote(lang, view.unpricedCount)] : []),
        ...(view.note ? ['', t(lang, 'Not: {not}', { not: view.note })] : []),
        '',
        t(lang, 'Lütfen faturada sipariş numarasını belirtin. Teslim edemeyeceğiniz ya da fiyatı değişen ürün varsa bize önceden bildirin.'),
        '',
        t(lang, 'Teşekkürler.'),
      ].join('\n');
      return {
        to: await this.supplierEmail(tx, view.businessId, view.supplier.id),
        subject: t(lang, 'Sipariş {no} · {isletme}', { no: view.no, isletme: business?.name ?? '' }),
        body,
        sent: !!view.sentAt,
        note: t(uiLang, 'Bu metin gönderilmez; kopyalayıp kendi e-postanızdan gönderin, sonra siparişi "gönderildi" olarak işaretleyin.'),
      };
    });
  }
}
