import { Prisma } from '@prisma/client';

import type { Tx } from '../db/prisma.service';
import { SALE_MEMBER_ID, SALE_MEMBER_JOIN } from '../loyalty/sale-member';

/** Bildirimden sonra bakılan süre. Kıyas bir hafta öncenin aynı gün ve saatleridir; süre dolmadıysa ikisi de geçen süre kadardır. */
export const RESULT_DAYS = 7;
/** Otomatik mesajda bu kadar günün gönderimleri birlikte sayılır; bir haftası dolmamış olan girmez. */
export const AUTO_RESULT_DAYS = 90;
const DAY = 86_400_000;

/** Tek bildirim ya da bir otomatik kuralın gönderimleri. Kuraldan birkaç mesaj alan üyenin ulaşan ilki sayılır. */
type Sends = { campaignId: string } | { ruleKind: string; timezone: string };

export interface CampaignResult {
  days: number;
  /** Süre dolmadı: sayılar artabilir. */
  running: boolean;
  /** Satışlar birden çok para birimindeyse boş; tutarlar da yazılmaz. */
  currency: string | null;
  reached: { members: number; came: number; cameBefore: number; spend: number | null; spendBefore: number | null; opened: number; openedCame: number };
  /** Telefonu olmayan ya da bildirimi gitmeyen üyeler: kıyas için. */
  missed: { members: number; came: number; cameBefore: number };
  /** Ulaşıp ulaşmadığı bilinmeyen üyeler; iki yana da yazılmaz. */
  unknown: number;
}

interface Row { reached: boolean; members: number; came: number; came_before: number; spend: number; spend_before: number; opened: number; opened_came: number; currencies: string[] | null; last: Date }

/**
 * Bildirim giden üyelerin ziyareti ve harcaması. Ziyaret anı adisyonun açılışıdır: bildirim gelirken masada
 * oturan üye "geldi" sayılmaz. Elle puan verilen ziyaret de ziyarettir, tutarı kasada olmadığı için harcamaya girmez.
 * Sonucu bilinmeyen gönderim (`pending`) iki yana da yazılmaz.
 */
