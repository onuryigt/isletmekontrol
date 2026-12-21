import { Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';

import { currentPortal } from '../platform/portal';
import { sessionActive } from '../account/sessions.service';
import { PrismaService } from '../db/prisma.service';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Oturum jetonunu doğrular. Parola değiştiyse (sıfırlama dahil) değişiklikten
 * önce verilmiş bütün jetonlar geçersiz sayılır. Jeton oturum kimliği
 * (`sid`, 54. aşama) taşıyorsa oturum satırı açık olmalıdır: kapatılan
 * oturumun jetonu süresi dolmadan da geçmez.
 */
@Injectable()
export class TokenVerifier {
  constructor(
    private readonly jwt: JwtService,
    private readonly db: PrismaService,
  ) {}

  async verifyBearer(header: unknown): Promise<string> {
    return (await this.verify(header)).userId;
  }

  /** Jetonu doğrular; kişinin e-postasını doğrulayıp doğrulamadığını da döner. */
  async verify(header: unknown): Promise<{ userId: string; emailVerified: boolean; sessionId?: string; twoFactorEnabled?: boolean }> {
    if (typeof header !== 'string' || !header.startsWith('Bearer ')) throw new UnauthorizedException();
    const payload = await this.jwt.verifyAsync<{ sub: string; sid?: string; iat?: number; typ?: string; portal?: string }>(header.slice(7)).catch(() => null);
    // Türü olan jeton (platform/görüntüleme) normal oturum yerine geçmez.
    if (!payload?.sub || !UUID.test(payload.sub) || payload.typ !== undefined || payload.portal !== currentPortal()) throw new UnauthorizedException();
    if (payload.sid !== undefined && (typeof payload.sid !== 'string' || !UUID.test(payload.sid))) throw new UnauthorizedException();
    const sid = payload.sid;
    const found = await this.db.run({ userId: payload.sub }, async (tx) => {
      const user = await tx.user.findUnique({ where: { id: payload.sub }, select: { passwordChangedAt: true, emailVerifiedAt: true, totpEnabledAt: true } });
      if (!user) return null;
      const open = sid ? await sessionActive(tx, payload.sub, sid) : true;
      return { user, open };
    });
    if (!found) throw new UnauthorizedException();
    const { user } = found;
    if (user.passwordChangedAt && (payload.iat ?? 0) < Math.floor(user.passwordChangedAt.getTime() / 1000)) {
      throw new UnauthorizedException('Parolanız değişti, yeniden giriş yapın.');
    }
    if (!found.open) throw new UnauthorizedException('Oturum kapatıldı, yeniden giriş yapın.');
    return { userId: payload.sub, emailVerified: !!user.emailVerifiedAt, sessionId: sid, twoFactorEnabled: !!user.totpEnabledAt };
  }
}
