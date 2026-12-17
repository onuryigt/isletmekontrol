import type { PosTerminal } from '@prisma/client';

type Queue = Pick<PosTerminal, 'pairedAt'|'queueReportedAt'|'queuePending'|'queuePayments'|'queueOldestAt'>;

// A terminal can be assigned to another device. A report is only evidence
// for the pairing that sent it. Never expose cash amounts to platform support.
export function terminalQueue(t: Queue, now = new Date()) {
  const reportedAt = t.queueReportedAt;
  if (!reportedAt || !t.pairedAt || reportedAt < t.pairedAt || reportedAt > now) return null;
  const oldestAt = t.queuePending && t.queueOldestAt && t.queueOldestAt <= reportedAt ? t.queueOldestAt : null;
  return { reportedAt, pending: t.queuePending, payments: t.queuePayments, oldestAt };
}
