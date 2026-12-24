/** Adisyonun zil ya da işaretçi numarası: kasa ve kiosk aynı kuralı ve aynı kilidi kullanır. */
import type { Tx } from '../db/prisma.service';

export const CALL_NUMBER_MAX = 12;
export const CALL_NUMBER = /^[0-9A-Za-zÇĞİÖŞÜçğıöşü-]{1,12}$/;

/**
 * Numarayı kullanan açık adisyon ("a7" ile "A7" aynı numaradır). `lock` işlem bitene
 * kadar şubede numara vermeyi sıraya sokar: kasa ve kiosk aynı numarayı aynı anda alamaz.
 */
export async function callNumberClash(tx: Tx, branchId: string, value: string, opts: { lock: boolean; exceptTicketId?: string }) {
  if (opts.lock) await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'pos-call-number:' + branchId},0))`;
  return tx.posTicket.findFirst({
    where: { branchId, status: 'OPEN', callNumber: { equals: value, mode: 'insensitive' }, ...(opts.exceptTicketId ? { id: { not: opts.exceptTicketId } } : {}) },
    select: { number: true },
  });
}
