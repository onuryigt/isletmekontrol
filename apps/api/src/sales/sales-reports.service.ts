/**
 * Satış raporları: ciro (şube, işletme, gün, saat), ödeme tipleri, en çok
 * satan ürünler, kategoriler, iptal ve iadeler; önceki dönem ya da geçen
 * yılla karşılaştırma.
 *
 * Tanımlar (tutarlar kuruş):
 *  - Satış (brüt ciro): tamamlanmış satış fişlerinin toplamı.
 *  - İade: tamamlanmış iade fişlerinin toplamı.
 *  - Net ciro: satış − iade.
 *  - Fiş sayısı ve ortalama sepet: tamamlanmış satış fişleri.
 *  - İptal: iptal edilmiş fişler (rakamlara katılmaz, ayrı gösterilir).
 * Gün ve saat, satışın yapıldığı şubenin saat dilimine göredir.
 */
import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { Access } from '../access/access';
import { PrismaService, Tx } from '../db/prisma.service';
import { toCsv } from '../reports/csv';
import { reportPeriod, ReportPeriod } from '../reports/period';
import { ExportTable, SalesListQueryDto, SalesQueryDto, SalesSummaryQueryDto } from './dto';
import { PAYMENT_LABEL } from './normalized';
import { DEFAULT_RULES, discountPct, flagsOf } from './suspicious';

const PERM = 'SALES_VIEW';
const DAY = 86_400_000;
const DEFAULT_TOP = 20;

export interface ScopeBranch {
  id: string;
  name: string;
  businessId: string;
  businessName: string;
  timezone: string;
  archived: boolean;
}

export interface SalesScope {
  period: ReportPeriod;
  branches: ScopeBranch[];
  branchIds: string[];
}

export interface Totals {
  gross: number;
  returns: number;
  net: number;
  receipts: number;
  avgBasket: number;
  discount: number;
  cancelledCount: number;
  cancelledTotal: number;
  returnCount: number;
}

const tl = (kurus: number) => Math.round(kurus) / 100;
const num = (v: unknown) => (v === null || v === undefined ? 0 : Number(v));
const LOCAL = Prisma.sql`((s.sold_at AT TIME ZONE 'UTC') AT TIME ZONE COALESCE(br.timezone, b.timezone))`;
const SIGNED = Prisma.sql`(CASE WHEN s.type = 'RETURN' THEN -s.total ELSE s.total END)`;
const DONE = Prisma.sql`s.status = 'COMPLETED'`;

function change(now: number, before: number): number | null {
  if (!before) return null;
  return Math.round(((now - before) / Math.abs(before)) * 1000) / 10;
}

function shiftPeriod(p: ReportPeriod, compare: 'previous' | 'lastYear') {
  if (compare === 'previous') {
    const len = p.end.getTime() - p.start.getTime();
    const days = Math.round((p.lastDay.getTime() - p.firstDay.getTime()) / DAY) + 1;
    const firstDay = new Date(p.firstDay.getTime() - days * DAY);
    const lastDay = new Date(p.firstDay.getTime() - DAY);
    return { start: new Date(p.start.getTime() - len), end: p.start, fromDay: firstDay.toISOString().slice(0, 10), toDay: lastDay.toISOString().slice(0, 10) };
  }
  const back = (d: Date) => {
    const x = new Date(d);
    x.setUTCFullYear(x.getUTCFullYear() - 1);
    return x;
  };
  return { start: back(p.start), end: back(p.end), fromDay: back(p.firstDay).toISOString().slice(0, 10), toDay: back(p.lastDay).toISOString().slice(0, 10) };
}

@Injectable()
export class SalesReportsService {
  constructor(private readonly db: PrismaService) {}

