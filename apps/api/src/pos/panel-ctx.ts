/** Panelden yapılan satış işlemi: motor `terminalId: null` bağlamını panel işlemi sayar. */
import { NotFoundException } from '@nestjs/common';

import type { Access } from '../access/access';
import type { Tx } from '../db/prisma.service';
import { currentRequestMeta } from '../db/request-context';
import { actorName } from '../stock/stock-common';
import type { StaffCtx } from './pos-auth.service';

export const PANEL_TERMINAL_NAME = 'Panel';

/** Görülmeyen ya da başka hesabın şubesi bulunamaz. */
export async function panelCtx(tx: Tx, access: Access, branchId: string): Promise<StaffCtx> {
  const branch = await tx.branch.findUnique({
    where: { id: branchId },
    select: { businessId: true, name: true, timezone: true, business: { select: { name: true, timezone: true, currency: true } } },
  });
  if (!branch) throw new NotFoundException('Şube bulunamadı.');
  currentRequestMeta().branchId = branchId;
  return {
    accountId: access.accountId,
    businessId: branch.businessId,
    branchId,
    terminalId: null as unknown as StaffCtx['terminalId'],
    terminalName: PANEL_TERMINAL_NAME,
    branchName: branch.name,
    businessName: branch.business.name,
    timezone: branch.timezone ?? branch.business.timezone,
    currency: branch.business.currency,
    membershipId: access.membershipId,
    userId: access.userId,
    staffName: (await actorName(tx, access)) || PANEL_TERMINAL_NAME,
    access,
  };
}
