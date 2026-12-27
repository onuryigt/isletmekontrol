import { Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService, TokenExpiredError } from '@nestjs/jwt';

import { currentPortal } from '../platform/portal';
import { sessionEnded, sessionExpired } from '../account/session-errors';
import { sessionActive, type SessionState } from '../account/sessions.service';
import { PrismaService } from '../db/prisma.service';
import { tmsg } from '../i18n/msg';

export type TokenIdentity = { userId: string; emailVerified: boolean; sessionId?: string; /** Oturumun (eski jetonda jetonun) açıldığı an. */ openedAt?: Date; twoFactorEnabled?: boolean };

type Payload = { sub: string; sid?: string; iat?: number; typ?: string; portal?: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Oturum jetonunu doğrular. Parola değiştiyse (sıfırlama dahil) değişiklikten
 * önce verilmiş bütün jetonlar geçersiz sayılır. Jeton oturum kimliği
 * (`sid`, 54. aşama) taşıyorsa oturum satırı açık olmalıdır: kapatılan
 * oturumun jetonu süresi dolmadan da geçmez.
 *
 * Süresi dolan oturum 401 `SESSION_EXPIRED`, bilerek kapatılan 401
 * `SESSION_ENDED` alır; bozuk, başka türden ya da başka sitenin jetonu kodsuz
 * 401 alır. Süresi dolmuş jetonun içeriği yalnızca doğru kodu seçmek için
 * okunur; kişi olarak kabul edilmez. Tek istisna çıkıştır (`verifyForSignOut`):
 * orada jeton yalnızca kendi oturumunu kapatabilir.
 */
@Injectable()
export class TokenVerifier {
  /** Testler için saat. */
  now: () => Date = () => new Date();

  constructor(
    private readonly jwt: JwtService,
    private readonly db: PrismaService,
  ) {}

  async verifyBearer(header: unknown): Promise<string> {
    return (await this.verify(header)).userId;
  }

  /** Jetonu doğrular; kişinin e-postasını doğrulayıp doğrulamadığını da döner. */
  async verify(header: unknown): Promise<TokenIdentity> {
    const { expired, ...identity } = await this.read(header);
    if (expired) throw sessionExpired();
    return identity;
  }

  /**
   * Yalnızca çıkış ucu için: süresi dolmuş ama başka her yönüyle doğru jeton da
   * geçer. Oturum başka bir sekmede ya da kopyada yenilenmiş olabilir; "Çıkış"
   * onu da kapatmalıdır. Oturum kimliği olmayan jetonda kapatılacak satır yoktur.
   */
  async verifyForSignOut(header: unknown): Promise<TokenIdentity> {
    const { expired, ...identity } = await this.read(header);
    if (expired && !identity.sessionId) throw sessionExpired();
    return identity;
  }

  /** Jetonu ve oturumunu denetler; süresinin dolduğunu atmaz, `expired` ile bildirir. */
  private async read(header: unknown): Promise<TokenIdentity & { expired: boolean }> {
    if (typeof header !== 'string' || !header.startsWith('Bearer ')) throw new UnauthorizedException();
    const now = this.now();
    const token = header.slice(7);
    const check = { clockTimestamp: Math.floor(now.getTime() / 1000) };
    let expired = false;
    let payload = await this.jwt.verifyAsync<Payload>(token, check).catch((e: unknown) => {
      expired = e instanceof TokenExpiredError;
      return null;
    });
    // İmza yeniden denetlenir, yalnızca süre yok sayılır.
    if (expired) payload = await this.jwt.verifyAsync<Payload>(token, { ...check, ignoreExpiration: true }).catch(() => null);
    // Türü olan jeton (platform/görüntüleme) normal oturum yerine geçmez.
    if (!payload?.sub || !UUID.test(payload.sub) || payload.typ !== undefined || payload.portal !== currentPortal()) throw new UnauthorizedException();
    if (payload.sid !== undefined && (typeof payload.sid !== 'string' || !UUID.test(payload.sid))) throw new UnauthorizedException();
    const { sub, sid, iat = 0 } = payload;
    const found = await this.db.run({ userId: sub }, async (tx) => {
      const user = await tx.user.findUnique({ where: { id: sub }, select: { passwordChangedAt: true, emailVerifiedAt: true, totpEnabledAt: true } });
      if (!user) return null;
      const { passwordChangedAt } = user;
      const passwordChanged = !!passwordChangedAt && iat < Math.floor(passwordChangedAt.getTime() / 1000);
      let session: { state: SessionState; openedAt?: Date } = { state: 'open' };
      if (sid && !passwordChanged) session = await sessionActive(tx, sub, sid, { passwordChangedAt, touch: !expired, now });
      return { user, passwordChanged, ...session };
    });
    if (!found) throw new UnauthorizedException();
    const { user, passwordChanged, state, openedAt } = found;
    if (passwordChanged) throw sessionEnded(tmsg('Parolanız değişti, yeniden giriş yapın.'));
    if (state === 'ended') throw sessionEnded();
    return { userId: sub, emailVerified: !!user.emailVerifiedAt, sessionId: sid, openedAt: openedAt ?? new Date(iat * 1000), twoFactorEnabled: !!user.totpEnabledAt, expired: expired || state === 'expired' };
  }
}
