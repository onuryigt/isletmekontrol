/**
 * Şüpheli işlemler (37. aşama): iptal, kapandıktan sonra iptal, iade ve
 * yüksek indirim içeren fişlerin listesi, şube kuralları, yönetici
 * incelemesi, indirim raporu ve kasadan veri gelirken giden bildirim.
 *
 * Bir fişin şüpheli olup olmadığı okunurken hesaplanır (kurallar
 * `suspicious.ts`); kural değişince liste de değişir. Kalıcı olan iki şey
 * vardır: "kapandıktan sonra iptal" işareti (fiş güncellenirken yazılır) ve
 * yöneticinin incelemesi.
 */
import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { zonedInstant } from '../common/clock';
import { PrismaService, Tx } from '../db/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { memberAccesses } from '../notifications/recipients';
import type { AttentionReceipt } from '../overview/attention';
import { toCsv } from '../reports/csv';
import { currencyCode, moneyHead, resolve, storedCurrencies } from './currency';
import { OddReceiptsQueryDto, ReviewSaleDto, SaleAlertExport, SaleAlertsQueryDto, SaleAlertsSummaryQueryDto, SetSaleAlertSettingsDto, StaffDeviationQueryDto } from './dto';
import { ODDITY_CODES_SQL, ODDITY_HISTORY_DAYS, ODDITY_MIN, ODDITY_MIN_HISTORY, ODDITY_SCORE_SQL, oddityReasons, type OdditySignal } from './receipt-oddity';
import { SalesReportsService, SalesScope } from './sales-reports.service';
import type { SaleWatch } from './sales-writer';
import { AlertEvent, alertMessage, AlertRules, DEFAULT_RULES, discountPct, flagsOf, SUSPICIOUS_LABEL, SuspiciousKind } from './suspicious';
import { recipientsByLanguage } from './notify-language';
import { addCounts, DEVIATION_RULES, DeviationCounts, deviationOf, NO_COUNTS } from './staff-deviation';
import { flaggedTreats, SALE_TREAT, SALE_UNPAID } from './treat-sql';
import { t } from '../i18n/dictionary';
import type { Lang } from '../i18n/language';
import { labelText } from '../i18n/label-text';

/** İkram kuralı açık şubede her fişin kalemine bakılır; yoğun sunucuda uzun dönem 5 saniyelik varsayılan süreyi aşar. */
const READ = { timeoutMs: 20_000 } as const;
const VIEW = 'SALES_VIEW';
const MANAGE = 'SALES_MANAGE';
const HOUR = 3_600_000;
/** Bildirim yalnızca yakın zamanlı fişler için gider (ilk bağlantıdaki geçmiş veri bildirim yağdırmasın). */
const NEW_WINDOW_MS = 48 * HOUR;
/** Sonradan iptal, fişin üzerinden bu kadar geçmişse de haber verilir. */
const LATE_CANCEL_WINDOW_MS = 14 * 24 * HOUR;
const CHUNK = 1000;

const num = (v: unknown) => (v === null || v === undefined ? 0 : Number(v));
const tl = (kurus: number) => Math.round(kurus) / 100;
const kurus = (lira: number) => Math.round(lira * 100);

// Sorgudaki kurallar `flagsOf` ile aynıdır; ayar satırı yoksa varsayılanlar.
const D = DEFAULT_RULES;
const SETTINGS_JOIN = Prisma.sql`LEFT JOIN sale_alert_settings st ON st.branch_id = s.branch_id`;
const REVIEW_JOIN = Prisma.sql`LEFT JOIN sale_reviews rv ON rv.sale_id = s.id`;
const F_CANCEL = Prisma.sql`(s.status = 'CANCELLED' AND COALESCE(st.cancel_enabled, ${D.cancelEnabled}) AND s.total >= COALESCE(st.cancel_min_total, ${D.cancelMinTotal}))`;
const F_LATE = Prisma.sql`(${F_CANCEL} AND s.cancelled_after_close)`;
const F_RETURN = Prisma.sql`(s.status = 'COMPLETED' AND s.type = 'RETURN' AND COALESCE(st.return_enabled, ${D.returnEnabled}) AND s.total >= COALESCE(st.return_min_total, ${D.returnMinTotal}))`;
const F_DISCOUNT = Prisma.sql`(s.status = 'COMPLETED' AND s.type = 'SALE' AND COALESCE(st.discount_enabled, ${D.discountEnabled}) AND s.discount_total > 0 AND s.discount_total >= COALESCE(st.discount_min_total, ${D.discountMinTotal}) AND s.discount_total::bigint * 100 >= COALESCE(st.discount_min_pct, ${D.discountMinPct})::bigint * (s.total::bigint + s.discount_total::bigint))`;
const PAID_SALE = Prisma.sql`s.status = 'COMPLETED' AND s.type = 'SALE'`;
/**
 * Fişin ödenmez ve ikram tutarı (`v`), kuralı açık şubede bir kez okunur. OFFSET 0 olmazsa tutar her
 * koşulda ve toplamda yeniden hesaplanır. Hiçbir şubede kural açık değilse kalemler sorguya hiç girmez.
 */
const VALUES_JOIN = Prisma.sql`CROSS JOIN LATERAL (SELECT
    CASE WHEN ${PAID_SALE} AND st.unpaid_enabled THEN ${SALE_UNPAID} ELSE 0 END AS unpaid,
    CASE WHEN ${PAID_SALE} AND st.treat_enabled THEN ${SALE_TREAT} ELSE 0 END AS treat
  OFFSET 0) v`;
const NO_VALUES = Prisma.sql`CROSS JOIN (SELECT 0::float8 AS unpaid, 0::float8 AS treat) v`;
async function valuesJoin(tx: Tx, branchIds: string[]): Promise<Prisma.Sql> {
  const on = await tx.saleAlertSettings.findFirst({ where: { branchId: { in: branchIds }, OR: [{ treatEnabled: true }, { unpaidEnabled: true }] }, select: { branchId: true } });
  return on ? VALUES_JOIN : NO_VALUES;
}
const F_UNPAID = Prisma.sql`(v.unpaid > 0 AND v.unpaid >= COALESCE(st.unpaid_min_total, 0))`;
const F_TREAT = Prisma.sql`(v.treat > 0 AND v.treat >= COALESCE(st.treat_min_total, 0))`;
const F_ANY = Prisma.sql`(${F_CANCEL} OR ${F_RETURN} OR ${F_DISCOUNT} OR ${F_UNPAID} OR ${F_TREAT})`;
const KIND_FILTER: Record<SuspiciousKind, Prisma.Sql> = { CANCELLED: F_CANCEL, CANCELLED_AFTER_CLOSE: F_LATE, RETURN: F_RETURN, HIGH_DISCOUNT: F_DISCOUNT, UNPAID: F_UNPAID, TREAT: F_TREAT };
const LOCAL = Prisma.sql`((s.sold_at AT TIME ZONE 'UTC') AT TIME ZONE COALESCE(br.timezone, b.timezone))`;
/** İndirim raporu: tamamlanmış, indirimli satış fişleri. */
const DISCOUNTED = Prisma.sql`s.status = 'COMPLETED' AND s.type = 'SALE' AND s.discount_total > 0`;

type SettingsRow = Pick<AlertRules, keyof AlertRules>;

function rulesOf(row: SettingsRow | null | undefined): AlertRules {
  if (!row) return { ...DEFAULT_RULES };
  return {
    notifyEnabled: row.notifyEnabled,
    cancelEnabled: row.cancelEnabled,
    cancelMinTotal: row.cancelMinTotal,
    returnEnabled: row.returnEnabled,
    returnMinTotal: row.returnMinTotal,
    discountEnabled: row.discountEnabled,
    discountMinPct: row.discountMinPct,
    discountMinTotal: row.discountMinTotal,
    unpaidEnabled: row.unpaidEnabled,
    unpaidMinTotal: row.unpaidMinTotal,
    treatEnabled: row.treatEnabled,
    treatMinTotal: row.treatMinTotal,
  };
}