  /** Yetkilinin kapsadığı ve filtrelere uyan şubeler (arşivlenmişler dahil: geçmiş satışlar için). */
  async scope(tx: Tx, access: Access, q: SalesQueryDto, now: Date): Promise<SalesScope> {
    const where = access.branchWhere(PERM);
    if (!where) throw new ForbiddenException('Satışları görme yetkiniz yok.');
    const rows = await tx.branch.findMany({
      where,
      include: { business: { select: { name: true, timezone: true, archivedAt: true } } },
      orderBy: [{ business: { name: 'asc' } }, { name: 'asc' }],
    });
    let branches: ScopeBranch[] = rows.map((b) => ({
      id: b.id,
      name: b.name,
      businessId: b.businessId,
      businessName: b.business.name,
      timezone: b.timezone ?? b.business.timezone,
      archived: !!(b.archivedAt || b.business.archivedAt),
    }));
    if (q.businessId) {
      if (!branches.some((b) => b.businessId === q.businessId)) {
        const exists = await tx.business.findUnique({ where: { id: q.businessId }, select: { id: true } });
        if (!exists) throw new NotFoundException('İşletme bulunamadı.');
        if (!access.coversBusiness(PERM, q.businessId)) throw new ForbiddenException('Bu işletmenin satışlarını göremezsiniz.');
      }
      branches = branches.filter((b) => b.businessId === q.businessId);
    }
    if (q.branchId) {
      const one = branches.find((b) => b.id === q.branchId);
      if (!one) {
        const exists = await tx.branch.findUnique({ where: { id: q.branchId }, select: { id: true } });
        if (!exists) throw new NotFoundException('Şube bulunamadı.');
        throw new ForbiddenException('Bu şubenin satışlarını göremezsiniz.');
      }
      branches = [one];
    }
    const tz = branches[0]?.timezone ?? 'Europe/Istanbul';
    const period = reportPeriod(q.from, q.to, tz, now);
    return { period, branches, branchIds: branches.map((b) => b.id) };
  }

  private ids(scope: SalesScope) {
    // Boş dizi: hiçbir şube eşleşmez (ANY('{}') false döner).
    return Prisma.sql`s.branch_id = ANY(${scope.branchIds}::uuid[])`;
  }

  private range(start: Date, end: Date) {
    return Prisma.sql`s.sold_at >= ${start} AND s.sold_at < ${end}`;
  }

  private async totals(tx: Tx, scope: SalesScope, start: Date, end: Date) {
    const rows = await tx.$queryRaw<Record<string, unknown>[]>(Prisma.sql`
      SELECT s.branch_id,
        COALESCE(SUM(s.total) FILTER (WHERE ${DONE} AND s.type = 'SALE'), 0)::float8 AS gross,
        COALESCE(SUM(s.total) FILTER (WHERE ${DONE} AND s.type = 'RETURN'), 0)::float8 AS returns,
        COUNT(*) FILTER (WHERE ${DONE} AND s.type = 'SALE')::int AS receipts,
        COUNT(*) FILTER (WHERE ${DONE} AND s.type = 'RETURN')::int AS return_count,
        COALESCE(SUM(s.discount_total) FILTER (WHERE ${DONE}), 0)::float8 AS discount,
        COUNT(*) FILTER (WHERE s.status = 'CANCELLED')::int AS cancelled_count,
        COALESCE(SUM(s.total) FILTER (WHERE s.status = 'CANCELLED'), 0)::float8 AS cancelled_total
      FROM sales s
      WHERE ${this.ids(scope)} AND ${this.range(start, end)}
      GROUP BY s.branch_id`);
    const byBranch = new Map<string, Totals>();
    for (const r of rows) {
      const gross = num(r.gross);
      const returns = num(r.returns);
      const receipts = num(r.receipts);
      byBranch.set(String(r.branch_id), {
        gross,
        returns,
        net: gross - returns,
        receipts,
        avgBasket: receipts ? Math.round(gross / receipts) : 0,
        discount: num(r.discount),
        cancelledCount: num(r.cancelled_count),
        cancelledTotal: num(r.cancelled_total),
        returnCount: num(r.return_count),
      });
    }
    return byBranch;
  }

  private sum(list: Totals[]): Totals {
    const t = list.reduce(
      (a, b) => ({
        gross: a.gross + b.gross,
        returns: a.returns + b.returns,
        net: a.net + b.net,
        receipts: a.receipts + b.receipts,
        avgBasket: 0,
        discount: a.discount + b.discount,
        cancelledCount: a.cancelledCount + b.cancelledCount,
        cancelledTotal: a.cancelledTotal + b.cancelledTotal,
        returnCount: a.returnCount + b.returnCount,
      }),
      { gross: 0, returns: 0, net: 0, receipts: 0, avgBasket: 0, discount: 0, cancelledCount: 0, cancelledTotal: 0, returnCount: 0 },
    );
    t.avgBasket = t.receipts ? Math.round(t.gross / t.receipts) : 0;
    return t;
  }

