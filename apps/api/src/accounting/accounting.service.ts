/**
 * Ay sonu maliyet kapanışı, hesap planı eşlemesi ve muhasebeciye aktarım.
 *
 * Kapanış işletme düzeyindedir (tüm şubeler): dönem başı ve sonu stok değeri,
 * alış, satılan malın maliyeti, zayi, sayım/düzeltme farkı ve kalan değerleme
 * farkı hesaplanır, dönemin yevmiye özetiyle birlikte dondurulur. Kapanan aya
 * fatura, gider ve stok hareketi yazılamaz (`period-lock.ts`).
 *
 * Yetki: görmek FINANCE_VIEW (işletmenin en az bir şubesi); kapatmak ve geri
 * açmak işletmenin tamamını kapsayan FINANCE_APPROVE; eşleme FINANCE_MANAGE
 * (işletmenin tamamı). Geri açma gerekçe ister ve denetim kaydına yazılır.
 */
import { assertNoVatLockOverlap } from '../finance/controls/controls.service';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { PrismaService, Tx } from '../db/prisma.service';
import { currentRequestMeta } from '../db/request-context';
import { actorName, businessToday, coveredBusiness, dbDate, visibleBranches } from '../finance/finance-common';
import { CsvColumn } from '../reports/csv';
import { costBranches, seesCost } from '../stock/cost-access';
import { ExportFile, exportFile, XLSX_MIME } from '../stock/stock-products.service';
import { buildXlsx, XlsxCell } from '../timesheet/xlsx';
import {
  entryTotals,
  EXPORT_LAYOUTS,
  ExportLayout,
  flatten,
  JournalEntry,
  layoutColumns,
  sapCheck,
  mapKey,
  MapSourceType,
  normalizeAccountCode,
  PAYMENT_METHOD_SYSTEM,
  periodLabel,
  periodRange,
  reconcile,
  shiftPeriod,
  SOURCE_LABEL,
  SYSTEM_ACCOUNT_KEYS,
  SYSTEM_ACCOUNTS,
  systemAccount,
  trialBalance,
} from './accounting';
import { ClosePeriodDto, JournalQueryDto, PeriodQueryDto, ReopenPeriodDto, SaveMapsDto, UnmarkExportsDto } from './accounting.dto';
import { EXPORTED_KINDS, exportState, invoiceFingerprints } from './invoice-exports';
import { buildJournal, costCloseEntry, JOURNAL_INVOICE_LIMIT, loadMaps } from './journal';
import { tmsg } from '../i18n/msg';
import { labelText, periodText } from '../i18n/label-text';

const READERS = ['FINANCE_VIEW'] as const;
const dayOf = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (day: string, n: number) => dayOf(new Date(dbDate(day).getTime() + n * 86_400_000));
const MAX_JOURNAL_DAYS = 400;
const PREVIEW_ENTRIES = 300;
const PERIOD_MONTHS = 13;
const PAYMENT_METHOD_LABEL: Record<string, string> = { CASH_REGISTER: 'Kasadan nakit', CASH: 'Kasa dışı nakit', CARD: 'Kredi / banka kartı', BANK_TRANSFER: 'Havale / EFT', OTHER: 'Diğer' };
const VAT_RATES = [0, 1, 10, 20];

/** Stok değerinin şube kırılımı ve en değerli ürünler. */
interface CostSnapshot {
  byBranch: { branchId: string; branchName: string; opening: number; closing: number; cogs: number; waste: number }[];
  topProducts: { productId: string; name: string; code: string; unit: string; quantity: number; unitCost: number | null; value: number }[];
  topCogs: { productId: string; name: string; code: string; value: number }[];
  missingCost: number;
  pendingInvoices: number;
  journal: { entries: number; counts: Record<string, number>; trial: ReturnType<typeof trialBalance>; warnings: string[] };
  previousClosed: boolean;
}

interface CostResult {
  period: string;
  start: string;
  end: string;
  flows: ReturnType<typeof reconcile>;
  snapshot: CostSnapshot;
}

@Injectable()
export class AccountingService {
  constructor(private readonly db: PrismaService) {}

  now() {
    return new Date();
  }

  private async businessScope(tx: Tx, access: Access, businessId: string) {
    const branches = await visibleBranches(tx, access, READERS, { businessId, includeArchived: true });
    if (!branches.length) {
      const exists = await tx.business.findUnique({ where: { id: businessId }, select: { id: true } });
      if (!exists) throw new NotFoundException('İşletme bulunamadı.');
      throw new ForbiddenException('Bu işletme yetki alanınızda değil.');
    }
    const today = businessToday(branches.find((b) => !b.archived) ?? branches[0], this.now());
    return { branches, today };
  }

  // --- Maliyet hesabı ---