async function memberNames(tx: Tx, ids: (string | null)[]): Promise<Map<string, string>> {
  const uniq = [...new Set(ids.filter((x): x is string => !!x))];
  if (!uniq.length) return new Map();
  const rows = await tx.membership.findMany({ where: { id: { in: uniq } }, select: { id: true, user: { select: { fullName: true } } } });
  return new Map(rows.map((m) => [m.id, m.user.fullName]));
}

/** Aynı fiş için bir kez haber verilen türler; iptal ve iade her olduğunda haber verir. */
const ONCE: ReadonlySet<SuspiciousKind> = new Set(['HIGH_DISCOUNT', 'UNPAID', 'TREAT']);

type WatchedEvent = AlertEvent & { saleId: string; staffMembershipId: string | null };

/** Daha önce haber verilmemiş olaylar; iki sunucu aynı fişi yazsa da kaydı yalnız biri açabilir. */
async function claimOnce(tx: Tx, accountId: string, events: WatchedEvent[]): Promise<WatchedEvent[]> {
  const once = events.filter((e) => ONCE.has(e.kind)).sort((a, b) => (a.saleId < b.saleId ? -1 : 1));
  if (!once.length) return events;
  const rows = await tx.$queryRaw<{ key: string }[]>(Prisma.sql`
    INSERT INTO sale_alert_notices (account_id, sale_id, kind)
    SELECT ${accountId}::uuid, v.sale_id, v.kind FROM unnest(${once.map((e) => e.saleId)}::uuid[], ${once.map((e) => e.kind)}::text[]) AS v(sale_id, kind)
    ON CONFLICT DO NOTHING RETURNING sale_id::text || kind AS key`);
  const won = new Set(rows.map((r) => r.key));
  return events.filter((e) => !ONCE.has(e.kind) || won.has(e.saleId + e.kind));
}

/** Şubenin satışlarını şu anda görebilen üyelikler (kişiye özel izin değişiklikleri dahil). */
const seesBranch = (members: Access[], branch: { id: string; businessId: string }) => members.filter((a) => a.coversBranch(VIEW, branch)).map((a) => a.membershipId);

/**
 * Kasadan gelen (gönderilen ya da çekilen) fişlerde şüpheli işlem varsa
 * şubeyi gören yöneticilere bildirim yollar. Şube alıcı seçtiyse yalnız
 * onlardan, gönderim anında şubeyi hâlâ görebilenlere gider. Şube başına tek bildirim;
 * fişi giren kişi kendi işlemi için bildirim almaz. Dosyadan içe
 * aktarmada çağrılmaz (geçmiş veri).
 */
export async function notifySuspicious(tx: Tx, notifications: NotificationsService, accountId: string, watch: SaleWatch, now = new Date()): Promise<number> {
  const late = new Set(watch.cancelledIds);
  const ids = [...new Set([...watch.createdIds, ...watch.cancelledIds, ...(watch.closedIds ?? [])])];
  if (!ids.length) return 0;
  const sales: {
    id: string;
    branchId: string;
    businessId: string;
    externalId: string;
    receiptNo: string | null;
    soldAt: Date;
    type: 'SALE' | 'RETURN';
    status: 'COMPLETED' | 'CANCELLED' | 'OPEN';
    total: number;
    discountTotal: number;
    cancelledAfterClose: boolean;
    staffName: string | null;
    staffMembershipId: string | null;
    currency: string;
  }[] = [];
  for (let i = 0; i < ids.length; i += CHUNK) {
    sales.push(
      ...(await tx.sale.findMany({
        where: { id: { in: ids.slice(i, i + CHUNK) }, soldAt: { gte: new Date(now.getTime() - LATE_CANCEL_WINDOW_MS) } },
        select: {
          id: true,
          branchId: true,
          businessId: true,
          externalId: true,
          receiptNo: true,
          soldAt: true,
          type: true,
          status: true,
          total: true,
          discountTotal: true,
          cancelledAfterClose: true,
          staffName: true,
          staffMembershipId: true,
          currency: true,
        },
      })),
    );
  }
  if (!sales.length) return 0;
  const settings = new Map((await tx.saleAlertSettings.findMany({ where: { branchId: { in: [...new Set(sales.map((s) => s.branchId))] } } })).map((r) => [r.branchId, r]));
  const treats = await flaggedTreats(tx, sales, settings);
  const perBranch = new Map<string, { businessId: string; events: WatchedEvent[] }>();
  for (const s of sales) {
    const r = settings.get(s.branchId) ?? DEFAULT_RULES;
    if (!r.notifyEnabled) continue;
    const isLate = late.has(s.id);
    if (now.getTime() - s.soldAt.getTime() > (isLate ? LATE_CANCEL_WINDOW_MS : NEW_WINDOW_MS)) continue;
    const { treatValue = 0, unpaidValue = 0 } = treats.get(s.id) ?? {};
    const flags = flagsOf({ ...s, treatValue, unpaidValue }, r);
    // İkramın tamamı ödenmezden geliyorsa aynı iş iki kez sayılmaz.
    const kinds = flags.filter((k) => !(k === 'TREAT' && flags.includes('UNPAID') && treatValue <= unpaidValue));
    if (!kinds.length) continue;
    // Var olan fişte yalnızca "tamamlanmışken iptale döndü" haber değeri taşır.
    if (isLate && kinds[0] !== 'CANCELLED_AFTER_CLOSE') continue;
    const e = perBranch.get(s.branchId) ?? { businessId: s.businessId, events: [] };
    for (const kind of kinds) e.events.push({ saleId: s.id, kind, ...(kind === 'TREAT' ? { amount: treatValue } : kind === 'UNPAID' ? { amount: unpaidValue } : {}), receipt: s.receiptNo || s.externalId, total: s.total, discountTotal: s.discountTotal, staffName: s.staffName, staffMembershipId: s.staffMembershipId, currency: currencyCode(s.currency) });
    perBranch.set(s.branchId, e);
  }
  if (!perBranch.size) return 0;
  const branches = await tx.branch.findMany({ where: { id: { in: [...perBranch.keys()] } }, select: { id: true, name: true } });
  const names = await memberNames(tx, [...perBranch.values()].flatMap((b) => b.events.map((e) => e.staffMembershipId)));
  const members = await memberAccesses(tx, accountId, true);
  let sent = 0;
  for (const b of branches) {
    const { businessId, events: found } = perBranch.get(b.id)!;
    const chosen = settings.get(b.id)?.notifyMemberIds ?? [];
    const recipients = seesBranch(members, { id: b.id, businessId }).filter((id) => !chosen.length || chosen.includes(id));
    if (!recipients.length) continue;
    const events = await claimOnce(tx, accountId, found);
    if (!events.length) continue;
    for (const e of events) e.staffName = (e.staffMembershipId && names.get(e.staffMembershipId)) || e.staffName;
    const single = events.every((e) => e.saleId === events[0].saleId) ? events[0] : null;
    // Her alıcı kendi dilinde: dil başına bir bildirim.
    for (const [lang, group] of await recipientsByLanguage(tx, accountId, recipients)) {
      const msg = alertMessage(b.name, events, lang);
      sent += await notifications.notify(tx, accountId, {
        kind: 'SALES_SUSPICIOUS',
        title: msg.title,
        body: msg.body,
        entityType: single ? 'SALE' : 'BRANCH',
        entityId: single ? single.saleId : b.id,
        branchId: b.id,
        link: `/panel/fisler?sekme=supheli&sube=${b.id}${single ? `&fis=${single.saleId}` : ''}`,
        recipients: group,
        exclude: single?.staffMembershipId ?? null,
      });
    }
  }
  return sent;
}

