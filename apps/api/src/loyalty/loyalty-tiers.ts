/**
 * Sadakat kademeleri (isletme-159): işletmenin yazdığı ad, harcama sınırı ve
 * oran. Yalnız para puan ve yüzde indirim programında kullanılır.
 *
 * Kademe, üyenin o programda puan yazılan alışverişlerinin iadesi düşülmüş toplamına
 * bakar; satışın kendisi sayılmaz. Kademe tablosu geçmişiyle saklanır: sonradan
 * eşitlenen satış, yapıldığı andaki tablo ve harcamayla hesaplanır. Yazılan
 * kazanım kuralını taşır (`earnRule`), oran değişince geçmiş puan değişmez.
 */
import type { LoyaltyProgram } from '@prisma/client';
import { Prisma } from '@prisma/client';

import { type ChangeRow, rowsOf } from '../audit/changes';
import type { Tx } from '../db/prisma.service';
import type { ProgramType } from './loyalty';

export type Tier = { name: string; /** Kuruş; ilk kademede 0. */ threshold: number; rateBp: number; /** Boş: programın değeri. */ minSpend: number | null; /** Alışveriş başına en çok puan ya da indirim (kuruş). */ cap: number | null };
export type TierSet = { enabled: boolean; resetMonths: number | null; tiers: Tier[] };
export type EarnRule = { tier: string | null; rateBp: number; minSpend: number; cap: number | null };
export type TierState = { name: string; rateBp: number; spend: number; resetMonths: number | null; next: { name: string; threshold: number; left: number } | null };
/** Üyenin kademesi uygulanmış program. */
export type TieredProgram<P extends LoyaltyProgram = LoyaltyProgram> = P & { earnCap: number | null; tier: TierState | null };

/** Damga programında oran yoktur; kademe tablosu orada kullanılmaz. */
export const tiersApply = (type: string) => type === 'POINTS' || type === 'DISCOUNT';

/** İşlem kaydı: kademe kademe eski ve yeni değer; ad kademenin kimliğidir. */
export function tierChanges(old: Tier[], next: Tier[]): ChangeRow[] {
  const view = (x?: Tier) => ({ tierThreshold: x?.threshold ?? null, tierRateBp: x?.rateBp ?? null, minSpend: x?.minSpend ?? null, tierCap: x?.cap ?? null });
  return [...new Set([...old, ...next].map((x) => x.name))].flatMap((item) => rowsOf({ item }, view(old.find((x) => x.name === item)), view(next.find((x) => x.name === item))));
}

type Pool = { businessId: string; programBranchId?: string | null; splitAt?: Date | null };

/** Verilen anda geçerli kademe satırı (kapalıysa da döner). */
export const tierRow = (tx: Tx, businessId: string, branchId: string | null, at = new Date()) =>
  tx.loyaltyTierSet.findFirst({ where: { businessId, branchId, validFrom: { lte: at } }, orderBy: [{ validFrom: 'desc' }, { createdAt: 'desc' }] });

/** Verilen anda uygulanan kademeler; kapalıysa ya da hiç yazılmadıysa null. */
export async function tierSetAt(tx: Tx, p: Pool, at = new Date()): Promise<TierSet | null> {
  // Şube ayrılmadan önce yapılmış satış o günkü ortak kademelerle hesaplanır.
  const row = await tierRow(tx, p.businessId, p.splitAt && at < p.splitAt ? null : (p.programBranchId ?? null), at);
  const tiers = (row?.tiers ?? []) as unknown as Tier[];
  return row?.enabled && tiers.length ? { enabled: true, resetMonths: row.resetMonths, tiers } : null;
}

/** Harcamanın girdiği kademe. İlk kademe 0'dan başlar. */
export function tierIndex(tiers: Pick<Tier, 'threshold'>[], spend: number): number {
  let i = 0;
  while (i + 1 < tiers.length && tiers[i + 1].threshold <= spend) i++;
  return i;
}

export function tierState(set: TierSet, spend: number): TierState {
  const i = tierIndex(set.tiers, spend);
  const next = set.tiers[i + 1];
  return { name: set.tiers[i].name, rateBp: set.tiers[i].rateBp, spend, resetMonths: set.resetMonths, next: next ? { name: next.name, threshold: next.threshold, left: next.threshold - spend } : null };
}

