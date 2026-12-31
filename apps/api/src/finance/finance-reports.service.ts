import { carriedView, withCarried } from './carried-collections';
import { carriedOf, posSnapshot, posSystem, storedCarried, undeclaredOf } from './closings.service';
import { Injectable, Logger } from '@nestjs/common';

import { Access, type BranchRef } from '../access/access';
import { addDays, zonedInstant } from '../common/clock';
import { PrismaService, Tx } from '../db/prisma.service';
import { LaborReportService } from '../payroll/labor-report.service';
import { CsvColumn, toCsv } from '../reports/csv';
import { buildXlsx, XlsxCell } from '../timesheet/xlsx';
import {
  bucketKeys,
  bucketLabel,
  bucketOf,
  closingFigures,
  dayOf,
  eachDay,
  EXPENSE_SOURCE_LABEL,
  FinanceBucket,
  FixedCostItem,
  fixedCostsByDay,
  LINE_KIND_LABEL,
  MAX_CHART_RANGE_DAYS,
  LineKind,
  PAYMENT_METHOD_LABEL,
  PaymentMethodKey,
  profitOf,
  ratioPct,
  REVENUE_SOURCE_LABEL,
  revenueSourceChanges,
  RevenueSourceTotals,
  RevenueSource,
  ScheduleKind,
  systemByLine,
  VERDICT_LABEL,
} from './finance';
import { seesCost } from '../stock/cost-access';
import { coveredBranch, dayKey, dbDate, expenseDays, FinBranch, latestToday, mustDay, oneMoney, paymentLines, requireAny, resolveRange, revenueDays, visibleBranches } from './finance-common';
import { tableFile } from './ledger-common';
import { settingsOf } from './finance-setup.service';
import { breakEvenOf, type CostBehavior, costBehaviorOf, movedToFixed, opensWithMonth } from './break-even';
import { profitEffects, profitWhyRange } from './profit-why';
import { BranchDayQueryDto, BreakEvenQueryDto, ProfitQueryDto, ProfitWhyQueryDto, RangeQueryDto, ReportQueryDto } from './finance.dto';
import { t, type Lang } from '../i18n/dictionary';
import { MixedCurrencyException, moneyHead } from '../sales/currency';
import { topChanges } from '../sales/revenue-why.service';
import { labelText } from '../i18n/label-text';

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const CLOSING_STATUS_LABEL: Record<string, string> = { NOT_ENTERED: 'Girilmedi', DRAFT: 'Taslak', SUBMITTED: 'Onay bekliyor', APPROVED: 'Onaylandı', REOPENED: 'Yeniden açıldı' };

export interface ExportFile {
  filename: string;
  mime: string;
  body: string | Buffer;
  meta: Record<string, unknown>;
}

/** Başlıktaki "(TL)" raporun birimiyle yazılır. */
const inCurrency = <C extends { header: string }>(columns: C[], currency: string | null): C[] => columns.map((c) => ({ ...c, header: moneyHead(c.header, currency) }));

const NO_DESCRIPTION = 'Açıklama yok';

/** Giderlerin kategoriye ve açıklamaya göre toplamı; ekran ile Excel aynı hesabı kullanır. */
function expenseSummary(items: { categoryName: string; description: string | null; amount: number }[]) {
  const byCategory = new Map<string, { name: string; amount: number; count: number }>();
  for (const i of items) {
    const c = byCategory.get(i.categoryName) ?? { name: i.categoryName, amount: 0, count: 0 };
    c.amount += i.amount;
    c.count++;
    byCategory.set(i.categoryName, c);
  }
  // t-rapor2: açıklamaya göre dağılım (büyük/küçük harf ve boşluk farkı birleşir; açıklamasız ayrı satır).
  const byDescription = new Map<string, { name: string; amount: number; count: number; categories: Set<string> }>();
  for (const i of items) {
    const text = (i.description ?? '').trim().replace(/\s+/g, ' ');
    const key = text ? text.toLocaleLowerCase('tr') : '';
    const d = byDescription.get(key) ?? { name: text || NO_DESCRIPTION, amount: 0, count: 0, categories: new Set<string>() };
    d.amount += i.amount;
    d.count++;
    d.categories.add(i.categoryName);
    byDescription.set(key, d);
  }
  const total = items.reduce((a, i) => a + i.amount, 0);
  return {
    total,
    byCategory: [...byCategory.values()].sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name, 'tr')).map((c) => ({ ...c, sharePct: ratioPct(c.amount, total) ?? 0 })),
    byDescription: [...byDescription.values()]
      .sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name, 'tr'))
      .map((d) => ({ name: d.name, amount: d.amount, count: d.count, categories: [...d.categories].sort((a, b) => a.localeCompare(b, 'tr')), sharePct: ratioPct(d.amount, total) ?? 0 })),
  };
}

function exportFile<T>(format: 'csv' | 'xlsx' | undefined, base: string, sheet: string, columns: CsvColumn<T>[], rows: T[], meta: Record<string, unknown>, more: { name: string; rows: XlsxCell[][] }[] = []): ExportFile {
  if (format === 'xlsx') {
    const cells: XlsxCell[][] = [columns.map((c) => c.header), ...rows.map((r) => columns.map((c) => c.value(r) as XlsxCell))];
    return { filename: `${base}.xlsx`, mime: XLSX_MIME, body: buildXlsx([{ name: sheet, rows: cells }, ...more]), meta };
  }
  return { filename: `${base}.csv`, mime: 'text/csv; charset=utf-8', body: toCsv(columns, rows), meta };
}

const firstOfMonth = (day: string) => `${day.slice(0, 8)}01`;
/** Sabit maliyet: ödendiyse gerçekleşen tutar, bekliyorsa beklenen tutar. */
const paidOrExpected = (o: { status: string; amount: number; expense: { amount: number; deletedAt: Date | null } | null }) => (o.status === 'PAID' && o.expense && !o.expense.deletedAt ? o.expense.amount : o.amount);
const lastOfMonth = (day: string) => dayOf(new Date(Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)), 0)));

/**
 * Fire (stok zayisi) maliyeti şube-gün bazında. STOCK modülü kapalıysa
 * ya da kişi şubelerin birinde stok değerini göremiyorsa `enabled: false` döner ve özet sütunu gizler. İptal edilen zayi sayılmaz;
 * maliyeti olmayan (alış fiyatı bilinmeyen) kayıt sayıda görünür, tutara girmez.
 */
async function wasteDays(tx: Tx, access: Access, branches: BranchRef[], from: string, to: string) {
  const byDay = new Map<string, { cost: number; count: number; unpriced: number }>();
  if (!access.moduleEnabled('STOCK') || !seesCost(access, branches)) return { enabled: false, byDay };
  if (!branches.length) return { enabled: true, byDay };
  const rows = await tx.stockWaste.findMany({
    where: { branchId: { in: branches.map((b) => b.id) }, status: 'ACTIVE', wasteDate: { gte: dbDate(from), lte: dbDate(to) } },
    select: { branchId: true, wasteDate: true, costAmount: true },
  });
  for (const r of rows) {
    const key = dayKey(r.branchId, dayOf(r.wasteDate));
    const cur = byDay.get(key) ?? { cost: 0, count: 0, unpriced: 0 };
    cur.count += 1;
    if (r.costAmount === null) cur.unpriced += 1;
    else cur.cost += r.costAmount;
    byDay.set(key, cur);
  }
  return { enabled: true, byDay };
}

/** Gider ve kasa raporları: günlük işletme özeti, gider grafiği, kasa kapanış giderleri, tahmini kâr. */
@Injectable()
export class FinanceReportsService {
  private readonly logger = new Logger('FinanceReports');
  now: () => Date = () => new Date();

  constructor(
    private readonly db: PrismaService,
    private readonly labor: LaborReportService,
  ) {}

  private async scope(tx: Tx, access: Access, q: RangeQueryDto, defaultDays: number, maxDays?: number, openOnly = false) {
    const branches = await visibleBranches(tx, access, ['FINANCE_VIEW'], { ...q, includeArchived: !openOnly });
    const today = latestToday(branches, this.now());
    const range = resolveRange(q.from, q.to, today, defaultDays, maxDays);
    return { branches, range, today };
  }

  // -------------------------------------------------------------------------
  // Günlük işletme özeti (M7)
  // -------------------------------------------------------------------------