/**
 * Şubelerin incelenmemiş iptalleri: iş günü `day` olan ya da o gün iptale dönen
 * (en çok 14 gün önceki) fişler, yeniden eskiye. Geçmişten ilk kez, zaten iptal
 * olarak aktarılan fişin `cancelled_at`i aktarım anıdır; bugünün iptali sayılmaz. Hangi iptalin sayılacağını şubenin şüpheli işlem kuralı
 * belirler; liste ekranındakiyle aynıdır. İptali olmayan şube haritada yoktur.
 */
export async function openCancellations(tx: Tx, branches: { id: string; day: string; tz: string; shift: number }[], limit: number): Promise<Map<string, { total: number; items: AttentionReceipt[] }>> {
  const out = new Map<string, { total: number; items: AttentionReceipt[] }>();
  if (!branches.length) return out;
  const windows = branches.map((b) => Prisma.sql`(${b.id}::uuid, ${b.day}::date, (${zonedInstant(b.day, b.shift, b.tz).toISOString()}::timestamptz AT TIME ZONE 'UTC'))`);
  const rows = await tx.$queryRaw<{ id: string; branch_id: string; external_id: string; receipt_no: string | null; table_name: string | null; total: number; currency: string; at: Date; cancelled_after_close: boolean;
    cancel_note: string | null; cancelled_by_name: string | null; staff_name: string | null; staff_membership_id: string | null; pos: boolean; n: number }[]>(Prisma.sql`
    WITH w(branch_id, day, since) AS (VALUES ${Prisma.join(windows)}), hits AS (
      SELECT s.id, s.branch_id, s.external_id, s.receipt_no, s.table_name, s.total, s.currency, COALESCE(s.cancelled_at, s.sold_at) AS at, s.cancelled_after_close,
        s.cancel_note, s.cancelled_by_name, s.staff_name, s.staff_membership_id, src.kind = 'POS' AS pos,
        COUNT(*) OVER (PARTITION BY s.branch_id)::int AS n,
        ROW_NUMBER() OVER (PARTITION BY s.branch_id ORDER BY COALESCE(s.cancelled_at, s.sold_at) DESC, s.id) AS i
      FROM w JOIN sales s ON s.branch_id = w.branch_id JOIN sales_sources src ON src.id = s.source_id ${SETTINGS_JOIN} ${REVIEW_JOIN}
      WHERE s.business_date BETWEEN w.day - ${LATE_CANCEL_WINDOW_MS / (24 * HOUR)}::int AND w.day AND (s.business_date = w.day OR (s.cancelled_at >= w.since AND (s.cancelled_after_close OR s.created_at < w.since)))
        AND ${F_CANCEL} AND rv.id IS NULL
    )
    SELECT * FROM hits WHERE i <= ${limit} ORDER BY branch_id, i`);
  const names = await memberNames(tx, rows.map((r) => r.staff_membership_id));
  for (const r of rows) {
    const e = out.get(r.branch_id) ?? { total: num(r.n), items: [] };
    e.items.push({
      kind: r.cancelled_after_close ? 'CANCELLED_AFTER_CLOSE' : 'CANCELLED',
      saleId: r.id,
      ticketId: r.pos ? r.external_id : null,
      receiptNo: r.receipt_no,
      tableName: r.table_name,
      personName: r.cancelled_by_name,
      staffName: (r.staff_membership_id && names.get(r.staff_membership_id)) || r.staff_name,
      at: r.at.toISOString(),
      minutes: null,
      amount: r.total,
      currency: currencyCode(r.currency),
      reason: r.cancel_note,
      link: `/panel/fisler?fis=${r.id}`,
    });
    out.set(r.branch_id, e);
  }
  return out;
}

interface AlertRow {
  id: string;
  external_id: string;
  receipt_no: string | null;
  branch_id: string;
  sold_at: Date;
  type: 'SALE' | 'RETURN';
  status: 'COMPLETED' | 'CANCELLED' | 'OPEN';
  total: number;
  discount_total: number;
  currency: string;
  cancelled_at: Date | null;
  cancelled_after_close: boolean;
  staff_name: string | null;
  staff_membership_id: string | null;
  review_status: 'OK' | 'ISSUE' | null;
  review_note: string | null;
  reviewer_name: string | null;
  reviewed_at: Date | null;
  f_return: boolean;
  f_discount: boolean;
  f_unpaid: boolean;
  f_treat: boolean;
  treat_value: number;
  unpaid_value: number;
}

interface OddRow {
  scored: number;
  hits: number;
  id: string;
  external_id: string;
  receipt_no: string | null;
  branch_id: string;
  sold_at: Date;
  type: string;
  status: string;
  total: number;
  discount_total: number;
  currency: string;
  staff_name: string | null;
  staff_membership_id: string | null;
  discount_pct: number;
  usual_discount_pct: number;
  treat_pct: number;
  open_hours: number;
  hour: number;
  usual_total: number;
  voids: number;
  reopens: number;
  payment_voids: number;
  score: number;
  codes: OdditySignal[];
  review_status: string | null;
  review_note: string | null;
  reviewer_name: string | null;
  reviewed_at: Date | null;
}

@Injectable()
export class SaleAlertsService {
  constructor(
    private readonly db: PrismaService,
    private readonly reports: SalesReportsService,
  ) {}

  private actor(access: Access) {
    return { accountId: access.accountId, userId: access.userId };
  }

  private base(scope: SalesScope, q: SaleAlertsSummaryQueryDto) {
    return Prisma.sql`s.branch_id = ANY(${scope.branchIds}::uuid[]) AND s.business_date >= ${scope.period.fromDay}::date AND s.business_date <= ${scope.period.toDay}::date${
      q.staffId ? Prisma.sql` AND s.staff_membership_id = ${q.staffId}::uuid` : Prisma.empty
    }`;
  }

  private reviewFilter(q: Pick<SaleAlertsQueryDto, 'review'>) {
    return q.review === 'PENDING'
        ? Prisma.sql` AND rv.id IS NULL`
        : q.review === 'OK'
          ? Prisma.sql` AND rv.status = 'OK'`
          : q.review === 'ISSUE'
            ? Prisma.sql` AND rv.status = 'ISSUE'`
            : Prisma.empty;
  }

  private filters(q: SaleAlertsQueryDto) {
    const kind = q.kind && q.kind !== 'ALL' ? KIND_FILTER[q.kind] : F_ANY;
    return Prisma.sql`${kind}${this.reviewFilter(q)}`;
  }

  private async rows(tx: Tx, scope: SalesScope, q: SaleAlertsQueryDto, limit: number, offset: number) {
    const rows = await tx.$queryRaw<AlertRow[]>(Prisma.sql`
      SELECT s.id, s.external_id, s.receipt_no, s.branch_id, s.sold_at, s.type::text AS type, s.status::text AS status, s.total, s.discount_total, s.currency,
        s.cancelled_at, s.cancelled_after_close, s.staff_name, s.staff_membership_id,
        rv.status::text AS review_status, rv.note AS review_note, rv.reviewer_name, rv.reviewed_at,
        ${F_RETURN} AS f_return, ${F_DISCOUNT} AS f_discount, ${F_UNPAID} AS f_unpaid, ${F_TREAT} AS f_treat, ${SALE_TREAT} AS treat_value, ${SALE_UNPAID} AS unpaid_value
      FROM sales s ${SETTINGS_JOIN} ${await valuesJoin(tx, scope.branchIds)} ${REVIEW_JOIN}
      WHERE ${this.base(scope, q)} AND ${this.filters(q)}
      ORDER BY s.sold_at DESC, s.id
      LIMIT ${limit} OFFSET ${offset}`);
    const names = await memberNames(tx, rows.map((r) => r.staff_membership_id));
    const branchName = new Map(scope.branches.map((b) => [b.id, b.name]));
    return rows.map((r) => {
      const kinds: SuspiciousKind[] =
        r.status === 'CANCELLED'
          ? [r.cancelled_after_close ? 'CANCELLED_AFTER_CLOSE' : 'CANCELLED']
          : [...(r.f_return ? ['RETURN' as const] : []), ...(r.f_discount ? ['HIGH_DISCOUNT' as const] : []), ...(r.f_unpaid ? ['UNPAID' as const] : []), ...(r.f_treat ? ['TREAT' as const] : [])];
      const kind = kinds[0];
      return {
        id: r.id,
        externalId: r.external_id,
        receiptNo: r.receipt_no,
        branchId: r.branch_id,
        branchName: branchName.get(r.branch_id) ?? '',
        soldAt: r.sold_at,
        type: r.type,
        status: r.status,
        kind,
        kindLabel: labelText(SUSPICIOUS_LABEL[kind]),
        /** Fişin bütün türleri; `kind` ilkidir. */
        kinds,
        treatValue: num(r.treat_value),
        unpaidValue: num(r.unpaid_value),
        total: r.total,
        discountTotal: r.discount_total,
        discountPct: discountPct(r.total, r.discount_total),
        currency: currencyCode(r.currency),
        cancelledAt: r.cancelled_at,
        staffMembershipId: r.staff_membership_id,
        staffName: (r.staff_membership_id && names.get(r.staff_membership_id)) || r.staff_name,
        review: r.review_status ? { status: r.review_status, note: r.review_note, reviewerName: r.reviewer_name, reviewedAt: r.reviewed_at } : null,
      };
    });
  }

