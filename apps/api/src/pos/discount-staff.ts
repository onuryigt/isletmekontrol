/** Kişiye bağlı indirim: kimin adına yapılabileceği. PIN aranmaz; kasaya hiç girmeyen çalışan da seçilir. */
import type { Tx } from '../db/prisma.service';

export interface DiscountStaff {
  membershipId: string;
  name: string;
}

/** Bu şubede çalışan etkin kişiler. Birimi olmayan (hesap sahibi) her şubede çalışır. `id`: yalnız o kişi. */
export async function branchStaff(tx: Tx, at: { branchId: string; businessId: string }, id?: string): Promise<DiscountStaff[]> {
  const rows = await tx.membership.findMany({
    where: { ...(id ? { id } : {}), status: 'ACTIVE', OR: [{ units: { none: {} } }, { units: { some: { OR: [{ branchId: at.branchId }, { businessId: at.businessId }] } } }] },
    select: { id: true, user: { select: { fullName: true } } },
  });
  return rows.map((m) => ({ membershipId: m.id, name: m.user.fullName })).sort((a, b) => a.name.localeCompare(b.name, 'tr'));
}
