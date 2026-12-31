import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { PrismaService, Tx } from '../db/prisma.service';
import { localStamp } from '../reports/local-stamp';
import { foldTr } from '../db/tr-search';
import { t } from '../i18n/dictionary';
import { requestLanguage } from '../i18n/language';
import { file } from '../pos/loyalty-records';
import { bucketKey, buckets, defaultRange } from '../reports/buckets';
import { moneyHead, one, storedCurrencies } from '../sales/currency';
import { normalizeMemberCode } from '../sales/customer-ref';
import { addDays } from '../common/clock';
import { dayIn } from '../workforce/dates';
import { formatMobile } from './loyalty';
import type { MemberReportExportDto, MemberReportQueryDto, MemberReportSort, MemberSeriesQueryDto } from './loyalty.dto';
import { walletTotals } from './loyalty-pool';
import { LOST_RANGE_DAYS, lostVisit } from './lost-members';
import { LoyaltyService, requireLoyalty } from './loyalty.service';
import { SALE_MEMBER_ID, SALE_MEMBER_JOIN } from './sale-member';

const MANAGE = ['LOYALTY_MANAGE'] as const;
/** Bir yıllık satışı tarar; satış raporlarıyla aynı pay. */
const SLOW = { timeoutMs: 60_000 };
/** Fişler ve puanlar aynı anı görür: araya kapanan satış yalnız birine girmez. */
const REPORT = { ...SLOW, snapshot: true };
const EXPORT_ROWS = 20_000;
/** Satış raporunun ciro tanımı: tamamlanan satış eksi iade, ciro dışı tutar hariç (bkz. sales-reports.service). */
const REVENUE = Prisma.sql`(s.total - s.non_revenue_total)`;

const NET = Prisma.sql`COALESCE(SUM(CASE WHEN s.type = 'RETURN' THEN -${REVENUE} ELSE ${REVENUE} END), 0)::float8`;
const RECEIPTS = Prisma.sql`(COUNT(*) FILTER (WHERE s.type = 'SALE'))::int`;

type Range = ReturnType<LoyaltyService['rangeOf']>;

export interface MemberReportRow {
  id: string;
  name: string;
  code: string;
  phone: string | null;
  /** Fişler ve elle işlenen ziyaretler. */
  visits: number;
  receipts: number;
  manualVisits: number;
  /** Net ciro (kuruş); satış raporuyla aynı tanım. */
  spend: number;
  refunds: number;
  average: number;
  /** Satışa bağlı olmayan kazanımların tutarı: kasa raporunda olmadığından `spend` dışında tutulur. */
  manualSpend: number;
  earned: number;
  redeemed: number;
  adjusted: number;
  expired: number;
  balance: number;
  lifetimeVisits: number;
  lastVisitAt: string | null;
  /** Yalnız gelmeyi bırakanlarda: genelde kaç günde bir gelirdi, kaç gündür gelmiyor, düzenli gelirken ayda ne harcardı. */
  usualGapDays?: number;
  awayDays?: number;
  monthlySpend?: number;
}

const plus = (n: number | null | undefined) => n ?? 0;
/** Eksi sıfır üretmeden işaret değiştirir. */
const minus = (n: number | null | undefined) => (n ? -n : 0);
const later = (a: Date | null | undefined, b: Date | null | undefined) => (a && b ? (a > b ? a : b) : (a ?? b ?? null));

const VALUE: Record<Exclude<MemberReportSort, 'name'>, (r: MemberReportRow) => number> = {
  spend: (r) => r.spend,
  visits: (r) => r.visits,
  average: (r) => r.average,
  earned: (r) => r.earned,
  redeemed: (r) => r.redeemed,
  away: (r) => r.awayDays ?? 0,
  monthly: (r) => r.monthlySpend ?? 0,
  lastVisit: (r) => (r.lastVisitAt ? Date.parse(r.lastVisitAt) : 0),
};

export function sortMembers(rows: MemberReportRow[], sort: MemberReportSort = 'spend', dir: 'asc' | 'desc' = sort === 'name' ? 'asc' : 'desc') {
  const sign = dir === 'asc' ? 1 : -1;
  const byName = (a: MemberReportRow, b: MemberReportRow) => a.name.localeCompare(b.name, 'tr') || (a.id < b.id ? -1 : 1);
  return [...rows].sort((a, b) => (sort === 'name' ? sign * byName(a, b) : sign * (VALUE[sort](a) - VALUE[sort](b)) || byName(a, b)));
}

