/**
 * Dış yazma isteğinin tekrar koruması (`Idempotency-Key`). Kayıt, yenileme
 * zincirinin ilk anahtarı adına durur: anahtar yenilenince geciken istek ikinci
 * kez yazılmaz. Yalnız eşleştirmedir; yetki her zaman isteği getiren anahtarındır.
 */
import { ConflictException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

import type { Tx } from '../db/prisma.service';
import type { ApiKeyContext } from './api-key.guard';

type Key = Pick<ApiKeyContext, 'accountId' | 'keyId' | 'rootKeyId'>;

/** Aynı istek aynı anda iki kez gelirse ikincisi ilkinin yanıtını bekler. Daha önce yazılmadıysa null. */
export async function replayOf<T>(tx: Tx, key: Key, requestId: string, hash: string): Promise<T | null> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`api-write:${key.rootKeyId}:${requestId}`}, 0))`;
  // Eskiden kayıt isteği getiren anahtarın adına yazılırdı: önce kendi kaydı, sonra zincirin öteki anahtarları.
  const [old] = await tx.$queryRaw<{ body_hash: string; response: unknown }[]>`
    WITH RECURSIVE chain AS (
      SELECT id FROM api_keys WHERE account_id = ${key.accountId}::uuid AND id = ${key.rootKeyId}::uuid
      UNION SELECT k.id FROM api_keys k JOIN chain c ON k.rotated_from_id = c.id WHERE k.account_id = ${key.accountId}::uuid
    )
    SELECT r.body_hash, r.response FROM api_write_requests r JOIN chain c ON c.id = r.key_id
    WHERE r.account_id = ${key.accountId}::uuid AND r.request_id = ${requestId}
    ORDER BY r.key_id = ${key.keyId}::uuid DESC, r.key_id = ${key.rootKeyId}::uuid DESC, r.created_at LIMIT 1`;
  if (!old) return null;
  if (old.body_hash !== hash) {
    throw new ConflictException({ statusCode: 409, code: 'IDEMPOTENCY_CONFLICT', message: 'Bu Idempotency-Key başka bir istekte kullanıldı; yeni istek için yeni değer gönderin.' });
  }
  return old.response as T;
}

export const rememberRequest = (tx: Tx, key: Key, requestId: string, bodyHash: string, response: Prisma.InputJsonObject) =>
  tx.apiWriteRequest.create({ data: { accountId: key.accountId, keyId: key.rootKeyId, requestId, bodyHash, response } });
