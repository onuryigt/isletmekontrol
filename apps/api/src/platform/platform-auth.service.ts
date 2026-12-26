/**
 * Platform yöneticisinin kimliği: yöneticilik kaydı, 2FA ve yönetici oturumu.
 *
 * Akış: kişi normal girişini yapar (e-posta + parola). Platform paneline
 * girmek için ayrıca doğrulayıcı uygulamadaki 6 haneli kodu girer; bu,
 * `X-Platform-Session` başlığında taşınan kısa süreli bir yönetici oturumu
 * açar. 2FA kurulmadan yönetici oturumu açılamaz. Varsayılan bir yönetici
 * ya da parola yoktur: ADMIN rolü yalnızca sunucuda
 * `scripts/platform-admin.js` ile verilir.
 */
import { portalAdmin } from './portal';
import { operatingSettings } from './operating-settings';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';

import { verifyPassword } from '../auth/password';
import { PrismaService } from '../db/prisma.service';
import { PlatformActor, PlatformRule } from './decorators';
import { platformAudit } from './platform-audit';
import { PlatformTokens, platformSessionMinutes } from './platform-tokens';
import { generateTotpSecret, openSecret, otpauthUri, sealSecret, verifyTotp } from './totp';


export function platformIssuer(env?: NodeJS.ProcessEnv) {
  const value = operatingSettings()?.issuer;
  if (env === undefined && value !== undefined) return value;
  env ??= process.env;
  return (env.PLATFORM_2FA_ISSUER || env.PRODUCT_NAME || 'İşletme Kontrol').slice(0, 60);
}

@Injectable()
export class PlatformAuthService {
  /** Şimdiki an; testler değiştirir. */
  now: () => Date = () => new Date();

  constructor(
    private readonly db: PrismaService,
    private readonly tokens: PlatformTokens,
  ) {}

  /** Kişinin etkin yöneticilik kaydı (satır düzeyi güvenlik kişinin yalnızca kendi kaydını gösterir). */
  private loadAdmin(userId: string) {
    return this.db.run({ userId }, (tx) => portalAdmin(tx, userId));
  }

  /** Platform ucunun kapısı (AuthGuard çağırır). */
  async authorize(userId: string, sessionHeader: unknown, rule: PlatformRule): Promise<PlatformActor> {
    const admin = await this.loadAdmin(userId);
    if (!admin || admin.disabledAt) throw new ForbiddenException('Bu alan yalnızca platform yöneticileri içindir.');
    if (admin.role !== 'ADMIN' && rule.role !== 'ANY' && admin.role !== rule.role) throw new ForbiddenException('Bu işlem için platform yetkiniz yok.');
    if (rule.session) {
      if (!admin.totpEnabledAt) {
        throw new ForbiddenException({ statusCode: 403, code: 'PLATFORM_2FA_SETUP_REQUIRED', message: 'Önce iki adımlı doğrulamayı kurun.' });
      }
      const claims = await this.tokens.verifySession(sessionHeader);
      // 2FA sıfırlanıp yeniden kurulduysa önceki oturumlar geçersizdir.
      const staleBefore = Math.floor(admin.totpEnabledAt.getTime() / 1000);
      if (!claims || claims.sub !== userId || claims.version !== admin.sessionVersion || (claims.iat ?? 0) < staleBefore) {
        throw new UnauthorizedException({ statusCode: 401, code: 'PLATFORM_SESSION_REQUIRED', message: 'Yönetici oturumu yok ya da süresi doldu. Doğrulama kodunu girin.' });
      }
    }
    return { userId, role: admin.role, sessionVersion: admin.sessionVersion };
  }

  async me(userId: string) {
    const admin = await this.loadAdmin(userId);
    if (!admin || admin.disabledAt) return { isPlatformAdmin: false as const };
    return {
      isPlatformAdmin: true as const,
      role: admin.role,
      twoFactorEnabled: !!admin.totpEnabledAt,
      sessionMinutes: platformSessionMinutes(),
    };
  }