/**
 * Üye raporları. Harcama satışlardan okunur ve satış raporunun net tutarına
 * eşittir: üyelerin payı ile üye olmayanların payı birlikte raporun toplamını
 * verir. Puanlar hareketlerden (geri alınanlar hariç) okunur. Hiçbir uç bakiye
 * yazmaz; süresi dolan puan da burada düşülmez.
 */
@Injectable()
export class MemberReportService {
  constructor(
    private readonly db: PrismaService,
    private readonly loyalty: LoyaltyService,
  ) {}

  list(access: Access, q: MemberReportQueryDto) {
    requireLoyalty(access, MANAGE);
    return this.db.run(access, async (tx) => {
      const { rows, counts, ...head } = await this.load(tx, access, q);
      const offset = q.offset ?? 0;
      const sum = (f: (r: MemberReportRow) => number) => rows.reduce((n, r) => n + f(r), 0);
      return {
        ...head,
        list: q.list ?? 'all',
        total: rows.length,
        counts,
        /** Süzülen listenin tamamı (yalnız bu sayfa değil). */
        totals: { visits: sum((r) => r.visits), spend: sum((r) => r.spend), manualSpend: sum((r) => r.manualSpend), earned: sum((r) => r.earned), redeemed: sum((r) => r.redeemed), adjusted: sum((r) => r.adjusted), expired: sum((r) => r.expired), ...(q.list === 'lost' ? { monthlySpend: sum((r) => r.monthlySpend ?? 0) } : {}) },
        items: rows.slice(offset, offset + (q.limit ?? 50)),
      };
    }, REPORT);
  }

  async file(access: Access, q: MemberReportExportDto) {
    requireLoyalty(access, MANAGE);
    const lang = await requestLanguage();
    const format = q.format ?? 'csv';
    return this.db.run(access, async (tx) => {
      const { rows: all, currency, timezone } = await this.load(tx, access, q);
      const rows = all.slice(0, EXPORT_ROWS);
      const tl = (k: number) => k / 100;
      const money = (header: string) => moneyHead(t(lang, header), currency);
      const when = (iso: string | null) => (iso ? localStamp(new Date(iso), timezone) : null);
      const body = file<MemberReportRow>('Müşteriler', [
        { header: 'Müşteri', value: (r) => r.name },
        { header: 'Telefon', value: (r) => r.phone },
        { header: 'Kart kodu', value: (r) => r.code },
        { header: 'Ziyaret', value: (r) => r.visits },
        { header: money('Net harcama (TL)'), value: (r) => tl(r.spend) },
        { header: money('İade (TL)'), value: (r) => tl(r.refunds) },
        { header: money('Fiş ortalaması (TL)'), value: (r) => tl(r.average) },
        { header: money('Elle işlenen tutar (TL)'), value: (r) => tl(r.manualSpend) },
        { header: 'Kazanılan', value: (r) => r.earned },
        { header: 'Kullanılan', value: (r) => r.redeemed },
        { header: 'Düzeltme', value: (r) => r.adjusted },
        { header: 'Süre dolumu', value: (r) => r.expired },
        { header: 'Bakiye', value: (r) => r.balance },
        { header: 'Son ziyaret', value: (r) => when(r.lastVisitAt) },
        ...(q.list === 'lost' ? [
          { header: 'Kaç günde bir gelirdi', value: (r: MemberReportRow) => r.usualGapDays! },
          { header: 'Kaç gündür gelmiyor', value: (r: MemberReportRow) => r.awayDays! },
          { header: money('Aylık harcaması (TL)'), value: (r: MemberReportRow) => tl(r.monthlySpend!) },
        ] : []),
      ], rows, format, lang);
      await audit(tx, access, { action: 'report.exported', entityType: 'REPORT', entityId: 'loyalty-members', meta: { businessId: q.businessId, branchId: q.branchId ?? null, from: q.from ?? null, to: q.to ?? null, rows: rows.length, format } });
      return { body, rows: rows.length, format };
    }, SLOW);
  }