  private async dailyData(tx: Tx, access: Access, q: RangeQueryDto) {
    const { branches, range } = await this.scope(tx, access, q, 14);
    const ids = branches.map((b) => b.id);
    const revenue = await revenueDays(tx, branches, range.from, range.to, access.moduleEnabled('SALES'));
    const { currency } = oneMoney(branches, revenue.till);
    const expenses = await expenseDays(tx, ids, range.from, range.to);
    const closings = ids.length
      ? await tx.cashClosing.findMany({ where: { branchId: { in: ids }, businessDate: { gte: dbDate(range.from), lte: dbDate(range.to) } }, include: { lines: true } })
      : [];
    const closingOf = new Map(closings.map((c) => [dayKey(c.branchId, dayOf(c.businessDate)), c]));
    const settings = await settingsOf(tx, ids);
    const waste = await wasteDays(tx, access, branches, range.from, range.to);

    const cell = (b: FinBranch, day: string) => {
      const key = dayKey(b.id, day);
      const r = revenue.of(b.id, day);
      const e = expenses.get(key);
      const c = closingOf.get(key);
      let diff: number | null = null;
      let verdict: string | null = null;
      if (c && (c.status === 'SUBMITTED' || c.status === 'APPROVED')) {
        const lines = c.lines.map((l) => ({ id: l.lineId, kind: l.kind as LineKind, labelMatch: l.labelMatch, sortOrder: l.sortOrder }));
        const manual = revenue.manual.get(key);
        const system = manual?.origin === 'CLOSING' && r.source === 'MANUAL' ? null : systemByLine(lines, revenue.till.get(key), manual);
        const f = closingFigures(
          { openingFloat: c.openingFloat + (posSnapshot(c)?.cashAdjustment ?? 0), countedCash: c.countedCash, carryOver: c.carryOver, cashExpenses: e?.cashRegister ?? 0, lines: c.lines.map((l) => ({ lineId: l.lineId, kind: l.kind as LineKind, declared: l.declaredAmount })) },
          posSystem(c) ?? withCarried(system, storedCarried(c), lines),
          settings.get(b.id)!.closingTolerance,
        );
        diff = f.totalDiff;
        verdict = f.verdict;
      }
      return {
        branchId: b.id,
        revenue: r.net,
        revenueSource: r.source,
        receipts: r.receipts,
        manualIgnored: r.manualIgnored,
        expenses: e?.total ?? 0,
        cashExpenses: e?.cashRegister ?? 0,
        net: (r.net ?? 0) - (e?.total ?? 0),
        closingStatus: c ? (c.status as string) : 'NOT_ENTERED',
        closingId: c?.id ?? null,
        diff,
        verdict,
        wasteCost: waste.enabled ? (waste.byDay.get(key)?.cost ?? 0) : null,
        wasteCount: waste.byDay.get(key)?.count ?? 0,
        wasteUnpriced: waste.byDay.get(key)?.unpriced ?? 0,
      };
    };
    return { branches, range, cell, currency, wasteEnabled: waste.enabled };
  }

  /** Gün gün ciro (kaynağıyla), giderler, kasa farkı ve ciro − gider; şube karşılaştırmasıyla. */
  daily(access: Access, q: RangeQueryDto) {
    requireAny(access, ['FINANCE_VIEW']);
    return this.db.run(access, async (tx) => {
      const { branches, range, cell, currency, wasteEnabled } = await this.dailyData(tx, access, q);
      const sumWaste = (cells: { wasteCost: number | null }[]) => (wasteEnabled ? cells.reduce((a, c) => a + (c.wasteCost ?? 0), 0) : null);
      const days = eachDay(range.from, range.to)
        .reverse()
        .map((date) => {
          const cells = branches.map((b) => cell(b, date));
          const sources = [...new Set(cells.map((c) => c.revenueSource).filter((s) => s !== 'NONE'))] as RevenueSource[];
          const revenue = cells.reduce((a, c) => a + (c.revenue ?? 0), 0);
          const expenses = cells.reduce((a, c) => a + c.expenses, 0);
          const diffs = cells.filter((c) => c.diff !== null);
          return {
            date,
            revenue,
            hasRevenue: sources.length > 0,
            revenueSources: sources,
            expenses,
            net: revenue - expenses,
            diff: diffs.length ? diffs.reduce((a, c) => a + (c.diff ?? 0), 0) : null,
            closingsEntered: cells.filter((c) => c.closingStatus === 'SUBMITTED' || c.closingStatus === 'APPROVED').length,
            wasteCost: sumWaste(cells),
            wasteCount: cells.reduce((a, c) => a + c.wasteCount, 0),
            branches: cells,
          };
        });
      const byBranch = branches.map((b) => {
        const cells = days.map((d) => d.branches.find((c) => c.branchId === b.id)!);
        const revenue = cells.reduce((a, c) => a + (c.revenue ?? 0), 0);
        const expenses = cells.reduce((a, c) => a + c.expenses, 0);
        const wasteCost = sumWaste(cells);
        return {
          branchId: b.id,
          branchName: b.name,
          businessName: b.businessName,
          revenue,
          expenses,
          net: revenue - expenses,
          expenseRatioPct: ratioPct(expenses, revenue),
          diff: cells.reduce((a, c) => a + (c.diff ?? 0), 0),
          daysWithRevenue: cells.filter((c) => c.revenueSource !== 'NONE').length,
          manualDays: cells.filter((c) => c.revenueSource === 'MANUAL').length,
          closingsEntered: cells.filter((c) => c.closingStatus === 'SUBMITTED' || c.closingStatus === 'APPROVED').length,
          wasteCost,
          wasteRatioPct: wasteCost === null ? null : ratioPct(wasteCost, revenue),
          wasteCount: cells.reduce((a, c) => a + c.wasteCount, 0),
        };
      });
      const revenue = byBranch.reduce((a, b) => a + b.revenue, 0);
      const expenses = byBranch.reduce((a, b) => a + b.expenses, 0);
      const wasteCost = wasteEnabled ? byBranch.reduce((a, b) => a + (b.wasteCost ?? 0), 0) : null;
      const wasteUnpriced = days.reduce((a, d) => a + d.branches.reduce((x, c) => x + c.wasteUnpriced, 0), 0);
      return {
        from: range.from,
        to: range.to,
        currency,
        branches: branches.map((b) => ({ id: b.id, name: b.name, businessName: b.businessName })),
        days,
        byBranch,
        total: {
          revenue,
          expenses,
          net: revenue - expenses,
          expenseRatioPct: ratioPct(expenses, revenue),
          diff: byBranch.reduce((a, b) => a + b.diff, 0),
          wasteCost,
          wasteRatioPct: wasteCost === null ? null : ratioPct(wasteCost, revenue),
          wasteCount: byBranch.reduce((a, b) => a + b.wasteCount, 0),
          wasteUnpriced,
        },
        sourceLabels: REVENUE_SOURCE_LABEL,
        /**
         * Fire (stok zayisi) maliyeti: STOCK modülü açıksa iptal edilmemiş zayi
         * kayıtlarının kayıt anındaki maliyetiyle girer. Ciro − giderden düşülmez
         * (malın alışı zaten gider ya da fatura olarak yazıldı); ayrı gösterilir.
         */
        wasteIncluded: wasteEnabled,
      };
    });
  }

  async dailyExport(access: Access, q: RangeQueryDto, lang: Lang = 'tr'): Promise<ExportFile> {
    requireAny(access, ['FINANCE_VIEW']);
    const { rows, range, currency, wasteEnabled } = await this.db.run(access, async (tx) => {
      const { branches, range, cell, currency, wasteEnabled } = await this.dailyData(tx, access, q);
      const rows = eachDay(range.from, range.to).flatMap((date) => branches.map((b) => ({ date, branchName: b.name, ...cell(b, date) })));
      return { rows, range, currency, wasteEnabled };
    });
    type R = (typeof rows)[number];
    const columns: CsvColumn<R>[] = [
      { header: t(lang, 'Tarih'), value: (r) => r.date },
      { header: t(lang, 'Şube'), value: (r) => r.branchName },
      { header: t(lang, 'Ciro (TL)'), value: (r) => (r.revenue === null ? null : r.revenue / 100) },
      { header: t(lang, 'Ciro kaynağı'), value: (r) => REVENUE_SOURCE_LABEL[r.revenueSource] },
      { header: t(lang, 'Gider (TL)'), value: (r) => r.expenses / 100 },
      { header: t(lang, 'Kasadan ödenen gider (TL)'), value: (r) => r.cashExpenses / 100 },
      { header: t(lang, 'Ciro - gider (TL)'), value: (r) => r.net / 100 },
      { header: t(lang, 'Kasa kapanışı'), value: (r) => labelText(CLOSING_STATUS_LABEL[r.closingStatus]) },
      { header: t(lang, 'Kasa farkı (TL)'), value: (r) => (r.diff === null ? null : r.diff / 100) },
      ...(wasteEnabled
        ? ([
            { header: t(lang, 'Fire maliyeti (TL)'), value: (r) => (r.wasteCost ?? 0) / 100 },
            { header: t(lang, 'Zayi kaydı'), value: (r) => r.wasteCount },
          ] as CsvColumn<R>[])
        : []),
    ];
    return exportFile(q.format, `gunluk-ozet-${range.from}_${range.to}`, t(lang, 'Günlük özet'), inCurrency(columns, currency), rows, { from: range.from, to: range.to, businessId: q.businessId ?? null, branchId: q.branchId ?? null, rows: rows.length });
  }