  /** Şüpheli fişler, yeniden eskiye. Her satır kendi para birimini taşır; karışık kapsamda da gelir. */
  list(access: Access, q: SaleAlertsQueryDto, now = new Date()) {
    return this.db.run(access, async (tx) => {
      const scope = await this.reports.scope(tx, access, q, now);
      const count = await tx.$queryRaw<{ n: number }[]>(Prisma.sql`
        SELECT COUNT(*)::int AS n FROM sales s ${SETTINGS_JOIN} ${await valuesJoin(tx, scope.branchIds)} ${REVIEW_JOIN} WHERE ${this.base(scope, q)} AND ${this.filters(q)}`);
      const [found] = await storedCurrencies(tx, scope.branchIds, [scope.period]);
      return {
        period: { from: scope.period.fromDay, to: scope.period.toDay, timeZone: scope.period.timeZone },
        ...resolve(found, scope.branches.map((b) => b.currency)),
        total: num(count[0]?.n),
        rows: await this.rows(tx, scope, q, q.limit ?? 50, q.offset ?? 0),
      };
    }, READ);
  }

  /** Dönemin şüpheli işlem özeti: türlere, inceleme durumuna, kişilere ve şubelere göre. Birden çok para biriminde 409. */
  summary(access: Access, q: SaleAlertsSummaryQueryDto, now = new Date()) {
    return this.db.run(access, async (tx) => {
      const scope = await this.reports.scope(tx, access, q, now);
      const { currency, currencies } = await this.reports.currency(tx, scope);
      const counts = Prisma.sql`
        COUNT(*) FILTER (WHERE ${F_ANY})::int AS total,
        COUNT(*) FILTER (WHERE ${F_CANCEL})::int AS cancelled,
        COALESCE(SUM(s.total) FILTER (WHERE ${F_CANCEL}), 0)::float8 AS cancelled_total,
        COUNT(*) FILTER (WHERE ${F_LATE})::int AS late,
        COALESCE(SUM(s.total) FILTER (WHERE ${F_LATE}), 0)::float8 AS late_total,
        COUNT(*) FILTER (WHERE ${F_RETURN})::int AS returns,
        COALESCE(SUM(s.total) FILTER (WHERE ${F_RETURN}), 0)::float8 AS return_total,
        COUNT(*) FILTER (WHERE ${F_DISCOUNT})::int AS discounts,
        COALESCE(SUM(s.discount_total) FILTER (WHERE ${F_DISCOUNT}), 0)::float8 AS discount_total,
        COUNT(*) FILTER (WHERE ${F_UNPAID})::int AS unpaid,
        COALESCE(SUM(v.unpaid) FILTER (WHERE ${F_UNPAID}), 0)::float8 AS unpaid_total,
        COUNT(*) FILTER (WHERE ${F_TREAT})::int AS treats,
        COALESCE(SUM(v.treat) FILTER (WHERE ${F_TREAT}), 0)::float8 AS treat_total,
        COUNT(*) FILTER (WHERE ${F_ANY} AND rv.id IS NULL)::int AS pending,
        COUNT(*) FILTER (WHERE ${F_ANY} AND rv.status = 'OK')::int AS ok,
        COUNT(*) FILTER (WHERE ${F_ANY} AND rv.status = 'ISSUE')::int AS issue`;
      const shape = (r: Record<string, unknown> | undefined) => ({
        total: num(r?.total),
        cancelledCount: num(r?.cancelled),
        cancelledTotal: num(r?.cancelled_total),
        lateCancelledCount: num(r?.late),
        lateCancelledTotal: num(r?.late_total),
        returnCount: num(r?.returns),
        returnTotal: num(r?.return_total),
        discountCount: num(r?.discounts),
        discountTotal: num(r?.discount_total),
        unpaidCount: num(r?.unpaid),
        unpaidTotal: num(r?.unpaid_total),
        treatCount: num(r?.treats),
        treatTotal: num(r?.treat_total),
        pending: num(r?.pending),
        ok: num(r?.ok),
        issue: num(r?.issue),
      });
      const staffName = Prisma.sql`CASE WHEN s.staff_membership_id IS NULL THEN s.staff_name END`;
      const grouped = await tx.$queryRaw<Record<string, unknown>[]>(Prisma.sql`
        SELECT GROUPING(s.branch_id, s.staff_membership_id) AS level, s.branch_id, s.staff_membership_id, ${staffName} AS staff_name, ${counts}
        FROM sales s ${SETTINGS_JOIN} ${await valuesJoin(tx, scope.branchIds)} ${REVIEW_JOIN} WHERE ${this.base(scope, q)}
        GROUP BY GROUPING SETS ((), (s.branch_id), (s.staff_membership_id, ${staffName}))`);
      // GROUPING: gruplanmayan sütunun biti 1'dir (3: genel toplam, 1: şube, 2: personel).
      const level = (n: number) => grouped.filter((r) => num(r.level) === n);
      const [totals, byBranch, byStaff] = [level(3), level(1), level(2)];
      const names = await memberNames(tx, byStaff.map((r) => r.staff_membership_id as string | null));
      const branchName = new Map(scope.branches.map((b) => [b.id, b.name]));
      return {
        period: { from: scope.period.fromDay, to: scope.period.toDay, timeZone: scope.period.timeZone },
        currency,
        currencies,
        totals: shape(totals[0]),
        branches: byBranch
          .map((r) => ({ branchId: String(r.branch_id), branchName: branchName.get(String(r.branch_id)) ?? '', ...shape(r) }))
          .filter((r) => r.total > 0)
          .sort((a, b) => b.total - a.total || a.branchName.localeCompare(b.branchName, 'tr')),
        staff: byStaff
          .map((r) => {
            const membershipId = (r.staff_membership_id as string | null) ?? null;
            return { membershipId, name: (membershipId && names.get(membershipId)) || (r.staff_name as string | null) || null, ...shape(r) };
          })
          .filter((r) => r.total > 0)
          .sort((a, b) => b.total - a.total || (a.name ?? '').localeCompare(b.name ?? '', 'tr')),
      };
    }, { ...READ, snapshot: true });
  }