  /** Üyenin gün, hafta ya da ay ziyaret ve harcama serisi; toplamı listedeki satırıyla aynıdır. */
  series(access: Access, memberId: string, q: MemberSeriesQueryDto) {
    requireLoyalty(access, MANAGE);
    return this.db.run(access, async (tx) => {
      const member = await this.loyalty.loadMember(tx, access, memberId, MANAGE);
      const size = q.size ?? 'day';
      const { timezone, currency: setting } = await tx.business.findUniqueOrThrow({ where: { id: member.businessId }, select: { timezone: true, currency: true } });
      const today = q.to ?? dayIn(new Date(), timezone);
      const r = this.loyalty.rangeOf(timezone, q.from ?? defaultRange(new Date(`${today}T00:00:00.000Z`), size).from, q.to);
      const scope = await this.scope(tx, access, member.businessId, r, setting, q.branchId);
      const where = { ...scope.where, memberId };
      const sales = await tx.$queryRaw<{ day: string; net: number; receipts: number }[]>(Prisma.sql`
        SELECT to_char(s.business_date, 'YYYY-MM-DD') AS day, ${NET} AS net, ${RECEIPTS} AS receipts
        FROM sales s ${SALE_MEMBER_JOIN}
        WHERE ${this.sales(access, scope.branchIds, r)} AND ${SALE_MEMBER_ID} = ${memberId}::uuid
        GROUP BY 1`);
      const moves = await tx.loyaltyTransaction.findMany({ where: { ...where, kind: { in: ['EARN', 'REDEEM'] } }, select: { kind: true, points: true, amount: true, saleId: true, createdAt: true } });
      const points = buckets(new Date(`${r.fromDay}T00:00:00.000Z`), new Date(`${r.toDay}T00:00:00.000Z`), size)
        .map(({ key, from, to }) => ({ key, from, to, visits: 0, spend: 0, manualSpend: 0, earned: 0, redeemed: 0 }));
      const at = new Map(points.map((p) => [p.key, p]));
      for (const s of sales) {
        const p = at.get(bucketKey(s.day, size))!;
        p.visits += s.receipts;
        p.spend += s.net;
      }
      for (const m of moves) {
        const p = at.get(bucketKey(dayIn(m.createdAt, timezone), size));
        if (!p) continue;
        if (m.kind === 'REDEEM') p.redeemed += minus(m.points);
        else {
          p.earned += m.points;
          if (!m.saleId) {
            p.visits += 1;
            p.manualSpend += plus(m.amount);
          }
        }
      }
      const sum = (k: 'visits' | 'spend' | 'manualSpend' | 'earned' | 'redeemed') => points.reduce((n, p) => n + p[k], 0);
      return {
        memberId, size, from: r.fromDay, to: r.toDay, currency: scope.currency, points,
        totals: { visits: sum('visits'), spend: sum('spend'), manualSpend: sum('manualSpend'), earned: sum('earned'), redeemed: sum('redeemed') },
      };
    }, REPORT);
  }

  private sales(access: Access, branchIds: string[], r: Range) {
    return Prisma.sql`s.account_id = ${access.accountId}::uuid AND s.branch_id = ANY(${branchIds}::uuid[])
      AND s.business_date >= ${r.fromDay}::date AND s.business_date <= ${r.toDay}::date AND s.status = 'COMPLETED'`;
  }

  /** Yetkinin kapsadığı şubeler, hareket süzgeci ve para birimi (satış raporu gibi birden çok birimde 409). */
  private async scope(tx: Tx, access: Access, businessId: string, r: Range, setting: string, branchId?: string) {
    const own = await this.loyalty.txScope(tx, access, businessId, branchId);
    const branchIds = branchId ? [branchId] : await this.loyalty.managedBranchIds(tx, access, businessId);
    const [found] = await storedCurrencies(tx, branchIds, [r]);
    const where: Prisma.LoyaltyTransactionWhereInput = { businessId, reversedAt: null, createdAt: { gte: r.gte, lt: r.lt }, ...own };
    return { branchIds, where, currency: one(found, [setting]).currency };
  }

