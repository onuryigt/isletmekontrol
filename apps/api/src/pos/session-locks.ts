/**
 * Personel oturumu bitince masa kilidi (düzenleme kirası) bırakılır.
 *
 * Kasa hareketsizlikten kilitlenince satış ekranının kendi "bırak" isteği
 * oturumsuz kalır; masa kira dolana dek başkasına kapalı görünürdü. Burada
 * yalnız kira kaldırılır: `unlock`tan farklı olarak taslak kalem kayda
 * geçmez, mutfağa bir şey gitmez, boş adisyon iptal edilmez, sürüm değişmez.
 */
import type { Tx } from '../db/prisma.service';
import { NO_LOCK } from './empty-ticket';
import { SESSION_TTL_MS } from './pin';

/** Bırakma, terminal satırını tutarken meşgul adisyonu en çok bu kadar bekler; yeni PIN girişi zaman aşımına düşmesin. */
const TICKET_WAIT = '3s';

export interface ReleasedLock {
  id: string;
  branchId: string;
  tableId: string | null;
  version: number;
}

/**
 * Terminalde oturum açma ile oturum bitirmenin kira işini sıraya koyar.
 * NO KEY UPDATE: terminale yabancı anahtarla bağlı satır ekleyen (adisyon
 * açan, bölen) işlemler beklemez, adisyon kilidiyle karşılıklı kilitlenme olmaz.
 */
export async function serializeTerminalSessions(tx: Tx, accountId: string, terminalId: string): Promise<void> {
  await tx.$queryRaw`SELECT id FROM pos_terminals WHERE account_id = ${accountId}::uuid AND id = ${terminalId}::uuid FOR NO KEY UPDATE`;
}

/**
 * Kira yazan işlem çağırır: isteğin oturumu bu arada bitmiş mi. Bitmemişse
 * oturum kaydı işlem sonuna dek tutulur; bitirme isteği kaydı silmek için
 * bekler, ardından bu kirayı görüp bırakır. SKIP LOCKED: kaydı silmekte olan
 * işlem beklenmez, oturum bitmiş sayılır.
 *
 * İşlemin SONUNDA çağrılır: gün sonu, şubenin kasa kilidini (`pos-kasa`) tutarken
 * oturum kayıtlarını siler; adisyon yazan işlem aynı kilidi tetikleyicide
 * bekler. Kayıt daha önce tutulursa ikisi karşılıklı kilitlenir.
 */
export async function sessionEnded(tx: Tx, ctx: { accountId: string; sessionDigest?: string }): Promise<boolean> {
  if (!ctx.sessionDigest) return false;
  const live = await tx.$queryRaw<unknown[]>`
    SELECT 1 FROM pos_access_grants WHERE account_id = ${ctx.accountId}::uuid AND digest = ${ctx.sessionDigest} AND kind = 'SESSION'
    FOR KEY SHARE SKIP LOCKED`;
  return !live.length;
}

/**
 * Biten oturumun personelinin bu terminaldeki etkin kiralarını bırakır.
 * Aynı kişi bu terminalde aynı anda ya da daha sonra verilmiş, geçerli bir
 * oturum kullanıyorsa kiralar onundur; geç ya da yinelenen istek (çevrimdışı kuyruk) dokunmaz.
 * Terminal satırı işlem sonuna dek tutulur: yeni giriş ya önce tamamlanmıştır
 * ve burada görülür, ya da bırakmadan sonra başlar.
 */
export async function releaseSessionLocks(
  tx: Tx,
  s: { accountId: string; terminalId: string; membershipId: string; issuedAt: number },
  now: number,
): Promise<ReleasedLock[]> {
  const { accountId, terminalId, membershipId } = s;
  await serializeTerminalSessions(tx, accountId, terminalId);
  const terminal = await tx.posTerminal.findUnique({ where: { id: terminalId }, select: { staffSessionsValidAfter: true } });
  if (!terminal) return [];
  // Kayıtta veriliş anı yok: bitiş her zaman veriliş + SESSION_TTL_MS. Bitirilmiş oturumların kaydı sayılmaz.
  const endedUpTo = terminal.staffSessionsValidAfter?.getTime() ?? 0;
  const newer = await tx.posAccessGrant.findFirst({
    where: { accountId, terminalId, membershipId, kind: 'SESSION', expiresAt: { gt: new Date(Math.max(now, endedUpTo + SESSION_TTL_MS)), gte: new Date(s.issuedAt + SESSION_TTL_MS) } },
    select: { digest: true },
  });
  if (newer) return [];
  await tx.$executeRaw`SELECT set_config('lock_timeout', ${TICKET_WAIT}, true)`;
  // Devralma ya da taşıma sürüyorsa satır beklenir, koşul son haliyle yeniden denetlenir.
  const held = await tx.$queryRaw<ReleasedLock[]>`
    SELECT id, branch_id AS "branchId", table_id AS "tableId", version FROM pos_tickets
    WHERE account_id = ${accountId}::uuid AND lock_membership_id = ${membershipId}::uuid AND lock_terminal_id = ${terminalId}::uuid
      AND status = 'OPEN' AND lock_expires_at > ${new Date(now)}
    ORDER BY id FOR UPDATE`;
  if (held.length) await tx.posTicket.updateMany({ where: { accountId, id: { in: held.map((t) => t.id) } }, data: NO_LOCK });
  return held;
}