  private async discountParts(tx: Tx, scope: SalesScope, q: SaleAlertsSummaryQueryDto) {
    const where = Prisma.sql`${this.base(scope, q)} AND ${DISCOUNTED}`;
    const pct = Prisma.sql`(s.discount_total::float8 * 100 / NULLIF(s.total::float8 + s.discount_total::float8, 0))`;
    const all = await tx.$queryRaw<Record<string, unknown>[]>(Prisma.sql`
      SELECT COUNT(*) FILTER (WHERE s.type = 'SALE')::int AS receipts,
        COALESCE(SUM(s.total) FILTER (WHERE s.type = 'SALE'), 0)::float8 AS gross,
        COUNT(*) FILTER (WHERE s.type = 'SALE' AND s.discount_total > 0)::int AS discounted,
        COALESCE(SUM(s.discount_total) FILTER (WHERE s.type = 'SALE' AND s.discount_total > 0), 0)::float8 AS discount,
        COALESCE(SUM(s.total) FILTER (WHERE s.type = 'SALE' AND s.discount_total > 0), 0)::float8 AS discounted_net,
        COUNT(*) FILTER (WHERE ${F_DISCOUNT})::int AS high
      FROM sales s ${SETTINGS_JOIN}
      WHERE ${this.base(scope, q)} AND s.status = 'COMPLETED'`);
    const t = all[0] ?? {};
    const discount = num(t.discount);
    const gross = num(t.gross);
    const share = (part: number) => (discount ? Math.round((part / discount) * 1000) / 10 : 0);
    const rate = (d: number, net: number) => (d + net > 0 ? Math.round((d / (d + net)) * 1000) / 10 : 0);

    const staffRows = await tx.$queryRaw<Record<string, unknown>[]>(Prisma.sql`
      SELECT s.staff_membership_id, CASE WHEN s.staff_membership_id IS NULL THEN s.staff_name END AS staff_name,
        COUNT(*)::int AS receipts, SUM(s.discount_total)::float8 AS discount, SUM(s.total)::float8 AS net
      FROM sales s WHERE ${where} GROUP BY 1, 2`);
    const names = await memberNames(tx, staffRows.map((r) => r.staff_membership_id as string | null));
    const branchRows = await tx.$queryRaw<Record<string, unknown>[]>(Prisma.sql`
      SELECT s.branch_id, COUNT(*)::int AS receipts, SUM(s.discount_total)::float8 AS discount, SUM(s.total)::float8 AS net
      FROM sales s WHERE ${where} GROUP BY s.branch_id`);
    const dayRows = await tx.$queryRaw<Record<string, unknown>[]>(Prisma.sql`
      SELECT to_char(s.business_date, 'YYYY-MM-DD') AS day, COUNT(*)::int AS receipts, SUM(s.discount_total)::float8 AS discount
      FROM sales s JOIN branches br ON br.id = s.branch_id JOIN businesses b ON b.id = s.business_id
      WHERE ${where} GROUP BY 1`);
    const bandRows = await tx.$queryRaw<Record<string, unknown>[]>(Prisma.sql`
      SELECT CASE WHEN ${pct} < 10 THEN 0 WHEN ${pct} < 20 THEN 1 WHEN ${pct} < 50 THEN 2 ELSE 3 END AS band,
        COUNT(*)::int AS receipts, SUM(s.discount_total)::float8 AS discount
      FROM sales s WHERE ${where} GROUP BY 1`);

    const branchName = new Map(scope.branches.map((b) => [b.id, b.name]));
    const got = new Map(dayRows.map((r) => [String(r.day), r]));
    const days: { day: string; receipts: number; discountTotal: number }[] = [];
    for (let ts = scope.period.firstDay.getTime(); ts <= scope.period.lastDay.getTime(); ts += 24 * HOUR) {
      const day = new Date(ts).toISOString().slice(0, 10);
      days.push({ day, receipts: num(got.get(day)?.receipts), discountTotal: num(got.get(day)?.discount) });
    }
    const BANDS = ['%10 altı', '%10 – %20', '%20 – %50', '%50 ve üzeri'];
    const bandOf = new Map(bandRows.map((r) => [num(r.band), r]));
    return {
      period: { from: scope.period.fromDay, to: scope.period.toDay, timeZone: scope.period.timeZone },
      totals: {
        receipts: num(t.receipts),
        gross,
        discountedReceipts: num(t.discounted),
        discountTotal: discount,
        /** İndirimin indirimsiz ciroya oranı (yüzde). */
        discountRate: rate(discount, gross),
        /** İndirimli fişlerde ortalama indirim oranı (yüzde). */
        avgDiscountPct: rate(discount, num(t.discounted_net)),
        discountedShare: num(t.receipts) ? Math.round((num(t.discounted) / num(t.receipts)) * 1000) / 10 : 0,
        highCount: num(t.high),
      },
      bands: BANDS.map((label, i) => ({ label: labelText(label), receipts: num(bandOf.get(i)?.receipts), discountTotal: num(bandOf.get(i)?.discount), share: share(num(bandOf.get(i)?.discount)) })),
      staff: staffRows
        .map((r) => {
          const membershipId = (r.staff_membership_id as string | null) ?? null;
          const d = num(r.discount);
          return { membershipId, name: (membershipId && names.get(membershipId)) || (r.staff_name as string | null) || null, receipts: num(r.receipts), discountTotal: d, avgPct: rate(d, num(r.net)), share: share(d) };
        })
        .sort((a, b) => b.discountTotal - a.discountTotal || (a.name ?? '').localeCompare(b.name ?? '', 'tr')),
      branches: branchRows
        .map((r) => {
          const d = num(r.discount);
          return { branchId: String(r.branch_id), branchName: branchName.get(String(r.branch_id)) ?? '', receipts: num(r.receipts), discountTotal: d, avgPct: rate(d, num(r.net)), share: share(d) };
        })
        .sort((a, b) => b.discountTotal - a.discountTotal || a.branchName.localeCompare(b.branchName, 'tr')),
      days,
    };
  }

  /** İndirim raporu: toplam, oran dilimleri, kişi, şube ve gün kırılımı. */
  discounts(access: Access, q: SaleAlertsSummaryQueryDto, now = new Date()) {
    return this.db.run(access, async (tx) => {
      const scope = await this.reports.scope(tx, access, q, now);
      const { currency, currencies } = await this.reports.currency(tx, scope);
      return { currency, currencies, ...(await this.discountParts(tx, scope, q)) };
    }, { snapshot: true });
  }

  /** Şüpheli işlem listesi ya da indirim raporu tabloları, CSV. */
  exportCsv(access: Access, q: SaleAlertsQueryDto & { table: SaleAlertExport }, now = new Date(), lang: Lang = 'tr') {
    return this.db.run(access, async (tx) => {
      const scope = await this.reports.scope(tx, access, q, now);
      const { currency } = await this.reports.currency(tx, scope);
      const head = (text: string) => moneyHead(text, currency);
      const filename = `fisler-${q.table}-${scope.period.fromDay}_${scope.period.toDay}.csv`;
      const stamp = new Intl.DateTimeFormat('sv-SE', { timeZone: scope.period.timeZone, dateStyle: 'short', timeStyle: 'short' });
      if (q.table === 'suspicious') {
        const rows = await this.rows(tx, scope, q, 10_000, 0);
        const REVIEW = { OK: t(lang, 'Sorun yok'), ISSUE: t(lang, 'Sorunlu') } as const;
        return {
          filename,
          csv: toCsv(
            [
              { header: t(lang, 'Tarih'), value: (r) => stamp.format(r.soldAt) },
              { header: t(lang, 'Şube'), value: (r) => r.branchName },
              { header: t(lang, 'Fiş'), value: (r) => r.receiptNo || r.externalId },
              { header: t(lang, 'Tür'), value: (r) => r.kinds.map((k) => t(lang, SUSPICIOUS_LABEL[k])).join(', ') },
              { header: head(t(lang, 'Tutar (TL)')), value: (r) => tl(r.total) },
              { header: head(t(lang, 'İndirim (TL)')), value: (r) => tl(r.discountTotal) },
              { header: t(lang, 'İndirim (%)'), value: (r) => r.discountPct },
              { header: t(lang, 'Personel'), value: (r) => r.staffName },
              { header: t(lang, 'İnceleme'), value: (r) => (r.review ? REVIEW[r.review.status] : t(lang, 'Bekliyor')) },
              { header: t(lang, 'İnceleyen'), value: (r) => r.review?.reviewerName ?? null },
              { header: t(lang, 'Not'), value: (r) => r.review?.note ?? null },
            ],
            rows,
          ),
        };
      }
      const d = await this.discountParts(tx, scope, q);
      if (q.table === 'discount-staff') {
        return {
          filename,
          csv: toCsv(
            [
              { header: t(lang, 'Personel'), value: (r) => r.name ?? t(lang, 'Belirtilmemiş') },
              { header: t(lang, 'İndirimli fiş'), value: (r) => r.receipts },
              { header: head(t(lang, 'İndirim (TL)')), value: (r) => tl(r.discountTotal) },
              { header: t(lang, 'Ortalama indirim (%)'), value: (r) => r.avgPct },
              { header: t(lang, 'Pay (%)'), value: (r) => r.share },
            ],
            d.staff,
          ),
        };
      }
      return {
        filename,
        csv: toCsv([{ header: t(lang, 'Gün'), value: (r) => r.day }, { header: t(lang, 'İndirimli fiş'), value: (r) => r.receipts }, { header: head(t(lang, 'İndirim (TL)')), value: (r) => tl(r.discountTotal) }], d.days),
      };
    }, { ...READ, snapshot: true });
  }