  /** Üyenin geldiği ayrı günler, sıralı: fişler ve elle işlenen ziyaretler. */
  private async visitDays(tx: Tx, access: Access, branchIds: string[], r: Range, where: Prisma.LoyaltyTransactionWhereInput, timezone: string) {
    const sold = await tx.$queryRaw<{ id: string; days: string[] }[]>(Prisma.sql`
      SELECT ${SALE_MEMBER_ID} AS id, array_agg(DISTINCT to_char(s.business_date, 'YYYY-MM-DD')) AS days
      FROM sales s ${SALE_MEMBER_JOIN}
      WHERE ${this.sales(access, branchIds, r)} AND s.type = 'SALE' AND ${SALE_MEMBER_ID} IS NOT NULL
      GROUP BY 1`);
    const manual = await tx.loyaltyTransaction.findMany({ where: { ...where, kind: 'EARN', saleId: null }, select: { memberId: true, createdAt: true } });
    const days = new Map(sold.map((s) => [s.id, new Set(s.days)]));
    for (const m of manual) days.set(m.memberId, (days.get(m.memberId) ?? new Set()).add(dayIn(m.createdAt, timezone)));
    return new Map([...days].map(([id, set]) => [id, [...set].sort()]));
  }

  /** Üyenin bütün şubelerdeki son gelişi, dönemden sonrası da içinde. Kartın son ziyareti yetmez: onu yalnız puan kazandıran satış yazar. */
  private async lastDays(tx: Tx, access: Access, businessId: string, r: Range, timezone: string) {
    const sold = await tx.$queryRaw<{ id: string; day: string }[]>(Prisma.sql`
      SELECT ${SALE_MEMBER_ID} AS id, to_char(MAX(s.business_date), 'YYYY-MM-DD') AS day
      FROM sales s ${SALE_MEMBER_JOIN}
      WHERE s.account_id = ${access.accountId}::uuid AND s.business_id = ${businessId}::uuid AND s.business_date >= ${r.fromDay}::date
        AND s.status = 'COMPLETED' AND s.type = 'SALE' AND ${SALE_MEMBER_ID} IS NOT NULL
      GROUP BY 1`);
    const manual = await tx.loyaltyTransaction.groupBy({ by: ['memberId'], where: { businessId, kind: 'EARN', saleId: null, reversedAt: null, createdAt: { gte: r.gte } }, _max: { createdAt: true } });
    const last = new Map(sold.map((s) => [s.id, s.day]));
    for (const m of manual) {
      const day = dayIn(m._max.createdAt!, timezone);
      if (day > (last.get(m.memberId) ?? '')) last.set(m.memberId, day);
    }
    return last;
  }

