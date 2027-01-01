/**
 * Müşteri türlerinin sonucu: türün müşterilerinden son 30 günde kaçı geldi, kaç sipariş verdi, ne harcadı;
 * ondan önceki 30 günle yan yana. Tür müşterinin şimdiki türüdür, geçmişi tutulmaz.
 *
 * Adisyonun müşterisi müşteri kartındaki gibi bulunur (`customer-card.ts` `findCustomer`): paket kaydındaki müşteri,
 * yoksa adisyonun telefonu, üyenin telefonu ya da kart kodu. İptal ve birleşen adisyon ile tamamı iade edilen sayılmaz, iade düşer.
 */
import { Prisma } from '@prisma/client';

import type { Tx } from '../../db/prisma.service';
import { refsOf } from './customer-card';

const DAYS = 30;

export interface TypeResult { typeId: string | null; came: number; cameBefore: number; /** Önceki dönemde gelip bu dönemde gelmeyen. */ gone: number; orders: number; spend: number; spendBefore: number }

interface Person { orders: number; before: number; spend: number; spendBefore: number }
interface Card { id: string; branchId: string; typeId: string | null; phoneHash: string; memberId: string | null }
const added = (p: Person | undefined, x: Person): Person => ({ orders: (p?.orders ?? 0) + x.orders, before: (p?.before ?? 0) + x.before, spend: (p?.spend ?? 0) + x.spend, spendBefore: (p?.spendBefore ?? 0) + x.spendBefore });