  /**
   * Personelin iptal, iade ve indirim oranı, kendi ve şube geçmişine göre. Kişi
   * birden çok şubede çalışıyorsa her şubesi ayrı satırdır. Fişin personeli
   * satış raporlarındakiyle aynıdır; personeli bilinmeyen fiş yalnız şube geçmişine girer.
   */
  deviations(access: Access, q: StaffDeviationQueryDto, now = new Date(), lang: Lang = 'tr') {
    return this.db.run(access, async (tx) => {
      const scope = await this.reports.scope(tx, access, q, now);
      const historyDays = q.historyDays ?? 90;
      const dayBefore = (n: number) => new Date(scope.period.firstDay.getTime() - n * 24 * HOUR).toISOString().slice(0, 10);
      const history = { from: dayBefore(historyDays), to: dayBefore(1) };
      const raw = await tx.$queryRaw<Record<string, unknown>[]>(Prisma.sql`
        SELECT s.branch_id::text AS br, s.staff_membership_id::text AS member, CASE WHEN s.staff_membership_id IS NULL THEN COALESCE(s.staff_ref, s.staff_name) END AS ref,
          MAX(s.staff_name) AS staff_name, s.business_date >= ${scope.period.fromDay}::date AS now, array_agg(DISTINCT UPPER(BTRIM(s.currency))) AS currencies,
          COUNT(*) FILTER (WHERE ${PAID_SALE})::int AS sales,
          COUNT(*) FILTER (WHERE s.type = 'SALE' AND s.status = 'CANCELLED')::int AS cancelled,
          COUNT(*) FILTER (WHERE s.type = 'RETURN' AND s.status = 'COMPLETED')::int AS returns,
          COUNT(*) FILTER (WHERE ${DISCOUNTED})::int AS discounted,
          COALESCE(SUM(s.discount_total::bigint) FILTER (WHERE ${PAID_SALE}), 0)::float8 AS discount,
          COALESCE(SUM(s.total::bigint) FILTER (WHERE ${PAID_SALE}), 0)::float8 AS net
        FROM sales s
        WHERE s.branch_id = ANY(${scope.branchIds}::uuid[]) AND s.status <> 'OPEN' AND s.business_date >= ${history.from}::date AND s.business_date <= ${scope.period.toDay}::date
        GROUP BY 1, 2, 3, 5`);
      const people = new Map<string, { branchId: string; membershipId: string | null; name: string | null; current: DeviationCounts; own: DeviationCounts }>();
      const branches = new Map<string, { counts: DeviationCounts; currencies: Set<string> }>();
      for (const r of raw) {
        const branchId = String(r.br);
        const counts: DeviationCounts = { sales: num(r.sales), cancelled: num(r.cancelled), returns: num(r.returns), discounted: num(r.discounted), discount: num(r.discount), net: num(r.net) };
        const b = branches.get(branchId) ?? { counts: NO_COUNTS, currencies: new Set<string>() };
        for (const c of (r.currencies as string[]) ?? []) if (c) b.currencies.add(c);
        if (!r.now) b.counts = addCounts(b.counts, counts);
        branches.set(branchId, b);
        const membershipId = (r.member as string | null) ?? null;
        if (!membershipId && !r.ref) continue;
        const key = `${branchId}|${membershipId ?? `r:${String(r.ref)}`}`;
        const p = people.get(key) ?? { branchId, membershipId, name: null, current: NO_COUNTS, own: NO_COUNTS };
        // Kasa personelinin adı değiştiyse bugünkü adı yazılır.
        if (r.now || !p.name) p.name = (r.staff_name as string | null) ?? p.name;
        if (r.now) p.current = addCounts(p.current, counts);
        else p.own = addCounts(p.own, counts);
        people.set(key, p);
      }
      const seen = [...people.values()].filter((p) => p.current.sales + p.current.cancelled + p.current.returns > 0 && (!q.staffId || p.membershipId === q.staffId));
      const names = await memberNames(tx, seen.map((p) => p.membershipId));
      const branchName = new Map(scope.branches.map((b) => [b.id, b.name]));
      const rows = seen
        .map((p) => {
          const b = branches.get(p.branchId)!;
          return {
            branchId: p.branchId,
            branchName: branchName.get(p.branchId) ?? '',
            membershipId: p.membershipId,
            name: (p.membershipId && names.get(p.membershipId)) || p.name,
            ...deviationOf(p.current, p.own, b.counts, lang, b.currencies.size > 1),
          };
        })
        .sort((a, b) => (b.score ?? -1) - (a.score ?? -1) || (a.name ?? '').localeCompare(b.name ?? '', 'tr') || a.branchName.localeCompare(b.branchName, 'tr'));
      const offset = q.offset ?? 0;
      return {
        period: { from: scope.period.fromDay, to: scope.period.toDay, timeZone: scope.period.timeZone },
        history: { ...history, days: historyDays },
        rules: { ...DEVIATION_RULES },
        total: rows.length,
        deviating: rows.filter((r) => r.status === 'DEVIATES').length,
        rows: rows.slice(offset, offset + (q.limit ?? 50)),
      };
    }, { ...READ, snapshot: true });
  }