/** Kademeye sayılan alışverişler: `loyalty_transactions e`, iadesi için adisyonu `pos_tickets t`. `memberIds` boşsa bütün üyeler. */
export const tierSpendSource = (p: { accountId: string; businessId: string; programBranchId?: string | null }, memberIds: string[] | null, resetMonths: number | null, at: Date, join: Prisma.Sql = Prisma.empty) => Prisma.sql`
    FROM loyalty_transactions e
    LEFT JOIN pos_tickets t ON t.account_id = e.account_id AND t.sale_id = e.sale_id
    ${join}
    WHERE e.account_id = ${p.accountId}::uuid AND e.business_id = ${p.businessId}::uuid AND e.kind = 'EARN' AND e.reversed_at IS NULL
      AND e.amount > 0 AND e.created_at < ${at}
      AND ${p.programBranchId ? Prisma.sql`e.program_branch_id = ${p.programBranchId}::uuid` : Prisma.sql`e.program_branch_id IS NULL`}
      ${resetMonths ? Prisma.sql`AND e.created_at >= ${at}::timestamp - make_interval(months => ${resetMonths}::int)` : Prisma.empty}
      ${memberIds ? Prisma.sql`AND e.member_id = ANY(${memberIds}::uuid[])` : Prisma.empty}`;

/** Üyelerin bu programda `at` anından önceki net harcaması. Sıfırlama dönemi varsa yalnız son aylar. `memberIds` boşsa bütün üyeler. */
export async function tierSpends(tx: Tx, p: { accountId: string; businessId: string; programBranchId?: string | null }, memberIds: string[] | null, resetMonths: number | null, at = new Date()): Promise<Map<string, number>> {
  if (memberIds && !memberIds.length) return new Map();
  const rows = await tx.$queryRaw<{ id: string; spend: number }[]>(Prisma.sql`
    SELECT e.member_id AS id, SUM(GREATEST(0, e.amount - COALESCE(t.refunded_total, 0)))::float8 AS spend
    ${tierSpendSource(p, memberIds, resetMonths, at)}
    GROUP BY e.member_id`);
  return new Map(rows.map((r) => [r.id, r.spend]));
}

type Ruled = LoyaltyProgram & Omit<Pool, 'businessId'>;

function overlay<P extends Ruled>(p: P, r: { rateBp: number; minSpend: number | null; cap: number | null }, tier: TierState | null): TieredProgram<P> {
  const minSpend = r.minSpend ?? p.minSpend;
  return p.type === 'DISCOUNT'
    ? { ...p, discountRateBp: r.rateBp, minSpend, discountCap: r.cap ?? p.discountCap, earnCap: null, tier }
    : { ...p, earnRateBp: r.rateBp, minSpend, earnCap: r.cap, tier };
}

/** Programı üyenin `at` anındaki kademesiyle döner; kademe yoksa programın kendi oranı kalır. */
export async function withTier<P extends Ruled>(tx: Tx, p: P, memberId: string, at = new Date()): Promise<TieredProgram<P>> {
  const set = tiersApply(p.type) ? await tierSetAt(tx, p, at) : null;
  if (!set) return { ...p, earnCap: null, tier: null };
  const spend = (await tierSpends(tx, p, [memberId], set.resetMonths, at)).get(memberId) ?? 0;
  return overlay(p, set.tiers[tierIndex(set.tiers, spend)], tierState(set, spend));
}

/** Yazılmış kazanımın kuralı: satış yeniden yazılınca bugünkü oran değil bu kullanılır. */
export const withRule = <P extends LoyaltyProgram>(p: P, rule: EarnRule): TieredProgram<P> =>
  overlay(p, rule, rule.tier ? { name: rule.tier, rateBp: rule.rateBp, spend: 0, resetMonths: null, next: null } : null);

/** Kazanımla saklanan kural; damga ve indirim programında oran kazanıma girmez. */
export const earnRuleOf = (p: TieredProgram): EarnRule | null =>
  (p.type as ProgramType) === 'POINTS' ? { tier: p.tier?.name ?? null, rateBp: p.earnRateBp, minSpend: p.minSpend, cap: p.earnCap } : null;

type Who = { accountId: string; businessId: string; membershipId: string | null; name: string };

/** Kademe tablosunun yeni sürümünü yazar. */
export const writeTiers = (tx: Tx, who: Who, branchId: string | null, set: TierSet, validFrom = new Date()) =>
  tx.loyaltyTierSet.create({ data: { accountId: who.accountId, businessId: who.businessId, branchId, validFrom, enabled: set.enabled, resetMonths: set.resetMonths, tiers: set.tiers as unknown as Prisma.InputJsonValue, createdById: who.membershipId, createdByName: who.name } });

/** Program türü değişince eski türün oranları yenisine uygulanmaz: kademeler silinmez, kapatılır. */
export async function pauseTiers(tx: Tx, who: Who, branchId: string | null = null) {
  const cur = await tierSetAt(tx, { businessId: who.businessId, programBranchId: branchId });
  if (cur) await writeTiers(tx, who, branchId, { ...cur, enabled: false });
}
