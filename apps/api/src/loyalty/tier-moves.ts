/**
 * Kademesi değişmek üzere olan üyeler: yeni alışveriş gelmezse bir ay içinde alt kademeye düşecekler ve
 * her zamanki bir alışverişiyle üst kademeye geçecekler.
 *
 * Düşüş yalnız harcaması belli bir süre sayılan programda olur: eski alışveriş süresi dolunca toplamdan çıkar.
 * O günkü toplam, kademeyi hesaplayan kuralla (`tierSpends`) aynı pencereden okunur.
 */
import { Prisma } from '@prisma/client';

import type { Tx } from '../db/prisma.service';
import { dayIn } from '../workforce/dates';
import { type Tier, tierIndex, tierSpendSource, type TierSet } from './loyalty-tiers';

const DAY = 86_400_000;
/** Bu kadar gün ileri bakılır. */
export const AHEAD_DAYS = 30;
/** Her zamanki alışverişi bu kadar kayıtla bilinir. */
const MIN_BUYS = 3;
/** Kampanya bir seferde en çok bu kadar üye alır. */
export const MAX_MOVES = 200;

export interface Standing { id: string; spend: number; buys: number; /** Yeni alışveriş gelmezse `AHEAD_DAYS` gün sonra sayılacak toplam. */ later: number }
export interface TierMove { id: string; tier: string; to: string; /** Düşmemek ya da yükselmek için gereken harcama (kuruş). */ amount: number }

/** Saf hesap: kim düşüyor, kim bir alışverişte yükseliyor. Düşecek üye yükselecekler arasında yinelenmez. */
export function tierMoves(tiers: Tier[], rows: Standing[]): { falling: TierMove[]; near: TierMove[] } {
  const falling: TierMove[] = [], near: TierMove[] = [];
  for (const r of rows) {
    const now = tierIndex(tiers, r.spend), then = tierIndex(tiers, r.later), next = tiers[now + 1];
    if (then < now) falling.push({ id: r.id, tier: tiers[now].name, to: tiers[then].name, amount: tiers[now].threshold - r.later });
    else if (next && r.buys >= MIN_BUYS && next.threshold - r.spend <= r.spend / r.buys) near.push({ id: r.id, tier: tiers[now].name, to: next.name, amount: next.threshold - r.spend });
  }
  return { falling, near: near.sort((a, b) => a.amount - b.amount) };
}

interface Pool { accountId: string; businessId: string; programBranchId: string | null }

export async function loadTierMoves(tx: Tx, p: Pool, set: TierSet, timezone: string, now = new Date()) {
  const ahead = (days: Prisma.Sql) => (set.resetMonths ? Prisma.sql`e.created_at >= ${now}::timestamp + make_interval(days => ${days}) - make_interval(months => ${set.resetMonths}::int)` : Prisma.sql`true`);
  const counted = Prisma.sql`GREATEST(0, e.amount - COALESCE(t.refunded_total, 0))`;
  const source = tierSpendSource(p, null, set.resetMonths, now);
  const rows = await tx.$queryRaw<Standing[]>(Prisma.sql`
    SELECT e.member_id AS id, SUM(${counted})::float8 AS spend, (count(*) FILTER (WHERE ${counted} > 0))::int AS buys,
      COALESCE(SUM(${counted}) FILTER (WHERE ${ahead(Prisma.sql`${AHEAD_DAYS}::int`)}), 0)::float8 AS later
    ${source} GROUP BY e.member_id`);
  const members = new Map((await tx.loyaltyMember.findMany({
    where: { businessId: p.businessId, deletedAt: null, archivedAt: null, frozenAt: null, ...(p.programBranchId ? { branchWallets: { some: { branchId: p.programBranchId } } } : {}) }, select: { id: true, name: true, code: true },
  })).map((m) => [m.id, m]));
  const { falling, near } = tierMoves(set.tiers, rows.filter((r) => members.has(r.id)));
  const limits = new Map(set.tiers.map((x) => [x.name, x.threshold]));
  // Düşeceği gün: toplamın bugünkü kademenin sınırının altına indiği ilk gün.
  const days = new Map((falling.length ? await tx.$queryRaw<{ id: string; n: number }[]>(Prisma.sql`
    SELECT x.id, min(x.n)::int AS n FROM (
      SELECT e.member_id AS id, d.n, COALESCE(SUM(${counted}) FILTER (WHERE ${ahead(Prisma.sql`d.n`)}), 0) AS spend
      ${tierSpendSource(p, falling.map((f) => f.id), set.resetMonths, now, Prisma.sql`CROSS JOIN generate_series(1, ${AHEAD_DAYS}::int) AS d(n)`)} GROUP BY 1, 2
    ) x JOIN unnest(${falling.map((f) => f.id)}::uuid[], ${falling.map((f) => limits.get(f.tier)!)}::float8[]) AS f(id, threshold) ON f.id = x.id
    WHERE x.spend < f.threshold GROUP BY 1`) : []).map((r) => [r.id, r.n]));
  const named = (m: TierMove) => ({ ...m, name: members.get(m.id)!.name, code: members.get(m.id)!.code });
  const dated = falling.map((m) => ({ ...named(m), on: dayIn(new Date(now.getTime() + (days.get(m.id) ?? AHEAD_DAYS) * DAY), timezone) }))
    .sort((a, b) => a.on.localeCompare(b.on) || limits.get(b.tier)! - limits.get(a.tier)! || a.amount - b.amount);
  return { days: AHEAD_DAYS, fallingTotal: falling.length, nearTotal: near.length, falling: dated.slice(0, MAX_MOVES), near: near.slice(0, MAX_MOVES).map(named) };
}
