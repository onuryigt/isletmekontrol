/**
 * Davet bağlantısındaki jeton: `<hesap>.<davet>.<gizli>`.
 *
 * Hesap kimliği jetonun içinde durur, çünkü davet kabul edilirken kişi
 * henüz hiçbir hesaba üye değildir; satır düzeyi güvenlik daveti ancak
 * hesap bilinirse gösterir. Gizli değerin yalnızca SHA-256 özeti saklanır.
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function newInvitationSecret() {
  const secret = randomBytes(32).toString('base64url');
  return { secret, secretHash: hashSecret(secret) };
}

export function hashSecret(secret: string) {
  return createHash('sha256').update(secret).digest('hex');
}

export function buildInvitationToken(accountId: string, invitationId: string, secret: string) {
  return `${accountId}.${invitationId}.${secret}`;
}

export function parseInvitationToken(token: string) {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [accountId, invitationId, secret] = parts;
  if (!UUID.test(accountId) || !UUID.test(invitationId) || !/^[A-Za-z0-9_-]{43}$/.test(secret)) {
    return null;
  }
  return { accountId, invitationId, secret };
}

export function secretMatches(secret: string, storedHash: string) {
  const a = Buffer.from(hashSecret(secret), 'hex');
  const b = Buffer.from(storedHash, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}
