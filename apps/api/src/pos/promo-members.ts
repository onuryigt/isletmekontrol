/**
 * Kişiye özel kampanyanın etkisi: seçilen üyelerin kampanyadan önceki ve sonraki gelişi ile harcaması.
 *
 *  - Dönem kampanyanın başladığı günden sayılan tam haftalardır (en çok 12); önceki dönem hemen öncesindeki
 *    aynı sayıda gündür. Böylece iki yanda da her haftanın günü eşit sayıdadır. Bugün bitmediği için girmez.
 *  - Önceki dönem başlarken üye olmayanın öncesi bilinmez; kıyasa katılmaz, ayrıca sayılır.
 *  - Öteki üyelerin aynı dönemlerdeki gelişi mevsimi gösterir: herkes daha sık geldiyse neden kampanya değildir.
 *  - Üye listesi bugünkü hâliyle okunur. Geliş bir iş günüdür; o gün açılan ikinci hesap ayrı geliş değildir.
 */
import { Prisma } from '@prisma/client';

import type { Tx } from '../db/prisma.service';
import { SALE_MEMBER_ID, SALE_MEMBER_JOIN } from '../loyalty/sale-member';
import { dayIn } from '../workforce/dates';

const DAY = 86_400_000;
const MAX_WEEKS = 12;
/** Öteki üyelerin gelişi bundan azsa kıyas rastlantıdır. */
const MIN_OTHER_VISITS = 20;
const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00.000Z`) + n * DAY).toISOString().slice(0, 10);

export interface EffectWindow { from: string; to: string; prevFrom: string; prevTo: string; days: number }

/** Karşılaştırılacak dönem; ilk hafta dolmadıysa hazır olacağı gün, hiç dolmayacaksa `null`. */
export function effectWindow(p: { createdAt: Date; startsAt: Date | null; endsAt: Date | null; archivedAt: Date | null }, now: Date, timezone: string): EffectWindow | { readyOn: string } | null {
  const from = dayIn(p.startsAt && p.startsAt > p.createdAt ? p.startsAt : p.createdAt, timezone);
  // Gece yarısı biten kampanya ertesi günü kapsamaz.
  const ends = [p.endsAt, p.archivedAt].flatMap((d) => (d ? [dayIn(new Date(d.getTime() - 1), timezone)] : []));
  const weeks = (to: string) => Math.floor((Math.round((Date.parse(to) - Date.parse(from)) / DAY) + 1) / 7);
  const last = [addDays(dayIn(now, timezone), -1), ...ends].reduce((a, b) => (a < b ? a : b));
  const n = Math.min(MAX_WEEKS, weeks(last));
  if (n < 1) return ends.some((to) => weeks(to) < 1) ? null : { readyOn: addDays(from, 7) };
  const days = n * 7;
  return { from, to: addDays(from, days - 1), prevFrom: addDays(from, -days), prevTo: addDays(from, -1), days };
}

export interface MemberEffect extends EffectWindow {
  /** Kıyaslanan üye ve önceki dönem başladıktan sonra üye olan. */
  members: number; fresh: number;
  came: number; cameBefore: number;
  visits: number; visitsBefore: number;
  /** Net harcama (kuruş); satışlar birden çok para birimindeyse `null`. */
  spend: number | null; spendBefore: number | null;
  /** Kampanyanın bu dönemde verdiği indirim. */
  discount: number;
  /** Kampanyada olmayan üyeler; kıyasa yetecek geliş yoksa `null`. */
  others: { members: number; visits: number; visitsBefore: number } | null;
}

interface Group { own: boolean; members: number; fresh: number; came: number; came_before: number; visits: number; visits_before: number; spend: number; spend_before: number; currencies: string[] | null }

export async function memberEffect(tx: Tx, at: { accountId: string; businessId: string; timezone: string; now: Date },
  p: { id: string; memberIds: string[]; createdAt: Date; startsAt: Date | null; endsAt: Date | null; archivedAt: Date | null }): Promise<MemberEffect | { readyOn: string } | null> {
  if (!p.memberIds.length) return null;
  const w = effectWindow(p, at.now, at.timezone);
  if (!w || 'readyOn' in w) return w;
  const local = (col: Prisma.Sql) => Prisma.sql`((${col} AT TIME ZONE 'UTC') AT TIME ZONE ${at.timezone})::date`;
  const rows = await tx.$queryRaw<Group[]>(Prisma.sql`
    WITH visits AS (
      SELECT ${SALE_MEMBER_ID} AS member_id, s.business_date AS day, s.type = 'SALE' AS visit, s.currency,
        CASE WHEN s.type = 'RETURN' THEN -(s.total - s.non_revenue_total) ELSE s.total - s.non_revenue_total END AS amount
      FROM sales s ${SALE_MEMBER_JOIN}
      WHERE s.account_id = ${at.accountId}::uuid AND s.business_id = ${at.businessId}::uuid AND s.status = 'COMPLETED'
        AND s.business_date BETWEEN ${w.prevFrom}::date AND ${w.to}::date
      UNION ALL
      SELECT l.member_id, ${local(Prisma.sql`l.created_at`)}, true, NULL, 0 FROM loyalty_transactions l
      WHERE l.account_id = ${at.accountId}::uuid AND l.business_id = ${at.businessId}::uuid AND l.kind = 'EARN' AND l.sale_id IS NULL AND l.reversed_at IS NULL
        AND ${local(Prisma.sql`l.created_at`)} BETWEEN ${w.prevFrom}::date AND ${w.to}::date
    ), per AS (
      SELECT member_id, count(DISTINCT day) FILTER (WHERE visit AND day >= ${w.from}::date) AS visits,
        count(DISTINCT day) FILTER (WHERE visit AND day < ${w.from}::date) AS visits_before,
        COALESCE(sum(amount) FILTER (WHERE day >= ${w.from}::date), 0) AS spend, COALESCE(sum(amount) FILTER (WHERE day < ${w.from}::date), 0) AS spend_before,
        array_agg(DISTINCT currency) FILTER (WHERE currency IS NOT NULL) AS currencies
      FROM visits WHERE member_id IS NOT NULL GROUP BY 1
    ), people AS (
      SELECT m.id, m.id = ANY(${p.memberIds}::uuid[]) AS own, ${local(Prisma.sql`m.created_at`)} < ${w.prevFrom}::date AS known
      FROM loyalty_members m WHERE m.account_id = ${at.accountId}::uuid AND m.business_id = ${at.businessId}::uuid AND m.deleted_at IS NULL
    )
    SELECT own, (count(*) FILTER (WHERE known))::int AS members, (count(*) FILTER (WHERE NOT known))::int AS fresh,
      (count(*) FILTER (WHERE known AND visits > 0))::int AS came, (count(*) FILTER (WHERE known AND visits_before > 0))::int AS came_before,
      COALESCE(sum(visits) FILTER (WHERE known), 0)::int AS visits, COALESCE(sum(visits_before) FILTER (WHERE known), 0)::int AS visits_before,
      COALESCE(sum(spend) FILTER (WHERE known), 0)::float8 AS spend, COALESCE(sum(spend_before) FILTER (WHERE known), 0)::float8 AS spend_before,
      (SELECT array_agg(DISTINCT c) FROM per x JOIN people y ON y.id = x.member_id CROSS JOIN LATERAL unnest(x.currencies) c WHERE y.own AND people.own) AS currencies
    FROM people LEFT JOIN per ON per.member_id = people.id GROUP BY own`);
  const [given] = await tx.$queryRaw<{ n: number }[]>(Prisma.sql`
    SELECT COALESCE(sum((n->>'amount')::int), 0)::float8 AS n
    FROM pos_tickets t CROSS JOIN LATERAL jsonb_array_elements(t.promo_notes) n
    WHERE t.business_id = ${at.businessId}::uuid AND t.status = 'PAID' AND jsonb_typeof(t.promo_notes) = 'array' AND n->>'applied' = 'true' AND n->>'promotionId' = ${p.id}
      AND COALESCE(t.business_date, ${local(Prisma.sql`t.closed_at`)}) BETWEEN ${w.from}::date AND ${w.to}::date`);
  const own = rows.find((r) => r.own), rest = rows.find((r) => !r.own);
  const mixed = (own?.currencies?.length ?? 0) > 1;
  return {
    ...w, members: own?.members ?? 0, fresh: own?.fresh ?? 0, came: own?.came ?? 0, cameBefore: own?.came_before ?? 0, visits: own?.visits ?? 0, visitsBefore: own?.visits_before ?? 0,
    spend: mixed ? null : own?.spend ?? 0, spendBefore: mixed ? null : own?.spend_before ?? 0, discount: given.n,
    others: rest && rest.visits_before >= MIN_OTHER_VISITS ? { members: rest.members, visits: rest.visits, visitsBefore: rest.visits_before } : null,
  };
}
