/**
 * Platform jetonları: yönetici oturumu (2FA'dan sonra) ve salt okunur
 * görüntüleme oturumu.
 *
 * Normal oturum jetonundan farklı, `JWT_SECRET`'tan türetilen ayrı bir
 * anahtarla imzalanır. Bu yüzden bir platform jetonu normal oturum jetonu
 * yerine geçemez (ya da tersi); jeton türü (`typ`) de ayrıca denetlenir.
 */
import { currentRequestMeta } from '../db/request-context';
import { currentPortal, type Portal } from './portal';
import { operatingSettings } from './operating-settings';
import { Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { hkdfSync } from 'node:crypto';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface PlatformSessionClaims {
  sub: string;
  portal?: Portal;
  sid?: string;
  typ: 'platform';
  version: number;
  iat?: number;
}

export interface ViewClaims {
  sub: string;
  portal?: Portal;
  typ: 'view';
  /** Önceki, kod gerektirmeyen görüntüleme jetonları kabul edilmez. */
  consent: true;
  /** Görüntüleme oturumunun kimliği. */
  vid: string;
  /** Görüntülenen hesap. */
  acc: string;
  /** Sınırlıysa tek işletme. Asıl kaynak oturum satırıdır, uyuşmayan jeton reddedilir. */
  biz?: string;
}

/** Personelin gözünden görme (`members/member-view.service`): `sub` görüntülemenin kimliğidir, kişinin değil. */
export interface MemberViewClaims {
  sub: string;
  typ: 'member-view';
  acc: string;
}

/** Yönetici oturumunun süresi (dakika). Varsayılan 120, en çok 720. */
export function platformSessionMinutes(env?: NodeJS.ProcessEnv): number {
  const value = operatingSettings()?.sessionMinutes;
  if (env === undefined && value !== undefined) return value;
  env ??= process.env;
  const n = Number(env.PLATFORM_SESSION_MINUTES ?? 120);
  return Number.isFinite(n) && n >= 5 ? Math.min(Math.floor(n), 720) : 120;
}

/** Görüntüleme oturumunun en uzun süresi (dakika). */
export const VIEW_MAX_MINUTES = 60;
export const VIEW_DEFAULT_MINUTES = 30;

function derivedSecret(): string {
  const base = process.env.JWT_SECRET;
  if (!base || base.length < 32) throw new Error('JWT_SECRET en az 32 karakter olmalı.');
  return Buffer.from(hkdfSync('sha256', base, 'isletme-platform', 'platform-token', 32)).toString('base64');
}

@Injectable()
export class PlatformTokens {
  constructor(private readonly jwt: JwtService) {}

  signSession(userId: string, version = 0, minutes = platformSessionMinutes()): Promise<string> {
    return this.jwt.signAsync({ sub: userId, version, typ: 'platform', portal: currentPortal(), sid: currentRequestMeta().portalSessionId }, { secret: derivedSecret(), expiresIn: minutes * 60 });
  }

  async verifySession(token: unknown): Promise<PlatformSessionClaims | null> {
    if (typeof token !== 'string' || !token) return null;
    const p = await this.jwt.verifyAsync<PlatformSessionClaims>(token, { secret: derivedSecret() }).catch(() => null);
    if (!p || p.portal !== currentPortal() || p.typ !== 'platform' || !UUID.test(p.sub)) return null;
    if (currentPortal() && (!p.sid || p.sid !== currentRequestMeta().portalSessionId)) return null;
    return p;
  }

  signView(claims: Omit<ViewClaims, 'typ'>, expiresAt: Date, now = new Date()): Promise<string> {
    return this.signUntil({ ...claims, typ: 'view', portal: currentPortal() }, expiresAt, now);
  }

  signMemberView(claims: Omit<MemberViewClaims, 'typ'>, expiresAt: Date, now = new Date()): Promise<string> {
    return this.signUntil({ ...claims, typ: 'member-view' }, expiresAt, now);
  }

  private signUntil(claims: object, expiresAt: Date, now: Date): Promise<string> {
    const seconds = Math.max(1, Math.floor((expiresAt.getTime() - now.getTime()) / 1000));
    return this.jwt.signAsync(claims, { secret: derivedSecret(), expiresIn: seconds });
  }

  /** `Authorization: Bearer ...` başlığındaki jeton bir görüntüleme jetonuysa içeriği. */
  async verifyViewHeader(header: unknown): Promise<ViewClaims | MemberViewClaims | null> {
    if (typeof header !== 'string' || !header.startsWith('Bearer ')) return null;
    const p = await this.jwt.verifyAsync<ViewClaims | MemberViewClaims>(header.slice(7), { secret: derivedSecret() }).catch(() => null);
    // Destek ekibinin giriş adreslerinde müşterinin kendi görüntülemesi yoktur.
    if (p?.typ === 'member-view') return !currentPortal() && UUID.test(p.sub) && UUID.test(p.acc) ? p : null;
    if (!p || p.portal !== currentPortal() || p.typ !== 'view' || p.consent !== true || !UUID.test(p.sub) || !UUID.test(p.vid) || !UUID.test(p.acc)) return null;
    return p;
  }
}
