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
 *
 * Kırılımlar (breakdown): haftanın günü × saat yoğunluğu, garsona göre
 * satış, KDV oranlarına göre döküm ve indirimler. Ürün ayrıntısı (product):
 * bir ürünün günlere, şubelere, saatlere ve garsonlara göre satışı.
 */
import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { Access } from '../access/access';
import { PrismaService, Tx } from '../db/prisma.service';
import { CsvColumn, toCsv } from '../reports/csv';
import { localStamp } from '../reports/local-stamp';
import { buildXlsx, XlsxCell } from '../timesheet/xlsx';
import { reportPeriod, ReportPeriod } from '../reports/period';
import { comparable, currencyCode, CurrencyInfo, moneyHead, MixedCurrencyException, one, resolve, storedCurrencies } from './currency';
import { ExportTable, SalesListQueryDto, SalesListSort, SalesProductQueryDto, SalesQueryDto, SalesSummaryQueryDto } from './dto';
import { PAYMENT_LABEL } from './normalized';
import { DEFAULT_RULES, discountPct, flagsOf } from './suspicious';
import { flaggedTreats, LINE_TREAT_VALUE, type TreatTotals } from './treat-sql';
import { ITEM_UNITS } from './item-units';
import { t } from '../i18n/dictionary';
import type { Lang } from '../i18n/language';
import { trContains } from '../db/tr-search';
import { RECEIPT_VAT, vatFigures } from './vat-figures';
import { labelText } from '../i18n/label-text';

const LIST_INCLUDE = {
  payments: { select: { method: true, label: true, amount: true } },
  review: { select: { status: true } },
  staffMember: { select: { user: { select: { fullName: true } } } },
} satisfies Prisma.SaleInclude;
const LIST_EXPORT_ROWS = 20_000;

/** Sıralama yönü: verilmezse metin sütunlarında artan, diğerlerinde azalan. */
const listDir = (q: SalesListQueryDto): Prisma.SortOrder => q.dir ?? (q.sort === 'table' || q.sort === 'receipt' ? 'asc' : 'desc');

/** Para birimi denetimi ile toplamlar aynı anı okumalı: araya kaydedilen satış toplama karışmaz. */
export const SNAPSHOT = { snapshot: true } as const;
const PERM = 'SALES_VIEW';
const DAY = 86_400_000;
/** Özet on kadar sorguyu tek işlemde çalıştırır; yoğun sunucuda 5 saniyelik varsayılan süre yetmez ve ekran 500 alır. */
const SUMMARY_TIMEOUT_MS = 30_000;
const DEFAULT_TOP = 20;

/** Gün aralığı (iş günü olarak, başlangıç ve bitiş dahil). */
export interface DayRange {
  fromDay: string;
  toDay: string;
}

export interface ScopeBranch {
  id: string;
  name: string;
  businessId: string;
  businessName: string;
  timezone: string;
  /** İşletmenin bugünkü para birimi ayarı; satışların birimi bundan farklı olabilir. */
  currency: string;
  archived: boolean;
}

export interface SalesScope {
  period: ReportPeriod;
  branches: ScopeBranch[];
  branchIds: string[];
  /** Yalnız bu birimdeki fişler (birim başına ayrı özet). */
  currency?: string;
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
  /** D1b: ciro dışı kategorilerden satış (fiş toplamına dahil, ciroya girmez). */
  nonRevenue?: number;
}

const tl = (kurus: number) => Math.round(kurus) / 100;
const num = (v: unknown) => (v === null || v === undefined ? 0 : Number(v));
export const LOCAL = Prisma.sql`((s.sold_at AT TIME ZONE 'UTC') AT TIME ZONE COALESCE(br.timezone, b.timezone))`;
/** D1b: ciroya giren tutar — fiş toplamından ciro dışı satırlar (satış ekranının ciro dışı kategorisi) düşülür. */
export const REVENUE = Prisma.sql`(s.total - s.non_revenue_total)`;
export const SIGNED = Prisma.sql`(CASE WHEN s.type = 'RETURN' THEN -${REVENUE} ELSE ${REVENUE} END)`;
export const DONE = Prisma.sql`s.status = 'COMPLETED'`;
export const ITEM_REVENUE = Prisma.sql`(CASE WHEN i.non_revenue THEN 0 ELSE i.total END)`;
export const ITEM_SIGNED = (col: Prisma.Sql) => Prisma.sql`(CASE WHEN s.type = 'RETURN' THEN -${col} ELSE ${col} END)`;
/** Garson bilgisi gelmemiş fişlerin satırı. */
export const NO_STAFF = 'Garson bilgisi yok';
const WEEKDAYS = ['Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi', 'Pazar'];

export interface StaffSalesRow {
  /** Eşlenmiş personel; eşleme yoksa null. */
  membershipId: string | null;
  name: string;
  /** Kasadaki ad bir kişiye eşlenmiş mi (eşlenmemişse prim ve hedefe yazılmaz). */
  mapped: boolean;
  net: number;
  receipts: number;
  avgBasket: number;
  itemsPerReceipt: number;
  discount: number;
  share: number;
  /** İkram edilen kalem adedi ve liste değeri (ciroya katılmaz). */
  treatQty: number;
  treatValue: number;
  /** Fişten silinen kalemler (atık hariç): adet ve satış fiyatıyla tutar; atık tutarı ayrı durur (Gün Defteri'yle aynı tanım). */
  removedQty: number;
  removedValue: number;
  wasteValue: number;
}

export interface TaxRow {
  /** On binde (1000 = %10); bilinmiyorsa null. */
  rateBp: number | null;
  label: string;
  gross: number;
  base: number | null;
  tax: number | null;
}

function change(now: number, before: number): number | null {
  if (!before) return null;
  return Math.round(((now - before) / Math.abs(before)) * 1000) / 10;
}