export async function campaignResult(tx: Tx, at: { accountId: string; businessId: string; currency: string; now: Date; sends: Sends }): Promise<CampaignResult> {
  const { accountId, businessId, now, sends } = at;
  const welcome = 'ruleKind' in sends && sends.ruleKind === 'WELCOME';
  const only = 'campaignId' in sends ? Prisma.sql`d.campaign_id = ${sends.campaignId}::uuid`
    : Prisma.sql`d.kind = 'AUTO' AND d.rule_kind = ${sends.ruleKind} AND d.created_at >= ${new Date(+now - AUTO_RESULT_DAYS * DAY)} AND d.created_at < ${new Date(+now - (RESULT_DAYS + (welcome ? 1 : 0)) * DAY)}`;
  const span = Prisma.sql`interval '${Prisma.raw(String(RESULT_DAYS))} days'`;
  // Hoş geldin mesajı üye masadayken gider: o günün hesabı mesajla gelmiş sayılmasın, ertesi günden başlanır.
  const start = welcome && 'timezone' in sends
    ? Prisma.sql`((date_trunc('day', (d.at AT TIME ZONE 'UTC') AT TIME ZONE ${sends.timezone}) + interval '1 day') AT TIME ZONE ${sends.timezone}) AT TIME ZONE 'UTC'` : Prisma.sql`d.at`;
  const rows = await tx.$queryRaw<Row[]>(Prisma.sql`
    WITH sent AS (
      SELECT d.member_id, d.at, d.reached, d.opened, LEAST(${span}, (${now.toISOString()}::timestamptz AT TIME ZONE 'UTC') - d.at) AS span FROM (SELECT d.member_id, ${start} AS at, d.reached, d.opened FROM (
      -- Ulaşan ilk mesaj sayılır; hiçbiri ulaşmadıysa ilk gönderim.
      SELECT d.member_id, COALESCE(min(d.created_at) FILTER (WHERE d.status = 'SENT'), min(d.created_at)) AS at, bool_or(d.status = 'SENT') AS reached, (array_agg(d.opened_at IS NOT NULL ORDER BY d.status = 'SENT' DESC, d.created_at))[1] AS opened
      FROM mobile_push_deliveries d
      WHERE d.account_id = ${accountId}::uuid AND d.business_id = ${businessId}::uuid AND ${only} AND NOT d.pending
      GROUP BY 1) d) d
    ), bounds AS (SELECT min(at) AS first, max(at) AS last FROM sent), visits AS (
      SELECT ${SALE_MEMBER_ID} AS member_id, COALESCE(t.opened_at, s.opened_at, s.sold_at) AS at, s.type = 'SALE' AS visit, s.currency,
        CASE WHEN s.type = 'RETURN' THEN -(s.total - s.non_revenue_total) ELSE s.total - s.non_revenue_total END AS amount
      FROM sales s ${SALE_MEMBER_JOIN}
      WHERE s.account_id = ${accountId}::uuid AND s.business_id = ${businessId}::uuid AND s.status = 'COMPLETED'
        AND s.sold_at >= (SELECT first - ${span} FROM bounds)
      UNION ALL
      SELECT l.member_id, l.created_at, true, NULL, 0 FROM loyalty_transactions l
      WHERE l.account_id = ${accountId}::uuid AND l.business_id = ${businessId}::uuid AND l.kind = 'EARN' AND l.sale_id IS NULL AND l.reversed_at IS NULL
        AND l.created_at >= (SELECT first - ${span} FROM bounds)
    ), per AS (
      SELECT m.member_id, m.reached, m.opened, m.at,
        COALESCE(bool_or(v.visit) FILTER (WHERE v.at >= m.at), false) AS came,
        COALESCE(bool_or(v.visit) FILTER (WHERE v.at < m.at - ${span} + m.span), false) AS came_before,
        COALESCE(sum(v.amount) FILTER (WHERE v.at >= m.at), 0) AS spend,
        COALESCE(sum(v.amount) FILTER (WHERE v.at < m.at - ${span} + m.span), 0) AS spend_before,
        array_agg(DISTINCT v.currency) FILTER (WHERE v.currency IS NOT NULL) AS currencies
      FROM sent m LEFT JOIN visits v ON v.member_id = m.member_id AND v.at >= m.at - ${span} AND v.at < m.at + m.span
      GROUP BY 1, 2, 3, 4
    )
    SELECT reached, count(*)::int AS members, (count(*) FILTER (WHERE came))::int AS came, (count(*) FILTER (WHERE came_before))::int AS came_before,
      sum(spend)::float8 AS spend, sum(spend_before)::float8 AS spend_before,
      (count(*) FILTER (WHERE opened))::int AS opened, (count(*) FILTER (WHERE opened AND came))::int AS opened_came,
      (SELECT array_agg(DISTINCT c) FROM per p2 CROSS JOIN LATERAL unnest(p2.currencies) c WHERE p2.reached = per.reached) AS currencies, max(at) AS last
    FROM per GROUP BY reached`);
  const [{ n: unknown }] = await tx.$queryRaw<{ n: number }[]>(Prisma.sql`SELECT count(*)::int AS n FROM mobile_push_deliveries d WHERE d.account_id = ${accountId}::uuid AND d.business_id = ${businessId}::uuid AND ${only} AND d.pending`);
  const yes = rows.find((r) => r.reached);
  const no = rows.find((r) => !r.reached);
  const found = yes?.currencies ?? [];
  const currency = found.length > 1 ? null : (found[0] ?? at.currency);
  const last = Math.max(0, ...rows.map((r) => +r.last));
  return {
    days: RESULT_DAYS,
    running: last > +now - RESULT_DAYS * DAY,
    currency,
    reached: {
      members: yes?.members ?? 0, came: yes?.came ?? 0, cameBefore: yes?.came_before ?? 0,
      spend: currency ? (yes?.spend ?? 0) : null, spendBefore: currency ? (yes?.spend_before ?? 0) : null,
      opened: yes?.opened ?? 0, openedCame: yes?.opened_came ?? 0,
    },
    missed: { members: no?.members ?? 0, came: no?.came ?? 0, cameBefore: no?.came_before ?? 0 },
    unknown,
  };
}
