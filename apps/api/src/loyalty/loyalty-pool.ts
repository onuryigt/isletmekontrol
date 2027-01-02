/**
 * Şubenin kendi sadakat programı (isletme-162).
 *
 * Üye, kart kodu ve telefonuyla işletmede tektir. Ortak programın bakiyesi üye
 * kartında (`loyalty_members`), ayrılan şubenin bakiyesi üyenin o şubedeki
 * cüzdanında (`loyalty_branch_wallets`) durur. Hareket hangi bakiyeye yazıldıysa
 * onu taşır (`programBranchId`); iptal ve iade her zaman aynı bakiyeye döner.
 * Ziyaret sayısı ve son geliş kişiye aittir, programa göre ayrılmaz.
 */
import { type LoyaltyBranchProgram, type LoyaltyMember, type LoyaltyProgram, Prisma } from '@prisma/client';

import type { Tx } from '../db/prisma.service';
import { lockRow } from '../db/row-lock';

/** Geçerli program: ortak program ya da kendi programı olan şubenin kuralı (`programBranchId`, `splitAt`: ayrıldığı an). */
export type BranchedProgram = LoyaltyProgram & { programBranchId: string | null; splitAt: Date | null };
/** Bakiye alanları, işlemin yapıldığı programın bakiyesidir. */
export type PooledMember = LoyaltyMember & { programBranchId: string | null };

export type Counters = { balance?: number; earnedTotal?: number; redeemedTotal?: number; visitCount?: number; lastVisitAt?: Date; lastActivityAt?: Date };

/**
 * Bakiyeyi değiştiren işlem, hangi programa yazacağını okumadan önce bunu alır.
 * Şube ayırma ve birleştirme (`lockProgram`) süren yazımı, yeni yazım da süren
 * ayırmayı bekler: puan taşınmış bakiyeye yazılmaz. Yazımlar birbirini beklemez.
 */
export const holdProgram = (tx: Tx, accountId: string, businessId: string) =>
  tx.$queryRaw`SELECT id FROM loyalty_programs WHERE account_id = ${accountId}::uuid AND business_id = ${businessId}::uuid FOR KEY SHARE`;

/** Program kuralı değişir: tür, kademe ve şube taşıma sıraya girer. Satış beklemez. */
export const lockRules = (tx: Tx, accountId: string, businessId: string) =>
  tx.$queryRaw`SELECT id FROM loyalty_programs WHERE account_id = ${accountId}::uuid AND business_id = ${businessId}::uuid FOR NO KEY UPDATE`;

/** Bakiyeler program değiştirir: bakiyeye yazan bütün işlemler beklenir. */
export const lockProgram = (tx: Tx, accountId: string, businessId: string) =>
  tx.$queryRaw`SELECT id FROM loyalty_programs WHERE account_id = ${accountId}::uuid AND business_id = ${businessId}::uuid FOR UPDATE`;

/** Bakiyesine bakılıp yazılacak üye: kilitlenir ve yeniden okunur; aynı bakiye iki kez harcanmaz. */
export async function lockedMember(tx: Tx, m: Pick<LoyaltyMember, 'id' | 'accountId' | 'businessId'>): Promise<LoyaltyMember> {
  await holdProgram(tx, m.accountId, m.businessId);
  await lockRow(tx, 'loyalty_members', m.id);
  return tx.loyaltyMember.findUniqueOrThrow({ where: { id: m.id } });
}

type Held = { id: string; deletedAt: Date | null };
/**
 * Adisyona üye yazan işlem üyeyi bununla okur: silme bizi bekler, biz silmeyi beklediysek üye silinmiş görünür.
 * Kendi adisyon satırını kilitledikten SONRA çağrılır; bakiyeye dokunmaz, yazımlar birbirini beklemez. Arşivdeki üye de tutulur.
 */
export async function holdMember(tx: Tx, businessId: string, by: { id: string } | { ref: string }): Promise<Held | null> {
  const is = 'id' in by ? Prisma.sql`id = ${by.id}::uuid`
    : by.ref.startsWith('p:') ? Prisma.sql`phone_hash = ${by.ref.slice(2)} AND deleted_at IS NULL` : Prisma.sql`code = ${by.ref.slice(2)}`;
  const rows = await tx.$queryRaw<Held[]>(Prisma.sql`SELECT id, deleted_at AS "deletedAt" FROM loyalty_members WHERE business_id = ${businessId}::uuid AND ${is} ORDER BY id FOR KEY SHARE`);
  return rows[0] ?? null;
}

/** Silinecek ya da numarası değişecek üye: `holdMember` ile okumuş süren işlemler beklenir (`lockedMember` onları beklemez). */
export async function lockedForErase(tx: Tx, m: Pick<LoyaltyMember, 'id' | 'accountId' | 'businessId'>): Promise<LoyaltyMember> {
  await holdProgram(tx, m.accountId, m.businessId);
  await tx.$queryRaw`SELECT id FROM loyalty_members WHERE id = ${m.id}::uuid FOR UPDATE`;
  return tx.loyaltyMember.findUniqueOrThrow({ where: { id: m.id } });
}

/** Şubenin kendi programı; ortak programı kullanıyorsa null. */
export const ownProgram = (tx: Tx, branchId: string | null) =>
  branchId ? tx.loyaltyBranchProgram.findFirst({ where: { branchId, endedAt: null } }) : null;