/** Eşleştirme burada yapılır: birkaç tablonun birleşimini veritabanı, istatistikleri eskiyken satır satır tarıyordu. */
export async function typeResults(tx: Tx, s: { accountId: string; businessId: string }, now = new Date()): Promise<{ days: number; currency: string; types: TypeResult[] }> {
  const { currency } = await tx.business.findUniqueOrThrow({ where: { id: s.businessId }, select: { currency: true } });
  const ago = (days: number) => Prisma.sql`(${new Date(now.getTime() - days * 86_400_000).toISOString()}::timestamptz AT TIME ZONE 'UTC')`;
  const sold = Prisma.sql`account_id = ${s.accountId}::uuid AND business_id = ${s.businessId}::uuid AND status = 'PAID' AND customer_erased_at IS NULL AND closed_at >= ${ago(DAYS * 2)} AND NOT (refunded_total > 0 AND refunded_total >= total)`;
  const sums = Prisma.sql`count(*) FILTER (WHERE closed_at >= ${ago(DAYS)})::int AS orders, count(*) FILTER (WHERE closed_at < ${ago(DAYS)})::int AS before,
    COALESCE(sum(total::bigint - refunded_total) FILTER (WHERE closed_at >= ${ago(DAYS)}), 0)::float8 AS spend, COALESCE(sum(total::bigint - refunded_total) FILTER (WHERE closed_at < ${ago(DAYS)}), 0)::float8 AS "spendBefore"`;
  const rows = await tx.$queryRaw<(Person & { branchId: string; ref: string | null; customerId: string | null })[]>(Prisma.sql`
    WITH t AS MATERIALIZED (SELECT id, branch_id, customer_ref, closed_at, total, refunded_total FROM pos_tickets WHERE ${sold}),
      d AS MATERIALIZED (SELECT ticket_id, customer_id FROM pos_deliveries WHERE account_id = ${s.accountId}::uuid AND customer_id IS NOT NULL)
    SELECT t.branch_id AS "branchId", t.customer_ref AS ref, d.customer_id AS "customerId", ${sums}
    FROM t LEFT JOIN d ON d.ticket_id = t.id WHERE t.customer_ref IS NOT NULL OR d.customer_id IS NOT NULL GROUP BY 1, 2, 3`);

  const cards: Card[] = await tx.posCustomer.findMany({ where: { accountId: s.accountId, branch: { businessId: s.businessId } }, select: { id: true, branchId: true, typeId: true, phoneHash: true, memberId: true }, orderBy: { id: 'asc' } });
  const values = (kind: 'p:' | 'c:') => [...new Set(rows.flatMap((r) => (r.ref?.startsWith(kind) ? [r.ref.slice(2)] : [])))];
  const memberIn = (column: Prisma.Sql) => Prisma.sql`SELECT id, name, phone_hash AS "phoneHash", code FROM loyalty_members WHERE account_id = ${s.accountId}::uuid AND business_id = ${s.businessId}::uuid AND deleted_at IS NULL AND archived_at IS NULL AND ${column}`;
  const members = await tx.$queryRaw<{ id: string; name: string; phoneHash: string | null; code: string }[]>(Prisma.sql`
    ${memberIn(Prisma.sql`id = ANY(${[...new Set(cards.flatMap((c) => c.memberId ?? []))]}::uuid[])`)}
    UNION ${memberIn(Prisma.sql`phone_hash = ANY(${values('p:')}::text[])`)} UNION ${memberIn(Prisma.sql`code = ANY(${values('c:')}::text[])`)}`);
  const byId = new Map(cards.map((c) => [c.id, c]));
  const byPhone = new Map(cards.map((c) => [`${c.branchId}:${c.phoneHash}`, c]));
  const linked = new Map<string, Card[]>();
  for (const c of cards) if (c.memberId) { const key = `${c.branchId}:${c.memberId}`; linked.set(key, [...linked.get(key) ?? [], c]); }
  const memberById = new Map(members.map((m) => [m.id, m]));
  const memberOf = new Map(members.flatMap((m) => [['c:' + m.code, m] as const, ...(m.phoneHash ? [['p:' + m.phoneHash, m] as const] : [])]));
  /** Numaranın kendi kartı; yoksa üyenin telefonundaki kart, o da yoksa üyeye bağlı tek kart. */
  const cardOf = (branchId: string, ref: string) => {
    const own = ref.startsWith('p:') ? byPhone.get(`${branchId}:${ref.slice(2)}`) : undefined;
    const m = memberOf.get(ref);
    if (own || !m) return own;
    const same = m.phoneHash ? byPhone.get(`${branchId}:${m.phoneHash}`) : undefined, others = linked.get(`${branchId}:${m.id}`) ?? [];
    return same ?? (others.length === 1 ? others[0] : undefined);
  };
  /** Pakette seçilen kart; adisyonun müşterisi sonradan değiştiyse yeni müşterisi. Yeni numaranın kartı yoksa kartın kendi telefonu değişmiştir. */
  const buyerOf = (r: (typeof rows)[number]) => {
    const c = r.customerId ? byId.get(r.customerId) : undefined;
    if (!r.ref || (c && refsOf(c, (c.memberId && memberById.get(c.memberId)) || memberOf.get('p:' + c.phoneHash) || null).includes(r.ref))) return c;
    return cardOf(r.branchId, r.ref) ?? c;
  };

  // Aynı kişi iki şubenin defterinde olabilir; telefonu birdir. Türleri farklıysa en çok sipariş verdiği kartın türündedir.
  const people = new Map<string, Person & { typeId: string | null; most: number }>();
  const perCard = new Map<Card, Person>();
  for (const r of rows) { const c = buyerOf(r); if (c) perCard.set(c, added(perCard.get(c), r)); }
  for (const [c, x] of perCard) {
    const p = people.get(c.phoneHash), count = x.orders + x.before;
    const wins = !p || (c.typeId !== null && p.typeId === null) || ((c.typeId !== null || p.typeId === null) && count > p.most);
    people.set(c.phoneHash, { ...added(p, x), typeId: wins ? c.typeId : p.typeId, most: wins ? count : p.most });
  }
  const groups = new Map<string | null, Person[]>();
  for (const p of people.values()) { const g = groups.get(p.typeId); if (g) g.push(p); else groups.set(p.typeId, [p]); }
  const types = [...groups].map(([typeId, all]) => {
    const sum = (k: keyof Person) => all.reduce((n, p) => n + p[k], 0);
    return { typeId, came: all.filter((p) => p.orders).length, cameBefore: all.filter((p) => p.before).length, gone: all.filter((p) => p.before && !p.orders).length, orders: sum('orders'), spend: sum('spend'), spendBefore: sum('spendBefore') };
  });
  return { days: DAYS, currency, types };
}
