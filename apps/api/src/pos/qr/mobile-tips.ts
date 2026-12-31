import { BadRequestException } from '@nestjs/common';

import type { Tx } from '../../db/prisma.service';
import { tmsg } from '../../i18n/msg';
import { mobilePayFromEnv } from '../../mobile-app/mobile-pay';
import { effectiveSettings, mobileTipValues } from '../settings';

/**
 * Yalnız sepet önizlemesi. Adisyon ve ödeme tutarı değişmez.
 * `tips` eski istemcinin bildiği yüzde listesidir; tutar biçiminde hiç dönmez
 * (eski ekran olmayan yüzdeyi yazmasın). Yeni istemci `tipOptions` okur.
 */
export async function mobileTipOptions(tx: Tx, scope: { accountId: string; businessId: string }, total: number) {
  return optionsFor(await tipSettings(tx, scope), total);
}

type TipSettings = ReturnType<typeof effectiveSettings>['values'];

async function tipSettings(tx: Tx, { accountId, businessId }: { accountId: string; businessId: string }) {
  const row = await tx.posSettings.findFirst({ where: { accountId, businessId }, select: { settings: true } });
  return effectiveSettings({ business: row?.settings }).values;
}

interface TipChoices { tips?: { percent: number; amount: number }[]; tipOptions?: { kind: TipSettings['mobileTipKind']; options: { value: number; amount: number }[]; default: number | null } }

function optionsFor(values: TipSettings, total: number): TipChoices {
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

/** Uygulamadan ödemede bahşiş alınır mı: işletme önerileri açtı, bahşişi kapatmadı ve ödeme sağlayıcısı var. */
const payable = (values: TipSettings) => values.mobileTips && values.tipsEnabled && mobilePayFromEnv().driver !== 'NONE';

/** `appTips`: üye "Uygulamadan öde" seçtiyse karttan hesapla birlikte çekilecek seçenekler. */
export async function appTipOptions(tx: Tx, scope: { accountId: string; businessId: string }, total: number) {
  const values = await tipSettings(tx, scope);
  const { tipOptions } = payable(values) ? optionsFor(values, total) : ({} as TipChoices);
  return tipOptions ? { appTips: tipOptions } : {};
}

/** Para çekilmeden önce: bahşiş hesabı da önerilen en büyük tutarı da aşamaz. */
export async function checkAppTip(tx: Tx, scope: { accountId: string; businessId: string }, tip: number, bill: number) {
  if (!tip) return;
  const values = await tipSettings(tx, scope);
  if (!payable(values)) throw tipOff();
  const offered = optionsFor(values, bill).tipOptions?.options.map((o) => o.amount) ?? [];
  if (tip > Math.max(bill, ...offered)) throw new BadRequestException({ statusCode: 400, code: 'APP_TIP_LIMIT', message: tmsg('Bahşiş hesap tutarını aşamaz.') });
}

export const tipOff = () => new BadRequestException({ statusCode: 400, code: 'APP_TIP_OFF', message: tmsg('Bu ödemede bahşiş alınmıyor. Bahşişi kaldırıp yeniden deneyin.') });
