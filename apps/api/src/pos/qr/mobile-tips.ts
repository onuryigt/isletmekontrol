import type { Tx } from '../../db/prisma.service';
import { effectiveSettings } from '../settings';

/** Yalnız sepet önizlemesi. Adisyon ve ödeme tutarı değişmez. */
export async function mobileTipOptions(tx: Tx, scope: { accountId: string; businessId: string }, total: number) {
  const { accountId, businessId } = scope;
  const row = await tx.posSettings.findFirst({ where: { accountId, businessId }, select: { settings: true } });
  const { mobileTips, tipPresets } = effectiveSettings({ business: row?.settings }).values;
  return mobileTips ? tipPresets.map(percent => ({ percent, amount: Math.floor((total * percent + 50) / 100) })).filter(t => t.amount > 0) : [];
}