  private async load(tx: Tx, access: Access, q: MemberReportQueryDto) {
    const { timezone } = await this.loyalty.assertBusiness(tx, access, q.businessId, MANAGE);
    const { currency: setting } = await tx.business.findUniqueOrThrow({ where: { id: q.businessId }, select: { currency: true } });
    const today = dayIn(new Date(), timezone);
    const wide = q.list === 'lost' && !q.from ? addDays(q.to ?? today, 1 - LOST_RANGE_DAYS) : q.from;
    const r = this.loyalty.rangeOf(timezone, wide, q.to);
    const { branchIds, where, currency } = await this.scope(tx, access, q.businessId, r, setting, q.branchId);
    const sold = await tx.$queryRaw<{ id: string | null; net: number; receipts: number; refunds: number; last: Date | null }[]>(Prisma.sql`
      SELECT m.id, ${NET} AS net, ${RECEIPTS} AS receipts,
             COALESCE(SUM(${REVENUE}) FILTER (WHERE s.type = 'RETURN'), 0)::float8 AS refunds,
             MAX(s.sold_at) FILTER (WHERE s.type = 'SALE') AS last
      FROM sales s ${SALE_MEMBER_JOIN}
      LEFT JOIN loyalty_members m ON m.account_id = s.account_id AND m.business_id = s.business_id AND m.deleted_at IS NULL AND m.id = ${SALE_MEMBER_ID}
      WHERE ${this.sales(access, branchIds, r)}
      GROUP BY m.id`);
    const moves = await tx.loyaltyTransaction.groupBy({ by: ['memberId', 'kind'], where, _sum: { points: true } });
    const manual = await tx.loyaltyTransaction.groupBy({ by: ['memberId'], where: { ...where, kind: 'EARN', saleId: null }, _count: true, _sum: { amount: true }, _max: { createdAt: true } });
    const soldOf = new Map(sold.flatMap((s) => (s.id ? [[s.id, s] as const] : [])));
    const manualOf = new Map(manual.map((m) => [m.memberId, m]));
    const pointsOf = new Map(moves.map((m) => [`${m.memberId}|${m.kind}`, plus(m._sum.points)]));
    const active = new Set([...soldOf.keys(), ...moves.map((m) => m.memberId)]);
    const members = active.size ? await tx.loyaltyMember.findMany({ where: { businessId: q.businessId, deletedAt: null }, select: { id: true, name: true, code: true, phone: true, balance: true, visitCount: true, lastVisitAt: true, archivedAt: true } }) : [];
    // Kendi programı olan şubelerdeki bakiye toplama girer.
    const wallets = await walletTotals(tx, q.businessId);
    const term = foldTr(q.q ?? '');
    const digits = term.replace(/\D/g, '');
    const code = normalizeMemberCode(q.q);
    const all = members.flatMap((m): MemberReportRow[] => {
      if (!active.has(m.id)) return [];
      if (term && !foldTr(m.name).includes(term) && !(code && m.code.startsWith(code)) && !(digits.length >= 3 && m.phone?.includes(digits.replace(/^0/, '')))) return [];
      const s = soldOf.get(m.id);
      const hand = manualOf.get(m.id);
      const receipts = plus(s?.receipts);
      const manualVisits = plus(hand?._count);
      const spend = plus(s?.net);
      return [{
        id: m.id, name: m.name, code: m.code, phone: formatMobile(m.phone),
        visits: receipts + manualVisits, receipts, manualVisits, spend, refunds: plus(s?.refunds),
        average: receipts ? Math.round(spend / receipts) : 0, manualSpend: plus(hand?._sum.amount),
        earned: plus(pointsOf.get(`${m.id}|EARN`)), redeemed: minus(pointsOf.get(`${m.id}|REDEEM`)),
        adjusted: plus(pointsOf.get(`${m.id}|ADJUST`)), expired: minus(pointsOf.get(`${m.id}|EXPIRE`)),
        balance: m.balance + (wallets.get(m.id) ?? 0), lifetimeVisits: m.visitCount,
        lastVisitAt: later(s?.last, hand?._max.createdAt)?.toISOString() ?? null,
      }];
    });
    const once = all.filter((m) => m.visits === 1);
    let lost: MemberReportRow[] | undefined;
    if (q.list === 'lost') {
      const days = await this.visitDays(tx, access, branchIds, r, where, timezone);
      const until = r.toDay < today ? r.toDay : today;
      const cards = new Map(members.map((m) => [m.id, m]));
      const elsewhere = await this.lastDays(tx, access, q.businessId, r, timezone);
      lost = all.flatMap((m) => {
        const { lastVisitAt, archivedAt } = cards.get(m.id)!;
        const last = [elsewhere.get(m.id) ?? '', lastVisitAt ? dayIn(lastVisitAt, timezone) : ''].sort()[1];
        const gone = archivedAt ? null : lostVisit(days.get(m.id) ?? [], last || null, until);
        return gone ? [{ ...m, usualGapDays: gone.usual, awayDays: gone.away, monthlySpend: Math.round((m.spend * 30) / gone.span) }] : [];
      });
    }
    const part = (rows: typeof sold) => ({ net: rows.reduce((n, s) => n + s.net, 0), receipts: rows.reduce((n, s) => n + s.receipts, 0) });
    // İşletmenin bütün cirosu satış yetkisi ister; yalnız sadakat yöneten üyelerin payını görür.
    const seesSales = branchIds.length > 0 && branchIds.every((id) => access.coversBranch('SALES_VIEW', { id, businessId: q.businessId }));
    const mine = part(sold.filter((s) => s.id));
    return {
      from: r.fromDay, to: r.toDay, timezone, currency,
      counts: { all: all.length, once: once.length, ...(lost ? { lost: lost.length } : {}) },
      sales: { members: mine, ...(seesSales ? { others: part(sold.filter((s) => !s.id)), ...part(sold) } : {}) },
      rows: sortMembers(lost ?? (q.list === 'once' ? once : all), q.sort, q.dir),
    };
  }
}
