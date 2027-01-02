/**
 * Bölgeye göre yetki (k-ag): bölge sorumlusunun sorumlu olduğu bölgedeki
 * şubeler. Yetki yükleyicisi (`access.service.ts`) bunları kişinin bağlı
 * şubelerine ekler; böylece yeni bir izin motoru olmadan şube kapsamlı her
 * izin bölgenin şubelerini kapsar, başka bölgenin şubesini kapsamaz.
 *
 * Üst bölgenin sorumlusu alt alanlarının şubelerini de alır. Arşivlenen
 * bölge ve şube sayılmaz.
 */
import { Prisma } from '@prisma/client';

import type { Tx } from '../db/prisma.service';

export async function regionManagerBranches(tx: Tx, membershipId: string): Promise<{ branchId: string; businessId: string }[]> {
  return tx.$queryRaw<{ branchId: string; businessId: string }[]>(Prisma.sql`
    SELECT DISTINCT b."id" AS "branchId", b."business_id" AS "businessId"
    FROM "branch_profiles" p
    JOIN "branches" b ON b."id" = p."branch_id" AND b."archived_at" IS NULL
    JOIN "network_regions" r ON r."id" = p."region_id" AND r."archived_at" IS NULL
    LEFT JOIN "network_regions" up ON up."id" = r."parent_id" AND up."archived_at" IS NULL
    WHERE r."manager_membership_id" = ${membershipId}::uuid OR up."manager_membership_id" = ${membershipId}::uuid`);
}

/** Kişinin sorumlusu olduğu bölgelerin adları: kendi şubelerinin dışında nereyi gördüğü kişi kartında da yazar. */
export async function managedRegions(tx: Tx, membershipIds: string[]): Promise<Map<string, string[]>> {
  const rows = membershipIds.length ? await tx.networkRegion.findMany({ where: { archivedAt: null, managerMembershipId: { in: membershipIds } }, select: { name: true, managerMembershipId: true }, orderBy: { name: 'asc' } }) : [];
  const out = new Map<string, string[]>();
  for (const r of rows) out.set(r.managerMembershipId!, [...(out.get(r.managerMembershipId!) ?? []), r.name]);
  return out;
}