  /** Kapsanan şubelerin kuralları (ayar girilmemişse varsayılanlar). */
  /**
   * Kapanmış ya da iptal edilmiş her fişin sıra dışılık puanı (`receipt-oddity.ts`). Şubenin olağanı, dönemden
   * önceki 90 günün fişlerinden okunur. Kalem silme ve yeniden açma yalnız bizim kasanın adisyonunda bilinir.
   */
  oddities(access: Access, q: OddReceiptsQueryDto, now = new Date(), lang: Lang = 'tr') {
    return this.db.run(access, async (tx) => {
      const scope = await this.reports.scope(tx, access, q, now);
      const dayBefore = (n: number) => new Date(scope.period.firstDay.getTime() - n * 24 * HOUR).toISOString().slice(0, 10);
      const history = { from: dayBefore(ODDITY_HISTORY_DAYS), to: dayBefore(1) };
      const past = Prisma.sql`s.branch_id = ANY(${scope.branchIds}::uuid[]) AND ${PAID_SALE} AND s.business_date >= ${history.from}::date AND s.business_date <= ${history.to}::date`;
      const discount = Prisma.sql`COALESCE(s.discount_total::float8 * 100 / NULLIF(s.total::float8 + s.discount_total, 0), 0)`;
      const hour = Prisma.sql`EXTRACT(HOUR FROM ${LOCAL})::int`;
      const places = Prisma.sql`JOIN branches br ON br.id = s.branch_id JOIN businesses b ON b.id = br.business_id`;
      const rows = await tx.$queryRaw<OddRow[]>(Prisma.sql`
        WITH usual AS (
          SELECT s.branch_id, COUNT(*)::int AS n, COUNT(DISTINCT s.currency)::int AS currencies,
            percentile_cont(0.99) WITHIN GROUP (ORDER BY s.total)::float8 AS total,
            percentile_cont(0.95) WITHIN GROUP (ORDER BY ${discount})::float8 AS discount
          FROM sales s WHERE ${past} GROUP BY 1),
        hours AS (SELECT s.branch_id, ${hour} AS h, COUNT(*)::int AS n FROM sales s ${places} WHERE ${past} GROUP BY 1, 2),
        r AS (
          SELECT s.id, s.external_id, s.receipt_no, s.branch_id, s.sold_at, s.type::text AS type, s.status::text AS status, s.total, s.discount_total, s.currency,
            s.cancelled_after_close, s.staff_name, s.staff_membership_id, ${discount} AS discount_pct,
            COALESCE(s.treat_total::float8 * 100 / NULLIF(s.total::float8 + s.discount_total + s.treat_total, 0), 0) AS treat_pct,
            COALESCE(EXTRACT(EPOCH FROM s.sold_at - s.opened_at) / 3600, 0)::float8 AS open_hours, ${hour} AS hour,
            COALESCE(u.n, 0) AS history, COALESCE(u.n, 0) >= ${ODDITY_MIN_HISTORY} AS compared, COALESCE(u.currencies, 1) = 1 AS single_currency,
            COALESCE(u.total, 0) AS usual_total, COALESCE(u.discount, 0) AS usual_discount_pct, COALESCE(h.n, 0) AS hour_receipts,
            COALESCE(ev.voids, 0) AS voids, COALESCE(ev.reopens, 0) AS reopens, COALESCE(ev.payment_voids, 0) AS payment_voids
          FROM sales s ${places} LEFT JOIN usual u ON u.branch_id = s.branch_id LEFT JOIN hours h ON h.branch_id = s.branch_id AND h.h = ${hour}
          LEFT JOIN LATERAL (
            SELECT COUNT(*) FILTER (WHERE e.type = 'VOID_LINE' AND e.payload->>'kind' IS DISTINCT FROM 'DRAFT'
                AND NOT EXISTS (SELECT 1 FROM pos_ticket_events u WHERE u.ticket_id = t.id AND u.type = 'UNDO_REMOVE' AND u.payload->>'eventId' = e.id::text))::int AS voids,
              COUNT(*) FILTER (WHERE e.type = 'REOPEN')::int AS reopens, COUNT(*) FILTER (WHERE e.type = 'PAYMENT_VOID')::int AS payment_voids
            FROM pos_tickets t JOIN pos_ticket_events e ON e.ticket_id = t.id WHERE t.sale_id = s.id) ev ON true
          WHERE ${this.base(scope, q)} AND s.status <> 'OPEN'),
        scored AS (SELECT r.*, ${ODDITY_SCORE_SQL} AS score, ${ODDITY_CODES_SQL} AS codes FROM r),
        hit AS (SELECT s.*, rv.status::text AS review_status, rv.note AS review_note, rv.reviewer_name, rv.reviewed_at
          FROM scored s ${REVIEW_JOIN} WHERE s.score >= ${q.minScore ?? ODDITY_MIN}${this.reviewFilter(q)})
        SELECT (SELECT COUNT(*) FROM r)::int AS scored, (SELECT COUNT(*) FROM hit)::int AS hits, page.*
        FROM (SELECT 1) one LEFT JOIN (SELECT * FROM hit ORDER BY score DESC, sold_at DESC, id LIMIT ${q.limit ?? 50} OFFSET ${q.offset ?? 0}) page ON true
        ORDER BY page.score DESC, page.sold_at DESC, page.id`);
      const counts = new Map((await tx.$queryRaw<{ branch_id: string; n: number }[]>(Prisma.sql`SELECT s.branch_id::text, COUNT(*)::int AS n FROM sales s WHERE ${past} GROUP BY 1`)).map((r) => [r.branch_id, r.n]));
      const found = rows.filter((r) => r.id);
      const names = await memberNames(tx, found.map((r) => r.staff_membership_id));
      const branchName = new Map(scope.branches.map((b) => [b.id, b.name]));
      return {
        period: { from: scope.period.fromDay, to: scope.period.toDay, timeZone: scope.period.timeZone },
        history: { ...history, days: ODDITY_HISTORY_DAYS, needed: ODDITY_MIN_HISTORY },
        minScore: q.minScore ?? ODDITY_MIN,
        /** Puanlanan bütün fişler ve sınırı geçenler. */
        scored: rows[0]?.scored ?? 0,
        total: rows[0]?.hits ?? 0,
        /** `compared: false`: geçmişi az, yalnız fişin kendi hareketleri puanlandı. */
        branches: scope.branches.map((b) => ({ branchId: b.id, branchName: b.name, receipts: counts.get(b.id) ?? 0, compared: (counts.get(b.id) ?? 0) >= ODDITY_MIN_HISTORY })),
        rows: found.map((r) => ({
          id: r.id, externalId: r.external_id, receiptNo: r.receipt_no, branchId: r.branch_id, branchName: branchName.get(r.branch_id) ?? '', soldAt: r.sold_at,
          type: r.type, status: r.status, total: r.total, discountTotal: r.discount_total, currency: currencyCode(r.currency),
          staffMembershipId: r.staff_membership_id, staffName: (r.staff_membership_id && names.get(r.staff_membership_id)) || r.staff_name,
          score: r.score,
          reasons: oddityReasons(r.codes, {
            discountPct: num(r.discount_pct), usualDiscountPct: num(r.usual_discount_pct), treatPct: num(r.treat_pct), voids: r.voids, reopens: r.reopens, paymentVoids: r.payment_voids,
            total: r.total, usualTotal: num(r.usual_total), hour: r.hour, openHours: num(r.open_hours),
          }, lang),
          review: r.review_status ? { status: r.review_status, note: r.review_note, reviewerName: r.reviewer_name, reviewedAt: r.reviewed_at } : null,
        })),
      };
    }, { ...READ, snapshot: true });
  }

  settings(access: Access) {
    return this.db.run(access, async (tx) => {
      const where = access.branchWhere(VIEW);
      if (!where) throw new ForbiddenException('Satışları görme yetkiniz yok.');
      const branches = await tx.branch.findMany({
        where: { ...where, archivedAt: null, business: { archivedAt: null } },
        select: { id: true, name: true, businessId: true, business: { select: { name: true } } },
        orderBy: [{ business: { name: 'asc' } }, { name: 'asc' }],
      });
      const rows = await tx.saleAlertSettings.findMany({ where: { branchId: { in: branches.map((b) => b.id) } } });
      const byBranch = new Map(rows.map((r) => [r.branchId, r]));
      const members = rows.some((r) => r.notifyMemberIds.length) ? await memberAccesses(tx, access.accountId, true) : [];
      return {
        defaults: { ...DEFAULT_RULES },
        /** Sunucu fişlere sıra dışılık puanı veriyor. */
        oddity: true,
        branches: branches.map((b) => {
          const row = byBranch.get(b.id);
          return {
            branchId: b.id,
            branchName: b.name,
            businessId: b.businessId,
            businessName: b.business.name,
            custom: !!row,
            canManage: access.coversBranch(MANAGE, { id: b.id, businessId: b.businessId }),
            rules: rulesOf(row),
            /** Seçilen alıcılar; boşsa şubenin satışlarını gören herkes. */
            notifyMemberIds: row?.notifyMemberIds ?? [],
            /** Seçilenlerden bugün bildirim alabilecek kişi sayısı; alıcı seçilmediyse null. */
            activeRecipientCount: row?.notifyMemberIds.length ? seesBranch(members, { id: b.id, businessId: b.businessId }).filter((id) => row.notifyMemberIds.includes(id)).length : null,
            updatedAt: row?.updatedAt ?? null,
          };
        }),
      };
    });
  }

