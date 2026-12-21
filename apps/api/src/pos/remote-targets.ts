import { NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';
import type { Tx } from '../db/prisma.service';
import type { TicketCommandDto } from './pos.dto';
import { paymentSums, refundablePayments } from './payments';
import { approvalError } from './remote-policy';
import { TWO_TICKET_COMMANDS, undoPeer } from './ticket-ops';
import { tmsg } from '../i18n/msg';

type Scope = { accountId: string; branchId: string };
const changed = () => approvalError(409, 'targets_changed', tmsg('Talebin hedefi değişti.'));
const missing = () => new NotFoundException('Adisyon veya masa bulunamadı.');

/** Sürüm artırmayan ödeme ve cihaz güncellemeleri de karşılaştırılır.
 * Banka işlem kimlikleri ve iade dağılımları karta taşınmaz. */
export function fingerprint(value: unknown) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

const include = {
  lines: { where: { removedAt: null }, orderBy: { id: 'asc' } },
  payments: { orderBy: { id: 'asc' } },
  refunds: { orderBy: { seq: 'asc' }, select: { id: true, lines: true, amount: true, payments: true } },
  table: { select: { name: true } },
} satisfies Prisma.PosTicketInclude;

type Ticket = Prisma.PosTicketGetPayload<{ include: typeof include }>;

function state(t: Ticket) {
  return [t.id, t.version, t.status, t.tableId, t.total, t.paidTotal, t.refundedTotal, t.discountTotal,
    t.lines, t.payments, t.refunds];
}

/** Komut ve geri alma aynı hedefi kullanmalı. Masa boşken istenen taşıma
 * daha sonra o masada açılmış bir adisyona yönlendirilemez. */
export async function approvalTargets(tx: Tx, scope: Scope, ticketId: string, command: TicketCommandDto) {
  const { accountId, branchId } = scope;
  const where = { accountId, branchId };
  let targetId = TWO_TICKET_COMMANDS.has(command.type) ? command.targetTicketId : undefined;
  let tableId = command.type === 'MOVE_TABLE' || (command.type === 'MOVE_LINES' && !targetId) ? command.tableId : undefined;
  if (command.type === 'UNDO_MOVE') {
    targetId = await undoPeer(tx, ticketId, command.eventId) ?? undefined;
    if (!targetId && command.eventId) {
      const event = await tx.posTicketEvent.findFirst({ where: { accountId, id: command.eventId, ticketId, type: 'MOVE_TABLE' }, select: { payload: true } });
      tableId = (event?.payload as { from?: { tableId?: string } } | null)?.from?.tableId;
    }
  }
  const occupants = () => tx.posTicket.findMany({
    where: { ...where, tableId, status: 'OPEN', id: { not: ticketId } },
    select: { id: true, version: true }, orderBy: { id: 'asc' },
  });
  let open = tableId ? await occupants() : [];
  if (tableId && command.type === 'MOVE_LINES') {
    if (open.length > 1) throw approvalError(409, 'POS_TARGET_AMBIGUOUS', tmsg('Hedef adisyonu seçin.'));
    targetId = open[0]?.id;
  }
  if (targetId === ticketId) throw changed();
  const ids = targetId ? [ticketId, targetId] : [ticketId];
  const keys = Prisma.join(ids.map(id => Prisma.sql`${id}::uuid`));
  await tx.$queryRaw`SELECT id FROM pos_tickets WHERE account_id = ${accountId}::uuid AND branch_id = ${branchId}::uuid
    AND id IN (${keys}) ORDER BY id FOR UPDATE`;
  await tx.$queryRaw`SELECT p.id FROM pos_ticket_payments p JOIN pos_tickets t ON p.ticket_id = t.id AND p.account_id = t.account_id
    WHERE t.account_id = ${accountId}::uuid AND t.branch_id = ${branchId}::uuid AND t.id IN (${keys}) ORDER BY p.id FOR UPDATE OF p`;
  // İade belgesindeki cihaz sonucu adisyon işleminden sonra da yazılabilir.
  await tx.$queryRaw`SELECT id FROM pos_refunds WHERE account_id = ${accountId}::uuid AND branch_id = ${branchId}::uuid
    AND ticket_id IN (${keys}) ORDER BY id FOR UPDATE`;
  const fiscal = await tx.$queryRaw`SELECT ticket_id, state, number, device_id, version, updated_at FROM pos_fiscal_tickets
    WHERE account_id = ${accountId}::uuid AND branch_id = ${branchId}::uuid AND ticket_id IN (${keys}) ORDER BY ticket_id FOR UPDATE`;
  const tickets = await tx.posTicket.findMany({ where: { ...where, id: { in: ids } }, include });
  const ticket = tickets.find(t => t.id === ticketId);
  const target = tickets.find(t => t.id === targetId);
  if (!ticket || (targetId && !target)) throw missing();
  if (command.type === 'REOPEN' || command.type === 'UNDO_MERGE') {
    tableId = (command.type === 'REOPEN' ? ticket : target)?.tableId ?? undefined;
    if (tableId) open = await occupants();
  }
  const method = command.type === 'PAYMENT_EDIT' && command.paymentMethodId
    ? await tx.$queryRaw`SELECT id, name, kind, provider, terminal_type, updated_at FROM pos_payment_methods
      WHERE account_id = ${accountId}::uuid AND business_id = ${ticket.businessId}::uuid AND id = ${command.paymentMethodId}::uuid
      AND archived_at IS NULL FOR SHARE` : null;
  let tableName: string | undefined;
  if (tableId) {
    const table = await tx.posTable.findFirst({ where: { ...where, id: tableId, archivedAt: null, area: { archivedAt: null } }, select: { name: true } });
    if (!table) throw missing();
    tableName = table.name;
    for (const id of [...new Set([ticket.tableId, tableId].filter(Boolean))].sort()) {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'pos-table:' + id}, 0))`;
    }
    if (fingerprint(open) !== fingerprint(await occupants())) throw changed();
  }
  const sums = paymentSums(ticket.payments);
  return {
    ticket,
    // Mali denetim ve ödeme motoru da aynı adisyon kimliğini görür.
    command: { ...command, targetTicketId: targetId },
    snapshot: {
      targetVersion: target?.version, targetNumber: target?.number, targetTable: tableName ?? target?.table?.name,
      targetTotal: target?.total, paid: sums.paid, pending: sums.pending,
      refunded: ticket.refundedTotal, refundable: refundablePayments(ticket).left,
      fingerprint: fingerprint([state(ticket), target && state(target), tableId, tableName, open, method, fiscal]),
    },
  };
}

export function assertUnchanged(saved: { fingerprint?: string }, current: { fingerprint: string }) {
  // Eski sürümde ödemelerin durumları kaydedilmedi. Yeniden talep gerekir.
  if (saved.fingerprint !== current.fingerprint) throw changed();
}