export function shiftPeriod(p: ReportPeriod, compare: 'previous' | 'lastYear') {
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
      include: { business: { select: { name: true, timezone: true, currency: true, archivedAt: true } } },
      orderBy: [{ business: { name: 'asc' } }, { name: 'asc' }],
    });
    let branches: ScopeBranch[] = rows.map((b) => ({
      id: b.id,
      name: b.name,
      businessId: b.businessId,
      businessName: b.business.name,
      timezone: b.timezone ?? b.business.timezone,
      currency: b.business.currency,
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
    const own = Prisma.sql`s.branch_id = ANY(${scope.branchIds}::uuid[])`;
    return scope.currency ? Prisma.sql`${own} AND UPPER(BTRIM(s.currency)) = ${scope.currency}` : own;
  }

  /**
   * Tarih süzgeci iş gününe göredir (38. aşama): gece yarısından sonra, şubenin
   * kesim saatine kadar yapılan satış önceki günün satışıdır. Kesim saati
   * yoksa iş günü takvim günüdür.
   */
  private range(p: DayRange) {
    return Prisma.sql`s.business_date >= ${p.fromDay}::date AND s.business_date <= ${p.toDay}::date`;
  }

  /**
   * Dönemin para birimi; birden çoksa 409. `previous` verilirse karşılaştırma
   * döneminin aynı birimde olup olmadığı da döner (hata vermez).
   */
  async currency(tx: Tx, scope: SalesScope, previous?: DayRange | null): Promise<CurrencyInfo & { comparable: boolean }> {
    const [found, before = []] = await storedCurrencies(tx, scope.branchIds, [scope.period, ...(previous ? [previous] : [])]);
    const info = one(found, scope.branches.map((b) => b.currency));
    return { ...info, comparable: comparable(info, before) };
  }

  /** Süzgece uyan fişlerin para birimleri (fiş listesi ve dosyası). */
  private async listCurrency(tx: Tx, scope: SalesScope, where: Prisma.SaleWhereInput): Promise<CurrencyInfo> {
    const found = await tx.sale.groupBy({ by: ['currency'], where });
    return resolve(found.map((x) => x.currency), scope.branches.map((b) => b.currency));
  }

  private async totals(tx: Tx, scope: SalesScope, p: DayRange) {
    const rows = await tx.$queryRaw<Record<string, unknown>[]>(Prisma.sql`
      SELECT s.branch_id,
        COALESCE(SUM(${REVENUE}) FILTER (WHERE ${DONE} AND s.type = 'SALE'), 0)::float8 AS gross,
        COALESCE(SUM(${REVENUE}) FILTER (WHERE ${DONE} AND s.type = 'RETURN'), 0)::float8 AS returns,
        COALESCE(SUM(s.non_revenue_total) FILTER (WHERE ${DONE} AND s.type = 'SALE'), 0)::float8 AS non_revenue,
        COUNT(*) FILTER (WHERE ${DONE} AND s.type = 'SALE')::int AS receipts,
        COUNT(*) FILTER (WHERE ${DONE} AND s.type = 'RETURN')::int AS return_count,
        COALESCE(SUM(s.discount_total) FILTER (WHERE ${DONE}), 0)::float8 AS discount,
        COUNT(*) FILTER (WHERE s.status = 'CANCELLED')::int AS cancelled_count,
        COALESCE(SUM(s.total) FILTER (WHERE s.status = 'CANCELLED'), 0)::float8 AS cancelled_total
      FROM sales s
      WHERE ${this.ids(scope)} AND ${this.range(p)}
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
        ...(num(r.non_revenue) ? { nonRevenue: num(r.non_revenue) } : {}),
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
        ...(a.nonRevenue || b.nonRevenue ? { nonRevenue: num(a.nonRevenue) + num(b.nonRevenue) } : {}),
      }),
      { gross: 0, returns: 0, net: 0, receipts: 0, avgBasket: 0, discount: 0, cancelledCount: 0, cancelledTotal: 0, returnCount: 0 },
    );
    t.avgBasket = t.receipts ? Math.round(t.gross / t.receipts) : 0;
    return t;
  }

  private async days(tx: Tx, scope: SalesScope) {
    const rows = await tx.$queryRaw<{ day: string; net: number; receipts: number }[]>(Prisma.sql`
      SELECT to_char(s.business_date, 'YYYY-MM-DD') AS day,
        COALESCE(SUM(${SIGNED}), 0)::float8 AS net,
        COUNT(*) FILTER (WHERE s.type = 'SALE')::int AS receipts
      FROM sales s JOIN branches br ON br.id = s.branch_id JOIN businesses b ON b.id = s.business_id
      WHERE ${this.ids(scope)} AND ${this.range(scope.period)} AND ${DONE}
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
      WHERE ${this.ids(scope)} AND ${this.range(scope.period)} AND ${DONE}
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
      WHERE ${this.ids(scope)} AND ${this.range(scope.period)} AND ${DONE}
      GROUP BY 1 ORDER BY 2 DESC`);
    const total = rows.reduce((a, r) => a + num(r.amount), 0);
    return rows.map((r) => ({
      method: r.method,
      label: labelText(PAYMENT_LABEL[r.method as keyof typeof PAYMENT_LABEL]) ?? r.method,
      amount: num(r.amount),
      count: num(r.count),
      share: total ? Math.round((num(r.amount) / total) * 1000) / 10 : 0,
    }));
  }

  private async products(tx: Tx, scope: SalesScope, limit: number | null) {
    const rows = await tx.$queryRaw<{ name: string; code: string | null; category: string | null; quantity: number; revenue: number; receipts: number }[]>(Prisma.sql`
      SELECT i.name, MAX(i.product_code) AS code, MAX(i.category) AS category,
        COALESCE(SUM(CASE WHEN s.type = 'RETURN' THEN -${ITEM_UNITS} ELSE ${ITEM_UNITS} END), 0)::float8 AS quantity,
        COALESCE(SUM(${ITEM_SIGNED(ITEM_REVENUE)}), 0)::float8 AS revenue,
        COUNT(DISTINCT s.id)::int AS receipts
      FROM sale_items i JOIN sales s ON s.id = i.sale_id
      WHERE ${this.ids(scope)} AND ${this.range(scope.period)} AND ${DONE}
      GROUP BY i.name
      ORDER BY revenue DESC, quantity DESC, i.name
      ${limit ? Prisma.sql`LIMIT ${limit}` : Prisma.empty}`);
    return rows.map((r) => ({ name: r.name, code: r.code, category: r.category, quantity: Math.round(num(r.quantity) * 1000) / 1000, revenue: num(r.revenue), receipts: num(r.receipts) }));
  }

  private async categories(tx: Tx, scope: SalesScope) {
    const rows = await tx.$queryRaw<{ category: string | null; quantity: number; revenue: number }[]>(Prisma.sql`
      SELECT NULLIF(i.category, '') AS category,
        COALESCE(SUM(CASE WHEN s.type = 'RETURN' THEN -${ITEM_UNITS} ELSE ${ITEM_UNITS} END), 0)::float8 AS quantity,
        COALESCE(SUM(${ITEM_SIGNED(ITEM_REVENUE)}), 0)::float8 AS revenue
      FROM sale_items i JOIN sales s ON s.id = i.sale_id
      WHERE ${this.ids(scope)} AND ${this.range(scope.period)} AND ${DONE}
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
    return this.db.run(access, async (tx) => this.plainSummary(tx, await this.scope(tx, access, q, now), q), { ...SNAPSHOT, timeoutMs: SUMMARY_TIMEOUT_MS });
  }

  /**
   * `byCurrency=1`: kapsamda birden çok para birimi varsa 409 yerine birim
   * başına ayrı özet. Tek birimde bugünkü gövdeye aynı özet `byCurrency`
   * içinde de eklenir. Birimler hiçbir alanda toplanmaz.
   */
  summaryByCurrency(access: Access, q: SalesSummaryQueryDto, now = new Date()) {
    return this.db.run(access, async (tx) => {
      const scope = await this.scope(tx, access, q, now);
      const [found] = await storedCurrencies(tx, scope.branchIds, [scope.period]);
      const { currencies } = resolve(found, scope.branches.map((b) => b.currency));
      if (currencies.length <= 1) {
        const plain = await this.plainSummary(tx, scope, q);
        const { period: _period, currency, currencies: _currencies, ...body } = plain;
        return { ...plain, byCurrency: currency ? [{ currency, ...body }] : [] };
      }
      const cmp = q.compare ? shiftPeriod(scope.period, q.compare) : null;
      const byCurrency = [];
      for (const currency of currencies) byCurrency.push({ currency, ...(await this.summaryOf(tx, await this.inCurrency(tx, scope, currency, cmp), q, cmp)) });
      return { period: this.periodView(scope), currency: null, currencies, byCurrency };
    }, { ...SNAPSHOT, timeoutMs: SUMMARY_TIMEOUT_MS });
  }

  private periodView(scope: SalesScope) {
    return { from: scope.period.fromDay, to: scope.period.toDay, timeZone: scope.period.timeZone };
  }

  private async plainSummary(tx: Tx, scope: SalesScope, q: SalesSummaryQueryDto) {
    const asked = q.compare ? shiftPeriod(scope.period, q.compare) : null;
    const money = await this.currency(tx, scope, asked);
    // Başka para birimindeki dönemle karşılaştırma yapılmaz.
    const body = await this.summaryOf(tx, scope, q, money.comparable ? asked : null);
    return { period: this.periodView(scope), currency: money.currency, currencies: money.currencies, ...body };
  }

  /**
   * Kapsamın tek birimdeki parçası: o birimde satışı olan ya da ayarı o birim
   * olan şubeler. Ayarı sonradan değişen şube iki parçada da bulunabilir.
   */
  private async inCurrency(tx: Tx, scope: SalesScope, currency: string, cmp: DayRange | null): Promise<SalesScope> {
    const sold = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
      SELECT DISTINCT s.branch_id::text AS id FROM sales s
      WHERE ${this.ids({ ...scope, currency })} AND (${this.range(scope.period)}${cmp ? Prisma.sql` OR ${this.range(cmp)}` : Prisma.empty})`);
    const used = new Set(sold.map((r) => r.id));
    const branches = scope.branches.filter((b) => used.has(b.id) || currencyCode(b.currency) === currency);
    return { ...scope, branches, branchIds: branches.map((b) => b.id), currency };
  }

  /** Özetin tek para birimindeki gövdesi; `cmp` karşılaştırma dönemidir. */
  private async summaryOf(tx: Tx, scope: SalesScope, q: SalesSummaryQueryDto, cmp: DayRange | null) {
    const current = await this.totals(tx, scope, scope.period);
    const previous = cmp ? await this.totals(tx, scope, cmp) : null;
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
  }

  /** Haftanın günü (1 = Pazartesi) × saat yoğunluğu ve haftanın günlerine göre ortalama. */
  private async heat(tx: Tx, scope: SalesScope) {
    const rows = await tx.$queryRaw<{ wd: number; hour: number; net: number; receipts: number }[]>(Prisma.sql`
      SELECT EXTRACT(ISODOW FROM s.business_date)::int AS wd, EXTRACT(HOUR FROM ${LOCAL})::int AS hour,
        COALESCE(SUM(${SIGNED}), 0)::float8 AS net,
        COUNT(*) FILTER (WHERE s.type = 'SALE')::int AS receipts
      FROM sales s JOIN branches br ON br.id = s.branch_id JOIN businesses b ON b.id = s.business_id
      WHERE ${this.ids(scope)} AND ${this.range(scope.period)} AND ${DONE}
      GROUP BY 1, 2`);
    const dayCount = new Array(8).fill(0);
    for (let t = scope.period.firstDay.getTime(); t <= scope.period.lastDay.getTime(); t += DAY) {
      dayCount[((new Date(t).getUTCDay() + 6) % 7) + 1] += 1;
    }
    const cells = rows
      .map((r) => {
        const days = dayCount[num(r.wd)] || 1;
        return { weekday: num(r.wd), hour: num(r.hour), net: num(r.net), receipts: num(r.receipts), avgNet: Math.round(num(r.net) / days), avgReceipts: Math.round((num(r.receipts) / days) * 10) / 10 };
      })
      .sort((a, b) => a.weekday - b.weekday || a.hour - b.hour);
    const weekdays = WEEKDAYS.map((label, i) => {
      const wd = i + 1;
      const mine = cells.filter((c) => c.weekday === wd);
      const net = mine.reduce((a, c) => a + c.net, 0);
      const receipts = mine.reduce((a, c) => a + c.receipts, 0);
      const days = dayCount[wd];
      return { weekday: wd, label, days, net, receipts, avgNet: days ? Math.round(net / days) : 0, avgReceipts: days ? Math.round((receipts / days) * 10) / 10 : 0 };
    });
    return { cells, weekdays };
  }

  /** Garsona (kasadaki personele) göre satış. Eşlenmiş olanlar kişi adıyla, eşlenmemişler kasadaki adla görünür. */
  private async staff(tx: Tx, scope: SalesScope): Promise<StaffSalesRow[]> {
    const rows = await tx.$queryRaw<{ mid: string | null; raw: string | null; net: number; gross: number; receipts: number; qty: number; discount: number; treat_qty: number; treat_value: number; removed_qty: number; removed_value: number; waste_value: number }[]>(Prisma.sql`
      SELECT s.staff_membership_id AS mid,
        CASE WHEN s.staff_membership_id IS NULL THEN NULLIF(btrim(s.staff_name), '') END AS raw,
        COALESCE(SUM(${SIGNED}), 0)::float8 AS net,
        COALESCE(SUM(${REVENUE}) FILTER (WHERE s.type = 'SALE'), 0)::float8 AS gross,
        COUNT(*) FILTER (WHERE s.type = 'SALE')::int AS receipts,
        COALESCE(SUM(q.qty) FILTER (WHERE s.type = 'SALE'), 0)::float8 AS qty,
        COALESCE(SUM(s.discount_total), 0)::float8 AS discount,
        COALESCE(SUM(q.treat_qty) FILTER (WHERE s.type = 'SALE'), 0)::float8 AS treat_qty,
        COALESCE(SUM(q.treat_value) FILTER (WHERE s.type = 'SALE'), 0)::float8 AS treat_value,
        COALESCE(SUM(rm.qty), 0)::float8 AS removed_qty,
        COALESCE(SUM(rm.total), 0)::float8 AS removed_value,
        COALESCE(SUM(rm.waste), 0)::float8 AS waste_value
      FROM sales s
      LEFT JOIN LATERAL (SELECT SUM(${ITEM_UNITS}) AS qty, SUM(i.quantity) FILTER (WHERE i.treat) AS treat_qty,
        SUM(${LINE_TREAT_VALUE}) AS treat_value
        FROM sale_items i WHERE i.sale_id = s.id) q ON true
      LEFT JOIN LATERAL (SELECT SUM(r.quantity) FILTER (WHERE NOT r.waste) AS qty, SUM(r.total) FILTER (WHERE NOT r.waste) AS total, SUM(r.total) FILTER (WHERE r.waste) AS waste
        FROM sale_removed_items r WHERE r.sale_id = s.id) rm ON true
      WHERE ${this.ids(scope)} AND ${this.range(scope.period)} AND ${DONE}
      GROUP BY 1, 2`);
    const ids = rows.map((r) => r.mid).filter((x): x is string => !!x);
    const members = ids.length ? await tx.membership.findMany({ where: { id: { in: ids } }, select: { id: true, user: { select: { fullName: true } } } }) : [];
    const names = new Map(members.map((m) => [m.id, m.user.fullName]));
    const total = rows.reduce((a, r) => a + num(r.net), 0);
    return rows
      .map((r) => {
        const receipts = num(r.receipts);
        return {
          membershipId: r.mid,
          name: r.mid ? (names.get(r.mid) ?? 'Silinmiş personel') : (r.raw ?? NO_STAFF),
          mapped: !!r.mid,
          net: num(r.net),
          receipts,
          avgBasket: receipts ? Math.round(num(r.gross) / receipts) : 0,
          itemsPerReceipt: receipts ? Math.round((num(r.qty) / receipts) * 10) / 10 : 0,
          discount: num(r.discount),
          share: total ? Math.round((num(r.net) / total) * 1000) / 10 : 0,
          treatQty: Math.round(num(r.treat_qty) * 1000) / 1000,
          treatValue: num(r.treat_value),
          removedQty: Math.round(num(r.removed_qty) * 1000) / 1000,
          removedValue: num(r.removed_value),
          wasteValue: num(r.waste_value),
        };
      })
      .sort((a, b) => Number(a.name === NO_STAFF) - Number(b.name === NO_STAFF) || b.net - a.net || a.name.localeCompare(b.name, 'tr'));
  }

  /** KDV oranlarına göre döküm. Hesap gün defteriyle ortaktır: aynı dönemin KDV'si iki ekranda da aynıdır. */
  private async tax(tx: Tx, scope: SalesScope): Promise<{ rows: TaxRow[]; base: number; tax: number; unknown: number }> {
    const { rows, rates } = await vatFigures(tx, Prisma.sql`${this.ids(scope)} AND ${this.range(scope.period)}`, Prisma.sql`'d'`);
    const f = rows.get('d');
    if (!f) return { rows: [], base: 0, tax: 0, unknown: 0 };
    const list: TaxRow[] = rates.map((bp) => {
      const base = num(f[`base_${bp}`]);
      const tax = num(f[`tax_${bp}`]);
      return { rateBp: bp, label: `%${(bp / 100).toLocaleString('tr-TR')}`, gross: base + tax, base, tax };
    });
    const extra = (label: string, base: number, tax: number) => (base || tax ? list.push({ rateBp: null, label: labelText(label), gross: base + tax, base, tax }) : 0);
    extra(RECEIPT_VAT, num(f.receiptBase), num(f.receiptTax));
    // Kasa fişin KDV'sini ayrıca gönderdiyse kalemlerden çıkan KDV ile farkı ayrı satırdır.
    extra('Fiş KDV farkı', -num(f.taxDelta), num(f.taxDelta));
    if (f.taxUnknown) list.push({ rateBp: null, label: labelText('Oranı bilinmiyor'), gross: f.taxUnknown, base: null, tax: null });
    // Hiç kalem ve KDV gelmediyse liste boş kalır: ekran "KDV bilgisi yok" der.
    if (f.unallocated && list.length) list.push({ rateBp: null, label: labelText('Kalemlere dağılmayan'), gross: f.unallocated, base: null, tax: null });
    return { rows: list, base: f.taxBase, tax: f.tax, unknown: num(f.taxUnknown) };
  }

  /** İndirimli fiş sayısı ve indirimin indirimsiz tutara oranı. */
  private async discounts(tx: Tx, scope: SalesScope) {
    const [r] = await tx.$queryRaw<{ total: number; receipts: number; gross: number }[]>(Prisma.sql`
      SELECT COALESCE(SUM(s.discount_total), 0)::float8 AS total,
        COUNT(*) FILTER (WHERE s.discount_total > 0 AND s.type = 'SALE')::int AS receipts,
        COALESCE(SUM(s.total) FILTER (WHERE s.type = 'SALE'), 0)::float8 AS gross
      FROM sales s
      WHERE ${this.ids(scope)} AND ${this.range(scope.period)} AND ${DONE}`);
    const total = num(r?.total);
    const before = num(r?.gross) + total;
    return { total, receipts: num(r?.receipts), rate: before ? Math.round((total / before) * 1000) / 10 : 0 };
  }

  /** Satış kırılımları: yoğunluk, garson, KDV, indirim. */
  breakdown(access: Access, q: SalesQueryDto, now = new Date()) {
    return this.db.run(access, async (tx) => {
      const scope = await this.scope(tx, access, q, now);
      const money = await this.currency(tx, scope);
      const heat = await this.heat(tx, scope);
      const vat = await this.tax(tx, scope);
      const tax = vat.rows;
      return {
        period: { from: scope.period.fromDay, to: scope.period.toDay, timeZone: scope.period.timeZone },
        currency: money.currency,
        currencies: money.currencies,
        heatmap: heat.cells,
        weekdays: heat.weekdays,
        staff: await this.staff(tx, scope),
        tax,
        taxTotals: {
          gross: tax.reduce((a, t) => a + t.gross, 0),
          base: vat.base,
          tax: vat.tax,
          unknownGross: tax.filter((t) => t.base === null).reduce((a, t) => a + t.gross, 0),
          // Oranı tanımlanabilecek satırlar; ayrı gelen servis ücreti gibi satıra dağılmayan tutar burada yoktur.
          unknownLines: vat.unknown,
        },
        discount: await this.discounts(tx, scope),
      };
    }, { ...SNAPSHOT, timeoutMs: SUMMARY_TIMEOUT_MS });
  }

  /** Tek ürünün satışı: toplam, önceki dönem, günler, şubeler, saatler, garsonlar ve fişlerdeki payı. */
  product(access: Access, q: SalesProductQueryDto, now = new Date()) {
    return this.db.run(access, async (tx) => {
      const scope = await this.scope(tx, access, q, now);
      const name = q.name;
      const where = (p: DayRange) => Prisma.sql`${this.ids(scope)} AND ${this.range(p)} AND ${DONE} AND i.name = ${name}`;
      const QTY = ITEM_SIGNED(Prisma.sql`i.quantity`);
      const REV = ITEM_SIGNED(ITEM_REVENUE);
      const totalsOf = async (p: DayRange) => {
        const [r] = await tx.$queryRaw<{ qty: number; revenue: number; receipts: number; category: string | null; code: string | null }[]>(Prisma.sql`
          SELECT COALESCE(SUM(${QTY}), 0)::float8 AS qty, COALESCE(SUM(${REV}), 0)::float8 AS revenue,
            COUNT(DISTINCT s.id) FILTER (WHERE s.type = 'SALE')::int AS receipts,
            MAX(i.category) AS category, MAX(i.product_code) AS code
          FROM sale_items i JOIN sales s ON s.id = i.sale_id
          WHERE ${where(p)}`);
        return { quantity: Math.round(num(r?.qty) * 1000) / 1000, revenue: num(r?.revenue), receipts: num(r?.receipts), category: r?.category ?? null, code: r?.code ?? null };
      };
      const cmp = shiftPeriod(scope.period, 'previous');
      const money = await this.currency(tx, scope, cmp);
      const cur = await totalsOf(scope.period);
      const prev = await totalsOf(cmp);
      const [all] = await tx.$queryRaw<{ net: number; receipts: number }[]>(Prisma.sql`
        SELECT COALESCE(SUM(${SIGNED}), 0)::float8 AS net, COUNT(*) FILTER (WHERE s.type = 'SALE')::int AS receipts
        FROM sales s WHERE ${this.ids(scope)} AND ${this.range(scope.period)} AND ${DONE}`);
      const dayRows = await tx.$queryRaw<{ day: string; qty: number; revenue: number }[]>(Prisma.sql`
        SELECT to_char(s.business_date, 'YYYY-MM-DD') AS day, COALESCE(SUM(${QTY}), 0)::float8 AS qty, COALESCE(SUM(${REV}), 0)::float8 AS revenue
        FROM sale_items i JOIN sales s ON s.id = i.sale_id JOIN branches br ON br.id = s.branch_id JOIN businesses b ON b.id = s.business_id
        WHERE ${where(scope.period)} GROUP BY 1`);
      const gotDay = new Map(dayRows.map((r) => [r.day, r]));
      const days: { day: string; quantity: number; revenue: number }[] = [];
      for (let t = scope.period.firstDay.getTime(); t <= scope.period.lastDay.getTime(); t += DAY) {
        const day = new Date(t).toISOString().slice(0, 10);
        const r = gotDay.get(day);
        days.push({ day, quantity: Math.round(num(r?.qty) * 1000) / 1000, revenue: num(r?.revenue) });
      }
      const hourRows = await tx.$queryRaw<{ hour: number; qty: number }[]>(Prisma.sql`
        SELECT EXTRACT(HOUR FROM ${LOCAL})::int AS hour, COALESCE(SUM(${QTY}), 0)::float8 AS qty
        FROM sale_items i JOIN sales s ON s.id = i.sale_id JOIN branches br ON br.id = s.branch_id JOIN businesses b ON b.id = s.business_id
        WHERE ${where(scope.period)} GROUP BY 1`);
      const gotHour = new Map(hourRows.map((r) => [num(r.hour), num(r.qty)]));
      const branchRows = await tx.$queryRaw<{ branch_id: string; qty: number; revenue: number }[]>(Prisma.sql`
        SELECT s.branch_id, COALESCE(SUM(${QTY}), 0)::float8 AS qty, COALESCE(SUM(${REV}), 0)::float8 AS revenue
        FROM sale_items i JOIN sales s ON s.id = i.sale_id
        WHERE ${where(scope.period)} GROUP BY 1 ORDER BY revenue DESC`);
      const branchNames = new Map(scope.branches.map((b) => [b.id, b.name]));
      const staffRows = await tx.$queryRaw<{ mid: string | null; raw: string | null; qty: number; revenue: number }[]>(Prisma.sql`
        SELECT COALESCE(i.staff_membership_id, s.staff_membership_id) AS mid,
          CASE WHEN COALESCE(i.staff_membership_id, s.staff_membership_id) IS NULL THEN NULLIF(btrim(COALESCE(i.staff_name, s.staff_name)), '') END AS raw,
          COALESCE(SUM(${QTY}), 0)::float8 AS qty, COALESCE(SUM(${REV}), 0)::float8 AS revenue
        FROM sale_items i JOIN sales s ON s.id = i.sale_id
        WHERE ${where(scope.period)} GROUP BY 1, 2 ORDER BY qty DESC LIMIT 10`);
      const ids = staffRows.map((r) => r.mid).filter((x): x is string => !!x);
      const members = ids.length ? await tx.membership.findMany({ where: { id: { in: ids } }, select: { id: true, user: { select: { fullName: true } } } }) : [];
      const names = new Map(members.map((m) => [m.id, m.user.fullName]));
      const netAll = num(all?.net);
      const receiptsAll = num(all?.receipts);
      return {
        period: { from: scope.period.fromDay, to: scope.period.toDay, timeZone: scope.period.timeZone },
        currency: money.currency,
        currencies: money.currencies,
        previousPeriod: { from: cmp.fromDay, to: cmp.toDay },
        name,
        code: cur.code ?? prev.code,
        category: cur.category ?? prev.category,
        quantity: cur.quantity,
        revenue: cur.revenue,
        receipts: cur.receipts,
        avgPrice: cur.quantity ? Math.round(cur.revenue / cur.quantity) : 0,
        /** Önceki dönem başka para birimindeyse tutarı ve tutar değişimi null. */
        previous: { quantity: prev.quantity, revenue: money.comparable ? prev.revenue : null },
        change: { quantity: change(cur.quantity, prev.quantity), revenue: money.comparable ? change(cur.revenue, prev.revenue) : null },
        /** Ürünün net cirodaki payı ve fişlerin yüzde kaçında geçtiği. */
        revenueShare: netAll ? Math.round((cur.revenue / netAll) * 1000) / 10 : 0,
        receiptShare: receiptsAll ? Math.round((cur.receipts / receiptsAll) * 1000) / 10 : 0,
        days,
        hours: Array.from({ length: 24 }, (_, hour) => ({ hour, quantity: Math.round((gotHour.get(hour) ?? 0) * 1000) / 1000 })),
        branches: branchRows.map((r) => ({ branchId: r.branch_id, branchName: branchNames.get(r.branch_id) ?? '', quantity: Math.round(num(r.qty) * 1000) / 1000, revenue: num(r.revenue) })),
        staff: staffRows.map((r) => ({
          membershipId: r.mid,
          name: r.mid ? (names.get(r.mid) ?? 'Silinmiş personel') : (r.raw ?? NO_STAFF),
          mapped: !!r.mid,
          quantity: Math.round(num(r.qty) * 1000) / 1000,
          revenue: num(r.revenue),
        })),
      };
    }, SNAPSHOT);
  }

  /** Bir tabloyu CSV olarak verir. */
  exportCsv(access: Access, q: SalesQueryDto & { table: ExportTable }, now = new Date(), lang: Lang = 'tr') {
    return this.db.run(access, async (tx) => {
      const scope = await this.scope(tx, access, q, now);
      const name = `satis-${q.table}-${scope.period.fromDay}_${scope.period.toDay}.csv`;
      const { currency } = await this.currency(tx, scope);
      const head = (text: string) => moneyHead(text, currency);
      const money = (header: string, f: (r: any) => number) => ({ header: head(header), value: (r: any) => tl(f(r)) });
      let csv: string;
      switch (q.table) {
        case 'branches': {
          const rows = this.branchRows(scope, await this.totals(tx, scope, scope.period), null);
          csv = toCsv(
            [
              { header: t(lang, 'İşletme'), value: (r) => r.businessName },
              { header: t(lang, 'Şube'), value: (r) => r.branchName },
              money(t(lang, 'Satış (TL)'), (r) => r.gross),
              money(t(lang, 'İade (TL)'), (r) => r.returns),
              money(t(lang, 'Net ciro (TL)'), (r) => r.net),
              { header: t(lang, 'Fiş sayısı'), value: (r) => r.receipts },
              money(t(lang, 'Ortalama sepet (TL)'), (r) => r.avgBasket),
              money(t(lang, 'İndirim (TL)'), (r) => r.discount),
              { header: t(lang, 'İptal fiş'), value: (r) => r.cancelledCount },
              money(t(lang, 'İptal tutarı (TL)'), (r) => r.cancelledTotal),
            ],
            rows,
          );
          break;
        }
        case 'days':
          csv = toCsv([{ header: t(lang, 'Gün'), value: (r) => r.day }, money(t(lang, 'Net ciro (TL)'), (r) => r.net), { header: t(lang, 'Fiş sayısı'), value: (r) => r.receipts }], await this.days(tx, scope));
          break;
        case 'hours':
          csv = toCsv([{ header: t(lang, 'Saat'), value: (r) => `${String(r.hour).padStart(2, '0')}:00` }, money(t(lang, 'Net ciro (TL)'), (r) => r.net), { header: t(lang, 'Fiş sayısı'), value: (r) => r.receipts }], await this.hours(tx, scope));
          break;
        case 'payments':
          csv = toCsv([{ header: t(lang, 'Ödeme tipi'), value: (r) => r.label }, money(t(lang, 'Tutar (TL)'), (r) => r.amount), { header: t(lang, 'Fiş sayısı'), value: (r) => r.count }, { header: t(lang, 'Pay (%)'), value: (r) => r.share }], await this.payments(tx, scope));
          break;
        case 'products':
          csv = toCsv(
            [
              { header: t(lang, 'Ürün'), value: (r) => r.name },
              { header: t(lang, 'Kod'), value: (r) => r.code },
              { header: t(lang, 'Kategori'), value: (r) => r.category },
              { header: t(lang, 'Adet'), value: (r) => r.quantity },
              money(t(lang, 'Ciro (TL)'), (r) => r.revenue),
              { header: t(lang, 'Fiş sayısı'), value: (r) => r.receipts },
            ],
            await this.products(tx, scope, null),
          );
          break;
        case 'categories':
          csv = toCsv([{ header: t(lang, 'Kategori'), value: (r) => r.category }, { header: t(lang, 'Adet'), value: (r) => r.quantity }, money(t(lang, 'Ciro (TL)'), (r) => r.revenue)], await this.categories(tx, scope));
          break;
        case 'staff':
          csv = toCsv(
            [
              { header: t(lang, 'Personel'), value: (r: StaffSalesRow) => r.name },
              { header: t(lang, 'Eşlendi'), value: (r: StaffSalesRow) => (r.mapped ? t(lang, 'Evet') : t(lang, 'Hayır')) },
              money(t(lang, 'Net ciro (TL)'), (r) => r.net),
              { header: t(lang, 'Fiş sayısı'), value: (r: StaffSalesRow) => r.receipts },
              money(t(lang, 'Ortalama sepet (TL)'), (r) => r.avgBasket),
              { header: t(lang, 'Fiş başına ürün'), value: (r: StaffSalesRow) => r.itemsPerReceipt },
              money(t(lang, 'İndirim (TL)'), (r) => r.discount),
              { header: t(lang, 'İkram adedi'), value: (r: StaffSalesRow) => r.treatQty },
              money(t(lang, 'İkram liste değeri (TL)'), (r) => r.treatValue),
              { header: t(lang, 'Silinen adet'), value: (r: StaffSalesRow) => r.removedQty },
              money(t(lang, 'Silinen tutar (TL)'), (r) => r.removedValue),
              money(t(lang, 'Atık (TL)'), (r) => r.wasteValue),
              { header: t(lang, 'Pay (%)'), value: (r: StaffSalesRow) => r.share },
            ],
            await this.staff(tx, scope),
          );
          break;
        case 'tax':
          csv = toCsv(
            [
              { header: t(lang, 'KDV oranı'), value: (r: TaxRow) => r.label },
              money(t(lang, 'KDV dahil (TL)'), (r) => r.gross),
              { header: head(t(lang, 'KDV hariç (TL)')), value: (r: TaxRow) => (r.base === null ? '' : tl(r.base)) },
              { header: head(t(lang, 'KDV (TL)')), value: (r: TaxRow) => (r.tax === null ? '' : tl(r.tax)) },
            ],
            (await this.tax(tx, scope)).rows,
          );
          break;
      }
      return { filename: name, csv };
    }, { ...SNAPSHOT, timeoutMs: SUMMARY_TIMEOUT_MS });
  }

  /** Fiş listesi: süzgeçler, ödenen tutar, personel, şüpheli işlem türü ve inceleme durumu. */
  private listWhere(scope: SalesScope, q: SalesListQueryDto): Prisma.SaleWhereInput {
    const kind = q.kind ?? 'ALL';
    const text = q.q?.trim();
    return {
      branchId: { in: scope.branchIds },
      businessDate: { gte: scope.period.firstDay, lte: scope.period.lastDay },
      ...(kind === 'CANCELLED'
        ? { status: 'CANCELLED' }
        : kind === 'RETURN'
          ? { type: 'RETURN' }
          : kind === 'SALE'
            ? { type: 'SALE', status: 'COMPLETED' }
            : kind === 'DISCOUNTED'
              ? { status: 'COMPLETED', discountTotal: { gt: 0 } }
              : kind === 'OPEN'
                ? { status: 'OPEN' }
                : {}),
      ...(text ? { OR: [trContains('receiptNo', text), trContains('externalId', text)] } : {}),
      ...(q.method ? { payments: { some: { method: q.method } } } : {}),
      ...(q.staffId ? { staffMembershipId: q.staffId } : {}),
    };
  }

  /** Fiş listesinin sıralaması (57. aşama); boş değerler her yönde sonda kalır. */
  private listOrder(q: SalesListQueryDto): Prisma.SaleOrderByWithRelationInput[] {
    const dir = listDir(q);
    const last = (sort: Prisma.SortOrder) => ({ sort, nulls: 'last' as const });
    const by: Record<SalesListSort, Prisma.SaleOrderByWithRelationInput> = {
      soldAt: { soldAt: dir },
      total: { total: dir },
      discount: { discountTotal: dir },
      table: { tableName: last(dir) },
      guests: { guestCount: last(dir) },
      openedAt: { openedAt: last(dir) },
      closedAt: { closedAt: last(dir) },
      receipt: { receiptNo: last(dir) },
    };
    const first = by[q.sort ?? 'soldAt'];
    return q.sort && q.sort !== 'soldAt' ? [first, { soldAt: 'desc' }, { id: 'asc' }] : [first, { id: 'asc' }];
  }

  private async listPage(tx: Tx, where: Prisma.SaleWhereInput, q: SalesListQueryDto, take: number, skip = 0) {
    // İlişki _count'u LIMIT öncesi tüm hesapta kalem gruplamasına yol açabilir.
    // Önce sayfayı seç, sonra yalnız o fişler için kalemleri tek sorguda say.
    const rows = q.sort === 'receipt'
      ? await this.receiptPage(tx, where, q, take, skip)
      : await tx.sale.findMany({ where, orderBy: this.listOrder(q), take, skip, include: LIST_INCLUDE });
    if (!rows.length) return [];
    const counts = await tx.saleItem.groupBy({
      by: ['saleId'], where: { saleId: { in: rows.map(r => r.id) } }, _count: { _all: true },
    });
    const countById = new Map(counts.map(r => [r.saleId, r._count._all]));
    return rows.map(r => ({ ...r, itemCount: countById.get(r.id) ?? 0 }));
  }

  private async receiptPage(tx: Tx, where: Prisma.SaleWhereInput, q: SalesListQueryDto, take: number, skip: number) {
    // Fiş no metin olabilir (8-İ1). Sayfayı seçmeden önce yalnız anahtarları sırala.
    const keys = await tx.sale.findMany({
      where, select: { id: true, receiptNo: true },
      orderBy: [{ soldAt: 'desc' }, { id: 'asc' }],
    });
    const collator = new Intl.Collator('tr', { numeric: true });
    const sign = listDir(q) === 'asc' ? 1 : -1;
    keys.sort((x, y) => {
      if (!x.receiptNo || !y.receiptNo) return Number(!x.receiptNo) - Number(!y.receiptNo);
      return sign * collator.compare(x.receiptNo, y.receiptNo);
    });
    const ids = keys.slice(skip, skip + take).map(r => r.id);
    const order = new Map(ids.map((id, i) => [id, i]));
    const rows = await tx.sale.findMany({ where: { ...where, id: { in: ids } }, include: LIST_INCLUDE });
    return rows.sort((x, y) => order.get(x.id)! - order.get(y.id)!);
  }

  private listRow(
    s: Prisma.SaleGetPayload<{ include: typeof LIST_INCLUDE }> & { itemCount: number },
    names: Map<string, string>,
    ruleOf: Map<string, Parameters<typeof flagsOf>[1]>,
    treats: Map<string, TreatTotals>,
  ) {
    const opened = s.openedAt;
    const closed = s.closedAt ?? (s.status === 'OPEN' ? null : s.soldAt);
    return {
      id: s.id,
      externalId: s.externalId,
      receiptNo: s.receiptNo,
      branchId: s.branchId,
      branchName: names.get(s.branchId) ?? '',
      soldAt: s.soldAt,
      type: s.type,
      status: s.status,
      /** Fişin saklanan para birimi. */
      currency: currencyCode(s.currency),
      total: s.total,
      discountTotal: s.discountTotal,
      /** Ödeme bilgisi gelmemişse null. */
      paidTotal: s.payments.length ? s.payments.reduce((a, p) => a + p.amount, 0) : null,
      cancelledAt: s.cancelledAt,
      cancelledAfterClose: s.cancelledAfterClose,
      staffName: s.staffMember?.user.fullName ?? s.staffName,
      tableName: s.tableName,
      tableSection: s.tableSection,
      guestCount: s.guestCount,
      channel: s.channel,
      orderType: s.orderType,
      /** Adisyonun açıldığı ve kapandığı an (kasa gönderdiyse); kapanış yoksa satış anı. */
      openedAt: opened,
      closedAt: closed,
      /** Açık kalma süresi (dakika); açılış saati yoksa null. */
      openMinutes: opened && closed && closed >= opened ? Math.round((closed.getTime() - opened.getTime()) / 60_000) : null,
      itemCount: s.itemCount,
      flags: flagsOf({ ...s, ...treats.get(s.id) }, ruleOf.get(s.branchId) ?? DEFAULT_RULES),
      reviewStatus: s.review?.status ?? null,
      payments: s.payments.map((p) => ({ method: p.method, label: p.label ?? PAYMENT_LABEL[p.method], amount: p.amount })),
    };
  }

  list(access: Access, q: SalesListQueryDto, now = new Date()) {
    return this.db.run(access, async (tx) => {
      const scope = await this.scope(tx, access, q, now);
      const where = this.listWhere(scope, q);
      const money = await this.listCurrency(tx, scope, where);
      const mixed = money.currencies.length > 1;
      const [sums, rows, rules] = await Promise.all([
        tx.sale.aggregate({ where, _count: { _all: true }, _sum: { total: true, discountTotal: true, guestCount: true } }),
        this.listPage(tx, where, q, q.limit ?? 50, q.offset),
        tx.saleAlertSettings.findMany({ where: { branchId: { in: scope.branchIds } } }),
      ]);
      const names = new Map(scope.branches.map((b) => [b.id, b.name]));
      const ruleOf = new Map(rules.map((r) => [r.branchId, r]));
      const treats = await flaggedTreats(tx, rows, ruleOf);
      return {
        period: { from: scope.period.fromDay, to: scope.period.toDay, timeZone: scope.period.timeZone },
        currency: money.currency,
        currencies: money.currencies,
        total: sums._count._all,
        /** Süzgece uyan bütün fişlerin toplamı (sayfadan bağımsız); birden çok para biriminde tutarlar null. */
        sums: { total: mixed ? null : (sums._sum.total ?? 0), discountTotal: mixed ? null : (sums._sum.discountTotal ?? 0), guests: sums._sum.guestCount ?? 0 },
        sort: { by: q.sort ?? 'soldAt', dir: listDir(q) },
        rows: rows.map((s) => this.listRow(s, names, ruleOf, treats)),
      };
    }, SNAPSHOT);
  }

  /**
   * Fiş listesi dışa aktarımı (57. aşama): ekrandaki süzgeç ve sıralama,
   * süzgece uyan bütün fişler (en fazla 20.000). Saatler şubenin saatiyle.
   */
  listExport(access: Access, q: SalesListQueryDto, format: 'csv' | 'xlsx' = 'csv', now = new Date(), lang: Lang = 'tr') {
    return this.db.run(access, async (tx) => {
      const scope = await this.scope(tx, access, q, now);
      const where = this.listWhere(scope, q);
      const { currency, currencies } = await this.listCurrency(tx, scope, where);
      if (currencies.length > 1) throw new MixedCurrencyException(currencies);
      const [rows, rules] = await Promise.all([
        this.listPage(tx, where, q, LIST_EXPORT_ROWS),
        tx.saleAlertSettings.findMany({ where: { branchId: { in: scope.branchIds } } }),
      ]);
      const names = new Map(scope.branches.map((b) => [b.id, b.name]));
      const zoneOf = new Map(scope.branches.map((b) => [b.id, b.timezone]));
      const ruleOf = new Map(rules.map((r) => [r.branchId, r]));
      const treats = await flaggedTreats(tx, rows, ruleOf);
      const list = rows.map((s) => this.listRow(s, names, ruleOf, treats));
      type R = (typeof list)[number];
      const at = (r: R, d: Date | null) => (d ? localStamp(d, zoneOf.get(r.branchId) ?? scope.period.timeZone) : null);
      const tl = (v: number | null) => (v === null ? null : v / 100);
      const state = (r: R) => (r.status === 'CANCELLED' ? t(lang, 'İptal') : r.status === 'OPEN' ? t(lang, 'Açık') : r.type === 'RETURN' ? t(lang, 'İade') : t(lang, 'Satış'));
      const columns: CsvColumn<R>[] = [
        { header: t(lang, 'Fiş no'), value: (r) => r.receiptNo ?? r.externalId },
        { header: t(lang, 'Satış zamanı'), value: (r) => at(r, r.soldAt) },
        { header: t(lang, 'Şube'), value: (r) => r.branchName },
        { header: t(lang, 'Masa'), value: (r) => [r.tableSection, r.tableName].filter(Boolean).join(' / ') || null },
        { header: t(lang, 'Kişi'), value: (r) => r.guestCount },
        { header: t(lang, 'Açılış'), value: (r) => at(r, r.openedAt) },
        { header: t(lang, 'Kapanış'), value: (r) => at(r, r.closedAt) },
        { header: t(lang, 'Açık kalma (dk)'), value: (r) => r.openMinutes },
        { header: t(lang, 'Personel'), value: (r) => r.staffName },
        { header: t(lang, 'Kanal'), value: (r) => r.channel },
        { header: t(lang, 'Kalem'), value: (r) => r.itemCount },
        { header: moneyHead(t(lang, 'Toplam (TL)'), currency), value: (r) => tl(r.total) },
        { header: moneyHead(t(lang, 'İndirim (TL)'), currency), value: (r) => tl(r.discountTotal) },
        { header: moneyHead(t(lang, 'Ödenen (TL)'), currency), value: (r) => tl(r.paidTotal) },
        { header: t(lang, 'Ödemeler'), value: (r) => r.payments.map((p) => `${p.label} ${(p.amount / 100).toFixed(2)}`).join('; ') || null },
        { header: t(lang, 'Durum'), value: (r) => state(r) },
        { header: t(lang, 'Şüpheli işlem'), value: (r) => (r.flags.length ? t(lang, 'Evet') : t(lang, 'Hayır')) },
      ];
      const base = `fisler-${scope.period.fromDay}_${scope.period.toDay}`;
      const meta = { from: scope.period.fromDay, to: scope.period.toDay, businessId: q.businessId ?? null, branchId: q.branchId ?? null, rows: list.length, kind: q.kind ?? 'ALL', sort: q.sort ?? 'soldAt' };
      if (format === 'xlsx') {
        const cells: XlsxCell[][] = [columns.map((c) => c.header), ...list.map((r) => columns.map((c) => c.value(r) as XlsxCell))];
        return { filename: `${base}.xlsx`, mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', body: buildXlsx([{ name: t(lang, 'Fişler'), rows: cells }]) as Buffer | string, meta, truncated: rows.length >= LIST_EXPORT_ROWS };
      }
      return { filename: `${base}.csv`, mime: 'text/csv; charset=utf-8', body: toCsv(columns, list) as Buffer | string, meta, truncated: rows.length >= LIST_EXPORT_ROWS };
    }, { ...SNAPSHOT, timeoutMs: 30_000 });
  }

  /** Bir fişin ayrıntısı: kalemler, ödemeler, personel, kaynak, şüpheli işlem türü ve inceleme. */
  detail(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const s = await tx.sale.findUnique({
        where: { id },
        include: {
          items: { orderBy: { lineNo: 'asc' }, include: { staffMember: { select: { user: { select: { fullName: true } } } } } },
          payments: true,
          removedItems: true,
          voidPayments: true,
          branch: { select: { name: true, businessId: true } },
          source: { select: { name: true, kind: true } },
          review: true,
          staffMember: { select: { user: { select: { fullName: true } } } },
        },
      });
      if (!s) throw new NotFoundException('Fiş bulunamadı.');
      if (!access.coversBranch(PERM, { id: s.branchId, businessId: s.branch.businessId })) throw new ForbiddenException('Bu fişi göremezsiniz.');
      const rules = await tx.saleAlertSettings.findUnique({ where: { accountId_branchId: { accountId: s.accountId, branchId: s.branchId } } });
      const treats = await flaggedTreats(tx, [s], new Map(rules ? [[s.branchId, rules]] : []));
      const flags = flagsOf({ ...s, ...treats.get(s.id) }, rules ?? DEFAULT_RULES);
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
        currency: currencyCode(s.currency),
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
        staffMapped: !!s.staffMembershipId,
        // 38. aşama: kasadan gelen ek alanlar (gelmediyse boş).
        businessDate: s.businessDate ? s.businessDate.toISOString().slice(0, 10) : null,
        tableName: s.tableName,
        tableSection: s.tableSection,
        guestCount: s.guestCount,
        channel: s.channel,
        orderType: s.orderType,
        tipTotal: s.tipTotal,
        serviceCharge: s.serviceCharge,
        treatTotal: s.treatTotal,
        discountName: s.discountName,
        discountReason: s.discountReason,
        cancelNote: s.cancelNote,
        cancelledByName: s.cancelledByName,
        deviceName: s.deviceName,
        openedAt: s.openedAt,
        closedAt: s.closedAt,
        removedItems: s.removedItems.map((r) => ({
          name: r.name,
          quantity: Number(r.quantity),
          total: r.total,
          waste: r.waste,
          sentToKitchen: r.sentToKitchen,
          reason: r.reason,
          note: r.note,
          removedAt: r.removedAt,
          removedByName: r.removedByName,
        })),
        voidPayments: s.voidPayments.map((p) => ({ method: p.method, label: p.label ?? PAYMENT_LABEL[p.method], amount: p.amount, state: p.state, removedByName: p.removedByName })),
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
          treat: i.treat,
          inBundle: i.inBundle,
          grossTotal: i.grossTotal,
          discountTotal: i.discountTotal,
          treatPart: i.treatPart,
          discountName: i.discountName,
          note: i.note,
        })),
        payments: s.payments.map((p) => ({
          method: p.method,
          label: p.label ?? PAYMENT_LABEL[p.method],
          amount: p.amount,
          // Banka künyesi yalnızca kasa gönderdiyse eklenir (38. aşama).
          ...(p.bankName || p.authCode || p.referenceNo || p.terminalId || p.cardLast4 || p.paidAt
            ? { bank: { bankName: p.bankName, authCode: p.authCode, referenceNo: p.referenceNo, terminalId: p.terminalId, cardLast4: p.cardLast4, paidAt: p.paidAt } }
            : {}),
        })),
      };
    });
  }
}
