/**
 * Sadakat ödül kodu (SMS): panelde kullandırma ve satış ekranında ödeme aynı
 * kuralı kullanır. Kod satırı kilitlenip yeniden okunur; 5 yanlış denemeden
 * sonra doğru kod da geçmez. Hata fırlatılmaz, döndürülür: sayaç kalmalıdır.
 */
import { BadRequestException } from '@nestjs/common';

import type { Tx } from '../db/prisma.service';
import { lockRow } from '../db/row-lock';
import { codeMatches } from '../phone/phone-code';

export const MAX_CODE_ATTEMPTS = 5;

const codeExpired = () => new BadRequestException({ statusCode: 400, code: 'CODE_EXPIRED', message: 'Kodun süresi doldu ya da kod istenmedi. Yeni kod gönderin.' });

/** Kodu dener; doğruysa kaydın kimliği döner (kod henüz harcanmaz). */
export async function checkRedeemCode(tx: Tx, memberId: string, code: string): Promise<{ id: string } | Error> {
  const last = await tx.loyaltyRedeemCode.findFirst({ where: { memberId, usedAt: null }, orderBy: { createdAt: 'desc' }, select: { id: true } });
  if (last) await lockRow(tx, 'loyalty_redeem_codes', last.id);
  const row = last && (await tx.loyaltyRedeemCode.findUnique({ where: { id: last.id } }));
  if (!row || row.usedAt || row.expiresAt < new Date()) return codeExpired();
  if (row.attempts >= MAX_CODE_ATTEMPTS) return new BadRequestException({ statusCode: 400, code: 'CODE_LOCKED', message: 'Çok fazla yanlış deneme. Yeni kod gönderin.' });
  const digits = code.replace(/\D/g, '');
  if (!/^\d{6}$/.test(digits) || !codeMatches(row.id, digits, row.codeHash)) {
    await tx.loyaltyRedeemCode.update({ where: { id: row.id }, data: { attempts: { increment: 1 } } });
    return new BadRequestException({ statusCode: 400, code: 'WRONG_CODE', message: 'Kod yanlış.' });
  }
  return { id: row.id };
}

/** Doğrulanmış kodu harcar; aynı kod iki işlemde kullanılamaz. */
export async function spendRedeemCode(tx: Tx, memberId: string, id: string | undefined): Promise<true | Error> {
  const spent = id ? await tx.loyaltyRedeemCode.updateMany({ where: { id, memberId, usedAt: null }, data: { usedAt: new Date() } }) : { count: 0 };
  if (spent.count !== 1) return codeExpired();
  await markPhoneVerified(tx, memberId, (await tx.loyaltyRedeemCode.findUniqueOrThrow({ where: { id }, select: { createdAt: true } })).createdAt);
  return true;
}

/**
 * Üye telefonuna gelen kodu girdi: numara onundur. Kod istendikten sonra numara değiştiyse kod eski
 * numaraya gitmiştir, yeni numara doğrulanmış sayılmaz.
 */
export async function markPhoneVerified(tx: Tx, memberId: string, codeSentAt: Date) {
  // Numarayı değiştiren işlem beklenir; eski numara kaydı ancak ondan sonra görünür.
  await lockRow(tx, 'loyalty_members', memberId);
  if (await tx.loyaltyMemberPhone.count({ where: { memberId, until: { gte: codeSentAt } } })) return;
  await tx.loyaltyMember.updateMany({ where: { id: memberId, phoneHash: { not: null }, deletedAt: null }, data: { phoneVerifiedAt: new Date() } });
}
