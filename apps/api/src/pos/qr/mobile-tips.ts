import type { Tx } from '../../db/prisma.service';
import { effectiveSettings, mobileTipValues } from '../settings';

/**
 * Yalnız sepet önizlemesi. Adisyon ve ödeme tutarı değişmez.
 * `tips` eski istemcinin bildiği yüzde listesidir; tutar biçiminde hiç dönmez
 * (eski ekran olmayan yüzdeyi yazmasın). Yeni istemci `tipOptions` okur.
 */
export async function mobileTipOptions(tx: Tx, scope: { accountId: string; businessId: string }, total: number) {
  const { accountId, businessId } = scope;
  const row = await tx.posSettings.findFirst({ where: { accountId, businessId }, select: { settings: true } });
  const { values } = effectiveSettings({ business: row?.settings });
  if (!values.mobileTips) return {};
  const percent = values.mobileTipKind === 'PERCENT';
  const options = mobileTipValues(values)
    .map((value) => ({ value, amount: percent ? Math.floor((total * value + 50) / 100) : value }))
    .filter((o) => o.amount > 0);
  if (!options.length) return {};
  const chosen = options.find((o) => o.value === values.mobileTipDefault);
  return {
    ...(percent ? { tips: options.map((o) => ({ percent: o.value, amount: o.amount })) } : {}),
    tipOptions: { kind: values.mobileTipKind, options, default: chosen?.value ?? null },
  };
}
