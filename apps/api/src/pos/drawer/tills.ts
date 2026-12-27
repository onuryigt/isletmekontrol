/**
 * Açık kasanın durumu: iş günü bitti mi, süre sınırı aşıldı mı, bildirim
 * zamanı geldi mi. Ekran, panel özeti, ana sayfa ve zamanlayıcı aynı kuralı kullanır.
 */
import type { PosDrawer } from '@prisma/client';

import type { Tx } from '../../db/prisma.service';
import { dayOf } from '../../finance/finance';
import { businessToday, dayEnd, type FinBranch } from '../../finance/finance-common';
import { tmsg } from '../../i18n/msg';

/** Şubenin tek kasası; ekranda ve bildirimde bu adla yazılır. */
export const MAIN_TILL = tmsg('Ana kasa');

/** Şubenin kasası; ilk istendiğinde oluşur. Yazım belli bir tekil anahtara bağlı değildir: şubeye ikinci kasa ekleyen geçiş bu sürüm açıkken çalışabilir. */
export async function mainTill(tx: Tx, scope: { accountId: string; branchId: string }): Promise<PosDrawer> {
  const where = { branchId: scope.branchId };
  const found = await tx.posDrawer.findFirst({ where });
  if (found) return found;
  // Aynı anda iki ekran isteyebilir: ikincisi birincinin satırını okur.
  await tx.posDrawer.createMany({ data: [{ accountId: scope.accountId, branchId: scope.branchId }], skipDuplicates: true });
  return tx.posDrawer.findFirstOrThrow({ where });
}

/** İş günü bittikten sonra yöneticiye bildirim gitmeden önce beklenen süre. */
export const TILL_GRACE_MINUTES = 60;

interface OpenSession { businessDate: Date; openedAt: Date }

/** Kasa önceki bir iş gününden açık mı. */
export const overdueTill = (session: { businessDate: Date }, today: string) => dayOf(session.businessDate) < today;

export const openMinutes = (session: { openedAt: Date }, now: Date) => Math.max(0, Math.floor((+now - +session.openedAt) / 60_000));

const pastLimit = (session: OpenSession, now: Date, maxOpenHours?: number | null) =>
  !!maxOpenHours && openMinutes(session, now) >= maxOpenHours * 60;

/** Uyarı ekranda hemen görünür: iş günü bitmiş ya da seçilen süre dolmuş. */
export const tillTooLong = (session: OpenSession, today: string, now: Date, maxOpenHours?: number | null) =>
  overdueTill(session, today) || pastLimit(session, now, maxOpenHours);

/** Bildirim iş gününün bitişinden 60 dakika sonra ya da seçilen süre dolunca gider. */
export const tillNoticeDue = (session: OpenSession, site: FinBranch, now: Date, maxOpenHours?: number | null) =>
  +now >= +dayEnd(site, dayOf(session.businessDate)) + TILL_GRACE_MINUTES * 60_000 || pastLimit(session, now, maxOpenHours);

/** Şubenin kasaları ve uyarı gerektiren açık kasa sayısı. */
export async function branchTills(tx: Tx, site: FinBranch, now: Date, drawer: { id: string; maxOpenHours: number | null } | null) {
  const today = businessToday(site, now);
  const session = drawer && await tx.posDrawerSession.findFirst({ where: { branchId: site.id, drawerId: drawer.id, closedAt: null },
    select: { cashier: true, openedAt: true, businessDate: true } });
  const tills = drawer ? [{ id: drawer.id, name: MAIN_TILL, open: !!session, cashier: session?.cashier ?? null, openedAt: session?.openedAt ?? null,
    businessDate: session ? dayOf(session.businessDate) : null, overdue: !!session && overdueTill(session, today) }] : [];
  const late = session && tillTooLong(session, today, now, drawer.maxOpenHours) ? [{ name: MAIN_TILL, minutes: openMinutes(session, now) }] : [];
  return { tills, late };
}
