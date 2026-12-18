import type { Tx } from '../db/prisma.service';
import { memberAccesses } from '../notifications/recipients';
import type { NotificationsService } from '../notifications/notifications.service';
import { balanceOf } from './ai-ledger';
import { shouldWarn } from './credits';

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
  await notifications.notify(tx, accountId, {
    kind: bal.exhausted ? 'AI_CREDITS_EXHAUSTED' : 'AI_CREDITS_LOW',
    title: bal.exhausted ? 'Yapay zekâ kredisi bitti' : 'Yapay zekâ kredisi azaldı',
    body: bal.exhausted
      ? 'Bu ayın kredisi bitti. Hazır sorular çalışmaya devam eder; serbest soru ve belge okuma ay başında açılır.'
      : `Bu ay ${bal.balance} kredi kaldı (aylık ${bal.monthly.granted}). Kişi başı sınırı Yapay zekâ > Ayarlar sayfasından düzenleyebilirsiniz.`,
    entityType: 'ACCOUNT',
    entityId: accountId,
    link: '/panel/yapay-zeka?sekme=kredi',
    recipients: managers,
  });
}