  private async days(tx: Tx, scope: SalesScope) {
    const rows = await tx.$queryRaw<{ day: string; net: number; receipts: number }[]>(Prisma.sql`
      SELECT to_char(${LOCAL}, 'YYYY-MM-DD') AS day,
        COALESCE(SUM(${SIGNED}), 0)::float8 AS net,
        COUNT(*) FILTER (WHERE s.type = 'SALE')::int AS receipts
      FROM sales s JOIN branches br ON br.id = s.branch_id JOIN businesses b ON b.id = s.business_id
      WHERE ${this.ids(scope)} AND ${this.range(scope.period.start, scope.period.end)} AND ${DONE}
      GROUP BY 1`);
    const got = new Map(rows.map((r) => [r.day, r]));
    const out: { day: string; net: number; receipts: number }[] = [];
    for (let t = scope.period.firstDay.getTime(); t <= scope.period.lastDay.getTime(); t += DAY) {
      const day = new Date(t).toISOString().slice(0, 10);
      const r = got.get(day);
      out.push({ day, net: num(r?.net), receipts: num(r?.receipts) });
    }
    return out;
  }

  private async hours(tx: Tx, scope: SalesScope) {
    const rows = await tx.$queryRaw<{ hour: number; net: number; receipts: number }[]>(Prisma.sql`
      SELECT EXTRACT(HOUR FROM ${LOCAL})::int AS hour,
        COALESCE(SUM(${SIGNED}), 0)::float8 AS net,
        COUNT(*) FILTER (WHERE s.type = 'SALE')::int AS receipts
      FROM sales s JOIN branches br ON br.id = s.branch_id JOIN businesses b ON b.id = s.business_id
      WHERE ${this.ids(scope)} AND ${this.range(scope.period.start, scope.period.end)} AND ${DONE}
      GROUP BY 1`);
    const got = new Map(rows.map((r) => [num(r.hour), r]));
    return Array.from({ length: 24 }, (_, hour) => ({ hour, net: num(got.get(hour)?.net), receipts: num(got.get(hour)?.receipts) }));
  }

  /** Ödeme tipleri. Ödeme bilgisi gelmemiş fişler "Belirtilmemiş" sayılır. */
  private async payments(tx: Tx, scope: SalesScope) {
    const rows = await tx.$queryRaw<{ method: string; amount: number; count: number }[]>(Prisma.sql`
      SELECT COALESCE(p.method::text, 'UNKNOWN') AS method,
        COALESCE(SUM(CASE WHEN s.type = 'RETURN' THEN -COALESCE(p.amount, s.total) ELSE COALESCE(p.amount, s.total) END), 0)::float8 AS amount,
        COUNT(DISTINCT s.id)::int AS count
      FROM sales s LEFT JOIN sale_payments p ON p.sale_id = s.id
      WHERE ${this.ids(scope)} AND ${this.range(scope.period.start, scope.period.end)} AND ${DONE}
      GROUP BY 1 ORDER BY 2 DESC`);
    const total = rows.reduce((a, r) => a + num(r.amount), 0);
    return rows.map((r) => ({
      method: r.method,
      label: PAYMENT_LABEL[r.method as keyof typeof PAYMENT_LABEL] ?? r.method,
      amount: num(r.amount),
      count: num(r.count),
      share: total ? Math.round((num(r.amount) / total) * 1000) / 10 : 0,
    }));
  }

  private async products(tx: Tx, scope: SalesScope, limit: number | null) {
    const rows = await tx.$queryRaw<{ name: string; code: string | null; category: string | null; quantity: number; revenue: number; receipts: number }[]>(Prisma.sql`
      SELECT i.name, MAX(i.product_code) AS code, MAX(i.category) AS category,
        COALESCE(SUM(CASE WHEN s.type = 'RETURN' THEN -i.quantity ELSE i.quantity END), 0)::float8 AS quantity,
        COALESCE(SUM(CASE WHEN s.type = 'RETURN' THEN -i.total ELSE i.total END), 0)::float8 AS revenue,
        COUNT(DISTINCT s.id)::int AS receipts
      FROM sale_items i JOIN sales s ON s.id = i.sale_id
      WHERE ${this.ids(scope)} AND ${this.range(scope.period.start, scope.period.end)} AND ${DONE}
      GROUP BY i.name
      ORDER BY revenue DESC, quantity DESC, i.name
      ${limit ? Prisma.sql`LIMIT ${limit}` : Prisma.empty}`);
    return rows.map((r) => ({ name: r.name, code: r.code, category: r.category, quantity: Math.round(num(r.quantity) * 1000) / 1000, revenue: num(r.revenue), receipts: num(r.receipts) }));
  }

