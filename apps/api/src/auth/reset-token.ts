/**
 * Parola sıfırlama jetonu: `<kayıt kimliği>.<gizli>`. Yalnızca gizli
 * değerin özeti saklanır (davet jetonlarıyla aynı yöntem).
 */
import { hashSecret, newInvitationSecret, secretMatches } from '../members/invitation-token';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const newResetSecret = newInvitationSecret;
export { hashSecret, secretMatches };

export function buildResetToken(id: string, secret: string) {
  return `${id}.${secret}`;
}

export function parseResetToken(token: string) {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [id, secret] = parts;
  if (!UUID.test(id) || !/^[A-Za-z0-9_-]{43}$/.test(secret)) return null;
  return { id, secret };
}
