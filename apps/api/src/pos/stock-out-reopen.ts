/**
 * M20: tükendi işaretinin kendiliğinden kalkması. Panelden işaretlerken
 * "bugün şu saatte" ya da "yarın şu saatte" seçilir; saat şubenin saat
 * dilimiyle yorumlanır ve UTC an olarak saklanır. Zamanı gelen işaret
 * zamanlayıcıyla (bütün kasalara `menu` olayı) ve satış paketi okunurken
 * (zamanlayıcı kapalı olsa da kasa yeniden açılmış ürünü görür) kalkar.
 */
import { BadRequestException } from '@nestjs/common';

import { audit } from '../audit/audit';
import { addDays, formatHm, localClock, parseHm, zonedInstant } from '../common/clock';
import type { Tx } from '../db/prisma.service';
import { tmsg } from '../i18n/msg';
import { lockStockOuts } from './stock-out-locks';

/** "SS:DD" saatinin bugün ya da yarın şube saatiyle karşılığı. Geçmişte kalan an reddedilir. */
export function reopenInstant(now: Date, timeZone: string, time: string, tomorrow: boolean): Date {
  const minute = parseHm(time);
  if (minute === null) throw new BadRequestException('Açılış saati SS:DD biçiminde olmalı.');
  const { day } = localClock(now, timeZone);
  const at = zonedInstant(tomorrow ? addDays(day, 1) : day, minute, timeZone);
  if (at.getTime() <= now.getTime()) throw new BadRequestException(tmsg('Bugün {minute} geçti; "yarın" seçin ya da daha geç bir saat girin.', { minute: formatHm(minute) }));
  return at;
}

/**
 * Zamanı gelen işaretleri kaldırır ve işlem kaydına "kendiliğinden" diye
 * yazar. Hesap bağlamında çağrılır; dönen şubelere `menu` olayı gönderilmelidir.
 */
export async function expireStockOuts(tx: Tx, accountId: string, where: { branchId?: string } = {}, now = new Date()): Promise<string[]> {
  const due = await tx.posStockOut.findMany({ where: { ...where, reopenAt: { lte: now } }, select: { id: true, branchId: true, menuItemId: true, optionId: true, name: true, reopenAt: true } });
  // Satışla aynı sırada kilitlenir; tek tek silmek ürünleri rastgele sırada tutardı.
  await lockStockOuts(tx, due.map((r) => r.id));
  const branches = new Set<string>();
  for (const row of due) {
    // Aynı anda elle açılan ya da yeniden işaretlenen kaydı ikinci kez silme.
    const { count } = await tx.posStockOut.deleteMany({ where: { id: row.id, reopenAt: row.reopenAt } });
    if (!count) continue;
    branches.add(row.branchId);
    await audit(tx, { accountId }, {
      action: 'pos.stock_back',
      entityType: row.menuItemId ? 'PosMenuItem' : 'PosOption',
      entityId: row.menuItemId ?? row.optionId!,
      meta: { branchId: row.branchId, name: row.name, by: 'Zamanlı açılış', from: 'schedule', reopenAt: row.reopenAt },
    });
  }
  return [...branches];
}
