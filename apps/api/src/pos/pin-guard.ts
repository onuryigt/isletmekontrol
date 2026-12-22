/**
 * Personel PIN'inin ortak deneme kuralı: 5 hatalı denemede PIN 15 dakika
 * kilitlenir. Adla giriş, yerinde onay ve personel puanıyla ödeme aynı
 * sayacı kullanır.
 *
 * Kilit sırası: hesabın PIN kilidi (`pin-assign`) → terminal → PIN. PIN satırını kilitleyen işlem adisyon ya da
 * kasa satırı kilitlemez; adisyon işlemi de PIN denemez (PIN önce, ayrı
 * işlemde doğrulanır).
 */
import type { PosStaffPin } from '@prisma/client';

import { audit } from '../audit/audit';
import { verifyPassword } from '../auth/password';
import type { Tx } from '../db/prisma.service';
import { lockRow } from '../db/row-lock';
import { PIN_LOCK_MS, PIN_MAX_FAILS } from './pin';

/** Kişinin PIN satırını kilitler ve güncel halini döner; PIN yoksa null. */
export async function lockPin(tx: Tx, membershipId: string): Promise<PosStaffPin | null> {
  const p = await tx.posStaffPin.findUnique({ where: { membershipId }, select: { id: true } });
  if (!p) return null;
  await lockRow(tx, 'pos_staff_pins', p.id);
  return tx.posStaffPin.findUnique({ where: { membershipId } });
}

export const pinLockedUntil = (p: Pick<PosStaffPin, 'lockedUntil'>, now: number): Date | null => (p.lockedUntil && p.lockedUntil.getTime() > now ? p.lockedUntil : null);

/**
 * `lockPin` ile kilitlenmiş ve kilitli olmadığı görülmüş PIN'i dener, sonucu
 * sayaca (kilitlenirse denetim kaydına) yazar. Çağıran hatayı işlem bittikten sonra fırlatır.
 */
export async function tryPin(tx: Tx, p: PosStaffPin, pin: string, now: number, meta: { terminalId: string | null; approval?: true; payment?: true }): Promise<{ ok: true } | { ok: false; attemptsLeft: number; lockedUntil: Date | null }> {
  if (await verifyPassword(pin, p.pinHash)) {
    await tx.posStaffPin.update({ where: { id: p.id }, data: { failedAttempts: 0, lockedUntil: null, lastUsedAt: new Date(now) } });
    return { ok: true };
  }
  const fails = p.failedAttempts + 1;
  const lockedUntil = fails >= PIN_MAX_FAILS ? new Date(now + PIN_LOCK_MS) : null;
  await tx.posStaffPin.update({ where: { id: p.id }, data: { failedAttempts: lockedUntil ? 0 : fails, lockedUntil } });
  if (lockedUntil) await audit(tx, { accountId: p.accountId }, { action: 'pos.pin_locked', entityType: 'Membership', entityId: p.membershipId, meta });
  return { ok: false, attemptsLeft: PIN_MAX_FAILS - fails, lockedUntil };
}