  private async manageableBranch(tx: Tx, access: Access, branchId: string) {
    const b = await tx.branch.findUnique({ where: { id: branchId }, select: { id: true, name: true, businessId: true, archivedAt: true } });
    if (!b) throw new NotFoundException('Şube bulunamadı.');
    if (!access.coversBranch(MANAGE, { id: b.id, businessId: b.businessId })) throw new ForbiddenException('Bu şubenin kurallarını değiştiremezsiniz.');
    return b;
  }

  /** Bildirim alıcısı seçilebilecek kişiler: şubenin satışlarını görenler ve daha önce seçilip yetkisi biten kişiler. */
  recipients(access: Access, branchId: string) {
    return this.db.run(access, async (tx) => {
      const b = await this.manageableBranch(tx, access, branchId);
      const row = await tx.saleAlertSettings.findUnique({ where: { accountId_branchId: { accountId: access.accountId, branchId } } });
      const chosen = new Set(row?.notifyMemberIds ?? []);
      const able = new Set(seesBranch(await memberAccesses(tx, access.accountId, true), b));
      const people = await tx.membership.findMany({ where: { id: { in: [...new Set([...able, ...chosen])] } }, select: { id: true, user: { select: { fullName: true } }, role: { select: { name: true } } } });
      return {
        branchId,
        everyone: !chosen.size,
        members: people
          .map((m) => ({ membershipId: m.id, name: m.user.fullName, roleName: m.role.name, selected: chosen.has(m.id), canReceive: able.has(m.id) }))
          .sort((a, c) => a.name.localeCompare(c.name, 'tr')),
      };
    });
  }

  setSettings(access: Access, branchId: string, dto: SetSaleAlertSettingsDto) {
    return this.db.run(access, async (tx) => {
      const b = await this.manageableBranch(tx, access, branchId);
      if (dto.notifyMemberIds?.length) {
        const able = new Set(seesBranch(await memberAccesses(tx, access.accountId, true), b));
        if (dto.notifyMemberIds.some((id) => !able.has(id))) throw new BadRequestException('Seçilen alıcılardan biri bu şubenin satışlarını göremiyor. Listeyi yenileyip yeniden seçin.');
      }
      const data = {
        ...(dto.notifyMemberIds === undefined ? {} : { notifyMemberIds: dto.notifyMemberIds }),
        ...(dto.unpaidEnabled === undefined ? {} : { unpaidEnabled: dto.unpaidEnabled }),
        ...(dto.unpaidMinTotal === undefined ? {} : { unpaidMinTotal: kurus(dto.unpaidMinTotal) }),
        ...(dto.treatEnabled === undefined ? {} : { treatEnabled: dto.treatEnabled }),
        ...(dto.treatMinTotal === undefined ? {} : { treatMinTotal: kurus(dto.treatMinTotal) }),
        ...(dto.notifyEnabled === undefined ? {} : { notifyEnabled: dto.notifyEnabled }),
        ...(dto.cancelEnabled === undefined ? {} : { cancelEnabled: dto.cancelEnabled }),
        ...(dto.cancelMinTotal === undefined ? {} : { cancelMinTotal: kurus(dto.cancelMinTotal) }),
        ...(dto.returnEnabled === undefined ? {} : { returnEnabled: dto.returnEnabled }),
        ...(dto.returnMinTotal === undefined ? {} : { returnMinTotal: kurus(dto.returnMinTotal) }),
        ...(dto.discountEnabled === undefined ? {} : { discountEnabled: dto.discountEnabled }),
        ...(dto.discountMinPct === undefined ? {} : { discountMinPct: dto.discountMinPct }),
        ...(dto.discountMinTotal === undefined ? {} : { discountMinTotal: kurus(dto.discountMinTotal) }),
      };
      const row = await tx.saleAlertSettings.upsert({
        where: { accountId_branchId: { accountId: access.accountId, branchId } },
        create: { accountId: access.accountId, branchId, ...data, updatedById: access.userId },
        update: { ...data, updatedById: access.userId },
      });
      await audit(tx, this.actor(access), { action: 'sales.alert_settings_set', entityType: 'BRANCH', entityId: branchId, meta: { branchName: b.name, fields: Object.keys(data) } });
      return { branchId, custom: true, rules: rulesOf(row), notifyMemberIds: row.notifyMemberIds };
    });
  }

  /** Şubenin kurallarını varsayılana döndürür. */
  resetSettings(access: Access, branchId: string) {
    return this.db.run(access, async (tx) => {
      const b = await this.manageableBranch(tx, access, branchId);
      const gone = await tx.saleAlertSettings.deleteMany({ where: { branchId } });
      if (gone.count) await audit(tx, this.actor(access), { action: 'sales.alert_settings_reset', entityType: 'BRANCH', entityId: branchId, meta: { branchName: b.name } });
      return { branchId, custom: false, rules: { ...DEFAULT_RULES }, notifyMemberIds: [] };
    });
  }

  private async reviewable(tx: Tx, access: Access, saleId: string) {
    const s = await tx.sale.findUnique({ where: { id: saleId }, include: { branch: { select: { businessId: true } } } });
    if (!s) throw new NotFoundException('Fiş bulunamadı.');
    if (!access.coversBranch(VIEW, { id: s.branchId, businessId: s.branch.businessId })) throw new ForbiddenException('Bu fişi göremezsiniz.');
    return s;
  }

  /** Şüpheli fişi "sorun yok" ya da "sorunlu" olarak işaretler. Kişi kendi fişini inceleyemez. */
  review(access: Access, saleId: string, dto: ReviewSaleDto) {
    return this.db.run(access, async (tx) => {
      const s = await this.reviewable(tx, access, saleId);
      if (s.staffMembershipId && s.staffMembershipId === access.membershipId) throw new ForbiddenException('Kendi fişinizi inceleyemezsiniz.');
      const settings = new Map((await tx.saleAlertSettings.findMany({ where: { branchId: s.branchId } })).map((r) => [r.branchId, r]));
      const treats = await flaggedTreats(tx, [s], settings);
      if (!dto.odd && !flagsOf({ ...s, ...treats.get(s.id) }, settings.get(s.branchId) ?? DEFAULT_RULES).length) throw new BadRequestException('Bu fiş şüpheli işlem değil; inceleme gerekmiyor.');
      const note = dto.note?.trim() || null;
      if (dto.status === 'ISSUE' && !note) throw new BadRequestException('Sorunlu işaretlerken ne olduğunu not olarak yazın.');
      const me = await tx.membership.findUnique({ where: { id: access.membershipId }, select: { user: { select: { fullName: true } } } });
      const data = { status: dto.status, note, reviewedById: access.membershipId, reviewerName: me?.user.fullName ?? null, reviewedAt: new Date() };
      const row = await tx.saleReview.upsert({ where: { saleId }, create: { accountId: access.accountId, saleId, ...data }, update: data });
      await audit(tx, this.actor(access), { action: 'sales.reviewed', entityType: 'SALE', entityId: saleId, meta: { status: dto.status, receipt: s.receiptNo || s.externalId } });
      return { saleId, review: { status: row.status, note: row.note, reviewerName: row.reviewerName, reviewedAt: row.reviewedAt } };
    });
  }

  /** İncelemeyi geri alır (fiş yeniden "bekliyor" olur). */
  clearReview(access: Access, saleId: string) {
    return this.db.run(access, async (tx) => {
      const s = await this.reviewable(tx, access, saleId);
      const gone = await tx.saleReview.deleteMany({ where: { saleId } });
      if (gone.count) await audit(tx, this.actor(access), { action: 'sales.review_cleared', entityType: 'SALE', entityId: saleId, meta: { receipt: s.receiptNo || s.externalId } });
      return { saleId, review: null };
    });
  }
}
