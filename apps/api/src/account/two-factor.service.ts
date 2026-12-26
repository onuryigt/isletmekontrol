/**
 * u-merkez G10: panel kullanıcılarının iki adımlı doğrulaması.
 *
 * Kurulum: parola → yeni anahtar (şifreli, beklemede) → doğrulayıcıdaki kod →
 * açılır, 10 yedek kod bir kez gösterilir, kişinin diğer oturumları kapanır.
 * Giriş: parola doğruysa ve 2FA açıksa jeton yerine 5 dakikalık bir ikinci adım
 * jetonu döner; doğrulayıcı kodu ya da yedek kodla oturum açılır. "Bu cihazı
 * hatırla" seçilirse 30 gün o cihazda ikinci adım sorulmaz (jetonun yalnız
 * özeti saklanır; kişi güvenlik sayfasından kaldırabilir). 15 dakikada 5
 * hatalı kod ikinci adımı geçici olarak kapatır. Aynı TOTP kodu iki kez
 * kabul edilmez.
 *
 * Hesap sahibi rol bazında zorunlu kılabilir: o roldeki kişi 2FA açmadan
 * hesabın uçlarına giremez (AuthGuard, `TWO_FACTOR_REQUIRED`).
 */
import { BadRequestException, ConflictException, ForbiddenException, HttpException, HttpStatus, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';
import QRCode from 'qrcode';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { verifyPassword } from '../auth/password';
import { PrismaService, type Tx } from '../db/prisma.service';
import { lockRow } from '../db/row-lock';
import { currentRequestMeta } from '../db/request-context';
import { platformIssuer } from '../platform/platform-auth.service';
import { generateTotpSecret, openSecret, otpauthUri, sealSecret, verifyTotp } from '../platform/totp';
import { describeDevice } from './device';
import { recordSecurityEvent } from './sessions.service';
import {
  BackupCode,
  backupCodesLeft,
  codeKind,
  deviceTokenHash,
  FAILED_WINDOW_MINUTES,
  generateBackupCodes,
  LOGIN_CHALLENGE_SECONDS,
  matchBackupCode,
  MAX_FAILED_CODES,
  newDeviceToken,
  TRUSTED_DEVICE_DAYS,
} from './two-factor';
import { tmsg } from '../i18n/msg';

/**
 * Girişte doğrulanan parolanın kısa özeti (saklanan özetin özeti). Ara jeton
 * bunu taşır: parola değişince önceki parolayla başlamış giriş tamamlanamaz.
 * Jeton zamanı saniye olduğu için `iat` aynı saniyedeki değişikliği göremezdi.
 */
const passwordMark = (passwordHash: string) => createHash('sha256').update(passwordHash).digest('base64url').slice(0, 22);

type TotpUser = { id: string; totpSecret: string | null; totpEnabledAt: Date | null; totpLastStep: bigint | null; totpBackupCodes: Prisma.JsonValue };

@Injectable()
export class TwoFactorService {
  /** Şimdiki an; testler değiştirir. */
  now: () => Date = () => new Date();

  constructor(
    private readonly db: PrismaService,
    private readonly jwt: JwtService,
  ) {}

  private load(userId: string) {
    return this.db.run({ userId }, (tx) =>
      tx.user.findUnique({
        where: { id: userId },
        select: { id: true, email: true, passwordHash: true, totpSecret: true, totpPendingSecret: true, totpEnabledAt: true, totpLastStep: true, totpBackupCodes: true },
      }),
    );
  }

  private async requirePassword(userId: string, password: string) {
    const user = await this.load(userId);
    if (!user) throw new UnauthorizedException();
    if (!(await verifyPassword(password ?? '', user.passwordHash))) throw new BadRequestException('Parola yanlış.');
    return user;
  }

  /** Kişinin 2FA durumu, kalan yedek kod, hatırlanan cihazlar ve 2FA isteyen hesapları. */
  async status(userId: string) {
    const now = this.now();
    const { user, devices, requiredBy } = await this.db.run({ userId }, async (tx) => ({
      user: await tx.user.findUnique({ where: { id: userId }, select: { totpEnabledAt: true, totpBackupCodes: true, totpPendingSecret: true } }),
      devices: await tx.userTrustedDevice.findMany({ where: { userId, revokedAt: null, expiresAt: { gt: now } }, orderBy: { lastUsedAt: 'desc' }, take: 50 }),
      requiredBy: await tx.membership.findMany({
        where: { userId, status: 'ACTIVE', role: { requireTwoFactor: true } },
        select: { account: { select: { id: true, name: true } }, role: { select: { name: true } } },
      }),
    }));
    if (!user) throw new UnauthorizedException();
    return {
      enabled: !!user.totpEnabledAt,
      enabledAt: user.totpEnabledAt,
      setupPending: !user.totpEnabledAt && !!user.totpPendingSecret,
      backupCodesLeft: backupCodesLeft(user.totpBackupCodes as BackupCode[] | null),
      trustedDevices: devices.map((d) => ({ id: d.id, label: d.label, ip: d.ip, createdAt: d.createdAt, lastUsedAt: d.lastUsedAt, expiresAt: d.expiresAt })),
      requiredBy: requiredBy.map((m) => ({ accountId: m.account.id, accountName: m.account.name, roleName: m.role.name })),
    };
  }

  /** Kurulumu başlatır: parola ister, yeni anahtar üretir (henüz etkin değil). */
  async setup(userId: string, password: string) {
    const user = await this.requirePassword(userId, password);
    if (!user.email) throw new UnauthorizedException();
    if (user.totpEnabledAt) throw new ConflictException('İki adımlı doğrulama zaten açık. Yeniden kurmak için önce kapatın.');
    const secret = generateTotpSecret();
    await this.db.run({ userId }, (tx) => tx.user.update({ where: { id: userId }, data: { totpPendingSecret: sealSecret(secret) } }));
    const uri = otpauthUri(secret, user.email, platformIssuer());
    return { secret, otpauthUri: uri, qrSvg: await QRCode.toString(uri, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' }) };
  }

  /** Kurulumu onaylar: kod doğruysa açılır; yedek kodlar bir kez döner; diğer oturumlar kapanır. */
  async confirm(userId: string, currentSessionId: string | undefined, code: string) {
    const now = this.now();
    const user = await this.load(userId);
    if (!user) throw new UnauthorizedException();
    if (user.totpEnabledAt) throw new ConflictException('İki adımlı doğrulama zaten açık.');
    if (!user.totpPendingSecret) throw new BadRequestException('Önce kurulumu başlatın.');
    const step = verifyTotp(openSecret(user.totpPendingSecret), code, { now });
    if (step === null) throw new BadRequestException('Kod doğru değil. Telefonunuzun saatinin doğru olduğundan emin olun.');
    const { codes, stored } = generateBackupCodes();
    await this.db.run({ userId }, async (tx) => {
      await tx.user.update({
        where: { id: userId },
        data: { totpSecret: user.totpPendingSecret, totpPendingSecret: null, totpEnabledAt: now, totpLastStep: BigInt(step), totpBackupCodes: stored as unknown as Prisma.InputJsonValue },
      });
      // Açılmadan önce verilmiş oturumlar ikinci adımdan geçmedi: şimdiki dışındakiler kapanır.
      const closed = await tx.userSession.updateMany({
        where: { userId, revokedAt: null, ...(currentSessionId ? { id: { not: currentSessionId } } : {}) },
        data: { revokedAt: now, revokedReason: 'OTHERS' },
      });
      await recordSecurityEvent(tx, userId, 'TWO_FACTOR_ENABLED', { closedSessions: closed.count });
    });
    return { enabled: true, backupCodes: codes };
  }

  /** Yedek kodları yeniler (parola + geçerli kod). */
  async renewBackupCodes(userId: string, password: string, code: string) {
    const user = await this.requirePassword(userId, password);
    if (!user.totpEnabledAt) throw new BadRequestException('İki adımlı doğrulama açık değil.');
    await this.db.run({ userId }, (tx) => this.consumeCode(tx, user, code));
    const { codes, stored } = generateBackupCodes();
    await this.db.run({ userId }, async (tx) => {
      await tx.user.update({ where: { id: userId }, data: { totpBackupCodes: stored as unknown as Prisma.InputJsonValue } });
      await recordSecurityEvent(tx, userId, 'TWO_FACTOR_CODES_RENEWED');
    });
    return { backupCodes: codes };
  }

  /** Kapatır (parola + geçerli kod). Hatırlanan cihazlar da silinir. */
  async disable(userId: string, password: string, code: string) {
    const user = await this.requirePassword(userId, password);
    if (!user.totpEnabledAt) throw new BadRequestException('İki adımlı doğrulama zaten kapalı.');
    await this.db.run({ userId }, (tx) => this.consumeCode(tx, user, code));
    const now = this.now();
    const status = await this.db.run({ userId }, async (tx) => {
      await tx.user.update({ where: { id: userId }, data: { totpSecret: null, totpPendingSecret: null, totpEnabledAt: null, totpLastStep: null, totpBackupCodes: Prisma.DbNull } });
      await tx.userTrustedDevice.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: now } });
      await recordSecurityEvent(tx, userId, 'TWO_FACTOR_DISABLED');
      return tx.membership.count({ where: { userId, status: 'ACTIVE', role: { requireTwoFactor: true } } });
    });
    return { enabled: false, blockedAccounts: status };
  }

  async revokeDevice(userId: string, id: string) {
    const now = this.now();
    return this.db.run({ userId }, async (tx) => {
      const r = await tx.userTrustedDevice.updateMany({ where: { id, userId, revokedAt: null }, data: { revokedAt: now } });
      if (!r.count) throw new NotFoundException('Cihaz bulunamadı.');
      await recordSecurityEvent(tx, userId, 'TRUSTED_DEVICE_REVOKED', { deviceId: id });
      return { ok: true };
    });
  }

  // ---- giriş ----

  /**
   * Parola doğrulandıktan sonra: ikinci adım gerekiyor mu? Hatırlanan cihaz
   * jetonu geçerliyse gerekmez (son kullanım güncellenir).
   */
  async needsSecondStep(userId: string, totpEnabledAt: Date | null, deviceToken?: string | null): Promise<boolean> {
    if (!totpEnabledAt) return false;
    if (!deviceToken || deviceToken.length > 200) return true;
    const now = this.now();
    return this.db.run({ userId }, async (tx) => {
      const d = await tx.userTrustedDevice.findUnique({ where: { tokenHash: deviceTokenHash(deviceToken) } });
      // 2FA sonradan kapatılıp yeniden açıldıysa eski cihaz geçmez.
      if (!d || d.userId !== userId || d.revokedAt || d.expiresAt <= now || d.createdAt < totpEnabledAt) return true;
      await tx.userTrustedDevice.update({ where: { id: d.id }, data: { lastUsedAt: now } });
      return false;
    });
  }

  /** İkinci adımın jetonu; yalnızca `passwordHash` geçerli parola kaldıkça işe yarar. */
  challenge(userId: string, passwordHash: string): Promise<string> {
    return this.jwt.signAsync({ sub: userId, typ: 'login-2fa', pwd: passwordMark(passwordHash), portal: currentRequestMeta().portal }, { expiresIn: LOGIN_CHALLENGE_SECONDS });
  }

  /**
   * İkinci adım: jeton + kod. Doğruysa kişi kimliği (ve istenirse cihaz jetonu)
   * döner. `passwordHash` denetlenen paroladır; oturum açılırken yeniden bakılır.
   */
  async completeLogin(challenge: string, code: string, remember: boolean): Promise<{ userId: string; passwordHash: string; deviceToken: string | null; backupCodeUsed: boolean }> {
    const payload = await this.jwt.verifyAsync<{ sub?: string; typ?: string; pwd?: string; portal?: string }>(challenge ?? '').catch(() => null);
    if (!payload?.sub || payload.typ !== 'login-2fa' || payload.portal !== currentRequestMeta().portal) throw new UnauthorizedException('Giriş adımının süresi doldu. Yeniden giriş yapın.');
    const userId = payload.sub;
    const tried = await this.db.run({ userId }, async (tx) => {
      // Paralel denemeler kişinin kaydında sıraya girer: sayım, deneme ve hatalı deneme kaydı bölünmez.
      await lockRow(tx, 'users', userId);
      const user = await tx.user.findUnique({ where: { id: userId }, select: { id: true, passwordHash: true, totpSecret: true, totpEnabledAt: true, totpLastStep: true, totpBackupCodes: true } });
      if (!user?.totpEnabledAt || payload.pwd !== passwordMark(user.passwordHash)) throw new UnauthorizedException('Giriş adımının süresi doldu. Yeniden giriş yapın.');
      await this.assertNotLocked(tx, userId);
      try {
        return { kind: await this.consumeCode(tx, user, code), passwordHash: user.passwordHash };
      } catch (e) {
        if (!(e instanceof BadRequestException)) throw e;
        await recordSecurityEvent(tx, userId, 'TWO_FACTOR_FAILED');
        return { error: e };
      }
    });
    if ('error' in tried) throw tried.error;
    const backupCodeUsed = tried.kind === 'BACKUP';
    let deviceToken: string | null = null;
    if (remember) {
      const now = this.now();
      const t = newDeviceToken();
      const req = currentRequestMeta();
      await this.db.run({ userId }, (tx) =>
        tx.userTrustedDevice.create({
          data: { userId, tokenHash: t.hash, label: req.userAgent ? describeDevice(req.userAgent).label.slice(0, 120) : null, ip: req.ip ?? null, createdAt: now, lastUsedAt: now, expiresAt: new Date(now.getTime() + TRUSTED_DEVICE_DAYS * 86_400_000) },
        }),
      );
      deviceToken = t.token;
    }
    return { userId, passwordHash: tried.passwordHash, deviceToken, backupCodeUsed };
  }

  private async assertNotLocked(tx: Tx, userId: string) {
    const since = new Date(this.now().getTime() - FAILED_WINDOW_MINUTES * 60_000);
    const failed = await tx.userSecurityEvent.count({ where: { userId, kind: 'TWO_FACTOR_FAILED', createdAt: { gte: since } } });
    if (failed >= MAX_FAILED_CODES) {
      throw new HttpException({ statusCode: 429, code: 'TWO_FACTOR_LOCKED', message: tmsg('Çok fazla hatalı kod. {dakika} dakika sonra yeniden deneyin.', { dakika: FAILED_WINDOW_MINUTES }) }, HttpStatus.TOO_MANY_REQUESTS);
    }
  }

  /** Kodu doğrular ve harcar (TOTP adımı ileri gider; yedek kod kullanıldı işaretlenir). */
  private async consumeCode(tx: Tx, user: TotpUser, code: string): Promise<'TOTP' | 'BACKUP'> {
    const kind = codeKind(code);
    if (!kind || !user.totpSecret) throw new BadRequestException('Kod doğru değil.');
    const now = this.now();
    if (kind === 'TOTP') {
      const lastStep = user.totpLastStep === null ? null : Number(user.totpLastStep);
      const step = verifyTotp(openSecret(user.totpSecret), code, { now, lastStep });
      if (step === null) throw new BadRequestException('Kod doğru değil ya da daha önce kullanıldı. Bir sonraki kodu bekleyin.');
      const claimed = await tx.user.updateMany({ where: { id: user.id, OR: [{ totpLastStep: null }, { totpLastStep: { lt: BigInt(step) } }] }, data: { totpLastStep: BigInt(step) } });
      if (!claimed.count) throw new BadRequestException('Kod daha önce kullanıldı. Bir sonraki kodu bekleyin.');
      return 'TOTP';
    }
    const stored = (user.totpBackupCodes as BackupCode[] | null) ?? [];
    const i = matchBackupCode(stored, code);
    if (i < 0) throw new BadRequestException('Kod doğru değil.');
    // Aynı yedek kodun iki kez kullanılmaması için: satırı kilitle, yeniden bak.
    await lockRow(tx, 'users', user.id);
    const fresh = await tx.user.findUnique({ where: { id: user.id }, select: { totpBackupCodes: true } });
    const list = ((fresh?.totpBackupCodes as BackupCode[] | null) ?? []).map((c) => ({ ...c }));
    const j = matchBackupCode(list, code);
    if (j < 0) throw new BadRequestException('Kod doğru değil.');
    list[j].usedAt = now.toISOString();
    await tx.user.update({ where: { id: user.id }, data: { totpBackupCodes: list as unknown as Prisma.InputJsonValue } });
    await recordSecurityEvent(tx, user.id, 'TWO_FACTOR_BACKUP_USED', { left: backupCodesLeft(list) });
    return 'BACKUP';
  }

  // ---- hesap sahibi: rol bazında zorunluluk ----

  /** Rollerin 2FA zorunluluğu ve kaç kişinin açtığı. */
  roleOverview(access: Access) {
    return this.db.run(access, (tx) => this.rolesWithUsage(tx));
  }

  async setRoleRequirement(access: Access, roleId: string, required: boolean) {
    return this.db.run(access, async (tx) => {
      const role = await tx.role.findUnique({ where: { id: roleId } });
      if (!role) throw new NotFoundException('Rol bulunamadı.');
      if (required && role.id === access.roleId) {
        const me = await tx.user.findUnique({ where: { id: access.userId }, select: { totpEnabledAt: true } });
        if (!me?.totpEnabledAt) throw new ForbiddenException('Kendi rolünüz için zorunlu kılmadan önce kendi iki adımlı doğrulamanızı açın.');
      }
      if (role.requireTwoFactor !== required) {
        await tx.role.update({ where: { id: roleId }, data: { requireTwoFactor: required } });
        await audit(tx, access, { action: 'role.two_factor_updated', entityType: 'Role', entityId: roleId, meta: { name: role.name, required } });
      }
      return (await this.rolesWithUsage(tx)).find((r) => r.roleId === roleId)!;
    });
  }

  private async rolesWithUsage(tx: Tx) {
    const roles = await tx.role.findMany({ select: { id: true, name: true, isOwner: true, requireTwoFactor: true }, orderBy: { createdAt: 'asc' } });
    const members = await tx.membership.findMany({ where: { status: 'ACTIVE' }, select: { roleId: true, user: { select: { totpEnabledAt: true } } } });
    return roles.map((r) => {
      const list = members.filter((m) => m.roleId === r.id);
      return { roleId: r.id, name: r.name, isOwner: r.isOwner, required: r.requireTwoFactor, members: list.length, enabled: list.filter((m) => m.user.totpEnabledAt).length };
    });
  }
}
