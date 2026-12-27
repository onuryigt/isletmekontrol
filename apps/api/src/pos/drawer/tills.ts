/**
 * Açık kasanın durumu: iş günü bitti mi, süre sınırı aşıldı mı, bildirim
 * zamanı geldi mi. Ekran, panel özeti, ana sayfa ve zamanlayıcı aynı kuralı kullanır.
 */
import { Prisma, type PosDrawer } from '@prisma/client';

import type { Tx } from '../../db/prisma.service';
import { dayOf } from '../../finance/finance';
import { businessToday, dayEnd, type FinBranch } from '../../finance/finance-common';
import { tmsg } from '../../i18n/msg';

/** Şubenin ilk kasası; ekranda ve bildirimde bu adla yazılır. */
export const MAIN_TILL = tmsg('Ana kasa');
export const tillName = (drawer?: { name: string | null } | null) => drawer?.name ?? MAIN_TILL;

/** Şubenin Ana kasası; ilk kullanımda oluşur. Uyarı sınırları bu satırdadır. */
export async function mainTill(tx: Tx, scope: { accountId: string; branchId: string }): Promise<PosDrawer> {
  const where = { branchId: scope.branchId, main: true };
  const found = await tx.posDrawer.findFirst({ where });
  if (found) return found;
  // Aynı anda iki ekran isteyebilir: ikincisi birincinin satırını okur.
  await tx.posDrawer.createMany({ data: [scope], skipDuplicates: true });
  return tx.posDrawer.findFirstOrThrow({ where });
}

/** Kullanımdaki kasalar; Ana kasa başta. */
export const listTills = (tx: Tx, branchId: string) =>
  tx.posDrawer.findMany({ where: { branchId, archivedAt: null }, orderBy: [{ main: 'desc' }, { sortOrder: 'asc' }, { name: 'asc' }] });

/** Bütün kasaların adları, kaldırılanlar dahil: eski sayımlar da adıyla görünür. */
export const tillNames = async (tx: Tx, branchId: string) =>
  new Map((await tx.posDrawer.findMany({ where: { branchId }, select: { id: true, name: true } })).map(d => [d.id, tillName(d)]));

/** Cihazın kasası: kendi kasası, seçilmediyse ya da kaldırıldıysa Ana kasa. Satış kapısı aynı işlevi kullanır. */
export async function terminalTillId(tx: Tx, { accountId, branchId, terminalId }: { accountId: string; branchId: string; terminalId: string | null }): Promise<string | null> {
  const [row] = await tx.$queryRaw<{ id: string | null }[]>(Prisma.sql`SELECT pos_terminal_drawer(${accountId}::uuid, ${branchId}::uuid, ${terminalId}::uuid) AS id`);
  return row.id;
}

/**
 * Çok kasalı şubede bir kasanın payı. Kasası yazılmamış ya da kasası kaldırılmış
 * kayıt Ana kasanındır. Tek kasada boştur: şubenin bütün parası o kasanındır.
 */
export type TillScope = { id: string; except: string[] | null } | null;
export async function tillScope(tx: Tx, { branchId, drawerId }: { branchId: string; drawerId: string }): Promise<TillScope> {
  const tills = await listTills(tx, branchId);
  if (tills.length < 2) return null;
  return { id: drawerId, except: tills.find(t => t.id === drawerId)?.main ? tills.filter(t => t.id !== drawerId).map(t => t.id) : null };
}
export const inTill = (scope: TillScope) => !scope ? {} : scope.except ? { OR: [{ drawerId: null }, { drawerId: { notIn: scope.except } }] } : { drawerId: scope.id };
export const inTillSql = (scope: TillScope, column: Prisma.Sql) => !scope ? Prisma.empty
  : scope.except ? Prisma.sql`AND (${column} IS NULL OR ${column} <> ALL(${scope.except}::uuid[]))` : Prisma.sql`AND ${column} = ${scope.id}::uuid`;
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

/** Şubenin kasaları ve uyarı gerektiren açık kasalar. Süre sınırı Ana kasada seçilir, bütün kasalarda geçerlidir. */
export async function branchTills(tx: Tx, site: FinBranch, now: Date, drawers: Pick<PosDrawer, 'id' | 'name' | 'main' | 'maxOpenHours'>[]) {
  const today = businessToday(site, now);
  const limit = drawers.find(d => d.main)?.maxOpenHours;
  const sessions = drawers.length ? await tx.posDrawerSession.findMany({ where: { branchId: site.id, closedAt: null },
    select: { drawerId: true, cashier: true, openedAt: true, businessDate: true } }) : [];
  const rows = drawers.map(d => ({ d, session: sessions.find(s => s.drawerId === d.id) }));
  const tills = rows.map(({ d, session }) => ({ id: d.id, name: tillName(d), open: !!session, cashier: session?.cashier ?? null, openedAt: session?.openedAt ?? null,
    businessDate: session ? dayOf(session.businessDate) : null, overdue: !!session && overdueTill(session, today) }));
  const late = rows.flatMap(({ d, session }) => session && tillTooLong(session, today, now, limit) ? [{ name: tillName(d), minutes: openMinutes(session, now) }] : []);
  return { tills, late };
}
