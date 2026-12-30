/**
 * Oturumun bu hesaptaki kaydı. Oturum kişiye aittir ve kişi onu birden çok
 * hesapta kullanabilir; yönetici yalnız kendi hesabındaki kullanımı görür ve
 * kapatır. Hesap seçen her istekte (`AccessService.load`) bakılır.
 *
 * Oturum yenilenince kimliği değişmez, bu yüzden kapatılan oturumun yenilenmiş
 * jetonu da bu hesapta geçmez.
 */
import { randomUUID } from 'node:crypto';

import type { Tx } from '../db/prisma.service';
import { currentRequestMeta } from '../db/request-context';
import { describeDevice } from './device';
import { sessionMaxSeconds, TOUCH_INTERVAL_MS } from './sessions.service';

/** Jetonun oturumu. Eski, oturum kimliği taşımayan jetonda `id` yoktur; açılış anı jetonunkidir. */
export interface UsedSession {
  id?: string;
  openedAt: Date;
}

/** Bu kadar süre kullanılmayan kayıt silinir. */
const KEEP_MS = 30 * 86_400_000;

/** Oturum bu hesapta açık, kapatılmış ya da telefon uygulamasından giriş durdurulmuş. */
export type SessionGate = 'OPEN' | 'ENDED' | 'APP_STOPPED';

export const isPhoneApp = (userAgent: string | null | undefined) => describeDevice(userAgent).kind === 'app';

interface Row {
  valid_after: Date | null;
  app_stopped_at: Date | null;
  id: string | null;
  revoked_at: Date | null;
  last_seen_at: Date | null;
  app_version: string | null;
}

/** Oturum bu hesapta kullanılabilir mi? `touch` verilirse kullanım (seyrek) yazılır. İstek dışında `userAgent` verilir. */
export async function memberSessionGate(tx: Tx, m: { accountId: string; membershipId: string }, session: UsedSession, opts: { touch: boolean; userAgent?: string; now?: Date }): Promise<SessionGate> {
  const now = opts.now ?? new Date();
  const [row] = await tx.$queryRaw<Row[]>`
    SELECT sec.sessions_valid_after AS valid_after, sec.app_stopped_at, s.id, s.revoked_at, s.last_seen_at, s.app_version
    FROM (SELECT ${m.membershipId}::uuid AS membership_id) m
    LEFT JOIN member_security sec ON sec.membership_id = m.membership_id
    LEFT JOIN member_sessions s ON s.membership_id = m.membership_id AND s.session_id = ${session.id ?? null}::uuid`;
  if (row?.revoked_at || (row?.valid_after && session.openedAt <= row.valid_after)) return 'ENDED';
  const req = currentRequestMeta();
  if (row?.app_stopped_at && isPhoneApp(opts.userAgent ?? req.userAgent)) return 'APP_STOPPED';
  if (!opts.touch || !session.id) return 'OPEN';
  const seen = { userAgent: req.userAgent?.slice(0, 300) ?? null, lastSeenAt: now, ...(req.appVersion ? { appVersion: req.appVersion } : {}) };
  if (!row?.id) {
    // Aynı anda gelen ilk istekler: satır bir kez oluşur.
    await tx.memberSession.createMany({ data: [{ id: randomUUID(), accountId: m.accountId, membershipId: m.membershipId, sessionId: session.id, createdAt: now, ...seen }], skipDuplicates: true });
    const old = new Date(now.getTime() - Math.max(KEEP_MS, sessionMaxSeconds() * 1000));
    await tx.memberSession.deleteMany({ where: { membershipId: m.membershipId, lastSeenAt: { lt: old } } });
  } else if (now.getTime() - row.last_seen_at!.getTime() >= TOUCH_INTERVAL_MS || (req.appVersion && req.appVersion !== row.app_version)) {
    await tx.memberSession.updateMany({ where: { id: row.id }, data: seen });
  }
  return 'OPEN';
}
