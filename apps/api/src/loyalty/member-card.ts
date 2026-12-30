/**
 * Üyenin hediye kartı: üye kart koduyla açılan ya da telefonu üyenin telefonu olan kart.
 * Kart bakiyesi üyeden bağımsızdır; burada yalnız kişisel bilgi üyeyi izler.
 */
import type { LoyaltyMember } from '@prisma/client';

import type { Tx } from '../db/prisma.service';
import { lockCards } from '../pos/gift-cards/gift-card-db';

type Owner = Pick<LoyaltyMember, 'businessId' | 'code' | 'phone'>;

/** Kasa önce kartı, sonra üyeyi kilitler; bu yüzden üye satırı kilitlenmeden önce çağrılır. */
export async function lockMemberCards(tx: Tx, m: Owner): Promise<{ id: string; number: string }[]> {
  const rows = await tx.posGiftCard.findMany({ where: { businessId: m.businessId, OR: [{ number: m.code }, ...(m.phone ? [{ phone: m.phone }] : [])] }, select: { id: true } });
  return lockCards(tx, rows.map((r) => r.id));
}

/** Eski telefona giden onay kodu, telefon değişince geçmez. */
export async function setCardOwner(tx: Tx, ids: string[], data: { phone: string | null; holderName?: null }) {
  if (!ids.length) return;
  await tx.posGiftCard.updateMany({ where: { id: { in: ids } }, data });
  await tx.posGiftCardCode.updateMany({ where: { cardId: { in: ids }, usedAt: null }, data: { usedAt: new Date() } });
}
