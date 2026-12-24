import type { ShiftSource } from '@prisma/client';

import type { Access } from '../access/access';
import type { Tx } from '../db/prisma.service';

/** Vardiyanın kaynağı ve planı hazırlayan ile yayınlayan kullanıcının adı. */
export interface ShiftOrigin {
  source: ShiftSource | null;
  proposedByName: string | null;
  approvedByName: string | null;
}

type SourceRow = { id: string; branchId: string; branch: { businessId: string }; source: ShiftSource | null; proposedById: string | null; approvedById: string | null };

/** Yazan ve yayınlayan aynı kişiyse vardiyaya yazılacak alanlar. */
export const writtenBy = (source: ShiftSource, userId: string) => ({ source, proposedById: userId, approvedById: userId });

/** Vardiyayı planlayabilen için kaynak ve adlar; kapsamı dışındaki satır sonuçta yer almaz. */
export async function shiftOrigins(tx: Tx, access: Access, rows: SourceRow[]): Promise<Map<string, ShiftOrigin>> {
  const visible = rows.filter((r) => access.coversBranch('SHIFT_MANAGE', { id: r.branchId, businessId: r.branch.businessId }));
  const ids = [...new Set(visible.flatMap((r) => [r.proposedById, r.approvedById]).filter((x): x is string => !!x))];
  const people = ids.length ? await tx.membership.findMany({ where: { userId: { in: ids } }, select: { userId: true, user: { select: { fullName: true } } } }) : [];
  const names = new Map(people.map((p) => [p.userId, p.user.fullName]));
  const name = (id: string | null) => (id ? (names.get(id) ?? null) : null);
  return new Map(visible.map((r) => [r.id, { source: r.source, proposedByName: name(r.proposedById), approvedByName: name(r.approvedById) }]));
}
