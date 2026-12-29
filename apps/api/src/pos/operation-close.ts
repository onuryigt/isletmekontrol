/**
 * Sonucu bilinmeyen fişsiz iade ve adisyonsuz zayinin kapatılması. Kapanış işlem kaydına yazılır;
 * yazan uç ve kapatan uç aynı kilidi aldığı için bir kimlik ya yazılır ya kapanır.
 */
import { ConflictException } from '@nestjs/common';

import type { Tx } from '../db/prisma.service';
import { tmsg } from '../i18n/msg';

export const OP_CLOSED = 'pos.op_closed';
/** Yolda kalan istek bundan geç gelemez; aramayı da kısa tutar. */
const CLOSED_MS = 7 * 86_400_000;

export const lockOperation = (tx: Tx, accountId: string, clientOpId: string) =>
  tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`pos-open:${accountId}:${clientOpId.toLowerCase()}`}, 0))`;

export const operationClosed = async (tx: Tx, accountId: string, clientOpId: string): Promise<boolean> =>
  !!(await tx.auditLog.findFirst({
    where: { accountId, createdAt: { gte: new Date(Date.now() - CLOSED_MS) }, action: OP_CLOSED, entityId: clientOpId.toLowerCase() },
    select: { id: true },
  }));

export async function assertOperationOpen(tx: Tx, accountId: string, clientOpId: string): Promise<void> {
  if (await operationClosed(tx, accountId, clientOpId)) {
    throw new ConflictException({ statusCode: 409, code: 'POS_OPERATION_CLOSED', message: tmsg('Bu işlem kaydedilmeden kapatılmış. Gerekiyorsa yeniden girin.') });
  }
}
