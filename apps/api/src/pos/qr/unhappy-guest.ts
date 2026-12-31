// Masadaki karekoddan düşük puan geldi ve hesap hâlâ açık: şubeyi yönetenlere haber gider,
// misafir kalkmadan ilgilenilir. Kodu okutan herkes yazabildiği için hesap başına bir kez gider.
// Puan, menüyü açtığı hesaba yazılır: kalkmış misafirin puanı masaya yeni oturanların sayılmaz.
import { shorten } from '../../common/shorten';
import type { Tx } from '../../db/prisma.service';
import { t } from '../../i18n/dictionary';
import type { NotificationsService } from '../../notifications/notifications.service';
import { membersCoveringBranch } from '../../notifications/recipients';
import { ticketTokenOf } from './menu';

/** `POS_COMPLAINT_` öneki bildirimi "Şikâyetler" tercihine bağlar. */
const KIND = 'POS_COMPLAINT_GUEST';
const LOW_STARS = 2;
const COMMENT_CHARS = 200;
/** Sessiz saatte bekleyen haber, misafir kalktıktan sonra telefona ve e-postaya gitmez. */
const STALE_MS = 2 * 3600_000;
type Answer = { stars: number | null; mood: string | null };
export const unhappy = (f: Answer | null) => !!f && ((f.stars != null && f.stars <= LOW_STARS) || f.mood === 'BAD');

/** Menüyü okutup oturan bu süre içinde sipariş verir; daha geç açılan hesap, hesap açtırmadan kalkanın yerine oturanlarındır. */
const SEATED_MS = 30 * 60_000;

/**
 * Menü hesap açılmadan okutulmuşsa sayfada hesabın kodu yoktur. Açık hesap ancak şöyle bu misafirindir: okutmadan
 * az sonra açılmıştır ve o andan beri masada hesap kapanmamış, masaya hesap taşınmamış ya da masadan taşınmamıştır.
 */
async function seatedBefore(tx: Tx, s: { accountId: string; branchId: string }, tableId: string, sessionHash: string, openedAt: Date) {
  const { accountId, branchId } = s;
  const visit = await tx.posQrVisit.findFirst({ where: { accountId, branchId, sessionHash, itemId: null }, orderBy: { createdAt: 'asc' }, select: { createdAt: true } });
  if (!visit || +openedAt - +visit.createdAt > SEATED_MS) return false;
  if (await tx.posTicket.count({ where: { accountId, branchId, tableId, closedAt: { gte: visit.createdAt } } })) return false;
  const table = (side: 'from' | 'to') => ({ payload: { path: [side, 'tableId'], equals: tableId } });
  return !await tx.posTicketEvent.count({ where: { accountId, ticket: { branchId }, type: { in: ['MOVE_TABLE', 'UNDO_MOVE'] }, createdAt: { gte: visit.createdAt }, OR: [table('from'), table('to')] } });
}

export async function alertUnhappyGuest(
  tx: Tx, notifications: NotificationsService,
  s: { accountId: string; branchId: string; businessId: string; tableId: string | null },
  guest: { ticketToken?: string; sessionHash: string },
  before: Answer | null, now: Answer & { id: string; comment: string | null },
) {
  const { accountId, branchId, businessId, tableId } = s;
  if (!tableId || !unhappy(now) || unhappy(before)) return;
  // Aynı anda gönderen iki misafir tek haber doğurur.
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'pos-mutsuz-misafir:' + tableId},0))`;
  const open = await tx.posTicket.findMany({
    where: { accountId, branchId, tableId, status: 'OPEN' }, select: { id: true, openedAt: true, table: { select: { name: true } } },
  });
  const ticket = guest.ticketToken ? open.find(x => ticketTokenOf(x.id, guest.ticketToken!))
    : open.length === 1 && await seatedBefore(tx, s, tableId, guest.sessionHash, open[0].openedAt) ? open[0] : undefined;
  if (!ticket) return;
  const told = await tx.notification.findFirst({
    where: { accountId, kind: KIND, entityType: 'POS_TICKET', entityId: ticket.id }, select: { id: true },
  });
  if (told) return;
  const complaint = await tx.posComplaint.findUnique({ where: { feedbackId: now.id }, select: { id: true } });
  await notifications.notifyLocalized(tx, accountId, {
    kind: KIND,
    title: lang => t(lang, '{masa} memnun değil', { masa: ticket.table?.name ?? '' }),
    body: lang => [
      now.stars != null ? t(lang, 'Misafir {n} yıldız verdi.', { n: now.stars }) : t(lang, 'Misafir "Kötü" dedi.'),
      now.comment && `“${shorten(now.comment, COMMENT_CHARS)}”`,
      t(lang, 'Hesap henüz kapanmadı, masadayken ilgilenebilirsiniz.'),
    ].filter(Boolean).join(' '),
    entityType: 'POS_TICKET',
    entityId: ticket.id,
    link: complaint ? `/panel/satis-ekrani/sikayetler?sube=${branchId}&id=${complaint.id}` : `/panel/satis-ekrani/paket/rapor?sube=${branchId}`,
    branchId,
    staleAt: new Date(Date.now() + STALE_MS),
    recipients: await membersCoveringBranch(tx, accountId, 'POS_MANAGE', { id: branchId, businessId }),
  });
}