  /** Bir şube-günün dökümü: ciro (kalem kalem), giderler, diğer ödemeler, kapanış. */
  day(access: Access, q: BranchDayQueryDto) {
    requireAny(access, ['FINANCE_VIEW']);
    return this.db.run(access, async (tx) => {
      const branch = await coveredBranch(tx, access, q.branchId, ['FINANCE_VIEW']);
      const day = mustDay(q.businessDate);
      const lines = await paymentLines(tx, access.accountId, branch.businessId);
      const revenue = await revenueDays(tx, [branch], day, day, access.moduleEnabled('SALES'));
      const { currency } = oneMoney([branch], revenue.till);
      const key = dayKey(branch.id, day);
      const resolved = revenue.of(branch.id, day);
      const system = systemByLine(lines, revenue.till.get(key), revenue.manual.get(key));
      const expenses = await tx.expense.findMany({
        where: { branchId: branch.id, businessDate: dbDate(day), deletedAt: null },
        include: { category: { select: { name: true } } },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      });
      const others = await tx.otherPayment.findMany({ where: { branchId: branch.id, businessDate: dbDate(day), deletedAt: null }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
      const closing = await tx.cashClosing.findUnique({ where: { branchId_businessDate: { branchId: branch.id, businessDate: dbDate(day) } }, include: { lines: { orderBy: { sortOrder: 'asc' } } } });
      const expenseTotal = expenses.reduce((a, e) => a + e.amount, 0);
      let closingView = null;
      if (closing) {
        const cLines = closing.lines.map((l) => ({ id: l.lineId, kind: l.kind as LineKind, labelMatch: l.labelMatch, sortOrder: l.sortOrder }));
        const manual = revenue.manual.get(key);
        const sys = manual?.origin === 'CLOSING' && resolved.source === 'MANUAL' ? null : systemByLine(cLines, revenue.till.get(key), manual);
        const tolerance = (await settingsOf(tx, [branch.id])).get(branch.id)!.closingTolerance;
        const closingSystem = posSystem(closing) ?? withCarried(sys, await carriedOf(tx, branch, day, closing, revenue.till.get(key), this.now()), cLines);
        const f = closingFigures(
          {
            openingFloat: closing.openingFloat + (posSnapshot(closing)?.cashAdjustment ?? 0),
            countedCash: closing.countedCash,
            carryOver: closing.carryOver,
            cashExpenses: expenses.filter((e) => e.paymentMethod === 'CASH_REGISTER').reduce((a, e) => a + e.amount, 0),
            lines: closing.lines.map((l) => ({ lineId: l.lineId, kind: l.kind as LineKind, declared: l.declaredAmount })),
          },
          closingSystem,
          tolerance,
        );
        closingView = {
          id: closing.id,
          status: closing.status as string,
          statusLabel: labelText(CLOSING_STATUS_LABEL[closing.status]),
          declaredTotal: f.declaredTotal,
          countedCash: closing.countedCash,
          handedOver: f.handedOver,
          carryOver: closing.carryOver,
          /** Kapanışın karşılaştırıldığı tutar: fark, beyan − (sistem + günler arası tahsilat). */
          systemTotal: f.systemTotal,
          undeclaredTotal: closing.lines.reduce((a, l) => a + undeclaredOf(closing, { id: l.lineId, declared: l.declaredAmount }), 0),
          carriedCollections: carriedView(closingSystem?.carried),
          totalDiff: f.totalDiff,
          verdict: f.verdict,
          verdictLabel: labelText(VERDICT_LABEL[f.verdict]),
          submittedByName: closing.submittedByName,
          approvedByName: closing.approvedByName,
        };
      }
      return {
        currency,
        branchId: branch.id,
        branchName: branch.name,
        businessDate: day,
        revenue: {
          source: resolved.source,
          sourceLabel: labelText(REVENUE_SOURCE_LABEL[resolved.source]),
          net: resolved.net,
          /** Ödemelerin içinde olup ciroya girmeyen tutar (ciro dışı kategoriler). */
          nonRevenue: resolved.source === 'TILL' ? system!.total - resolved.net! : 0,
          receipts: resolved.receipts,
          manualIgnored: resolved.manualIgnored,
          lines: system ? lines.map((l) => ({ lineId: l.id, name: l.name, kindLabel: labelText(LINE_KIND_LABEL[l.kind]), amount: system.byLine.get(l.id) ?? 0 })).filter((l) => l.amount !== 0) : [],
          unallocated: system?.unallocated ?? 0,
        },
        expenses: expenses.map((e) => ({
          id: e.id,
          categoryName: e.category.name,
          description: e.description,
          supplierName: e.supplierName,
          amount: e.amount,
          paymentMethodLabel: labelText(PAYMENT_METHOD_LABEL[e.paymentMethod as PaymentMethodKey]),
          sourceLabel: labelText(EXPENSE_SOURCE_LABEL[e.source]),
          createdByName: e.createdByName,
        })),
        expenseTotal,
        otherPayments: others.map((o) => ({
          id: o.id,
          direction: o.direction,
          directionLabel: labelText(o.direction === 'PAYMENT' ? 'Ödeme' : 'Tahsilat'),
          counterparty: o.counterparty,
          description: o.description,
          amount: o.amount,
          status: o.status,
        })),
        closing: closingView,
        net: (resolved.net ?? 0) - expenseTotal,
        waste: await this.dayWaste(tx, access, branch, day),
      };
    });
  }

  /** Güne inince zayi satırları (STOCK modülü açıksa ve kişi stok değerini görüyorsa). */
  private async dayWaste(tx: Tx, access: Access, branch: BranchRef, day: string) {
    if (!access.moduleEnabled('STOCK') || !seesCost(access, [branch])) return null;
    const rows = await tx.stockWaste.findMany({
      where: { branchId: branch.id, wasteDate: dbDate(day), status: 'ACTIVE' },
      include: {
        product: { select: { name: true, code: true } },
        unit: { select: { abbreviation: true } },
        reason: { select: { name: true } },
        warehouse: { select: { name: true } },
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    return {
      total: rows.reduce((a, r) => a + (r.costAmount ?? 0), 0),
      unpriced: rows.filter((r) => r.costAmount === null).length,
      items: rows.map((r) => ({
        id: r.id,
        productName: r.product.name,
        productCode: r.product.code,
        quantity: Number(r.quantity),
        unit: r.unit.abbreviation,
        reasonName: r.reason.name,
        warehouseName: r.warehouse.name,
        costAmount: r.costAmount,
        note: r.note,
        createdByName: r.createdByName,
      })),
    };
  }

  // -------------------------------------------------------------------------
  // Gider grafiği ve kasa kapanış giderleri (M6)
  // -------------------------------------------------------------------------

  /** Giderler dönem dönem: kaynağa (elle, sabit maliyet, kasa kapanışı) ve kategoriye göre; ciroya oranıyla. */
  expenseChart(access: Access, q: ReportQueryDto) {
    requireAny(access, ['FINANCE_VIEW']);
    return this.db.run(access, async (tx) => {
      const size: FinanceBucket = q.groupBy ?? 'day';
      const { branches, range } = await this.scope(tx, access, q, size === 'day' ? 30 : size === 'week' ? 84 : 365, MAX_CHART_RANGE_DAYS);
      const ids = branches.map((b) => b.id);
      const rows = ids.length
        ? await tx.expense.groupBy({
            by: ['businessDate', 'source', 'categoryId'],
            where: { branchId: { in: ids }, deletedAt: null, businessDate: { gte: dbDate(range.from), lte: dbDate(range.to) } },
            _sum: { amount: true },
          })
        : [];
      const salesOn = access.moduleEnabled('SALES');
      const revenue = await revenueDays(tx, branches, range.from, range.to, salesOn);
      const { currency } = oneMoney(branches, revenue.till);
      const revenueOf = new Map<string, number>();
      // s-finans: gelirin kaynağa göre kırılımı. Ciro günü tek kaynaktan sayılır
      // (kasa verisi varsa o, yoksa elle ciro); cari tahsilatı ciroya eklenmez, ayrı katmandır.
      const sourceOf = new Map<string, { till: number; manual: number; collection: number }>();
      const srcAt = (bk: string) => {
        let s = sourceOf.get(bk);
        if (!s) sourceOf.set(bk, (s = { till: 0, manual: 0, collection: 0 }));
        return s;
      };
      for (const k of new Set([...revenue.till.keys(), ...revenue.manual.keys()])) {
        const [branchId, day] = k.split('|');
        const bk = bucketOf(day, size);
        const r = revenue.of(branchId, day);
        revenueOf.set(bk, (revenueOf.get(bk) ?? 0) + (r.net ?? 0));
        if (r.source === 'TILL') srcAt(bk).till += r.net ?? 0;
        else if (r.source === 'MANUAL') srcAt(bk).manual += r.net ?? 0;
      }
      const collections = ids.length
        ? await tx.ledgerInvoice.groupBy({
            by: ['documentDate'],
            where: { branchId: { in: ids }, kind: 'COLLECTION', status: 'APPROVED', deletedAt: null, documentDate: { gte: dbDate(range.from), lte: dbDate(range.to) } },
            _sum: { grandTotal: true },
          })
        : [];
      for (const c of collections) srcAt(bucketOf(dayOf(c.documentDate), size)).collection += c._sum.grandTotal ?? 0;
      const keys = bucketKeys(range.from, range.to, size);
      const acc = new Map(keys.map((k) => [k, { MANUAL: 0, RECURRING: 0, CLOSING: 0, INVOICE: 0 }]));
      const catAcc = new Map<string, Map<string, number>>();
      for (const r of rows) {
        const bk = bucketOf(dayOf(r.businessDate), size);
        const amount = r._sum.amount ?? 0;
        acc.get(bk)![r.source === 'POS' ? 'CLOSING' : r.source] += amount;
        const c = catAcc.get(r.categoryId) ?? new Map<string, number>();
        c.set(bk, (c.get(bk) ?? 0) + amount);
        catAcc.set(r.categoryId, c);
      }
      const names = catAcc.size ? await tx.expenseCategory.findMany({ where: { id: { in: [...catAcc.keys()] } }, select: { id: true, name: true } }) : [];
      const nameOf = new Map(names.map((n) => [n.id, n.name]));
      const buckets = keys.map((k) => {
        const a = acc.get(k)!;
        const total = a.MANUAL + a.RECURRING + a.CLOSING + a.INVOICE;
        const rev = revenueOf.get(k) ?? null;
        const src = sourceOf.get(k) ?? { till: 0, manual: 0, collection: 0 };
        return { key: k, label: bucketLabel(k, size), total, manual: a.MANUAL, recurring: a.RECURRING, closing: a.CLOSING, invoice: a.INVOICE, revenue: rev, ratioPct: ratioPct(total, rev), revenueBySource: src };
      });
      const revenueSources = {
        till: buckets.reduce((a, b) => a + b.revenueBySource.till, 0),
        manual: buckets.reduce((a, b) => a + b.revenueBySource.manual, 0),
        collection: buckets.reduce((a, b) => a + b.revenueBySource.collection, 0),
      };
      // k4-muhasebe 41: önceki eş uzunluktaki döneme göre kaynak bazında değişim (tutar ve yüzde).
      const days = Math.round((Date.parse(`${range.to}T00:00:00Z`) - Date.parse(`${range.from}T00:00:00Z`)) / 86_400_000) + 1;
      const previousRange = { from: addDays(range.from, -days), to: addDays(range.from, -1) };
      const previousSources = await this.revenueSourceTotals(tx, branches, previousRange.from, previousRange.to, salesOn, currency);
      const total = buckets.reduce((a, b) => a + b.total, 0);
      const totalRevenue = buckets.reduce((a, b) => a + (b.revenue ?? 0), 0);
      const categories = [...catAcc.entries()]
        .map(([id, m]) => {
          const sum = [...m.values()].reduce((a, v) => a + v, 0);
          return { categoryId: id, name: nameOf.get(id) ?? '', total: sum, sharePct: ratioPct(sum, total) ?? 0, byBucket: keys.map((k) => m.get(k) ?? 0) };
        })
        .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name, 'tr'));
      return {
        currency,
        from: range.from,
        to: range.to,
        groupBy: size,
        buckets,
        categories,
        total: { amount: total, manual: buckets.reduce((a, b) => a + b.manual, 0), recurring: buckets.reduce((a, b) => a + b.recurring, 0), closing: buckets.reduce((a, b) => a + b.closing, 0), invoice: buckets.reduce((a, b) => a + b.invoice, 0), revenue: totalRevenue, ratioPct: ratioPct(total, totalRevenue) },
        sourceLabels: { manual: 'Elle girilen', recurring: 'Sabit maliyet ödemesi', closing: 'Kasa kapanışından', invoice: 'Onaylı faturadan' },
        revenueSources,
        revenueSourceLabels: { till: 'Satış ekranı', manual: 'Elle girilen ciro', collection: 'Cari tahsilat' },
        previousRange,
        previousRevenueSources: previousSources,
        revenueSourceChanges: previousSources && revenueSourceChanges(revenueSources, previousSources),
      };
    });
  }

  /** Gelir-gider grafiğinin dosyası: satırlar ve toplam `expenseChart` yanıtından gelir, ayrı hesap yoktur. */
  async expenseChartExport(access: Access, q: ReportQueryDto, lang: Lang = 'tr'): Promise<ExportFile> {
    const r = await this.expenseChart(access, q);
    type R = (typeof r.buckets)[number];
    const columns: (CsvColumn<R> & { width?: number })[] = [
      // Gün ve hafta etiketinde yıl yoktur; iki yıllık dosyada karışmasın diye tarih yazılır.
      { header: t(lang, 'Dönem'), value: (b) => (r.groupBy === 'day' || r.groupBy === 'week' ? b.key : b.label), width: 18 },
      { header: t(lang, 'Ciro (TL)'), value: (b) => (b.revenue === null ? null : b.revenue / 100) },
      { header: t(lang, 'Satış ekranı (TL)'), value: (b) => b.revenueBySource.till / 100 },
      { header: t(lang, 'Elle girilen ciro (TL)'), value: (b) => b.revenueBySource.manual / 100 },
      { header: t(lang, 'Cari tahsilat (TL)'), value: (b) => b.revenueBySource.collection / 100 },
      { header: t(lang, 'Giderler (TL)'), value: (b) => b.total / 100 },
      { header: t(lang, 'Elle girilen gider (TL)'), value: (b) => b.manual / 100 },
      { header: t(lang, 'Sabit maliyetler (TL)'), value: (b) => b.recurring / 100 },
      { header: t(lang, 'Kasa kapanışından gider (TL)'), value: (b) => b.closing / 100 },
      { header: t(lang, 'Faturadan gider (TL)'), value: (b) => b.invoice / 100 },
      { header: t(lang, 'Giderin ciroya oranı (%)'), value: (b) => b.ratioPct },
    ];
    const T = r.total;
    const S = r.revenueSources;
    const footer = [t(lang, 'Toplam'), T.revenue / 100, S.till / 100, S.manual / 100, S.collection / 100, T.amount / 100, T.manual / 100, T.recurring / 100, T.closing / 100, T.invoice / 100, T.ratioPct];
    return tableFile(q.format, `gelir-gider-${r.from}_${r.to}`, t(lang, 'Gelir ve gider'), inCurrency(columns, r.currency), r.buckets, { from: r.from, to: r.to, groupBy: r.groupBy, businessId: q.businessId ?? null, branchId: q.branchId ?? null }, footer);
  }

  /**
   * Bir aralıkta gelirin kaynağa göre toplamı; `expenseChart` ile aynı kural:
   * ciro günü tek kaynaktan (kasa verisi varsa o, yoksa elle ciro), cari tahsilatı ayrı.
   * Dönem başka para birimindeyse karşılaştırılmaz, null döner.
   */
  private async revenueSourceTotals(tx: Tx, branches: FinBranch[], from: string, to: string, salesOn: boolean, currency: string | null): Promise<RevenueSourceTotals | null> {
    const out: RevenueSourceTotals = { till: 0, manual: 0, collection: 0 };
    if (!branches.length) return out;
    const revenue = await revenueDays(tx, branches, from, to, salesOn);
    if ([...revenue.till.values()].some((d) => d.currencies?.some((c) => c !== currency))) return null;
    for (const k of new Set([...revenue.till.keys(), ...revenue.manual.keys()])) {
      const [branchId, day] = k.split('|');
      const r = revenue.of(branchId, day);
      if (r.source === 'TILL') out.till += r.net ?? 0;
      else if (r.source === 'MANUAL') out.manual += r.net ?? 0;
    }
    const c = await tx.ledgerInvoice.aggregate({
      where: { branchId: { in: branches.map((b) => b.id) }, kind: 'COLLECTION', status: 'APPROVED', deletedAt: null, documentDate: { gte: dbDate(from), lte: dbDate(to) } },
      _sum: { grandTotal: true },
    });
    out.collection = c._sum.grandTotal ?? 0;
    return out;
  }

  private async closingExpenseRows(tx: Tx, access: Access, q: RangeQueryDto) {
    const { branches, range } = await this.scope(tx, access, q, 30);
    const ids = branches.map((b) => b.id);
    const rows = ids.length
      ? await tx.expense.findMany({
          where: { branchId: { in: ids }, deletedAt: null, paymentMethod: 'CASH_REGISTER', businessDate: { gte: dbDate(range.from), lte: dbDate(range.to) } },
          include: { category: { select: { name: true } }, branch: { select: { name: true } } },
          orderBy: [{ businessDate: 'desc' }, { createdAt: 'desc' }, { id: 'asc' }],
          take: 5000,
        })
      : [];
    const closings = ids.length
      ? await tx.cashClosing.findMany({ where: { branchId: { in: ids }, businessDate: { gte: dbDate(range.from), lte: dbDate(range.to) } }, include: { lines: true } })
      : [];
    const statusOf = new Map(closings.map((c) => [dayKey(c.branchId, dayOf(c.businessDate)), c.status as string]));
    // u-rapor-satis (44): kapanışı gönderilmiş/onaylanmış günlerin kasa açığı/fazlası (gün raporuyla aynı hesap).
    const submitted = closings.filter((c) => c.status === 'SUBMITTED' || c.status === 'APPROVED');
    const diffOf = new Map<string, { diff: number | null; verdict: string }>();
    const revenue = await revenueDays(tx, branches, range.from, range.to, access.moduleEnabled('SALES'));
    const { currency } = oneMoney(branches, revenue.till);
    if (submitted.length) {
      const expenses = await expenseDays(tx, ids, range.from, range.to);
      const settings = await settingsOf(tx, ids);
      for (const c of submitted) {
        const day = dayOf(c.businessDate);
        const key = dayKey(c.branchId, day);
        const e = expenses.get(key);
        const r = revenue.of(c.branchId, day);
        const lines = c.lines.map((l) => ({ id: l.lineId, kind: l.kind as LineKind, labelMatch: l.labelMatch, sortOrder: l.sortOrder }));
        const manual = revenue.manual.get(key);
        const system = manual?.origin === 'CLOSING' && r.source === 'MANUAL' ? null : systemByLine(lines, revenue.till.get(key), manual);
        const f = closingFigures(
          { openingFloat: c.openingFloat + (posSnapshot(c)?.cashAdjustment ?? 0), countedCash: c.countedCash, carryOver: c.carryOver, cashExpenses: e?.cashRegister ?? 0, lines: c.lines.map((l) => ({ lineId: l.lineId, kind: l.kind as LineKind, declared: l.declaredAmount })) },
          posSystem(c) ?? withCarried(system, storedCarried(c), lines),
          settings.get(c.branchId)!.closingTolerance,
        );
        diffOf.set(key, { diff: f.totalDiff, verdict: f.verdict });
      }
    }
    const branchName = new Map(branches.map((b) => [b.id, b.name]));
    const expenseByDay = new Map<string, { amount: number; count: number }>();
    for (const e of rows) {
      const key = dayKey(e.branchId, dayOf(e.businessDate));
      const x = expenseByDay.get(key) ?? { amount: 0, count: 0 };
      x.amount += e.amount;
      x.count++;
      expenseByDay.set(key, x);
    }
    const dayKeys = new Set([...expenseByDay.keys(), ...diffOf.keys()]);
    const byClosing = closings
      .map((c) => ({ c, key: dayKey(c.branchId, dayOf(c.businessDate)) }))
      .filter(({ key }) => dayKeys.has(key))
      .map(({ c, key }) => {
        const d = diffOf.get(key);
        const diff = d?.diff ?? null;
        return {
          branchId: c.branchId,
          branchName: branchName.get(c.branchId) ?? '',
          businessDate: dayOf(c.businessDate),
          expenses: expenseByDay.get(key)?.amount ?? 0,
          expenseCount: expenseByDay.get(key)?.count ?? 0,
          closingStatus: c.status as string,
          closingStatusLabel: labelText(CLOSING_STATUS_LABEL[c.status as string]),
          diff,
          shortage: diff !== null && diff < 0 ? -diff : 0,
          surplus: diff !== null && diff > 0 ? diff : 0,
          verdictLabel: d ? labelText(VERDICT_LABEL[d.verdict as keyof typeof VERDICT_LABEL]) : null,
        };
      })
      .sort((a, b) => b.businessDate.localeCompare(a.businessDate) || a.branchName.localeCompare(b.branchName, 'tr'));
    const items = rows.map((e) => {
      const status = statusOf.get(dayKey(e.branchId, dayOf(e.businessDate))) ?? 'NOT_ENTERED';
      return {
        id: e.id,
        branchId: e.branchId,
        branchName: e.branch.name,
        businessDate: dayOf(e.businessDate),
        categoryName: e.category.name,
        description: e.description,
        supplierName: e.supplierName,
        amount: e.amount,
        createdByName: e.createdByName,
        closingStatus: status,
        closingStatusLabel: labelText(CLOSING_STATUS_LABEL[status]),
        /** O günün kasa farkı (beyan − sistem; eksi açık, artı fazla); kapanış gönderilmediyse boş. */
        dayDiff: diffOf.get(dayKey(e.branchId, dayOf(e.businessDate)))?.diff ?? null,
      };
    });
    return { range, items, byClosing, currency };
  }

  /** Kasadan ödenen giderler (kasa kapanışına giren giderler): gider, tutar, tarih. */
  closingExpenses(access: Access, q: RangeQueryDto) {
    requireAny(access, ['FINANCE_VIEW']);
    return this.db.run(access, async (tx) => {
      const { range, items, byClosing, currency } = await this.closingExpenseRows(tx, access, q);
      const { total, byCategory, byDescription } = expenseSummary(items);
      return {
        currency,
        from: range.from,
        to: range.to,
        items,
        total: { amount: total, count: items.length, shortage: byClosing.reduce((a, c) => a + c.shortage, 0), surplus: byClosing.reduce((a, c) => a + c.surplus, 0) },
        byClosing,
        byCategory,
        byDescription,
      };
    });
  }

  async closingExpensesExport(access: Access, q: RangeQueryDto, lang: Lang = 'tr'): Promise<ExportFile> {
    requireAny(access, ['FINANCE_VIEW']);
    const { range, items, currency } = await this.db.run(access, (tx) => this.closingExpenseRows(tx, access, q));
    type R = (typeof items)[number];
    const columns: CsvColumn<R>[] = [
      { header: t(lang, 'Tarih'), value: (r) => r.businessDate },
      { header: t(lang, 'Şube'), value: (r) => r.branchName },
      { header: t(lang, 'Kategori'), value: (r) => r.categoryName },
      { header: t(lang, 'Açıklama'), value: (r) => r.description },
      { header: t(lang, 'Tedarikçi'), value: (r) => r.supplierName },
      { header: t(lang, 'Tutar (TL)'), value: (r) => r.amount / 100 },
      { header: t(lang, 'Giren'), value: (r) => r.createdByName },
      { header: t(lang, 'Kasa kapanışı'), value: (r) => r.closingStatusLabel },
      { header: t(lang, 'Günün kasa farkı (TL)'), value: (r) => (r.dayDiff === null ? '' : r.dayDiff / 100) },
    ];
    const rows = [...items].reverse();
    // Excel'de ekrandaki iki toplam da ayrı sayfadadır; CSV tek tablodur.
    const sums = expenseSummary(items);
    const [amountHead] = inCurrency([{ header: t(lang, 'Tutar (TL)') }], currency);
    const tail = [amountHead.header, t(lang, 'Kayıt sayısı'), t(lang, 'Pay (%)')];
    const figures = (r: { amount: number; count: number; sharePct: number }): XlsxCell[] => [r.amount / 100, r.count, r.sharePct];
    const all = { amount: sums.total, count: items.length, sharePct: 100 };
    const more = items.length ? [
      { name: t(lang, 'Kategoriler'), rows: [[t(lang, 'Kategori'), ...tail], ...sums.byCategory.map((r) => [r.name, ...figures(r)]), [t(lang, 'Toplam'), ...figures(all)]] },
      { name: t(lang, 'Açıklamalar'), rows: [[t(lang, 'Açıklama'), t(lang, 'Kategoriler'), ...tail], ...sums.byDescription.map((r) => [r.name === NO_DESCRIPTION ? t(lang, NO_DESCRIPTION) : r.name, r.categories.join(', '), ...figures(r)]), [t(lang, 'Toplam'), '', ...figures(all)]] },
    ] : [];
    return exportFile(q.format, `kasa-kapanis-giderleri-${range.from}_${range.to}`, t(lang, 'Kasa giderleri'), inCurrency(columns, currency), rows, { from: range.from, to: range.to, businessId: q.businessId ?? null, branchId: q.branchId ?? null, rows: rows.length }, more);
  }

  // -------------------------------------------------------------------------
  // Tahmini kâr (R11)
  // -------------------------------------------------------------------------

  /** Verilen şubelerde bu günlerde giriş-çıkış kaydı var mı? */
  private anyAttendance(access: Access, branches: FinBranch[], range: { from: string; to: string }): Promise<boolean> {
    if (!branches.length) return Promise.resolve(false);
    return this.db.run(access, async (tx) => {
      const found = await tx.attendanceRecord.findFirst({
        where: {
          OR: branches.map((b) => {
            const start = zonedInstant(range.from, 0, b.tz);
            return { branchId: b.id, clockInAt: { lt: zonedInstant(addDays(range.to, 1), 0, b.tz) }, OR: [{ clockOutAt: null }, { clockOutAt: { gt: start } }] };
          }),
        },
        select: { id: true },
      });
      return !!found;
    });
  }

  private async profitData(access: Access, q: ProfitQueryDto, withStaff = true, openOnly = false) {
    requireAny(access, ['FINANCE_VIEW']);
    const size = q.groupBy ?? 'day';
    const byBranch = size === 'branch';
    const spread = !!q.spread;
    const base = await this.db.run(access, async (tx) => {
      const { branches, range, today } = await this.scope(tx, access, q, size === 'day' || byBranch ? 30 : 365, undefined, openOnly);
      const ids = branches.map((b) => b.id);
      const revenue = await revenueDays(tx, branches, range.from, range.to, access.moduleEnabled('SALES'));
      const { currency } = oneMoney(branches, revenue.till);
      // Sabit maliyet ödemesinden oluşan giderler "sabit maliyet" satırında sayılır; burada yalnızca diğerleri.
      const expenseRows = ids.length
        ? await tx.expense.groupBy({
            by: ['branchId', 'businessDate'],
            where: { branchId: { in: ids }, deletedAt: null, occurrence: { is: null }, businessDate: { gte: dbDate(range.from), lte: dbDate(range.to) } },
            _sum: { amount: true },
          })
        : [];
      // Yayma açıkken ayın tamamındaki ödemeler gerekir (ör. ayın 1'indeki kira, ayın 10'undan başlayan aralığa da pay verir).
      const occFrom = spread ? firstOfMonth(range.from) : range.from;
      const occTo = spread ? lastOfMonth(range.to) : range.to;
      const occurrences = ids.length
        ? await tx.recurringCostOccurrence.findMany({
            where: { branchId: { in: ids }, dueDate: { gte: dbDate(occFrom), lte: dbDate(occTo) }, status: { not: 'SKIPPED' } },
            select: { branchId: true, dueDate: true, amount: true, status: true, expense: { select: { amount: true, deletedAt: true } }, recurringCost: { select: { schedule: true } } },
          })
        : [];
      const others = ids.length
        ? await tx.otherPayment.groupBy({
            by: ['branchId', 'businessDate', 'direction'],
            where: { branchId: { in: ids }, deletedAt: null, status: 'APPROVED', businessDate: { gte: dbDate(range.from), lte: dbDate(range.to) } },
            _sum: { amount: true },
          })
        : [];
      return { branches, range, today, revenue, currency, expenseRows, occurrences, others };
    });
    const { branches, range, today } = base;
    const ids = new Set(branches.map((b) => b.id));

    const keys = byBranch ? branches.map((b) => b.id) : bucketKeys(range.from, range.to, size);
    const acc = new Map(keys.map((k) => [k, { revenue: 0, expenses: 0, fixedCosts: 0, staffCost: 0, otherPayments: 0, otherCollections: 0, manual: false, recorded: false }]));
    // Yayılan sabit maliyetin dönem dışına düşen günleri hiçbir satıra girmez.
    const at = (branchId: string, day: string) => (day < range.from || day > range.to ? undefined : acc.get(byBranch ? branchId : bucketOf(day, size)));

    // Personel maliyeti: mevcut personel maliyeti raporundan (8-9. aşama), gün gün. Görme yetkisi yoksa boş.
    // Çalışmış ama ücreti girilmemiş kişiler: maliyetleri 0 sayılır.
    let staffMissingRates = 0;
    /** Şubenin personel maliyeti tam mı (`OK`), ücret eksiği var mı, yoksa hiç okunamadı mı? */
    const staffOf = new Map<string, 'OK' | 'INCOMPLETE' | 'EXCLUDED'>();
    let staff: 'OK' | 'NO_PERMISSION' | 'PARTIAL' | 'UNAVAILABLE' = 'NO_PERMISSION';
    if (withStaff && access.has('PAYROLL_VIEW') && branches.length) {
      try {
        const r = await this.labor.report(access, { from: range.from, to: range.to, groupBy: 'day', ...(q.businessId ? { businessId: q.businessId } : {}) }, this.now(), { allBusinesses: true });
        const covered = new Set<string>();
        for (const p of r.periods) {
          for (const b of p.branches) {
            if (!ids.has(b.id)) continue;
            covered.add(b.id);
            const a = at(b.id, p.key);
            if (a) a.staffCost += Math.round(b.cost);
          }
        }
        const missing = new Set(r.missingRates.map((m) => m.membershipId));
        const unpaid = r.people.filter((p) => p.minutes > 0 && missing.has(p.membershipId) && p.branchIds.some((id) => ids.has(id)));
        staffMissingRates = unpaid.length;
        for (const id of covered) staffOf.set(id, unpaid.some((p) => p.branchIds.includes(id)) ? 'INCOMPLETE' : 'OK');
        const uncovered = branches.filter((b) => !covered.has(b.id));
        // Personel maliyeti raporu arşivdeki şubeyi okumaz; dönemde orada çalışılmışsa maliyet eksiktir.
        const incomplete = uncovered.some((b) => !b.archived) || (await this.anyAttendance(access, uncovered, range));
        staff = incomplete ? 'PARTIAL' : 'OK';
        if (byBranch) for (const b of uncovered) staffOf.set(b.id, b.archived && !(await this.anyAttendance(access, [b], range)) ? 'OK' : 'EXCLUDED');
      } catch (e) {
        this.logger.warn(`Personel maliyeti alınamadı: ${(e as Error).message}`);
        staff = 'UNAVAILABLE';
      }
    }

    let hasRevenue = false;
    for (const k of new Set([...base.revenue.till.keys(), ...base.revenue.manual.keys()])) {
      const [branchId, day] = k.split('|');
      const r = base.revenue.of(branchId, day);
      const a = at(branchId, day);
      if (!a) continue;
      a.revenue += r.net ?? 0;
      if (r.source !== 'NONE') hasRevenue = a.recorded = true;
      if (r.source === 'MANUAL') a.manual = true;
    }
    for (const r of base.expenseRows) {
      const a = at(r.branchId, dayOf(r.businessDate));
      if (a) a.expenses += r._sum.amount ?? 0;
    }
    const fixedItems = new Map<string, FixedCostItem[]>();
    for (const o of base.occurrences) {
      const item = { day: dayOf(o.dueDate), amount: paidOrExpected(o), schedule: o.recurringCost.schedule as ScheduleKind };
      fixedItems.set(o.branchId, [...(fixedItems.get(o.branchId) ?? []), item]);
    }
    for (const [branchId, items] of fixedItems) {
      for (const [day, amount] of fixedCostsByDay(items, spread)) {
        const a = at(branchId, day);
        if (a) a.fixedCosts += amount;
      }
    }
    const pendingFixed = base.occurrences.filter((o) => o.status === 'PENDING').reduce((a, o) => a + o.amount, 0);
    for (const o of base.others) {
      const a = at(o.branchId, dayOf(o.businessDate));
      if (a) a[o.direction === 'PAYMENT' ? 'otherPayments' : 'otherCollections'] += o._sum.amount ?? 0;
    }
    const seesStaff = staff === 'OK' || staff === 'PARTIAL';
    // Eksik maliyetle hesaplanan oran kesin bir marj gibi görünür: ücreti girilmemiş kişi varken de verilmez.
    const exact = staff === 'OK' && !staffMissingRates;
    const names = new Map(branches.map((b) => [b.id, branches.some((o) => o.id !== b.id && o.name === b.name) ? `${b.businessName} · ${b.name}` : b.name]));
    const rows = keys.map((k) => {
      const a = acc.get(k)!;
      const own = !seesStaff ? 'EXCLUDED' : byBranch ? staffOf.get(k) ?? 'EXCLUDED' : exact ? 'OK' : 'INCOMPLETE';
      const staffCost = own === 'EXCLUDED' ? null : a.staffCost;
      const p = profitOf({ ...a, staffCost });
      return {
        key: k,
        label: byBranch ? names.get(k)! : bucketLabel(k, size),
        revenue: a.revenue,
        expenses: a.expenses,
        fixedCosts: a.fixedCosts,
        staffCost,
        otherPayments: a.otherPayments,
        otherCollections: a.otherCollections,
        profit: p.profit,
        marginPct: own === 'OK' ? p.margin : null,
        hasManualRevenue: a.manual,
        ...(byBranch ? { hasRevenue: a.recorded, staffStatus: own } : {}),
      };
    });
    const sum = (f: (r: (typeof rows)[number]) => number) => rows.reduce((a, r) => a + f(r), 0);
    const totals = {
      revenue: sum((r) => r.revenue),
      expenses: sum((r) => r.expenses),
      fixedCosts: sum((r) => r.fixedCosts),
      staffCost: seesStaff ? sum((r) => r.staffCost ?? 0) : null,
      otherPayments: sum((r) => r.otherPayments),
      otherCollections: sum((r) => r.otherCollections),
    };
    const p = profitOf(totals);
    return {
      currency: base.currency,
      from: range.from,
      to: range.to,
      today,
      groupBy: size,
      spread,
      // Arşivdeki şube ancak dönemde kaydı varsa görünür; en kârlı şube önce.
      rows: !byBranch ? rows : rows.filter((r) => r.hasRevenue || r.expenses || r.fixedCosts || r.staffCost || r.otherPayments || r.otherCollections || !branches.find((b) => b.id === r.key)!.archived).sort((a, b) => b.profit - a.profit || a.label.localeCompare(b.label, 'tr')),
      total: { ...totals, profit: p.profit, marginPct: exact ? p.margin : null },
      /** Dönemde ciro kaydı var mı? Satış ve iadesi birbirini götüren dönemin cirosu 0'dır, "kayıt yok" değildir. */
      hasRevenue,
      staffCostStatus: staff,
      staffMissingRates,
      /** Sabit maliyetlerin içinde henüz ödenmemiş (beklenen) tutar. */
      pendingFixedCosts: pendingFixed,
      disclaimer: 'Bu tablo işletme içi bir tahmindir: ciro, girilen giderler, sabit maliyetler ve personel maliyetinden hesaplanır. Muhasebe kaydı ya da resmi kâr-zarar tablosu değildir; vergi, amortisman ve stok hareketi içermez.',
    };
  }

  /** Günlük / aylık tahmini kâr: ciro − giderler − sabit maliyetler − personel maliyeti. Muhasebe değildir. */
  async profit(access: Access, q: ProfitQueryDto) {
    return q.groupBy === 'branch' ? this.profitBranches(access, q) : this.profitData(access, q);
  }

  /** Şube şube kâr. `withStaff` kapalıysa personel maliyeti hiç okunmaz. */
  async profitBranches(access: Access, q: ProfitQueryDto, withStaff = true) {
    const own = { ...q, groupBy: 'branch' as const };
    return this.withPrevious(access, own, await this.profitData(access, own, withStaff), withStaff);
  }

  /** Şube satırına önceki dönemin kârı; "Kâr neden değişti?" ile aynı kıyas dönemi. */
  private async withPrevious(access: Access, q: ProfitQueryDto, r: Awaited<ReturnType<FinanceReportsService['profitData']>>, withStaff: boolean) {
    const previous = profitWhyRange(r.from, r.to, 'previous');
    const old = await this.profitData(access, { ...q, ...previous }, withStaff).catch((e: unknown) => {
      if (e instanceof MixedCurrencyException) return null;
      throw e;
    });
    const comparable = !!old && (old.currency === r.currency || !old.hasRevenue || !r.hasRevenue);
    const before = new Map(comparable ? old.rows.map((x) => [x.key, x]) : []);
    return {
      ...r,
      previous,
      rows: r.rows.map((x) => {
        const o = before.get(x.key);
        // Bir yanda personel maliyeti bilinmiyor ya da eksikse aradaki fark kârın değil, eksik ücretin farkıdır.
        const previousProfit = o && o.hasRevenue && o.staffStatus === x.staffStatus ? o.profit : null;
        // Ay ortasından başlayan dönemde aylık kira yalnız bir yana düşebilir; fark kârdaki değişim değildir.
        return { ...x, previousProfit, unevenFixedCosts: previousProfit !== null && !r.spread && !r.from.endsWith('-01') && x.fixedCosts !== o!.fixedCosts };
      }),
    };
  }

  /**
   * İki dönemin tahmini kâr farkı ve nedenleri. Rakamlar `profit` ile aynıdır;
   * gider türü ve sabit maliyet dökümü de o toplamların kendisini böler.
   */
  async profitWhy(access: Access, q: ProfitWhyQueryDto, withStaff = true) {
    const compare = q.compare ?? 'previous';
    const scope = { branchId: q.branchId, businessId: q.businessId, spread: q.spread, groupBy: 'day' as const };
    const now = await this.profitData(access, { ...scope, from: q.from, to: q.to });
    const previous = profitWhyRange(now.from, now.to, compare);
    const old = await this.profitData(access, { ...scope, ...previous }).catch((e: unknown) => {
      if (e instanceof MixedCurrencyException) return null;
      throw e;
    });
    const head = { from: now.from, to: now.to, previous, compare, spread: now.spread, currency: now.currency, running: now.to >= now.today };
    // Kaydı olmayan dönemin birimi yoktur; başka birimdeki dönemle kıyas yapılmaz.
    if (!old || (old.hasRevenue && now.hasRevenue && old.currency !== now.currency)) return { ...head, comparable: false, result: null };
    const parts = await this.profitParts(access, q, now, old);
    // `withStaff` kapalıysa personel tutarı yanıtın hiçbir yerinde bulunmaz.
    const staff = withStaff && old.total.staffCost !== null && now.total.staffCost !== null;
    const totals = (t: typeof now.total) => (staff ? t : { ...t, staffCost: null, ...profitOf({ ...t, staffCost: null }) });
    const [was, is] = [totals(old.total), totals(now.total)];
    const effects = profitEffects(was, is);
    return {
      ...head,
      comparable: true,
      result: {
        before: was,
        after: is,
        diff: is.profit - was.profit,
        effects,
        ...parts,
        hints: {
          /** Personel maliyeti kıyasa girdi mi, girdiyse iki dönemde de tam mı? */
          staff: !staff ? ('EXCLUDED' as const) : [now, old].every((r) => r.staffCostStatus === 'OK' && !r.staffMissingRates) ? ('OK' as const) : ('INCOMPLETE' as const),
          /** Bu dönemin sabit maliyetlerinde henüz ödenmemiş tutar. */
          pendingFixedCosts: now.pendingFixedCosts,
          noExpenses: { before: !old.total.expenses && old.total.revenue > 0, after: !now.total.expenses && now.total.revenue > 0 },
          noRevenue: { before: !old.hasRevenue, after: !now.hasRevenue },
        },
      },
    };
  }

  /** Gider türü ve sabit maliyet adına göre iki dönemin tutarları. */
  private profitParts(access: Access, q: ProfitWhyQueryDto, now: { from: string; to: string }, old: { from: string; to: string }) {
    return this.db.run(access, async (tx) => {
      const { branches } = await this.scope(tx, access, { ...q, from: now.from, to: now.to }, 30);
      const ids = branches.map((b) => b.id);
      const rows = new Map<string, { key: string; name: string | null; before: number; after: number }>();
      const fixed = new Map<string, { key: string; name: string | null; before: number; after: number }>();
      for (const [side, r] of [['before', old], ['after', now]] as const) {
        const expenses = ids.length ? await tx.expense.groupBy({
          by: ['categoryId'],
          where: { branchId: { in: ids }, deletedAt: null, occurrence: { is: null }, businessDate: { gte: dbDate(r.from), lte: dbDate(r.to) } },
          _sum: { amount: true },
        }) : [];
        for (const e of expenses) {
          const row = rows.get(e.categoryId) ?? { key: e.categoryId, name: null, before: 0, after: 0 };
          row[side] = e._sum.amount ?? 0;
          rows.set(e.categoryId, row);
        }
        const occurrences = ids.length ? await tx.recurringCostOccurrence.findMany({
          where: { branchId: { in: ids }, dueDate: { gte: dbDate(q.spread ? firstOfMonth(r.from) : r.from), lte: dbDate(q.spread ? lastOfMonth(r.to) : r.to) }, status: { not: 'SKIPPED' } },
          select: { dueDate: true, amount: true, status: true, expense: { select: { amount: true, deletedAt: true } }, recurringCost: { select: { id: true, name: true, schedule: true } } },
        }) : [];
        for (const o of occurrences) {
          const { id, name, schedule } = o.recurringCost;
          const item = { day: dayOf(o.dueDate), amount: paidOrExpected(o), schedule: schedule as ScheduleKind };
          const amount = [...fixedCostsByDay([item], !!q.spread)].filter(([day]) => day >= r.from && day <= r.to).reduce((a, [, v]) => a + v, 0);
          const row = fixed.get(id) ?? { key: id, name, before: 0, after: 0 };
          row[side] += amount;
          fixed.set(id, row);
        }
      }
      const names = new Map((await tx.expenseCategory.findMany({ where: { id: { in: [...rows.keys()] } }, select: { id: true, name: true } })).map((c) => [c.id, c.name]));
      // Aynı adlı tür başka işletmede de varsa tek satırda toplanır.
      const byName = new Map<string, { key: string; name: string | null; before: number; after: number }>();
      for (const row of rows.values()) {
        const name = names.get(row.key) ?? null;
        const same = byName.get(name ?? row.key) ?? { key: row.key, name: name && (labelText(name) ?? name), before: 0, after: 0 };
        same.before += row.before;
        same.after += row.after;
        byName.set(name ?? row.key, same);
      }
      return { categories: topChanges([...byName.values()]), fixedCosts: topChanges([...fixed.values()]) };
    });
  }

  /**
   * Bu ay masrafı çıkarmak için gereken ciro (docs/sozlesme/basabas-ciro.md).
   * Ciroyla artan gider payı son üç tam aydan, sabit yük bu ayın kayıtlarından gelir.
   * `until`: eski bir yanıt yeniden kurulurken o yanıtın son günü.
   */
  async breakEven(access: Access, q: BreakEvenQueryDto, withStaff = true, until?: string) {
    requireAny(access, ['FINANCE_VIEW']);
    const base = await this.db.run(access, async (tx) => {
      // Kapanmış şubenin satışı da masrafı da bu ay beklenmez.
      const { branches, today: now } = await this.scope(tx, access, q, 1, undefined, true);
      const today = until && until < now ? until : now;
      const month = { from: firstOfMonth(today), to: lastOfMonth(today) };
      let from = month.from;
      for (let n = 0; n < 3; n++) from = firstOfMonth(addDays(from, -1));
      const ids = branches.map((b) => b.id);
      const revenue = await revenueDays(tx, branches, from, today, access.moduleEnabled('SALES'));
      const expenses = ids.length ? await tx.expense.groupBy({
        by: ['categoryId', 'branchId', 'businessDate'],
        where: { branchId: { in: ids }, deletedAt: null, occurrence: { is: null }, businessDate: { gte: dbDate(from), lte: dbDate(today) } },
        _sum: { amount: true },
      }) : [];
      const categories = await tx.expenseCategory.findMany({
        where: { id: { in: [...new Set(expenses.map((e) => e.categoryId))] } },
        select: { id: true, name: true, businessId: true, systemKey: true, costBehavior: true, business: { select: { name: true } } },
      });
      const occurrences = ids.length ? await tx.recurringCostOccurrence.findMany({
        where: { branchId: { in: ids }, dueDate: { gte: dbDate(month.from), lte: dbDate(month.to) }, status: { not: 'SKIPPED' } },
        select: { amount: true, status: true, branchId: true, recurringCostId: true, recurringCost: { select: { categoryId: true, category: { select: { systemKey: true } } } }, expense: { select: { amount: true, deletedAt: true } } },
      }) : [];
      const firstDue = occurrences.length ? await tx.recurringCostOccurrence.groupBy({
        by: ['recurringCostId'],
        where: { recurringCostId: { in: [...new Set(occurrences.map((o) => o.recurringCostId))] }, status: { not: 'SKIPPED' } },
        _min: { dueDate: true },
      }) : [];
      return { today, month, from, revenue, expenses, categories, occurrences, staffCosts: occurrences.some((o) => o.recurringCost.category.systemKey === 'STAFF'), since: new Map(firstDue.map((f) => [f.recurringCostId, dayOf(f._min.dueDate!)])) };
    });
    const { today, month } = base;
    const report = await this.profitData(access, { businessId: q.businessId, branchId: q.branchId, from: base.from, to: today, groupBy: 'month' }, withStaff, true);
    const current = report.rows.find((r) => r.key === bucketOf(today, 'month'))!;

    const kind = new Map(base.categories.map((c) => [c.id, costBehaviorOf(c)]));
    const { spent, moved } = movedToFixed(
      base.expenses.map((e) => ({ month: bucketOf(dayOf(e.businessDate), 'month'), branchId: e.branchId, categoryId: e.categoryId, amount: e._sum.amount ?? 0 })),
      base.occurrences.map((o) => ({ since: bucketOf(base.since.get(o.recurringCostId)!, 'month'), branchId: o.branchId, categoryId: o.recurringCost.categoryId, amount: paidOrExpected(o) })),
    );
    const revenue = new Map<string, number>();
    for (const k of new Set([...base.revenue.till.keys(), ...base.revenue.manual.keys()])) {
      const [branchId, day] = k.split('|');
      revenue.set(day, (revenue.get(day) ?? 0) + (base.revenue.of(branchId, day).net ?? 0));
    }
    const opened = [...revenue].filter(([, v]) => v > 0).map(([d]) => d).sort()[0] ?? today;
    const sumOf = (m: string, b: CostBehavior) => [...(spent.get(m) ?? [])].reduce((a, [id, v]) => a + (kind.get(id) === b ? v : 0), 0);
    const past = report.rows.filter((r) => r.key !== current.key && r.revenue > 0);
    // Satışın ay ortasında başladığı ay örnek olamaz: birkaç günlük personel bütün ay sanılırdı.
    const sold = past.filter((r) => r.key !== bucketOf(opened, 'month') || opensWithMonth(opened));
    // Gideri girilmemiş ay da olamaz: gider payını düşük, gereken ciroyu az gösterirdi.
    const full = sold.filter((r) => sumOf(r.key, 'VARIABLE') > 0);
    // Yeni açılan işletmenin tam ayı yoktur: iki haftası dolduysa bu ayın kendisi örnek olur.
    const openDays = Number(today.slice(8)) - (opened > month.from ? Number(opened.slice(8)) - 1 : 0);
    const enough = !full.length && openDays > 14 && current.revenue > 0;
    const partial = enough && sumOf(current.key, 'VARIABLE') > 0;
    const basis = partial ? [current] : full;
    const staffMonth = partial ? Math.round(((current.staffCost ?? 0) * Number(month.to.slice(8))) / openDays) : (basis[basis.length - 1]?.staffCost ?? 0);

    const perMonth = (sum: number) => (basis.length ? Math.round(sum / basis.length) : 0);
    const fixed = {
      recurring: base.occurrences.reduce((a, o) => a + paidOrExpected(o), 0),
      // Bu ay ortalamayı şimdiden geçtiyse gerçekleşen sayılır.
      expenses: Math.max(perMonth(basis.reduce((a, r) => a + sumOf(r.key, 'FIXED'), 0)), sumOf(current.key, 'FIXED')),
      staff: report.total.staffCost === null ? null : Math.max(staffMonth, current.staffCost ?? 0),
    };
    const fixedTotal = fixed.recurring + fixed.expenses + (fixed.staff ?? 0);
    const ready = !basis.length ? (sold.length || enough ? 'NO_EXPENSES' : past.length ? 'NO_FULL_MONTH' : 'NO_REVENUE') : fixedTotal <= 0 ? 'NO_FIXED' : 'OK';
    const basisRevenue = basis.reduce((a, r) => a + r.revenue, 0);
    const basisVariable = basis.reduce((a, r) => a + sumOf(r.key, 'VARIABLE'), 0);
    const result = ready === 'OK' ? breakEvenOf({ monthEnd: month.to, today, revenue: new Map([...revenue].filter(([d]) => d >= month.from || d >= addDays(today, -28))), basisRevenue, basisVariable, fixed: fixedTotal }) : null;
    const twice = new Set(base.categories.map((c) => c.businessId)).size > 1;
    // Maaşı gider olarak yazan işletmenin personel maliyeti girilmiştir.
    const paidStaff = base.categories.some((c) => c.systemKey === 'STAFF') || base.staffCosts;
    return {
      currency: report.currency,
      month,
      today,
      /** `NO_REVENUE`, `NO_EXPENSES`: örnek alınacak ay yok. `NO_FULL_MONTH`: satış geçen ayın ortasında başladı. `NO_FIXED`: sabit yük yok. `NO_MARGIN`: gider cirodan çok. */
      status: ready === 'OK' && !result ? ('NO_MARGIN' as const) : ready as 'OK' | 'NO_REVENUE' | 'NO_EXPENSES' | 'NO_FULL_MONTH' | 'NO_FIXED',
      revenue: current.revenue,
      result,
      basis: { partial, months: basis.map((r) => ({ key: r.key, label: r.label })), revenue: basisRevenue, variable: basisVariable },
      fixed: { ...fixed, total: fixedTotal, moved: perMonth(basis.reduce((a, r) => a + (moved.get(r.key) ?? 0), 0)), pending: base.occurrences.filter((o) => o.status === 'PENDING').reduce((a, o) => a + o.amount, 0) },
      staffStatus: report.total.staffCost === null ? ('EXCLUDED' as const) : report.staffCostStatus !== 'OK' || report.staffMissingRates ? ('INCOMPLETE' as const) : fixed.staff || paidStaff ? ('OK' as const) : ('NONE' as const),
      categories: base.categories
        .map((c) => ({
          id: c.id,
          name: labelText(c.name) ?? c.name,
          businessName: twice ? c.business.name : null,
          behavior: kind.get(c.id)!,
          canManage: access.coversBusiness('FINANCE_MANAGE', c.businessId),
          monthly: perMonth(basis.reduce((a, r) => a + (spent.get(r.key)?.get(c.id) ?? 0), 0)),
          current: spent.get(current.key)?.get(c.id) ?? 0,
        }))
        .filter((c) => c.monthly || c.current)
        .sort((a, b) => b.monthly - a.monthly || b.current - a.current || a.name.localeCompare(b.name, 'tr')),
    };
  }

  async profitExport(access: Access, q: ProfitQueryDto, lang: Lang = 'tr'): Promise<ExportFile> {
    const r = await this.profit(access, q);
    const byBranch = r.groupBy === 'branch';
    const staffNote =
      r.staffCostStatus === 'NO_PERMISSION' ? t(lang, 'Görme yetkiniz yok; kâra katılmadı')
      : r.staffCostStatus === 'UNAVAILABLE' ? t(lang, 'Hesaplanamadı; kâra katılmadı')
      : r.staffCostStatus === 'PARTIAL' ? t(lang, 'Eksik; gerçek kâr daha düşük olabilir')
      : r.staffMissingRates ? t(lang, 'Eksik: {n} kişinin ücreti girilmemiş; gerçek kâr daha düşük olabilir', { n: r.staffMissingRates })
      : t(lang, 'Eksiksiz');
    type R = (typeof r.rows)[number];
    // Şube satırında eksik, o şubenin kendi eksiğidir.
    const branchNote = { OK: t(lang, 'Eksiksiz'), INCOMPLETE: t(lang, 'Eksik; gerçek kâr daha düşük olabilir'), EXCLUDED: r.staffCostStatus === 'NO_PERMISSION' || r.staffCostStatus === 'UNAVAILABLE' ? staffNote : t(lang, 'Hesaplanamadı; kâra katılmadı') };
    const columns: CsvColumn<R>[] = [
      { header: byBranch ? t(lang, 'Şube') : t(lang, 'Dönem'), value: (x) => x.label },
      { header: t(lang, 'Ciro (TL)'), value: (x) => x.revenue / 100 },
      { header: t(lang, 'Giderler (TL)'), value: (x) => x.expenses / 100 },
      { header: t(lang, 'Sabit maliyetler (TL)'), value: (x) => x.fixedCosts / 100 },
      { header: t(lang, 'Personel maliyeti (TL)'), value: (x) => (x.staffCost === null ? null : x.staffCost / 100) },
      { header: t(lang, 'Diğer ödemeler (TL)'), value: (x) => x.otherPayments / 100 },
      { header: t(lang, 'Diğer tahsilatlar (TL)'), value: (x) => x.otherCollections / 100 },
      { header: t(lang, 'Tahmini kâr (TL)'), value: (x) => x.profit / 100 },
      { header: t(lang, 'Kâr oranı (%)'), value: (x) => x.marginPct },
      ...(byBranch ? [{ header: t(lang, 'Önceki dönem kârı (TL)'), value: (x: R) => ('previousProfit' in x && x.previousProfit !== null ? (x.previousProfit as number) / 100 : null) }] : []),
      ...(byBranch ? [{ header: t(lang, 'Önceki dönem notu'), value: (x: R) => ('unevenFixedCosts' in x && x.unevenFixedCosts ? t(lang, 'Kira gibi aylık maliyetler dönemlerden yalnız birine düşmüş olabilir; günlere yayarak yeniden bakın') : '') }] : []),
      // Eksik maliyet dosyada da söylenir: oranın neden boş, kârın neden yüksek olabileceği anlaşılsın.
      { header: t(lang, 'Personel maliyeti durumu'), value: (x) => (byBranch ? branchNote[x.staffStatus ?? 'EXCLUDED'] : staffNote) },
    ];
    return exportFile(q.format, `tahmini-kar-${r.from}_${r.to}`, t(lang, 'Tahmini kâr'), inCurrency(columns, r.currency), r.rows, { from: r.from, to: r.to, groupBy: r.groupBy, spread: r.spread, businessId: q.businessId ?? null, branchId: q.branchId ?? null });
  }
}
