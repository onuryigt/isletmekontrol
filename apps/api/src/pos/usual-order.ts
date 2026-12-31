import { NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import type { Tx } from '../db/prisma.service';
import { tmsg } from '../i18n/msg';

/** Bakılan süre ve geliş sayısı: eski alışkanlık önerilmez, sorgu da büyümez. */
const DAYS = 180;
const VISITS = 30;
const SHOWN = 4;
/** En az bu kadar gelişinde ve gelişlerinin en az dörtte birinde alınan ürün "her zamanki"dir. */
const MIN_TIMES = 2;

export interface UsualRow { lineId: string; quantity: number; times: number }

/**
 * Adisyondaki müşterinin bu şubede hep aldığı ürünler, aynı seçimleriyle. Kart koduyla ve telefonuyla açılan
 * adisyonları birliktedir; telefonunu sonradan alan üyeye önceki sahibinin alışverişi gösterilmez.
 */
export async function usualOrder(tx: Tx, at: { accountId: string; businessId: string; branchId: string; ticketId: string }): Promise<{ visits: number; rows: UsualRow[] }> {
  const { accountId, businessId, branchId, ticketId } = at;
  const none = { visits: 0, rows: [] };
  const own = await tx.posTicket.findFirst({ where: { id: ticketId, accountId, branchId }, select: { customerRef: true } });
  if (!own) throw new NotFoundException(tmsg('Adisyon bulunamadı.'));
  if (!own.customerRef) return none;
  const [kind, value] = [own.customerRef.slice(0, 2), own.customerRef.slice(2)];
  const member = await tx.loyaltyMember.findFirst({
    where: { accountId, businessId, deletedAt: null, ...(kind === 'c:' ? { code: value } : { phoneHash: value }) },
    select: { code: true, phoneHash: true, createdAt: true },
  });
  const refs = [...new Set([own.customerRef, ...(member ? [`c:${member.code}`, ...(member.phoneHash ? [`p:${member.phoneHash}`] : [])] : [])])];
  const visits = await tx.posTicket.findMany({
    where: { accountId, branchId, customerRef: { in: refs }, status: 'PAID', id: { not: ticketId }, openedAt: { gte: new Date(Math.max(Date.now() - DAYS * 86_400_000, member ? +member.createdAt : 0)) } },
    orderBy: { openedAt: 'desc' }, take: VISITS, select: { id: true },
  });
  if (visits.length < MIN_TIMES) return { ...none, visits: visits.length };
  const rows = await tx.$queryRaw<UsualRow[]>(Prisma.sql`
    SELECT (array_agg(l.id ORDER BY v.opened_at DESC))[1] AS "lineId", (mode() WITHIN GROUP (ORDER BY l.quantity))::float8 AS quantity, count(DISTINCT v.id)::int AS times
    FROM pos_tickets v JOIN pos_ticket_lines l ON l.account_id = v.account_id AND l.ticket_id = v.id
    WHERE v.account_id = ${accountId}::uuid AND v.id = ANY(${visits.map((v) => v.id)}::uuid[])
      AND l.parent_line_id IS NULL AND l.removed_at IS NULL AND l.menu_item_id IS NOT NULL AND l.measured_kg IS NULL
    GROUP BY l.menu_item_id, l.config_key
    HAVING count(DISTINCT v.id) >= ${Math.max(MIN_TIMES, Math.ceil(visits.length / 4))}
    ORDER BY times DESC, max(v.opened_at) DESC, l.menu_item_id LIMIT ${SHOWN}`);
  return { visits: visits.length, rows };
}