  /** 2FA kurulumunu başlatır: parola ister, yeni anahtar üretir (henüz etkin değil). */
  async setup(actor: PlatformActor, password: string) {
    const { user, admin } = await this.db.run({ userId: actor.userId }, async (tx) => ({
      user: await tx.user.findUnique({ where: { id: actor.userId }, select: { email: true, passwordHash: true } }),
      admin: await tx.platformAdmin.findUnique({ where: { userId: actor.userId } }),
    }));
    if (!user?.email || !admin) throw new NotFoundException();
    if (admin.totpEnabledAt) {
      throw new ConflictException('İki adımlı doğrulama zaten açık. Sıfırlamak için sunucudaki yönetici betiğini kullanın.');
    }
    if (!(await verifyPassword(password ?? '', user.passwordHash))) throw new BadRequestException('Parola yanlış.');
    const secret = generateTotpSecret();
    await this.db.run({ userId: actor.userId }, async (tx) => {
      await tx.platformAdmin.update({ where: { id: admin.id }, data: { totpPendingSecret: sealSecret(secret) } });
      await platformAudit(tx, actor.userId, { action: '2fa.setup_started' });
    });
    return { secret, otpauthUri: otpauthUri(secret, user.email, platformIssuer()) };
  }

  /** Kurulumu onaylar: doğrulayıcıdaki kod doğruysa 2FA açılır ve yönetici oturumu döner. */
  async confirm(actor: PlatformActor, code: string) {
    const now = this.now();
    const admin = await this.loadAdmin(actor.userId);
    if (!admin) throw new NotFoundException();
    if (admin.totpEnabledAt) throw new ConflictException('İki adımlı doğrulama zaten açık.');
    if (!admin.totpPendingSecret) throw new BadRequestException('Önce kurulumu başlatın.');
    const step = verifyTotp(openSecret(admin.totpPendingSecret), code, { now });
    if (step === null) throw new BadRequestException('Kod doğru değil. Telefonunuzun saatinin doğru olduğundan emin olun.');
    await this.db.run({ userId: actor.userId }, async (tx) => {
      await tx.platformAdmin.update({
        where: { id: admin.id },
        data: { totpSecret: admin.totpPendingSecret, totpPendingSecret: null, totpEnabledAt: now, totpLastStep: BigInt(step), lastSessionAt: now },
      });
      await platformAudit(tx, actor.userId, { action: '2fa.enabled' });
      await platformAudit(tx, actor.userId, { action: 'session.started' });
    });
    return this.sessionResponse(actor.userId, now, admin.sessionVersion);
  }

  /** Doğrulama koduyla yönetici oturumu açar. */
  async startSession(actor: PlatformActor, code: string) {
    const now = this.now();
    const admin = await this.loadAdmin(actor.userId);
    if (!admin) throw new NotFoundException();
    if (!admin.totpEnabledAt || !admin.totpSecret) {
      throw new ForbiddenException({ statusCode: 403, code: 'PLATFORM_2FA_SETUP_REQUIRED', message: 'Önce iki adımlı doğrulamayı kurun.' });
    }
    const lastStep = admin.totpLastStep === null ? null : Number(admin.totpLastStep);
    const step = verifyTotp(openSecret(admin.totpSecret), code, { now, lastStep });
    if (step === null) {
      await this.db.run({ userId: actor.userId }, (tx) => platformAudit(tx, actor.userId, { action: 'session.denied' }));
      throw new BadRequestException('Kod doğru değil ya da daha önce kullanıldı. Bir sonraki kodu bekleyin.');
    }
    // Aynı kodun iki kez kullanılmaması için: adım yalnızca ileri gider.
    const claimed = await this.db.run({ userId: actor.userId }, async (tx) => {
      const r = await tx.platformAdmin.updateMany({
        where: { id: admin.id, OR: [{ totpLastStep: null }, { totpLastStep: { lt: BigInt(step) } }] },
        data: { totpLastStep: BigInt(step), lastSessionAt: now },
      });
      if (r.count) await platformAudit(tx, actor.userId, { action: 'session.started' });
      return r.count;
    });
    if (!claimed) throw new BadRequestException('Kod daha önce kullanıldı. Bir sonraki kodu bekleyin.');
    return this.sessionResponse(actor.userId, now, admin.sessionVersion);
  }

  private async sessionResponse(userId: string, now: Date, version: number) {
    const minutes = platformSessionMinutes();
    return {
      platformSession: await this.tokens.signSession(userId, version, minutes),
      expiresAt: new Date(now.getTime() + minutes * 60_000),
    };
  }
}
