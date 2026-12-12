import { Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';

import { PrismaService } from '../db/prisma.service';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Oturum jetonunu doğrular. Parola değiştiyse (sıfırlama dahil) değişiklikten
 * önce verilmiş bütün jetonlar geçersiz sayılır.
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
  async verify(header: unknown): Promise<{ userId: string; emailVerified: boolean }> {
    if (typeof header !== 'string' || !header.startsWith('Bearer ')) throw new UnauthorizedException();
    const payload = await this.jwt.verifyAsync<{ sub: string; iat?: number; typ?: string }>(header.slice(7)).catch(() => null);
    // Türü olan jeton (platform/görüntüleme) normal oturum yerine geçmez.
    if (!payload?.sub || !UUID.test(payload.sub) || payload.typ !== undefined) throw new UnauthorizedException();
    const user = await this.db.run({ userId: payload.sub }, (tx) =>
      tx.user.findUnique({ where: { id: payload.sub }, select: { passwordChangedAt: true, emailVerifiedAt: true } }),
    );
    if (!user) throw new UnauthorizedException();
    if (user.passwordChangedAt && (payload.iat ?? 0) < Math.floor(user.passwordChangedAt.getTime() / 1000)) {
      throw new UnauthorizedException('Parolanız değişti, yeniden giriş yapın.');
    }
    return { userId: payload.sub, emailVerified: !!user.emailVerifiedAt };
  }
}
