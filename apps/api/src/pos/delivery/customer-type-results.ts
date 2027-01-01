/**
 * Müşteri türlerinin sonucu: türün müşterilerinden son 30 günde kaçı geldi, kaç sipariş verdi, ne harcadı;
 * ondan önceki 30 günle yan yana. Tür müşterinin şimdiki türüdür, geçmişi tutulmaz.
 *
 * Adisyonun müşterisi müşteri kartındaki gibi bulunur (`customer-card.ts`): paket kaydındaki müşteri, yoksa adisyonun
 * telefonu, üyenin telefonu ya da kart kodu. İptal ve birleşen adisyon ile tamamı iade edilen sayılmaz, iade düşer.
 */
import { Prisma } from '@prisma/client';

import type { Tx } from '../../db/prisma.service';

const DAYS = 30;

export interface TypeResult { typeId: string | null; came: number; cameBefore: number; /** Önceki dönemde gelip bu dönemde gelmeyen. */ gone: number; orders: number; spend: number; spendBefore: number }

interface Person { orders: number; before: number; spend: number; spendBefore: number }

/** Eşleştirme burada yapılır: birkaç tablonun birleşimini veritabanı, istatistikleri eskiyken satır satır tarıyordu. */
export async function typeResults(tx: Tx, s: { accountId: string; businessId: string }, now = new Date()): Promise<{ days: number; currency: string; types: TypeResult[] }> {
  const { currency } = await tx.business.findUniqueOrThrow({ where: { id: s.businessId }, select: { currency: true } });
  const ago = (days: number) => Prisma.sql`(${new Date(now.getTime() - days * 86_400_000).toISOString()}::timestamptz AT TIME ZONE 'UTC')`;
  const sold = Prisma.sql`account_id = ${s.accountId}::uuid AND business_id = ${s.businessId}::uuid AND status = 'PAID' AND closed_at >= ${ago(DAYS * 2)} AND NOT (refunded_total > 0 AND refunded_total >= total)`;
  const sums = Prisma.sql`count(*) FILTER (WHERE closed_at >= ${ago(DAYS)})::int AS orders, count(*) FILTER (WHERE closed_at < ${ago(DAYS)})::int AS before,
    COALESCE(sum(total::bigint - refunded_total) FILTER (WHERE closed_at >= ${ago(DAYS)}), 0)::float8 AS spend, COALESCE(sum(total::bigint - refunded_total) FILTER (WHERE closed_at < ${ago(DAYS)}), 0)::float8 AS "spendBefore"`;
  const known = Prisma.sql`SELECT ticket_id, customer_id FROM pos_deliveries WHERE account_id = ${s.accountId}::uuid AND customer_id IS NOT NULL`;
  const byCard = await tx.$queryRaw<(Person & { customerId: string })[]>(Prisma.sql`
    WITH d AS MATERIALIZED (${known}), t AS MATERIALIZED (SELECT id, closed_at, total, refunded_total FROM pos_tickets WHERE ${sold})
    SELECT d.customer_id AS "customerId", ${sums} FROM t JOIN d ON d.ticket_id = t.id GROUP BY 1`);
  const byRef = await tx.$queryRaw<(Person & { branchId: string; ref: string })[]>(Prisma.sql`
    SELECT branch_id AS "branchId", customer_ref AS ref, ${sums} FROM pos_tickets
    WHERE ${sold} AND customer_ref IS NOT NULL AND id NOT IN (SELECT ticket_id FROM (${known}) d) GROUP BY 1, 2`);

  const cards = await tx.posCustomer.findMany({ where: { accountId: s.accountId, branch: { businessId: s.businessId } }, select: { id: true, branchId: true, typeId: true, phoneHash: true, memberId: true }, orderBy: { id: 'asc' } });
  const values = (kind: 'p:' | 'c:') => [...new Set(byRef.filter((r) => r.ref.startsWith(kind)).map((r) => r.ref.slice(2)))];
  const memberIn = (column: Prisma.Sql) => Prisma.sql`SELECT id, phone_hash AS "phoneHash", code FROM loyalty_members WHERE account_id = ${s.accountId}::uuid AND business_id = ${s.businessId}::uuid AND deleted_at IS NULL AND archived_at IS NULL AND ${column}`;
  const members = await tx.$queryRaw<{ id: string; phoneHash: string | null; code: string }[]>(Prisma.sql`
    ${memberIn(Prisma.sql`id = ANY(${[...new Set(cards.flatMap((c) => c.memberId ?? []))]}::uuid[])`)}
    UNION ${memberIn(Prisma.sql`phone_hash = ANY(${values('p:')}::text[])`)} UNION ${memberIn(Prisma.sql`code = ANY(${values('c:')}::text[])`)}`);
  const live = new Set(members.map((m) => m.id));
  const byId = new Map(cards.map((c) => [c.id, c]));
  const byPhone = new Map(cards.map((c) => [`${c.branchId}:${c.phoneHash}`, c]));
  const byMember = new Map<string, (typeof cards)[number]>();
  for (const c of cards) if (c.memberId && !byMember.has(`${c.branchId}:${c.memberId}`)) byMember.set(`${c.branchId}:${c.memberId}`, c);
  const memberOf = new Map(members.flatMap((m) => [['c:' + m.code, m] as const, ...(m.phoneHash ? [['p:' + m.phoneHash, m] as const] : [])]));
  /** Numaranın kendi kartı, yoksa o numaranın ya da kart kodunun üyesine bağlı kart; elle bağlanan üye telefonu aynı olandan önce gelir. */
  const cardOf = (branchId: string, ref: string) => {
    const own = ref.startsWith('p:') ? byPhone.get(`${branchId}:${ref.slice(2)}`) : undefined;
    const m = memberOf.get(ref);
    if (own || !m) return own;
    const same = m.phoneHash ? byPhone.get(`${branchId}:${m.phoneHash}`) : undefined;
    return byMember.get(`${branchId}:${m.id}`) ?? (same?.memberId && live.has(same.memberId) ? undefined : same);
  };

  // Aynı kişi iki şubenin defterinde olabilir; telefonu birdir.
  const people = new Map<string | null, Map<string, Person>>();
  for (const r of [...byCard.map((x) => ({ x, c: byId.get(x.customerId) })), ...byRef.map((x) => ({ x, c: cardOf(x.branchId, x.ref) }))]) {
    if (!r.c) continue;
    const type = people.get(r.c.typeId) ?? new Map<string, Person>();
    people.set(r.c.typeId, type);
    const p = type.get(r.c.phoneHash) ?? { orders: 0, before: 0, spend: 0, spendBefore: 0 };
    type.set(r.c.phoneHash, { orders: p.orders + r.x.orders, before: p.before + r.x.before, spend: p.spend + r.x.spend, spendBefore: p.spendBefore + r.x.spendBefore });
  }
  const types = [...people].map(([typeId, group]) => {
    const all = [...group.values()];
    const sum = (k: keyof Person) => all.reduce((n, p) => n + p[k], 0);
    return { typeId, came: all.filter((p) => p.orders).length, cameBefore: all.filter((p) => p.before).length, gone: all.filter((p) => p.before && !p.orders).length, orders: sum('orders'), spend: sum('spend'), spendBefore: sum('spendBefore') };
  });
  return { days: DAYS, currency, types };
}
