/** Kişiye özel limit (isletme-6): dolu alan rolün limitinin yerine geçer, boş alan rolünkini kullanır. Onaycıya ve hesap sahibine limit uygulanmaz. */
import { Prisma } from '@prisma/client';

import type { Access } from '../access/access';
import type { Tx } from '../db/prisma.service';
import { membersWithAccess } from './members';
import type { RoleLimitValues } from './ops-policy';

export const LIMIT_KEYS = ['maxDiscountPercent', 'maxDiscountAmount', 'maxTreatDaily', 'maxVoidCountDaily', 'maxVoidAmountDaily', 'maxPriceDropPercent'] as const satisfies readonly (keyof RoleLimitValues)[];
type Row = Partial<RoleLimitValues> | null | undefined;
/** Kişinin kendi limiti olan alanlar; uyarı yazısı buradan "Kişi limiti" der. */
export type PersonLimit = RoleLimitValues & { personal: (keyof RoleLimitValues)[] };

export const limitValues = (row: Row) => Object.fromEntries(LIMIT_KEYS.map((k) => [k, row?.[k] ?? null])) as unknown as RoleLimitValues;

export function mergeLimits(role: Row, own: Row): PersonLimit | null {
  const personal = LIMIT_KEYS.filter((k) => (own?.[k] ?? null) !== null);
  return role || personal.length ? { ...limitValues(Object.fromEntries(LIMIT_KEYS.map((k) => [k, own?.[k] ?? role?.[k]]))), personal } : null;
}

/** Kasadaki kişinin geçerli limiti. */
export async function limitFor(tx: Tx, ctx: { businessId: string; membershipId: string; access: Pick<Access, 'roleId'> }) {
  const { businessId, membershipId } = ctx;
  const role = ctx.access.roleId ? await tx.posRoleLimit.findUnique({ where: { businessId_roleId: { businessId, roleId: ctx.access.roleId } } }) : null;
  return mergeLimits(role, await tx.posMemberLimit.findUnique({ where: { businessId_membershipId: { businessId, membershipId } } }));
}

/** İşletmenin bir şubesinde satış yapıp en az birinde onaycı olmayanlar: limitin geçtiği kişiler. */
export async function limitedStaff(tx: Tx, accountId: string, businessId: string) {
  const branches = await tx.branch.findMany({ where: { businessId, archivedAt: null }, select: { id: true, businessId: true } });
  const roles = new Map((await tx.role.findMany({ select: { id: true, name: true } })).map((r) => [r.id, r.name]));
  return (await membersWithAccess(tx, accountId))
    .filter((m) => !m.access.isOwner && branches.some((b) => m.access.coversBranch('POS_SELL', b) && !m.access.coversBranch('POS_APPROVE', b)))
    .map((m) => ({ membershipId: m.membershipId, name: m.fullName, roleId: m.access.roleId, roleName: roles.get(m.access.roleId) ?? '' }))
    .sort((a, b) => a.name.localeCompare(b.name, 'tr'));
}

/** Panel: limit konabilecek kişiler ve kayıtlı limitleri. */
export async function memberLimitsView(tx: Tx, accountId: string, businessId: string) {
  const rows = new Map((await tx.posMemberLimit.findMany({ where: { businessId } })).map((r) => [r.membershipId, r]));
  return (await limitedStaff(tx, accountId, businessId)).map((m) => {
    const row = rows.get(m.membershipId);
    return { ...m, limit: row ? { ...limitValues(row), updatedByName: row.updatedByName, updatedAt: row.updatedAt } : null };
  });
}

/** Bütün alanlar boşsa kayıt silinir: kişi yalnız rolünün limitindedir. */
export async function saveMemberLimit(tx: Tx, key: { accountId: string; businessId: string; membershipId: string }, values: RoleLimitValues, by: string) {
  const { accountId, businessId, membershipId } = key;
  if (LIMIT_KEYS.every((k) => values[k] === null)) {
    await tx.posMemberLimit.deleteMany({ where: { businessId, membershipId } });
    return;
  }
  const data: Prisma.PosMemberLimitUncheckedUpdateInput = { ...values, updatedByName: by };
  await tx.posMemberLimit.upsert({ where: { businessId_membershipId: { businessId, membershipId } }, create: { accountId, businessId, membershipId, ...values, updatedByName: by }, update: data });
}