  private async categories(tx: Tx, scope: SalesScope) {
    const rows = await tx.$queryRaw<{ category: string | null; quantity: number; revenue: number }[]>(Prisma.sql`
      SELECT NULLIF(i.category, '') AS category,
        COALESCE(SUM(CASE WHEN s.type = 'RETURN' THEN -i.quantity ELSE i.quantity END), 0)::float8 AS quantity,
        COALESCE(SUM(CASE WHEN s.type = 'RETURN' THEN -i.total ELSE i.total END), 0)::float8 AS revenue
      FROM sale_items i JOIN sales s ON s.id = i.sale_id
      WHERE ${this.ids(scope)} AND ${this.range(scope.period.start, scope.period.end)} AND ${DONE}
      GROUP BY 1 ORDER BY revenue DESC`);
    return rows.map((r) => ({ category: r.category ?? 'Kategorisiz', quantity: Math.round(num(r.quantity) * 1000) / 1000, revenue: num(r.revenue) }));
  }

  private branchRows(scope: SalesScope, current: Map<string, Totals>, previous: Map<string, Totals> | null) {
    return scope.branches
      .filter((b) => !b.archived || current.has(b.id))
      .map((b) => {
        const t = current.get(b.id) ?? this.sum([]);
        const p = previous ? (previous.get(b.id) ?? this.sum([])) : null;
        return { branchId: b.id, branchName: b.name, businessId: b.businessId, businessName: b.businessName, ...t, previousNet: p ? p.net : null, change: p ? change(t.net, p.net) : null };
      })
      .sort((a, b) => b.net - a.net);
  }

  summary(access: Access, q: SalesSummaryQueryDto, now = new Date()) {
    return this.db.run(access, async (tx) => {
      const scope = await this.scope(tx, access, q, now);
      const current = await this.totals(tx, scope, scope.period.start, scope.period.end);
      const cmp = q.compare ? shiftPeriod(scope.period, q.compare) : null;
      const previous = cmp ? await this.totals(tx, scope, cmp.start, cmp.end) : null;
      const totals = this.sum([...current.values()]);
      const prevTotals = previous ? this.sum([...previous.values()]) : null;
      const branches = this.branchRows(scope, current, previous);
      const businesses = new Map<string, { businessId: string; businessName: string; parts: Totals[]; prev: Totals[] }>();
      for (const b of scope.branches) {
        const e = businesses.get(b.businessId) ?? { businessId: b.businessId, businessName: b.businessName, parts: [], prev: [] };
        const t = current.get(b.id);
        if (t) e.parts.push(t);
        const p = previous?.get(b.id);
        if (p) e.prev.push(p);
        businesses.set(b.businessId, e);
      }
      return {
        period: { from: scope.period.fromDay, to: scope.period.toDay, timeZone: scope.period.timeZone },
        totals,
        compare: cmp && prevTotals
          ? {
              kind: q.compare,
              from: cmp.fromDay,
              to: cmp.toDay,
              totals: prevTotals,
              change: { net: change(totals.net, prevTotals.net), gross: change(totals.gross, prevTotals.gross), receipts: change(totals.receipts, prevTotals.receipts), avgBasket: change(totals.avgBasket, prevTotals.avgBasket) },
            }
          : null,
        branches,
        businesses: [...businesses.values()]
          .map((e) => {
            const t = this.sum(e.parts);
            const p = previous ? this.sum(e.prev) : null;
            return { businessId: e.businessId, businessName: e.businessName, ...t, previousNet: p ? p.net : null, change: p ? change(t.net, p.net) : null };
          })
          .sort((a, b) => b.net - a.net),
        days: await this.days(tx, scope),
        hours: await this.hours(tx, scope),
        payments: await this.payments(tx, scope),
        products: await this.products(tx, scope, q.top ?? DEFAULT_TOP),
        categories: await this.categories(tx, scope),
      };
    });
  }