  /** Bir ayın maliyet tablosunu hesaplar (dondurmaz). */
  private async compute(tx: Tx, businessId: string, period: string): Promise<CostResult> {
    const { start, end } = periodRange(period);
    const before = addDays(start, -1);
    const [products, warehouses, branches] = await Promise.all([
      tx.stockProduct.findMany({ where: { businessId }, select: { id: true, name: true, code: true, lastCost: true, unit: { select: { abbreviation: true } } } }),
      tx.stockWarehouse.findMany({ where: { businessId }, select: { id: true, branchId: true } }),
      tx.branch.findMany({ where: { businessId }, select: { id: true, name: true } }),
    ]);
    const productOf = new Map(products.map((p) => [p.id, p]));
    const branchOfWarehouse = new Map(warehouses.map((w) => [w.id, w.branchId]));
    const branchName = new Map(branches.map((b) => [b.id, b.name]));

    const costAt = async (day: string) => {
      const rows = await tx.$queryRaw<{ product_id: string; unit_cost: Prisma.Decimal }[]>(Prisma.sql`
        SELECT DISTINCT ON ("product_id") "product_id", "unit_cost"
        FROM "stock_movements"
        WHERE "business_id" = ${businessId}::uuid AND "business_date" <= ${day}::date AND "unit_cost" IS NOT NULL AND "quantity" > 0
        ORDER BY "product_id", "business_date" DESC, "created_at" DESC`);
      const m = new Map<string, number>();
      for (const r of rows) m.set(r.product_id, Number(r.unit_cost));
      for (const p of products) if (!m.has(p.id) && p.lastCost !== null) m.set(p.id, Number(p.lastCost));
      return m;
    };
    const qtyAt = (day: string) =>
      tx.$queryRaw<{ product_id: string; warehouse_id: string; q: Prisma.Decimal }[]>(Prisma.sql`
        SELECT "product_id", "warehouse_id", SUM("quantity") AS q
        FROM "stock_movements"
        WHERE "business_id" = ${businessId}::uuid AND "business_date" <= ${day}::date
        GROUP BY "product_id", "warehouse_id"`);

    const [costBefore, costEnd, qtyBefore, qtyEnd, flows] = await Promise.all([
      costAt(before),
      costAt(end),
      qtyAt(before),
      qtyAt(end),
      tx.$queryRaw<{ product_id: string; warehouse_id: string; type: string; q: Prisma.Decimal; v: Prisma.Decimal | null; n: bigint; nc: bigint }[]>(Prisma.sql`
        SELECT "product_id", "warehouse_id", "type", SUM("quantity") AS q, SUM("quantity" * "unit_cost") AS v, COUNT(*) AS n, COUNT("unit_cost") AS nc
        FROM "stock_movements"
        WHERE "business_id" = ${businessId}::uuid AND "business_date" BETWEEN ${start}::date AND ${end}::date
        GROUP BY "product_id", "warehouse_id", "type"`),
    ]);

    const byBranch = new Map<string, { opening: number; closing: number; cogs: number; waste: number }>();
    const branchRow = (warehouseId: string) => {
      const id = branchOfWarehouse.get(warehouseId) ?? '';
      const r = byBranch.get(id) ?? { opening: 0, closing: 0, cogs: 0, waste: 0 };
      byBranch.set(id, r);
      return r;
    };
    let missingCost = 0;
    const value = (q: number, cost: number | undefined) => (cost === undefined ? 0 : Math.round(q * cost));
    let opening = 0;
    for (const r of qtyBefore) {
      const v = value(Number(r.q), costBefore.get(r.product_id));
      opening += v;
      branchRow(r.warehouse_id).opening += v;
    }
    let closing = 0;
    const endByProduct = new Map<string, number>();
    for (const r of qtyEnd) {
      const q = Number(r.q);
      const cost = costEnd.get(r.product_id);
      if (cost === undefined && q !== 0) missingCost++;
      const v = value(q, cost);
      closing += v;
      branchRow(r.warehouse_id).closing += v;
      endByProduct.set(r.product_id, (endByProduct.get(r.product_id) ?? 0) + q);
    }
    const f = { purchases: 0, cogs: 0, waste: 0, countDiff: 0, adjustment: 0 };
    const cogsByProduct = new Map<string, number>();
    for (const r of flows) {
      const q = Number(r.q);
      // Hareketin kendi maliyeti tamsa onu, değilse dönem sonu birim maliyetini kullan.
      const v = r.v !== null && r.n === r.nc ? Math.round(Number(r.v)) : value(q, costEnd.get(r.product_id));
      switch (r.type) {
        case 'PURCHASE':
        case 'PURCHASE_REVERSAL':
          f.purchases += v;
          break;
        case 'SALE':
        case 'SALE_REVERSAL':
          f.cogs -= v;
          branchRow(r.warehouse_id).cogs -= v;
          cogsByProduct.set(r.product_id, (cogsByProduct.get(r.product_id) ?? 0) - v);
          break;
        case 'WASTE':
        case 'WASTE_REVERSAL':
          f.waste -= v;
          branchRow(r.warehouse_id).waste -= v;
          break;
        case 'COUNT_CORRECTION':
          f.countDiff += v;
          break;
        case 'ADJUSTMENT':
        case 'RESET':
        case 'OPENING':
          f.adjustment += v;
          break;
        default:
          // Transferler işletme içinde netleşir; kalan değerleme farkı "diğer"e düşer.
          break;
      }
    }

    // Önceki ay kapalıysa dönem başı değeri onun donmuş kapanış değeridir (zincir kopmaz).
    const prev = await tx.accountingPeriod.findFirst({ where: { businessId, period: shiftPeriod(period, -1), status: 'CLOSED' }, select: { closingValue: true } });
    if (prev) opening = prev.closingValue;

    const pendingInvoices = await tx.ledgerInvoice.count({ where: { businessId, deletedAt: null, status: { in: ['DRAFT', 'PENDING'] }, documentDate: { gte: dbDate(start), lte: dbDate(end) }, kind: { in: ['SALES', 'PURCHASE', 'PAYMENT', 'COLLECTION'] } } });
    const flowsDone = reconcile({ opening, closing, ...f });

    const maps = await loadMaps(tx, businessId);
    const journal = await buildJournal(tx, businessId, start, end, { maps, skipCostClose: true });
    const closeEntry = costCloseEntry(maps, { period, end, cogs: f.cogs, waste: f.waste, countDiff: f.countDiff, adjustment: f.adjustment });
    const all = [...journal.entries, { ...closeEntry, no: journal.entries.length + 1 }];

    const topProducts = [...endByProduct.entries()]
      .map(([id, q]) => {
        const p = productOf.get(id);
        const cost = costEnd.get(id);
        return { productId: id, name: p?.name ?? '', code: p?.code ?? '', unit: p?.unit.abbreviation ?? '', quantity: Math.round(q * 1000) / 1000, unitCost: cost ?? null, value: value(q, cost) };
      })
      .filter((r) => r.value !== 0)
      .sort((a, b) => b.value - a.value)
      .slice(0, 20);
    const topCogs = [...cogsByProduct.entries()]
      .map(([id, v]) => ({ productId: id, name: productOf.get(id)?.name ?? '', code: productOf.get(id)?.code ?? '', value: v }))
      .filter((r) => r.value > 0)
      .sort((a, b) => b.value - a.value)
      .slice(0, 10);

    return {
      period,
      start,
      end,
      flows: flowsDone,
      snapshot: {
        byBranch: [...byBranch.entries()].filter(([id]) => id).map(([id, r]) => ({ branchId: id, branchName: branchName.get(id) ?? '', ...r })).sort((a, b) => a.branchName.localeCompare(b.branchName, 'tr')),
        topProducts,
        topCogs,
        missingCost,
        pendingInvoices,
        journal: { entries: all.length, counts: { ...journal.counts, COST_CLOSE: 1 }, trial: trialBalance(all), warnings: journal.warnings },
        previousClosed: !!prev,
      },
    };
  }

