/**
 * Kapanan adisyonları görme. `POS_VIEW_CLOSED_TICKETS` yoksa ödenmiş ve iptal adisyon geçmişi hiç gelmez;
 * `POS_VIEW_PAST_TICKETS` yoksa yalnız açık kasada (açık kasa yoksa süren iş gününde) kapananlar gelir.
 *
 * Kural geçmiş listesi ve fiş ayrıntısı içindir. Açık adisyon, ödeme alma ve kimliği bilinen adisyonu okuma
 * etkilenmez: kasa kendi kapattığı adisyonun sonucunu görmeyi ve fişini basmayı sürdürür.
 */
import { ForbiddenException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

import type { Tx } from '../db/prisma.service';
import { finBranch } from '../finance/finance-common';
import { tmsg } from '../i18n/msg';
import { period } from './drawer/report';
import type { StaffCtx } from './pos-auth.service';

/** Sorgu koşulu. Panel (terminalsiz bağlam) kendi yetkileriyle çalışır. */
export async function visibleClosed(tx: Tx, ctx: StaffCtx, now = new Date()): Promise<Prisma.PosTicketWhereInput> {
  const branch = { id: ctx.branchId, businessId: ctx.businessId };
  if (!ctx.terminalId) return {};
  if (!ctx.access.coversBranch('POS_VIEW_CLOSED_TICKETS', branch)) return { closedAt: null };
  if (ctx.access.coversBranch('POS_VIEW_PAST_TICKETS', branch)) return {};
  const till = await tx.posDrawerSession.findFirst({ where: { branchId: ctx.branchId, closedAt: null }, orderBy: { openedAt: 'asc' }, select: { openedAt: true } });
  const since = till?.openedAt ?? (await period(tx, await finBranch(tx, ctx.branchId), now)).from;
  return { OR: [{ closedAt: null }, { closedAt: { gte: since } }] };
}

export async function assertClosedVisible(tx: Tx, ctx: StaffCtx, id: string): Promise<void> {
  const rule = await visibleClosed(tx, ctx);
  if (!Object.keys(rule).length || await tx.posTicket.count({ where: { AND: [{ id, branchId: ctx.branchId }, rule] } })) return;
  throw new ForbiddenException({ statusCode: 403, code: 'POS_TICKET_CLOSED_HIDDEN', message: tmsg('Kapanan adisyonları görme yetkiniz yok.') });
}
