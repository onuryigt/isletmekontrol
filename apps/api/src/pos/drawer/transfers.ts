/** Kasalar arasında geçen para (docs/sozlesme/cok-kasa.md). Şubenin toplamı değişmez. */
import { BadRequestException } from '@nestjs/common';
import { Prisma, type PosDrawerSession } from '@prisma/client';
import { randomUUID } from 'node:crypto';

import type { Tx } from '../../db/prisma.service';
import { dayOf } from '../../finance/finance';
import { tmsg } from '../../i18n/msg';
import type { StaffCtx } from '../pos-auth.service';
import { conflict, sum } from './rules';
import { terminalTillId, tillNames } from './tills';

/** Günün öteki kasaları kapanmadan gün sonu alınmaz. `except`: bu istekle sayılacak açılış. */
export async function closedTills(tx: Tx, branchId: string, businessDate: Date, except?: string) {
  const open = await tx.posDrawerSession.findMany({ where: { branchId, businessDate, closedAt: null, id: { not: except } }, orderBy: { openedAt: 'asc' } });
  if (!open.length) return;
  const names = await tillNames(tx, branchId);
  const tills = open.map(s => ({ drawerId: s.drawerId, name: names.get(s.drawerId)!, cashier: s.cashier }));
  conflict('TILLS_OPEN', tmsg('Önce diğer kasaları kapatın: {liste}.', { liste: tills.map(x => `${x.name} (${x.cashier})`).join(', ') }), { tills });
}

const targetClosed = (): never => conflict('TRANSFER_TARGET_CLOSED', tmsg('Paranın gideceği kasa aynı iş gününde açık olmalı.'));

/** Aktarımın öteki ucu. İki hareket aynı `reference` değerini taşır; ayrıntıda iki kasanın adı durur. */
export async function cashTransfer(tx: Tx, from: PosDrawerSession, { toDrawerId, toSessionId }: { toDrawerId?: string; toSessionId?: string }, reference: string = randomUUID()) {
  if (!toDrawerId || toDrawerId === from.drawerId) throw new BadRequestException({ statusCode: 400, code: 'TRANSFER_SAME_TILL', message: tmsg('Başka bir kasa seçin.') });
  const target = await tx.posDrawerSession.findFirst({ where: { branchId: from.branchId, drawerId: toDrawerId, businessDate: from.businessDate, closedAt: null } });
  if (!target) return targetClosed();
  if (toSessionId && toSessionId.toLowerCase() !== target.id) conflict('TRANSFER_TARGET_CHANGED', tmsg('Paranın gideceği kasa bu arada kapanıp yeniden açıldı. Bu işlem kaydedilmedi. Kasa ekranını yenileyip yeniden girin.'));
  const names = await tillNames(tx, from.branchId);
  const till = (s: PosDrawerSession) => ({ drawerId: s.drawerId, name: names.get(s.drawerId) });
  return { target, reference, detail: { transfer: { from: till(from), to: till(target) } } };
}

/** Yazılmış aktarımın gittiği kasa ve oturum; başka kasa hareketinde boştur. */
export async function transferTarget(tx: Tx, branchId: string, out: { kind: string; reference: string | null; detail: Prisma.JsonValue }) {
  const to = (out.detail as { transfer?: { to?: { drawerId: string; name: string } } } | null)?.transfer?.to;
  if (out.kind !== 'OUT' || !out.reference || !to) return null;
  const received = await tx.posCashMovement.findFirst({ where: { branchId, reference: out.reference, kind: 'IN' }, select: { sessionId: true } });
  return { ...to, sessionId: received?.sessionId ?? null };
}

/**
 * Biten kurye vardiyasının nakdi, parayı teslim alan kasaya geçer. Teslimatı başka kasanın cihazı yazmış
 * olabilir. Tek kasalı şubede ve para zaten o kasadaysa hiçbir şey yazılmaz. Sayılmış kasanın parası yerinde kalır.
 */
export async function receiveCourierCash(tx: Tx, ctx: StaffCtx, shift: { id: string; name: string }) {
  const { accountId, branchId } = ctx;
  if (await tx.posDrawer.count({ where: { branchId, archivedAt: null } }) < 2) return null;
  // Sayımla aynı sıra: önce adisyonlar, sonra kasa kilidi.
  await tx.$queryRaw(Prisma.sql`SELECT t.id FROM pos_tickets t WHERE t.id IN (SELECT d.ticket_id FROM pos_deliveries d
    WHERE d.branch_id = ${branchId}::uuid AND d.shift_id = ${shift.id}::uuid) ORDER BY t.id FOR UPDATE`);
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'pos-kasa:' + branchId},0))`;
  const rows = await tx.$queryRaw<{ id: string; amount: number; drawerId: string; businessDate: Date }[]>(Prisma.sql`
    SELECT y.id, y.amount, s.drawer_id AS "drawerId", s.business_date AS "businessDate"
    FROM pos_ticket_payments y
    JOIN pos_deliveries d ON d.ticket_id = y.ticket_id AND d.account_id = y.account_id
    JOIN pos_drawer_sessions s ON s.id = y.drawer_session_id AND s.account_id = y.account_id AND s.closed_at IS NULL
    WHERE d.branch_id = ${branchId}::uuid AND d.shift_id = ${shift.id}::uuid AND y.kind = 'CASH' AND y.source = 'DELIVERY' AND y.status = 'SUCCESS'`);
  const drawerId = (await terminalTillId(tx, ctx))!;
  const names = await tillNames(tx, branchId);
  const moved = rows.filter(r => r.drawerId !== drawerId);
  const receivedBy = { drawerId, name: names.get(drawerId), cash: sum(rows, r => r.amount) };
  if (!moved.length) return receivedBy;
  const session = await tx.posDrawerSession.findFirst({ where: { branchId, drawerId, closedAt: null } });
  if (!session || moved.some(r => dayOf(r.businessDate) !== dayOf(session.businessDate))) return targetClosed();
  await tx.$executeRaw(Prisma.sql`UPDATE pos_ticket_payments SET drawer_session_id = ${session.id}::uuid, drawer_id = ${drawerId}::uuid
    WHERE account_id = ${accountId}::uuid AND id IN (${Prisma.join(moved.map(r => Prisma.sql`${r.id}::uuid`))})`);
  const from = [...new Set(moved.map(r => r.drawerId))].map(id => ({ drawerId: id, name: names.get(id), amount: sum(moved.filter(r => r.drawerId === id), r => r.amount) }));
  await tx.posCashMovement.create({ data: { accountId, branchId, sessionId: session.id, memberId: ctx.membershipId, actor: ctx.staffName, kind: 'COURIER',
    amount: sum(moved, r => r.amount), reason: shift.name, reference: shift.id, detail: { from } } });
  return receivedBy;
}