  /** Bir tabloyu CSV olarak verir. */
  exportCsv(access: Access, q: SalesQueryDto & { table: ExportTable }, now = new Date()) {
    return this.db.run(access, async (tx) => {
      const scope = await this.scope(tx, access, q, now);
      const name = `satis-${q.table}-${scope.period.fromDay}_${scope.period.toDay}.csv`;
      const money = (header: string, f: (r: any) => number) => ({ header, value: (r: any) => tl(f(r)) });
      let csv: string;
      switch (q.table) {
        case 'branches': {
          const rows = this.branchRows(scope, await this.totals(tx, scope, scope.period.start, scope.period.end), null);
          csv = toCsv(
            [
              { header: 'İşletme', value: (r) => r.businessName },
              { header: 'Şube', value: (r) => r.branchName },
              money('Satış (TL)', (r) => r.gross),
              money('İade (TL)', (r) => r.returns),
              money('Net ciro (TL)', (r) => r.net),
              { header: 'Fiş sayısı', value: (r) => r.receipts },
              money('Ortalama sepet (TL)', (r) => r.avgBasket),
              money('İndirim (TL)', (r) => r.discount),
              { header: 'İptal fiş', value: (r) => r.cancelledCount },
              money('İptal tutarı (TL)', (r) => r.cancelledTotal),
            ],
            rows,
          );
          break;
        }
        case 'days':
          csv = toCsv([{ header: 'Gün', value: (r) => r.day }, money('Net ciro (TL)', (r) => r.net), { header: 'Fiş sayısı', value: (r) => r.receipts }], await this.days(tx, scope));
          break;
        case 'hours':
          csv = toCsv([{ header: 'Saat', value: (r) => `${String(r.hour).padStart(2, '0')}:00` }, money('Net ciro (TL)', (r) => r.net), { header: 'Fiş sayısı', value: (r) => r.receipts }], await this.hours(tx, scope));
          break;
        case 'payments':
          csv = toCsv([{ header: 'Ödeme tipi', value: (r) => r.label }, money('Tutar (TL)', (r) => r.amount), { header: 'Fiş sayısı', value: (r) => r.count }, { header: 'Pay (%)', value: (r) => r.share }], await this.payments(tx, scope));
          break;
        case 'products':
          csv = toCsv(
            [
              { header: 'Ürün', value: (r) => r.name },
              { header: 'Kod', value: (r) => r.code },
              { header: 'Kategori', value: (r) => r.category },
              { header: 'Adet', value: (r) => r.quantity },
              money('Ciro (TL)', (r) => r.revenue),
              { header: 'Fiş sayısı', value: (r) => r.receipts },
            ],
            await this.products(tx, scope, null),
          );
          break;
        case 'categories':
          csv = toCsv([{ header: 'Kategori', value: (r) => r.category }, { header: 'Adet', value: (r) => r.quantity }, money('Ciro (TL)', (r) => r.revenue)], await this.categories(tx, scope));
          break;
      }
      return { filename: name, csv };
    });
  }

  /** Fiş listesi: süzgeçler, ödenen tutar, personel, şüpheli işlem türü ve inceleme durumu. */
  list(access: Access, q: SalesListQueryDto, now = new Date()) {
    return this.db.run(access, async (tx) => {
      const scope = await this.scope(tx, access, q, now);
      const kind = q.kind ?? 'ALL';
      const text = q.q?.trim();
      const where: Prisma.SaleWhereInput = {
        branchId: { in: scope.branchIds },
        soldAt: { gte: scope.period.start, lt: scope.period.end },
        ...(kind === 'CANCELLED'
          ? { status: 'CANCELLED' }
          : kind === 'RETURN'
            ? { type: 'RETURN' }
            : kind === 'SALE'
              ? { type: 'SALE', status: 'COMPLETED' }
              : kind === 'DISCOUNTED'
                ? { status: 'COMPLETED', discountTotal: { gt: 0 } }
                : {}),
        ...(text ? { OR: [{ receiptNo: { contains: text, mode: 'insensitive' } }, { externalId: { contains: text, mode: 'insensitive' } }] } : {}),
        ...(q.method ? { payments: { some: { method: q.method } } } : {}),
        ...(q.staffId ? { staffMembershipId: q.staffId } : {}),
      };
      const [total, sums, rows, rules] = await Promise.all([
        tx.sale.count({ where }),
        tx.sale.aggregate({ where, _sum: { total: true, discountTotal: true } }),
        tx.sale.findMany({
          where,
          orderBy: [{ soldAt: 'desc' }, { id: 'asc' }],
          take: q.limit ?? 50,
          skip: q.offset ?? 0,
          include: {
            payments: { select: { method: true, label: true, amount: true } },
            _count: { select: { items: true } },
            review: { select: { status: true } },
            staffMember: { select: { user: { select: { fullName: true } } } },
          },
        }),
        tx.saleAlertSettings.findMany({ where: { branchId: { in: scope.branchIds } } }),
      ]);
      const names = new Map(scope.branches.map((b) => [b.id, b.name]));
      const ruleOf = new Map(rules.map((r) => [r.branchId, r]));
      return {
        period: { from: scope.period.fromDay, to: scope.period.toDay, timeZone: scope.period.timeZone },
        total,
        /** Süzgece uyan bütün fişlerin toplamı (sayfadan bağımsız). */
        sums: { total: sums._sum.total ?? 0, discountTotal: sums._sum.discountTotal ?? 0 },
        rows: rows.map((s) => ({
          id: s.id,
          externalId: s.externalId,
          receiptNo: s.receiptNo,
          branchId: s.branchId,
          branchName: names.get(s.branchId) ?? '',
          soldAt: s.soldAt,
          type: s.type,
          status: s.status,
          total: s.total,
          discountTotal: s.discountTotal,
          /** Ödeme bilgisi gelmemişse null. */
          paidTotal: s.payments.length ? s.payments.reduce((a, p) => a + p.amount, 0) : null,
          cancelledAt: s.cancelledAt,
          cancelledAfterClose: s.cancelledAfterClose,
          staffName: s.staffMember?.user.fullName ?? s.staffName,
          itemCount: s._count.items,
          flags: flagsOf(s, ruleOf.get(s.branchId) ?? DEFAULT_RULES),
          reviewStatus: s.review?.status ?? null,
          payments: s.payments.map((p) => ({ method: p.method, label: p.label ?? PAYMENT_LABEL[p.method], amount: p.amount })),
        })),
      };
    });
  }

