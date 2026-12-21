import type { Tx } from '../db/prisma.service';
import { t } from '../i18n/dictionary';
import type { Lang } from '../i18n/language';
import { memberAccesses } from '../notifications/recipients';
import type { NotificationsService } from '../notifications/notifications.service';
import { balanceOf } from './ai-ledger';
import { shouldWarn } from './credits';
import { recipientsByLanguage } from '../sales/notify-language';

// Read the marker after obtaining the wallet lock. Setup and chat share one
// monthly notification, even if the provider requests finish concurrently.
export async function warnIfLow(tx: Tx, accountId: string, now: Date, notifications: NotificationsService) {
  const settings = await tx.aiSettings.findUnique({
    where: { accountId }, select: { warnPercent: true, warnedPeriod: true },
  }) ?? { warnPercent: 20, warnedPeriod: null };
  if (!settings.warnPercent) return;
  const bal = await balanceOf(tx, now, settings.warnPercent, 'settled');
  if (!shouldWarn(bal, bal.monthly.granted, settings.warnPercent, settings.warnedPeriod, bal.period)) return;
  await tx.aiSettings.upsert({
    where: { accountId },
    create: { accountId, warnedPeriod: bal.period },
    update: { warnedPeriod: bal.period },
  });
  const managers = (await memberAccesses(tx, accountId, true)).filter((a) => a.has('AI_MANAGE')).map((a) => a.membershipId);
  // Her yönetici kendi dilinde: dil başına bir bildirim.
  for (const [lang, group] of await recipientsByLanguage(tx, accountId, managers)) {
    const text = creditAlertText(lang, bal.exhausted, bal.balance, bal.monthly.granted);
    await notifications.notify(tx, accountId, {
      kind: bal.exhausted ? 'AI_CREDITS_EXHAUSTED' : 'AI_CREDITS_LOW',
      title: text.title,
      body: text.body,
      entityType: 'ACCOUNT',
      entityId: accountId,
      link: '/panel/yapay-zeka?sekme=kredi',
      recipients: group,
    });
  }
}

/** Kredi uyarısı metni, alıcının dilinde (Türkçe metin eskisiyle aynı). */
export function creditAlertText(lang: Lang, exhausted: boolean, balance: number, granted: number): { title: string; body: string } {
  return exhausted
    ? {
        title: t(lang, 'Yapay zekâ kredisi bitti'),
        body: t(lang, 'Bu ayın kredisi bitti. Hazır sorular çalışmaya devam eder; serbest soru ve belge okuma ay başında açılır.'),
      }
    : {
        title: t(lang, 'Yapay zekâ kredisi azaldı'),
        body: t(lang, 'Bu ay {kalan} kredi kaldı (aylık {aylik}). Kişi başı sınırı Yapay zekâ > Ayarlar sayfasından düzenleyebilirsiniz.', { kalan: balance, aylik: granted }),
      };
}
