/**
 * Kasada yanlış kod sınırı: kupon kodu ve hediye kartı numarası deneyerek
 * bulunmasın. Sayaç veritabanındadır, ikisi aynı sayacı kullanır ve bütün
 * sunucular aynı sayacı görür. Sayan işlem hata fırlatmamalı, döndürmelidir.
 */
import { HttpException, HttpStatus } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import type { Tx } from '../db/prisma.service';
import { tmsg } from '../i18n/msg';
import type { StaffCtx } from './pos-auth.service';

const MISS_LIMIT = 10;
const MISS_WINDOW_MS = 10 * 60_000;

type Actor = Pick<StaffCtx, 'accountId' | 'terminalId' | 'membershipId'>;
const actorId = (ctx: Actor) => ctx.terminalId || ctx.membershipId;
const windowStart = () => new Date(Date.now() - MISS_WINDOW_MS);

export const tooManyCodes = () => new HttpException({ statusCode: 429, code: 'POS_COUPON_LOCKED', message: tmsg('Çok fazla yanlış kod girildi. 10 dakika sonra yeniden deneyin.') }, HttpStatus.TOO_MANY_REQUESTS);

export async function codeLocked(tx: Tx, ctx: Actor): Promise<boolean> {
  const row = await tx.posCouponMiss.findUnique({ where: { accountId_actorId: { accountId: ctx.accountId, actorId: actorId(ctx) } } });
  return !!row && row.count >= MISS_LIMIT && row.windowStartedAt > windowStart();
}

/** Yanlış kodu sayar; sınır bu denemeyle aşıldıysa true. */
export async function countWrongCode(tx: Tx, ctx: Actor): Promise<boolean> {
  const since = windowStart();
  // Tek cümle: aynı anda gelen yanlış kodlar birbirini ezmez, sınırı aşan da kilitli sayılır.
  const [miss] = await tx.$queryRaw<{ count: number }[]>(Prisma.sql`
    INSERT INTO pos_coupon_misses AS m (account_id, actor_id, count, window_started_at)
    VALUES (${ctx.accountId}::uuid, ${actorId(ctx)}::uuid, 1, ${new Date()})
    ON CONFLICT (account_id, actor_id) DO UPDATE SET
      count = CASE WHEN m.window_started_at > ${since} THEN LEAST(m.count, ${MISS_LIMIT}) + 1 ELSE 1 END,
      window_started_at = CASE WHEN m.window_started_at > ${since} THEN m.window_started_at ELSE EXCLUDED.window_started_at END
    RETURNING count`);
  return miss.count > MISS_LIMIT;
}
