import { ForbiddenException } from '@nestjs/common';
import type { Tx } from '../db/prisma.service';
import { currentRequestMeta } from '../db/request-context';
import { appUrl } from '../mail/mail';
import type { PlatformRoleKey } from './decorators';

export type Portal = 'hq' | 'team';

// The ingress must preserve Host. Never accept a portal from a client-selected
// X-Forwarded-Host, query parameter, e-mail suffix or account membership.
export function portalForHost(host?: string): Portal | undefined {
  switch (host?.toLowerCase().replace(/:443$/, '')) {
    case 'hq.roofpos.com': return 'hq';
    case 'team.roofpos.com': return 'team';
    default: return undefined;
  }
}

export function currentPortal() {
  return currentRequestMeta().portal;
}

/**
 * Kişinin telefonunda ya da e-postasında açacağı bağlantının kökü. İstek bir
 * roofpos.com adresinden geldiyse app.roofpos.com, değilse `APP_URL`: iki adres
 * aynı sunucudan yayınlanırken kişi oturumunun olmadığı adrese gitmez. Hedef
 * sabittir; istekteki ad bağlantıya yazılmaz. İstek dışında (zamanlayıcı) `APP_URL`.
 */
export function customerUrl(roof = !!currentRequestMeta().roofHost) {
  return roof ? 'https://app.roofpos.com' : appUrl();
}

export function isTeamEmail(email: string) {
  return /^[^@\s]+@roofpos\.com$/i.test(email);
}

export function portalDenied() {
  return new ForbiddenException({ statusCode: 403, code: 'PORTAL_DENIED', message: 'Bu hesap bu giriş adresini kullanamaz.' });
}

export async function portalAdmin(tx: Tx, userId: string) {
  const admin = await tx.platformAdmin.findUnique({
    where: { userId },
    include: { user: { select: { email: true, emailVerifiedAt: true } } },
  });
  if (!admin || admin.disabledAt) return null;
  const [owner] = await tx.$queryRaw<{ user_id: string; owner_email: string }[]>`SELECT user_id, owner_email FROM platform_hq_owner`;
  const portal = currentPortal();
  // Legacy installations remain independent until their explicit cutover.
  if (!owner) return portal || currentRequestMeta().roofHost ? null : admin;
  if (!portal || !admin.user.emailVerifiedAt) return null;
  const email = admin.user.email ?? '';
  if (portal === 'hq' ? email.toLowerCase() !== owner.owner_email : !isTeamEmail(email)) return null;
  const allowed: Record<Portal, readonly PlatformRoleKey[]> = { hq: ['ADMIN'], team: ['SUPPORT', 'OPERATIONS'] };
  if ((portal === 'hq') !== (owner.user_id === userId) || !allowed[portal].includes(admin.role)) return null;
  return admin;
}