  /** Bir fişin ayrıntısı: kalemler, ödemeler, personel, kaynak, şüpheli işlem türü ve inceleme. */
  detail(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const s = await tx.sale.findUnique({
        where: { id },
        include: {
          items: { include: { staffMember: { select: { user: { select: { fullName: true } } } } } },
          payments: true,
          branch: { select: { name: true, businessId: true } },
          source: { select: { name: true, kind: true } },
          review: true,
          staffMember: { select: { user: { select: { fullName: true } } } },
        },
      });
      if (!s) throw new NotFoundException('Fiş bulunamadı.');
      if (!access.coversBranch(PERM, { id: s.branchId, businessId: s.branch.businessId })) throw new ForbiddenException('Bu fişi göremezsiniz.');
      const rules = await tx.saleAlertSettings.findUnique({ where: { accountId_branchId: { accountId: s.accountId, branchId: s.branchId } } });
      const flags = flagsOf(s, rules ?? DEFAULT_RULES);
      return {
        id: s.id,
        externalId: s.externalId,
        receiptNo: s.receiptNo,
        branchId: s.branchId,
        branchName: s.branch.name,
        sourceName: s.source.name,
        sourceKind: s.source.kind,
        soldAt: s.soldAt,
        receivedAt: s.createdAt,
        type: s.type,
        status: s.status,
        total: s.total,
        discountTotal: s.discountTotal,
        discountPct: discountPct(s.total, s.discountTotal),
        taxTotal: s.taxTotal,
        paidTotal: s.payments.length ? s.payments.reduce((a, p) => a + p.amount, 0) : null,
        cancelledAt: s.cancelledAt,
        cancelledAfterClose: s.cancelledAfterClose,
        staffName: s.staffMember?.user.fullName ?? s.staffName,
        flags,
        /** İnceleyebilir mi: şüpheli işlem ve fiş kendisinin değil. */
        canReview: flags.length > 0 && !(s.staffMembershipId && s.staffMembershipId === access.membershipId),
        review: s.review ? { status: s.review.status, note: s.review.note, reviewerName: s.review.reviewerName, reviewedAt: s.review.reviewedAt } : null,
        items: s.items.map((i) => ({
          name: i.name,
          category: i.category,
          productCode: i.productCode,
          quantity: Number(i.quantity),
          unitPrice: i.unitPrice,
          total: i.total,
          taxLabel: i.taxLabel,
          taxRateBp: i.taxRateBp,
          staffName: i.staffMember?.user.fullName ?? i.staffName,
        })),
        payments: s.payments.map((p) => ({ method: p.method, label: p.label ?? PAYMENT_LABEL[p.method], amount: p.amount })),
      };
    });
  }
}