/** Ortak programın türü ve ortak ayarları, şubenin kendi kurallarıyla. */
export function overlayProgram(main: LoyaltyProgram, own: LoyaltyBranchProgram | null): BranchedProgram {
  if (!own) return { ...main, programBranchId: null, splitAt: null };
  const { active, name, stampThreshold, stampReward, earnRateBp, minSpend, discountRateBp, discountCap, discountFrequency, expiryDays } = own;
  return { ...main, active, name, stampThreshold, stampReward, earnRateBp, minSpend, discountRateBp, discountCap, discountFrequency, expiryDays, programBranchId: own.branchId, splitAt: own.startedAt };
}

/** Şubede geçerli program (etkin olmayabilir). */
export async function programAt(tx: Tx, businessId: string, branchId: string | null): Promise<BranchedProgram | null> {
  const main = await tx.loyaltyProgram.findUnique({ where: { businessId } });
  return main && overlayProgram(main, await ownProgram(tx, branchId));
}

/** Üyeyi verilen programın bakiyesiyle döner. */
export async function pooled(tx: Tx, member: LoyaltyMember, programBranchId: string | null): Promise<PooledMember> {
  if (!programBranchId) return { ...member, programBranchId: null };
  const w = await tx.loyaltyBranchWallet.findUnique({ where: { memberId_branchId: { memberId: member.id, branchId: programBranchId } } });
  return {
    ...member, programBranchId,
    balance: w?.balance ?? 0, earnedTotal: w?.earnedTotal ?? 0, redeemedTotal: w?.redeemedTotal ?? 0,
    lastActivityAt: w?.lastActivityAt ?? null,
  };
}

const increments = (by: Record<string, number | undefined>) => Object.fromEntries(Object.entries(by).flatMap(([k, n]) => (n ? [[k, { increment: n }]] : [])));

/** Bakiyeyi ve sayaçları hareketin ait olduğu programda artırır (eksi: azaltır). */
export async function bump(tx: Tx, m: { memberId: string; accountId: string; programBranchId?: string | null }, by: Counters) {
  const { visitCount, lastVisitAt, lastActivityAt, ...points } = by;
  const pool = { ...increments(points), ...(lastActivityAt ? { lastActivityAt } : {}) };
  const person = increments({ visitCount });
  // Geçmiş bir alışveriş sonradan yazılınca üyenin son ziyareti geriye gitmez.
  if (lastVisitAt) await tx.loyaltyMember.updateMany({ where: { id: m.memberId, OR: [{ lastVisitAt: null }, { lastVisitAt: { lt: lastVisitAt } }] }, data: { lastVisitAt } });
  if (!m.programBranchId) {
    await tx.loyaltyMember.update({ where: { id: m.memberId }, data: { ...pool, ...person } });
    return;
  }
  const key = { memberId: m.memberId, branchId: m.programBranchId };
  await tx.loyaltyBranchWallet.createMany({ data: [{ accountId: m.accountId, ...key }], skipDuplicates: true });
  await tx.loyaltyBranchWallet.update({ where: { memberId_branchId: key }, data: pool });
  if (Object.keys(person).length) await tx.loyaltyMember.update({ where: { id: m.memberId }, data: person });
}

export type BranchBalance = { branchId: string; branchName: string; programName: string; balance: number };

/** Üyelerin kendi programı olan şubelerdeki bakiyeleri. */
export async function branchBalances(tx: Tx, businessId: string, memberIds: string[]): Promise<Map<string, BranchBalance[]>> {
  const out = new Map<string, BranchBalance[]>();
  const programs = memberIds.length ? await tx.loyaltyBranchProgram.findMany({ where: { businessId, endedAt: null }, select: { branchId: true, name: true } }) : [];
  if (!programs.length) return out;
  const wallets = await tx.loyaltyBranchWallet.findMany({ where: { memberId: { in: memberIds }, branchId: { in: programs.map((p) => p.branchId) } }, select: { memberId: true, branchId: true, balance: true } });
  const names = new Map((await tx.branch.findMany({ where: { businessId, id: { in: programs.map((p) => p.branchId) } }, select: { id: true, name: true } })).map((b) => [b.id, b.name]));
  const programOf = new Map(programs.map((p) => [p.branchId, p.name]));
  for (const w of wallets) out.set(w.memberId, [...(out.get(w.memberId) ?? []), { branchId: w.branchId, branchName: names.get(w.branchId) ?? '', programName: programOf.get(w.branchId) ?? '', balance: w.balance }]);
  return out;
}

/** İşletmenin (ya da verilen üyelerin) şube programlarındaki toplam bakiyesi, üye başına. */
export async function walletTotals(tx: Tx, businessId: string, memberIds?: string[]): Promise<Map<string, number>> {
  const rows = await tx.loyaltyBranchWallet.groupBy({ by: ['memberId'], where: { member: { businessId, deletedAt: null }, ...(memberIds ? { memberId: { in: memberIds } } : {}) }, _sum: { balance: true } });
  return new Map(rows.map((r) => [r.memberId, r._sum.balance ?? 0]));
}

/** Programın birimi (türü) neden değişemez: ayrılmış şube ya da bekleyen bakiye var. Değişebilirse null. */
export async function unitLocked(tx: Tx, businessId: string): Promise<'BALANCE' | 'BRANCH' | null> {
  if (await tx.loyaltyBranchProgram.count({ where: { businessId, endedAt: null } })) return 'BRANCH';
  return (await tx.loyaltyMember.count({ where: { businessId, balance: { not: 0 }, deletedAt: null } })) ? 'BALANCE' : null;
}