  // --- Dönemler ---

  /** Son 13 ayın durumu ve kapanış geçmişi. */
  periods(access: Access, q: PeriodQueryDto) {
    return this.db.run(access, async (tx) => {
      const { today } = await this.businessScope(tx, access, q.businessId);
      const current = today.slice(0, 7);
      const months = Array.from({ length: PERIOD_MONTHS }, (_, i) => shiftPeriod(current, -i));
      const rows = await tx.accountingPeriod.findMany({ where: { businessId: q.businessId }, orderBy: { closedAt: 'desc' }, take: 200 });
      const closedOf = new Map(rows.filter((r) => r.status === 'CLOSED').map((r) => [r.period, r]));
      const canClose = access.coversBusiness('FINANCE_APPROVE', q.businessId);
      return {
        today,
        canClose,
        months: months.map((m) => {
          const c = closedOf.get(m);
          const { end } = periodRange(m);
          return {
            period: m,
            label: periodText(periodLabel(m)),
            status: c ? 'CLOSED' : end >= today ? 'RUNNING' : 'OPEN',
            closeId: c?.id ?? null,
            closingValue: c?.closingValue ?? null,
            cogsValue: c?.cogsValue ?? null,
            closedAt: c?.closedAt.toISOString() ?? null,
            closedByName: c?.closedByName ?? null,
          };
        }),
        history: rows.map((r) => this.periodView(r)),
      };
    });
  }

  private periodView(r: Prisma.AccountingPeriodGetPayload<object>) {
    return {
      id: r.id,
      period: r.period,
      label: periodText(periodLabel(r.period)),
      start: dayOf(r.periodStart),
      end: dayOf(r.periodEnd),
      status: r.status as 'CLOSED' | 'REOPENED',
      opening: r.openingValue,
      purchases: r.purchasesValue,
      cogs: r.cogsValue,
      waste: r.wasteValue,
      countDiff: r.countDiffValue,
      adjustment: r.adjustmentValue,
      other: r.otherValue,
      closing: r.closingValue,
      note: r.note,
      closedByName: r.closedByName,
      closedAt: r.closedAt.toISOString(),
      reopenedByName: r.reopenedByName,
      reopenedAt: r.reopenedAt?.toISOString() ?? null,
      reopenReason: r.reopenReason,
    };
  }

  /** Kapanmamış bir ayın tablosunu hesaplar (önizleme). */
  preview(access: Access, q: PeriodQueryDto) {
    return this.db.run(access, async (tx) => {
      const { today } = await this.businessScope(tx, access, q.businessId);
      const period = this.mustPeriod(q.period);
      const r = await this.compute(tx, q.businessId, period);
      const closed = await tx.accountingPeriod.findFirst({ where: { businessId: q.businessId, period, status: 'CLOSED' }, select: { id: true } });
      return { ...this.resultView(r), snapshot: await this.snapshotFor(tx, access, q.businessId, r.snapshot), closable: r.end < today && !closed, closedId: closed?.id ?? null, canClose: access.coversBusiness('FINANCE_APPROVE', q.businessId) };
    });
  }

  /**
   * Ay sonu toplamları ve yevmiye muhasebe yetkisinin işidir. Ürün ürün birim
   * maliyet ve değer ise işletmenin bütün şubelerinde maliyeti görebilene
   * döner; ötekine bu iki liste boş gelir, saklanan kapanış değişmez.
   */
  private async snapshotFor(tx: Tx, access: Access, businessId: string, s: CostSnapshot): Promise<CostSnapshot> {
    return seesCost(access, await costBranches(tx, businessId)) ? s : { ...s, topProducts: [], topCogs: [] };
  }

  private resultView(r: CostResult) {
    return { period: r.period, label: periodText(periodLabel(r.period)), start: r.start, end: r.end, ...r.flows, snapshot: r.snapshot };
  }

  private mustPeriod(p: string | undefined): string {
    if (!p) throw new BadRequestException('Dönemi seçin.');
    try {
      periodRange(p);
    } catch {
      throw new BadRequestException('Dönem YYYY-AA biçiminde olmalı.');
    }
    return p;
  }

