import { NotFoundException } from '@nestjs/common';

import { localClock } from '../common/clock';
import type { Tx } from '../db/prisma.service';
import { tmsg } from '../i18n/msg';
import { isBirthdayToday } from '../loyalty/birthday-today';

/** Adisyondaki üyenin doğum günü bugün mü. Kasaya tarih, yaş ya da üye bilgisi gitmez. */
export async function ticketOccasion(tx: Tx, at: { accountId: string; businessId: string; branchId: string; timezone: string; ticketId: string }, now = new Date()): Promise<{ birthday: boolean }> {
  const { accountId, businessId, branchId, ticketId, timezone } = at;
  const t = await tx.posTicket.findFirst({ where: { id: ticketId, accountId, branchId }, select: { customerRef: true } });
  if (!t) throw new NotFoundException(tmsg('Adisyon bulunamadı.'));
  if (!t.customerRef) return { birthday: false };
  const value = t.customerRef.slice(2);
  const member = await tx.loyaltyMember.findFirst({ where: { accountId, businessId, deletedAt: null, ...(t.customerRef.startsWith('c:') ? { code: value } : { phoneHash: value }) }, select: { id: true } });
  const own = member && await tx.mobileMemberProfile.findUnique({ where: { memberId: member.id }, select: { birthMonth: true, birthDay: true } });
  const [year, month, day] = localClock(now, timezone).day.split('-').map(Number);
  return { birthday: !!own && isBirthdayToday(own.birthMonth, own.birthDay, { year, month, day }) };
}
