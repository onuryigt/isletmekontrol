/**
 * Yanıtı kaybolan isteğin tekrarı: puan hediyesi, hediye kodu ve uygulama ödemesi.
 * Sözleşme kasa ve stok uçlarınınkiyle aynıdır (docs/sozlesme/musteri-odeme-tekrar.md): istek
 * `clientRequestId` taşır; aynı kimlik ve aynı içerik ilk kaydı `duplicate: true` ile döndürür,
 * başka içerik, üye ya da hesap 409 REQUEST_ID_REUSED alır. Kimlik, kaydın birincil anahtarıdır:
 * reddedilen istek kayıt bırakmadığı için kimliği de tüketmez.
 */
import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import type { Tx } from '../db/prisma.service';
import { lockRow } from '../db/row-lock';
import { tmsg } from '../i18n/msg';

export function requestReused(): never {
  throw new ConflictException({
    statusCode: 409,
    code: 'REQUEST_ID_REUSED',
    message: tmsg('Bu istek kimliği daha önce başka bir kayıtta kullanılmış. Kayıtları kontrol edin; işlem yoksa yeniden girin.'),
  });
}

/** Aynı anda gelen ikinci istek burada birincinin bitmesini bekler. Dönüş: küçük harfe çevrilmiş kimlik (yoksa undefined). */
export async function lockRequest(tx: Tx, raw: string | null | undefined): Promise<string | undefined> {
  const id = raw?.toLowerCase();
  if (id) await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'mobil-istek:' + id}, 0))`;
  return id;
}

/** Kimlik başka hesapta kullanılmışsa görünmez; birincil anahtar reddeder ve işlem bütünüyle geri alınır. */
export async function refuseReused<T>(work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002' && ['MobilePointGift', 'MobileGiftRedemption', 'MobilePayment', 'MobilePaymentRefund', 'PosComplaint'].includes(String(e.meta?.modelName))) requestReused();
    throw e;
  }
}

/** Bakiyeyi değiştiren işlem üyeleri hep aynı sırayla kilitler: karşılıklı hediye birbirini kilitlemez, bakiye ve sınır kilitten sonra okunur. */
export async function lockMembers(tx: Tx, ...ids: string[]) {
  for (const id of [...new Set(ids)].sort()) await lockRow(tx, 'loyalty_members', id);
}