  /** Ayı kapatır: tabloyu dondurur, aya yazmayı kilitler. */
  close(access: Access, dto: ClosePeriodDto) {
    return this.db.run(access, async (tx) => {
      await coveredBusiness(tx, access, dto.businessId, 'FINANCE_APPROVE');
      const { today } = await this.businessScope(tx, access, dto.businessId);
      const period = this.mustPeriod(dto.period);
      const { end } = periodRange(period);
      if (end >= today) throw new BadRequestException('Yalnız bitmiş bir ay kapatılabilir.');
      // Aynı işletmenin eşzamanlı kapanışlarını sıraya sok.
      await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "businesses" WHERE "id" = ${dto.businessId}::uuid FOR UPDATE`);
      const already = await tx.accountingPeriod.findFirst({ where: { businessId: dto.businessId, period, status: 'CLOSED' }, select: { id: true } });
      if (already) throw new ConflictException(tmsg('{period} zaten kapalı.', { period: periodLabel(period) }));
      const r = await this.compute(tx, dto.businessId, period);
      if (r.snapshot.pendingInvoices > 0 && !dto.acceptPending) {
        throw new ConflictException(tmsg('{period} döneminde onay bekleyen {count} belge var. Önce onaylayın ya da reddedin; bilerek kapatmak için onay kutusunu işaretleyin.', { period: periodLabel(period), count: r.snapshot.pendingInvoices }));
      }
      const actor = await actorName(tx, access);
      const row = await tx.accountingPeriod.create({
        data: {
          accountId: access.accountId,
          businessId: dto.businessId,
          period,
          periodStart: dbDate(r.start),
          periodEnd: dbDate(r.end),
          status: 'CLOSED',
          openingValue: r.flows.opening,
          purchasesValue: r.flows.purchases,
          cogsValue: r.flows.cogs,
          wasteValue: r.flows.waste,
          countDiffValue: r.flows.countDiff,
          adjustmentValue: r.flows.adjustment,
          otherValue: r.flows.other,
          closingValue: r.flows.closing,
          snapshot: r.snapshot as unknown as Prisma.InputJsonValue,
          note: dto.note?.trim() || null,
          closedById: access.userId ?? null,
          closedByName: actor,
        },
      });
      await audit(tx, access, {
        action: 'accounting.period_closed',
        entityType: 'ACCOUNTING_PERIOD',
        entityId: row.id,
        meta: { businessId: dto.businessId, period, closingValue: r.flows.closing, cogsValue: r.flows.cogs, wasteValue: r.flows.waste, pendingInvoices: r.snapshot.pendingInvoices },
      });
      return this.detailOf(tx, access, row.id);
    });
  }

  private async detailOf(tx: Tx, access: Access, id: string) {
    const row = await tx.accountingPeriod.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('Kapanış bulunamadı.');
    // Kapanıştan sonra o aya düşen hareket (ör. geç gelen satış senkronu): tablo donmuş kalır, sayısı gösterilir.
    const late = await tx.stockMovement.count({ where: { businessId: row.businessId, businessDate: { gte: row.periodStart, lte: row.periodEnd }, createdAt: { gt: row.closedAt } } });
    const s = await this.snapshotFor(tx, access, row.businessId, row.snapshot as unknown as CostSnapshot);
    return { ...this.periodView(row), businessId: row.businessId, snapshot: s, lateMovements: row.status === 'CLOSED' ? late : 0 };
  }

  detail(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const row = await tx.accountingPeriod.findUnique({ where: { id }, select: { businessId: true } });
      if (!row) throw new NotFoundException('Kapanış bulunamadı.');
      await this.businessScope(tx, access, row.businessId);
      return { ...(await this.detailOf(tx, access, id)), canClose: access.coversBusiness('FINANCE_APPROVE', row.businessId) };
    });
  }

  /** Kapanmış ayı geri açar. Sonraki ay kapalıysa önce o açılmalı (zincir bozulmasın). */
  reopen(access: Access, id: string, dto: ReopenPeriodDto) {
    return this.db.run(access, async (tx) => {
      const row = await tx.accountingPeriod.findUnique({ where: { id } });
      if (!row) throw new NotFoundException('Kapanış bulunamadı.');
      await coveredBusiness(tx, access, row.businessId, 'FINANCE_APPROVE');
      if (row.status !== 'CLOSED') throw new ConflictException('Bu kapanış zaten geri açılmış.');
      const later = await tx.accountingPeriod.findFirst({ where: { businessId: row.businessId, status: 'CLOSED', periodStart: { gt: row.periodEnd } }, orderBy: { periodStart: 'asc' }, select: { period: true } });
      if (later) throw new ConflictException(tmsg('Sonraki dönem ({period}) kapalı. Önce onu geri açın.', { period: periodLabel(later.period) }));
      // u-muhasebe B5: KDV beyannamesi kilitli dönemin maliyet kapanışı geri açılmaz.
      await assertNoVatLockOverlap(tx, row.businessId, row.periodStart, row.periodEnd);
      const reason = dto.reason.trim();
      const actor = await actorName(tx, access);
      await tx.accountingPeriod.update({ where: { id }, data: { status: 'REOPENED', reopenedById: access.userId ?? null, reopenedByName: actor, reopenedAt: this.now(), reopenReason: reason } });
      await audit(tx, access, { action: 'accounting.period_reopened', entityType: 'ACCOUNTING_PERIOD', entityId: id, meta: { businessId: row.businessId, period: row.period, reason, closedByName: row.closedByName } });
      return this.detailOf(tx, access, id);
    });
  }

  /** Kapanış tablosu (Excel): özet, şube kırılımı, en değerli ürünler, yevmiye özeti. */
  async periodExport(access: Access, id: string): Promise<ExportFile> {
    const d = await this.detail(access, id);
    const s = d.snapshot;
    const summary: XlsxCell[][] = [
      ['Dönem', d.label],
      ['Durum', d.status === 'CLOSED' ? 'Kapalı' : 'Geri açıldı'],
      ['Kapatan', d.closedByName],
      ['Kapanış zamanı', d.closedAt],
      [],
      ['Kalem', 'Tutar (TL)'],
      ['Dönem başı stok değeri', d.opening / 100],
      ['+ Alışlar (stok girişi)', d.purchases / 100],
      ['− Satılan malın maliyeti', d.cogs / 100],
      ['− Zayi ve fire', d.waste / 100],
      ['± Sayım farkı', d.countDiff / 100],
      ['± Elle düzeltme ve açılış', d.adjustment / 100],
      ['± Diğer (transfer ve değerleme farkı)', d.other / 100],
      ['= Dönem sonu stok değeri', d.closing / 100],
    ];
    if (d.reopenedAt) summary.push([], ['Geri açan', d.reopenedByName ?? ''], ['Geri açma gerekçesi', d.reopenReason ?? '']);
    const branches: XlsxCell[][] = [['Şube', 'Dönem başı (TL)', 'Satılan malın maliyeti (TL)', 'Zayi (TL)', 'Dönem sonu (TL)'], ...s.byBranch.map((b) => [b.branchName, b.opening / 100, b.cogs / 100, b.waste / 100, b.closing / 100])];
    const products: XlsxCell[][] = [['Stok kodu', 'Ürün', 'Miktar', 'Birim', 'Birim maliyet (TL)', 'Değer (TL)'], ...s.topProducts.map((p) => [p.code, p.name, p.quantity, p.unit, p.unitCost === null ? '' : p.unitCost / 100, p.value / 100])];
    const trial: XlsxCell[][] = [['Hesap kodu', 'Hesap adı', 'Borç (TL)', 'Alacak (TL)', 'Bakiye (TL)'], ...s.journal.trial.map((t) => [t.code, t.name, t.debit / 100, t.credit / 100, t.balance / 100])];
    return {
      filename: `maliyet-kapanisi-${d.period}.xlsx`,
      mime: XLSX_MIME,
      body: buildXlsx([
        { name: 'Özet', rows: summary, widths: [38, 20] },
        { name: 'Şubeler', rows: branches, widths: [28, 16, 24, 14, 16] },
        ...(s.topProducts.length ? [{ name: 'Stok değeri', rows: products, widths: [14, 32, 12, 8, 18, 16] }] : []),
        { name: 'Yevmiye özeti', rows: trial, widths: [14, 34, 16, 16, 16] },
      ]),
      meta: { businessId: d.businessId, period: d.period },
    };
  }

  // --- Hesap planı eşlemesi ---

  maps(access: Access, q: PeriodQueryDto) {
    return this.db.run(access, async (tx) => {
      await this.businessScope(tx, access, q.businessId);
      const [rows, tags, categories] = await Promise.all([
        tx.accountingAccountMap.findMany({ where: { businessId: q.businessId } }),
        tx.ledgerTag.findMany({ where: { businessId: q.businessId, archivedAt: null }, select: { id: true, name: true, direction: true }, orderBy: { name: 'asc' } }),
        tx.expenseCategory.findMany({ where: { businessId: q.businessId, archivedAt: null }, select: { id: true, name: true }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] }),
      ]);
      const saved = new Map(rows.map((r) => [mapKey(r.sourceType as MapSourceType, r.sourceKey), r]));
      const item = (sourceType: MapSourceType, sourceKey: string, label: string, group: string, suggested: { code: string; name: string } | null) => {
        const m = saved.get(mapKey(sourceType, sourceKey));
        return { sourceType, sourceKey, label, group, accountCode: m?.accountCode ?? '', accountName: m?.accountName ?? '', suggestedCode: suggested?.code ?? '', suggestedName: suggested?.name ?? '' };
      };
      const maps = new Map(rows.map((r) => [`${r.sourceType}:${r.sourceKey}`, { code: r.accountCode, name: r.accountName }]));
      return {
        canManage: access.coversBusiness('FINANCE_MANAGE', q.businessId),
        items: [
          ...SYSTEM_ACCOUNT_KEYS.map((k) => item('SYSTEM', k, SYSTEM_ACCOUNTS[k].label, 'Temel hesaplar', SYSTEM_ACCOUNTS[k])),
          ...Object.keys(PAYMENT_METHOD_SYSTEM).map((k) => item('PAYMENT_METHOD', k, PAYMENT_METHOD_LABEL[k] ?? k, 'Ödeme yöntemleri', systemAccount(maps, PAYMENT_METHOD_SYSTEM[k]))),
          ...VAT_RATES.map((r) => item('VAT_IN', String(r), `İndirilecek KDV %${r}`, 'KDV oranları', { code: `${systemAccount(maps, 'VAT_INPUT').code}.${String(r).padStart(2, '0')}`, name: `İndirilecek KDV %${r}` })),
          ...VAT_RATES.map((r) => item('VAT_OUT', String(r), `Hesaplanan KDV %${r}`, 'KDV oranları', { code: `${systemAccount(maps, 'VAT_OUTPUT').code}.${String(r).padStart(2, '0')}`, name: `Hesaplanan KDV %${r}` })),
          ...categories.map((c) => item('EXPENSE_CATEGORY', c.id, c.name, 'Gider kategorileri', null)),
          ...tags.map((t) => item('TAG', t.id, t.name, t.direction === 'INCOME' ? 'Gelir etiketleri' : t.direction === 'EXPENSE' ? 'Gider etiketleri' : 'Gelir ve gider etiketleri', null)),
        ],
      };
    });
  }

  /** Eşlemeleri toplu kaydeder; boş kod eşlemeyi siler (önerilen ya da varsayılan kod kullanılır). */
  saveMaps(access: Access, dto: SaveMapsDto) {
    return this.db.run(access, async (tx) => {
      await coveredBusiness(tx, access, dto.businessId, 'FINANCE_MANAGE');
      const [tagIds, categoryIds] = await Promise.all([
        tx.ledgerTag.findMany({ where: { businessId: dto.businessId }, select: { id: true } }).then((r) => new Set(r.map((t) => t.id))),
        tx.expenseCategory.findMany({ where: { businessId: dto.businessId }, select: { id: true } }).then((r) => new Set(r.map((c) => c.id))),
      ]);
      const valid = (type: MapSourceType, key: string) =>
        type === 'SYSTEM' ? (SYSTEM_ACCOUNT_KEYS as string[]).includes(key)
        : type === 'PAYMENT_METHOD' ? key in PAYMENT_METHOD_SYSTEM
        : type === 'VAT_IN' || type === 'VAT_OUT' ? /^\d{1,2}$/.test(key) && Number(key) <= 99
        : type === 'TAG' ? tagIds.has(key)
        : categoryIds.has(key);
      const actor = await actorName(tx, access);
      let saved = 0;
      let removed = 0;
      for (const it of dto.items) {
        if (!valid(it.sourceType, it.sourceKey)) throw new BadRequestException('Eşlenecek kalem bu işletmeye ait değil.');
        let code: string | null;
        try {
          code = normalizeAccountCode(it.accountCode);
        } catch (e) {
          throw new BadRequestException((e as Error).message);
        }
        const where = { businessId_sourceType_sourceKey: { businessId: dto.businessId, sourceType: it.sourceType, sourceKey: it.sourceKey } };
        if (!code) {
          removed += (await tx.accountingAccountMap.deleteMany({ where: { businessId: dto.businessId, sourceType: it.sourceType, sourceKey: it.sourceKey } })).count;
          continue;
        }
        const name = it.accountName?.trim() || null;
        await tx.accountingAccountMap.upsert({
          where,
          create: { accountId: access.accountId, businessId: dto.businessId, sourceType: it.sourceType, sourceKey: it.sourceKey, accountCode: code, accountName: name, updatedByName: actor },
          update: { accountCode: code, accountName: name, updatedByName: actor },
        });
        saved++;
      }
      await audit(tx, access, { action: 'accounting.maps_saved', entityType: 'BUSINESS', entityId: dto.businessId, meta: { saved, removed } });
      return { saved, removed };
    });
  }

  // --- Yevmiye ---

  private journalRange(q: JournalQueryDto) {
    if (!q.from || !q.to) throw new BadRequestException('Başlangıç ve bitiş tarihini seçin.');
    if (q.to < q.from) throw new BadRequestException('Bitiş tarihi başlangıçtan önce olamaz.');
    const days = (dbDate(q.to).getTime() - dbDate(q.from).getTime()) / 86_400_000;
    if (days > MAX_JOURNAL_DAYS) throw new BadRequestException(tmsg('Aralık en çok {days} gün olabilir.', { days: MAX_JOURNAL_DAYS }));
    return { from: q.from, to: q.to };
  }

  /** İstenen belge kümesi: `NEW` geçmemiş ya da değişmiş belgeler, `batchId` eski dosyanın belgeleri, yoksa hepsi. */
  private async documentIds(tx: Tx, q: JournalQueryDto, from: string, to: string): Promise<string[] | undefined> {
    if (q.batchId) return (await tx.ledgerInvoiceExport.findMany({ where: { businessId: q.businessId, batchId: q.batchId }, select: { invoiceId: true } })).map((r) => r.invoiceId);
    if (q.documents !== 'NEW') return undefined;
    const rows = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
      SELECT i."id" FROM "ledger_invoices" i LEFT JOIN "ledger_invoice_exports" e ON e."invoice_id" = i."id"
      WHERE i."business_id" = ${q.businessId}::uuid AND i."status" = 'APPROVED' AND i."kind"::text = ANY(${[...EXPORTED_KINDS]}) AND i."document_date" BETWEEN ${from}::date AND ${to}::date
        AND (e."id" IS NULL OR e."approved_at" IS DISTINCT FROM i."decided_at")
      ORDER BY i."document_date", i."created_at" LIMIT ${JOURNAL_INVOICE_LIMIT + 1}`);
    return rows.map((r) => r.id);
  }

  /** Dosyaya giren belgeleri işaretler (yeniden aktarılan belgede işaret yenilenir). */
  private async markExported(tx: Tx, access: Access, businessId: string, layout: string, documents: ReadonlyMap<string, Date | null>): Promise<string> {
    const batchId = randomUUID();
    const prints = await invoiceFingerprints(tx, [...documents.keys()]);
    const by = await actorName(tx, access);
    const at = this.now();
    const rows = [...prints].map(([invoiceId, p]) => {
      // Fişler okunduktan sonra onayı kalkıp yeniden verilen belgenin dosyadaki hali eskidir: işaret dosyadakini anlatır, belge "değişti" görünür.
      const approvedAt = documents.get(invoiceId) ?? null;
      const same = approvedAt?.getTime() === p.approvedAt?.getTime();
      return { id: randomUUID(), accountId: access.accountId, businessId, invoiceId, batchId, layout, fingerprint: same ? p.fingerprint : '', approvedAt, exportedAt: at, exportedById: access.userId ?? null, exportedByName: by };
    });
    await tx.ledgerInvoiceExport.deleteMany({ where: { invoiceId: { in: rows.map((r) => r.invoiceId) } } });
    for (let i = 0; i < rows.length; i += 1000) await tx.ledgerInvoiceExport.createMany({ data: rows.slice(i, i + 1000) });
    return batchId;
  }

  exportBatches(access: Access, businessId: string) {
    return this.db.run(access, async (tx) => {
      await this.businessScope(tx, access, businessId);
      const rows = await tx.$queryRaw<{ batch_id: string; layout: string; exported_at: Date; name: string; n: bigint; first: Date; last: Date }[]>(Prisma.sql`
        SELECT e."batch_id", e."layout", e."exported_at", e."exported_by_name" AS name, count(*) AS n, min(i."document_date") AS first, max(i."document_date") AS last
        FROM "ledger_invoice_exports" e JOIN "ledger_invoices" i ON i."id" = e."invoice_id"
        WHERE e."business_id" = ${businessId}::uuid
        GROUP BY e."batch_id", e."layout", e."exported_at", e."exported_by_name" ORDER BY e."exported_at" DESC LIMIT 100`);
      return { items: rows.map((r) => ({ batchId: r.batch_id, layout: r.layout, exportedAt: r.exported_at.toISOString(), exportedByName: r.name, documentCount: Number(r.n), from: dayOf(r.first), to: dayOf(r.last) })), canUnmark: access.coversBusiness('FINANCE_MANAGE', businessId) };
    });
  }

  unmark(access: Access, dto: UnmarkExportsDto) {
    return this.db.run(access, async (tx) => {
      await coveredBusiness(tx, access, dto.businessId, 'FINANCE_MANAGE');
      const ids = [...new Set(dto.invoiceIds)];
      const marks = await tx.ledgerInvoiceExport.findMany({ where: { businessId: dto.businessId, invoiceId: { in: ids } }, select: { invoiceId: true, batchId: true, exportedAt: true, invoice: { select: { documentNo: true } } } });
      if (marks.length !== ids.length) throw new NotFoundException('Belge bulunamadı.');
      await tx.ledgerInvoiceExport.deleteMany({ where: { invoiceId: { in: ids } } });
      for (const m of marks) await audit(tx, access, { action: 'accounting.export_unmarked', entityType: 'INVOICE', entityId: m.invoiceId, meta: { documentNo: m.invoice.documentNo, batchId: m.batchId, exportedAt: m.exportedAt.toISOString(), reason: dto.reason.trim() } });
      return { unmarked: marks.length };
    });
  }

  journal(access: Access, q: JournalQueryDto) {
    return this.db.run(access, async (tx) => {
      await this.businessScope(tx, access, q.businessId);
      const { from, to } = this.journalRange(q);
      const documentIds = await this.documentIds(tx, q, from, to);
      const j = await buildJournal(tx, q.businessId, from, to, { ticketSales: q.salesBasis === 'TICKET', documentIds });
      // Sayılar veritabanında toplanır: bir yılda on binlerce işaretli belge olabilir.
      const inRange = Prisma.sql`i."business_id" = ${q.businessId}::uuid AND i."kind"::text = ANY(${[...EXPORTED_KINDS]}) AND i."document_date" BETWEEN ${from}::date AND ${to}::date`;
      const [counts] = await tx.$queryRaw<{ none: number; exported: number; changed: number; removed: number }[]>(Prisma.sql`
        SELECT count(*) FILTER (WHERE e."id" IS NULL AND i."status" = 'APPROVED' AND i."deleted_at" IS NULL)::int AS none,
          count(*) FILTER (WHERE e."id" IS NOT NULL AND i."status" = 'APPROVED' AND e."approved_at" IS NOT DISTINCT FROM i."decided_at")::int AS exported,
          count(*) FILTER (WHERE e."id" IS NOT NULL AND i."status" = 'APPROVED' AND e."approved_at" IS DISTINCT FROM i."decided_at")::int AS changed,
          count(*) FILTER (WHERE e."id" IS NOT NULL AND i."status" <> 'APPROVED')::int AS removed
        FROM "ledger_invoices" i LEFT JOIN "ledger_invoice_exports" e ON e."invoice_id" = i."id" WHERE ${inRange}`);
      const removed = await tx.ledgerInvoiceExport.findMany({
        where: { invoice: { businessId: q.businessId, kind: { in: [...EXPORTED_KINDS] }, documentDate: { gte: dbDate(from), lte: dbDate(to) }, status: { not: 'APPROVED' } } },
        select: { invoiceId: true, exportedAt: true, invoice: { select: { status: true, documentNo: true, documentDate: true, grandTotal: true, deletedAt: true } } },
        orderBy: { exportedAt: 'desc' },
        take: 100,
      });
      const preview = j.entries.slice(0, PREVIEW_ENTRIES);
      const marks = await tx.ledgerInvoiceExport.findMany({ where: { invoiceId: { in: preview.flatMap((e) => e.documentId ?? []) } }, select: { invoiceId: true, approvedAt: true, exportedAt: true, invoice: { select: { status: true, decidedAt: true } } } });
      const stateOf = new Map(marks.map((m) => [m.invoiceId, { state: exportState(m.invoice, m), exportedAt: m.exportedAt.toISOString() }]));
      const totals = j.entries.reduce((s, e) => {
        const t = entryTotals(e);
        return { debit: s.debit + t.debit, credit: s.credit + t.credit };
      }, { debit: 0, credit: 0 });
      return {
        from,
        to,
        layouts: Object.entries(EXPORT_LAYOUTS).map(([key, v]) => ({ key, label: v.label })),
        counts: j.counts,
        warnings: j.warnings,
        truncated: j.truncated,
        totals,
        entryCount: j.entries.length,
        entries: preview.map((e) => ({ ...e, sourceLabel: labelText(SOURCE_LABEL[e.source]) ?? e.source, ...(e.documentId ? { exportState: stateOf.get(e.documentId)?.state ?? 'NONE', exportedAt: stateOf.get(e.documentId)?.exportedAt ?? null } : {}) })),
        /** Aralıktaki belgelerin muhasebeye geçme durumu (belge sayısı). */
        exportCounts: counts,
        /** Muhasebeye geçtikten sonra onayı kalkan, iptal edilen ya da silinen belgeler: muhasebeden de çıkarılmalı. */
        removedDocuments: removed.map((m) => ({ id: m.invoiceId, documentNo: m.invoice.documentNo, documentDate: dayOf(m.invoice.documentDate), grandTotal: m.invoice.grandTotal, status: m.invoice.status, deleted: !!m.invoice.deletedAt, exportedAt: m.exportedAt.toISOString() })),
        trial: trialBalance(j.entries),
      };
    });
  }

  async journalExport(access: Access, q: JournalQueryDto): Promise<ExportFile> {
    const layout = (q.layout ?? 'GENEL') as ExportLayout;
    const j = await this.db.run(access, async (tx) => {
      await this.businessScope(tx, access, q.businessId);
      const { from, to } = this.journalRange(q);
      const mark = q.mark !== 'false' && !q.batchId && !currentRequestMeta().readOnly;
      // Aynı işletmenin dosyaları sırayla alınır: iki istek aynı yeni belgeyi iki dosyaya koymaz.
      if (mark) await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${`accounting-export:${q.businessId}`}))`);
      const built = await buildJournal(tx, q.businessId, from, to, { ticketSales: q.salesBasis === 'TICKET', documentIds: await this.documentIds(tx, q, from, to) });
      const documents = new Map(built.entries.flatMap((e) => (e.documentId ? [[e.documentId, built.approvedAt.get(e.documentId) ?? null] as const] : [])));
      const batchId = mark && documents.size ? await this.markExported(tx, access, q.businessId, layout, documents) : null;
      return { from, to, ...built, batchId };
    });
    const rows = flatten(j.entries);
    const columns = layoutColumns(layout, { companyCode: q.companyCode }) as CsvColumn<(typeof rows)[number]>[];
    const base = `yevmiye-${layout.toLowerCase()}${q.salesBasis === 'TICKET' && !q.batchId && q.documents !== 'NEW' ? '-adisyon' : ''}${q.documents === 'NEW' && !q.batchId ? '-yeni' : ''}-${j.from}-${j.to}`;
    const sap = layout === 'SAP' ? sapCheck(j.entries) : null;
    const meta = { businessId: q.businessId, from: j.from, to: j.to, layout, salesBasis: q.salesBasis ?? 'INVOICE', entries: j.entries.length, ...(j.batchId ? { batchId: j.batchId } : {}), ...(q.documents === 'NEW' ? { documents: 'NEW' } : {}), ...(sap ? { sapWarnings: sap.warnings.length } : {}) };
    if (q.format === 'xlsx') {
      const trial = trialBalance(j.entries);
      const sheet: XlsxCell[][] = [columns.map((c) => c.header), ...rows.map((r) => columns.map((c) => c.value(r) as XlsxCell))];
      const trialSheet: XlsxCell[][] = [['Hesap kodu', 'Hesap adı', 'Borç (TL)', 'Alacak (TL)', 'Bakiye (TL)'], ...trial.map((t) => [t.code, t.name, t.debit / 100, t.credit / 100, t.balance / 100])];
      // SAP düzeninde yüklemeden önce belge başına denetim sayfası.
      const sapSheet: XlsxCell[][] | null = sap
        ? [
            ['Belge no (geçici)', 'Referans', 'Tarih', 'Kalem sayısı', 'Borç (TL)', 'Alacak (TL)', 'Dengeli', '999 kalem sınırı', 'Kırpılan alanlar'],
            ...sap.rows.map((r) => [r.no, r.documentNo, r.date, r.items, r.debit / 100, r.credit / 100, r.balanced ? 'Evet' : 'Hayır', r.overItemLimit ? 'Aşıyor' : 'Uygun', r.truncated.join(', ')]),
            ...(sap.warnings.length ? [[], ...sap.warnings.map((w) => [w])] : [[], ['Bütün belgeler dengeli, kalem sınırı içinde ve alan uzunluklarına uygun.']]),
          ]
        : null;
      return {
        filename: `${base}.xlsx`,
        mime: XLSX_MIME,
        body: buildXlsx([
          { name: 'Yevmiye', rows: sheet, widths: columns.map((c) => Math.max(12, c.header.length + 4)) },
          { name: 'Hesap özeti', rows: trialSheet, widths: [14, 34, 16, 16, 16] },
          ...(sapSheet ? [{ name: 'SAP denetimi', rows: sapSheet, widths: [16, 18, 12, 12, 14, 14, 10, 16, 20] }] : []),
        ]),
        meta: { ...meta, rows: rows.length, format: 'xlsx' },
      };
    }
    return exportFile(base, 'Yevmiye', 'csv', columns, rows, meta);
  }

  /** Yevmiyenin her fişi dengeli mi (test ve tanı için). */
  static unbalanced(entries: JournalEntry[]) {
    return entries.filter((e) => {
      const t = entryTotals(e);
      return t.debit !== t.credit;
    });
  }
}
