import type { Tx } from '../db/prisma.service';

/** Kişinin bekleyen telefona bağlama bağlantısını geçersiz kılar (pasife alma, işten çıkış, yeni bağlantı). */
export async function revokePhoneLinks(tx: Tx, membershipId: string): Promise<number> {
  return (await tx.memberPhoneLink.updateMany({ where: { membershipId, usedAt: null, revokedAt: null }, data: { revokedAt: new Date() } })).count;
}
