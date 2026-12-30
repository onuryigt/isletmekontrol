/**
 * Hesabım (54. aşama, N13): kişinin kendi profili ve güvenliği. Bütün
 * işlemler kullanıcı düzeyindedir (hesap seçilmez): ad, parola, e-posta,
 * açık oturumlar ve güvenlik olayları.
 *
 * Güvenlik kuralları:
 *  - Parola ve e-posta değişikliği mevcut parolayı ister (yeniden doğrulama).
 *  - Parola değişince diğer bütün oturumlar kapanır; bu cihaz yeni jetonla sürer.
 *  - E-posta yeni adrese giden bağlantıyla onaylanınca değişir; eski adrese
 *    hem istekte hem değişiklikte uyarı gider.
 */
import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, Logger, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { hashPassword, verifyPassword } from '../auth/password';
import { PrismaService } from '../db/prisma.service';
import { onCommit } from '../db/request-context';
import { MAIL_SENDER, MailSender } from '../mail/mail';
import { formatDate } from '../mail/templates';
import { buildInvitationToken, newInvitationSecret, parseInvitationToken, secretMatches } from '../members/invitation-token';
import { emailChangeConfirmMail, emailChangeNoticeMail, passwordChangedMail } from './account-mail';
import { recordSecurityEvent, SECURITY_EVENT_LABEL, SessionsService } from './sessions.service';
import { describeDevice } from './device';
import { tmsg } from '../i18n/msg';
import { requestLanguage } from '../i18n/language';
import { customerUrl } from '../platform/portal';
import { emailText } from '../members/login-type';
import { labelText } from '../i18n/label-text';

export const EMAIL_CHANGE_TTL_HOURS = 24;
const EMAIL_CHANGE_MAX_ATTEMPTS = 5;
/** Saatte en çok bu kadar e-posta değişikliği isteği (yeni adreslere posta yağdırılmasın). */
const EMAIL_CHANGE_PER_HOUR = 3;
/**
 * Mevcut parolayla yeniden doğrulama: ele geçirilmiş bir jetonla parola
 * tahmin edilmesin diye 15 dakikada en çok 5 hatalı deneme.
 */
export const REAUTH_MAX_FAILURES = 5;
const REAUTH_WINDOW_MS = 15 * 60_000;
const REAUTH_FAILED_KINDS = ['PASSWORD_CHANGE_FAILED', 'EMAIL_CHANGE_FAILED'];

const INVALID_LINK = tmsg('Bağlantı geçersiz ya da süresi dolmuş. Hesabım sayfasından yeniden isteyin.');

@Injectable()
export class AccountService {
  private readonly logger = new Logger('AccountService');

  constructor(
    private readonly db: PrismaService,
    private readonly sessions: SessionsService,
    @Inject(MAIL_SENDER) private readonly mail: MailSender,
  ) {}

  /** Hesabım sayfasının tamamı: profil, üyelikler, bekleyen e-posta değişikliği, güvenlik özeti. */
  async overview(userId: string, sessionId: string | undefined, now = new Date()) {
    return this.db.run({ userId }, async (tx) => {
      const user = await tx.user.findUnique({
        where: { id: userId },
        select: { id: true, email: true, fullName: true, phone: true, emailVerifiedAt: true, phoneVerifiedAt: true, marketingEmailsAt: true, passwordChangedAt: true, createdAt: true },
      });
      if (!user) throw new UnauthorizedException();
      const memberships = await tx.membership.findMany({
        where: { userId, status: 'ACTIVE' },
        include: { account: { select: { id: true, name: true } }, role: { select: { name: true, isOwner: true } } },
        orderBy: { createdAt: 'asc' },
      });
      const pending = await tx.emailChangeRequest.findFirst({
        where: { userId, confirmedAt: null, cancelledAt: null, expiresAt: { gt: now } },
        orderBy: { createdAt: 'desc' },
      });
      const openSessions = await tx.userSession.count({ where: { userId, revokedAt: null, expiresAt: { gt: now } } });
      const current = sessionId ? await tx.userSession.findUnique({ where: { id: sessionId } }) : null;
      const lastLogin = await tx.userSecurityEvent.findFirst({ where: { userId, kind: 'LOGIN' }, orderBy: { createdAt: 'desc' }, skip: 1 });
      return {
        user: {
          id: user.id,
          email: emailText(user.email),
          fullName: user.fullName,
          phone: user.phone,
          emailVerified: !!user.emailVerifiedAt,
          phoneVerified: !!(user.phone && user.phoneVerifiedAt),
          createdAt: user.createdAt,
          marketingEmails: !!user.marketingEmailsAt,
        },
        memberships: memberships.map((m) => ({ accountId: m.account.id, accountName: m.account.name, roleName: m.role.name, isOwner: m.role.isOwner, since: m.createdAt })),
        pendingEmailChange: pending ? { newEmail: pending.newEmail, requestedAt: pending.createdAt, expiresAt: pending.expiresAt } : null,
        security: {
          passwordChangedAt: user.passwordChangedAt,
          openSessions,
          currentSession: current ? { id: current.id, createdAt: current.createdAt, device: describeDevice(current.userAgent) } : null,
          previousLoginAt: lastLogin?.createdAt ?? null,
        },
      };
    });
  }

  async updateProfile(userId: string, fullName: string) {
    return this.db.run({ userId }, async (tx) => {
      const before = await tx.user.findUnique({ where: { id: userId }, select: { fullName: true } });
      if (!before) throw new UnauthorizedException();
      if (before.fullName === fullName) return { fullName };
      await tx.user.update({ where: { id: userId }, data: { fullName } });
      await recordSecurityEvent(tx, userId, 'PROFILE_UPDATED', { field: 'fullName' });
      return { fullName };
    });
  }

  /** Tanıtım e-postası izni. Hesapla ilgili e-postalar (fatura, ödeme, parola) bundan bağımsızdır. */
  async setMarketingEmails(userId: string, enabled: boolean) {
    return this.db.run({ userId }, async (tx) => {
      const { count } = await tx.user.updateMany({ where: { id: userId, marketingEmailsAt: enabled ? null : { not: null } }, data: { marketingEmailsAt: enabled ? new Date() : null } });
      if (count) await recordSecurityEvent(tx, userId, 'PROFILE_UPDATED', { field: 'marketingEmails', enabled });
      return { marketingEmails: enabled };
    });
  }

  /**
   * Mevcut parolayı denetler. Son 15 dakikadaki hatalı denemeler sınırı
   * aştıysa parola hiç denenmez; hatalı deneme güvenlik olayı olarak yazılır.
   */
  private async reauthenticate(userId: string, passwordHash: string, password: string, failedKind: 'PASSWORD_CHANGE_FAILED' | 'EMAIL_CHANGE_FAILED', now = new Date()) {
    const failures = await this.db.run({ userId }, (tx) =>
      tx.userSecurityEvent.count({ where: { userId, kind: { in: REAUTH_FAILED_KINDS }, createdAt: { gte: new Date(now.getTime() - REAUTH_WINDOW_MS) } } }),
    );
    if (failures >= REAUTH_MAX_FAILURES) {
      throw new BadRequestException({ statusCode: 400, code: 'TOO_MANY_REQUESTS', message: 'Çok fazla hatalı parola denemesi. 15 dakika sonra yeniden deneyin.' });
    }
    if (!(await verifyPassword(password, passwordHash))) {
      await this.db.run({ userId }, (tx) => recordSecurityEvent(tx, userId, failedKind));
      throw new ForbiddenException({ statusCode: 403, code: 'WRONG_PASSWORD', message: 'Mevcut parola hatalı.' });
    }
  }

  /**
   * Parola değiştirme: mevcut parola doğru olmalı. Diğer oturumlar kapanır,
   * bu cihaz için yeni bir oturum ve jeton döner (eski jeton geçersizleşir).
   */
  async changePassword(userId: string, sessionId: string | undefined, current: string, next: string) {
    const user = await this.db.run({ userId }, (tx) => tx.user.findUnique({ where: { id: userId }, select: { passwordHash: true, fullName: true, email: true } }));
    if (!user?.email) throw new UnauthorizedException();
    const oldEmail = user.email;
    await this.reauthenticate(userId, user.passwordHash, current, 'PASSWORD_CHANGE_FAILED');
    if (current === next) throw new BadRequestException('Yeni parola eskisiyle aynı olamaz.');
    const passwordHash = await hashPassword(next);
    const lang = await requestLanguage();
    // Saniye sınırı: jetonların `iat` değeri saniyedir. Değişiklik anı bir
    // önceki tam saniyeye çekilir ki hemen ardından verilen yeni jeton geçerli olsun.
    const now = new Date(Math.floor(Date.now() / 1000) * 1000);
    const revoked = await this.db.run({ userId }, async (tx) => {
      await tx.user.update({ where: { id: userId }, data: { passwordHash, passwordChangedAt: now } });
      const r = await this.sessions.revokeOthersInTx(tx, userId, undefined, 'PASSWORD', now);
      await recordSecurityEvent(tx, userId, 'PASSWORD_CHANGED', { closedSessions: r.count });
      onCommit(() => this.send(oldEmail, passwordChangedMail({ name: user.fullName, when: formatDate(now, undefined, lang) }, lang)));
      return r.count;
    });
    const fresh = await this.sessions.issue(userId, passwordHash, { event: false });
    return { accessToken: fresh.token, sessionId: fresh.sessionId, closedSessions: Math.max(0, revoked - (sessionId ? 1 : 0)) };
  }

  /** E-posta değişikliği ister: mevcut parola, yeni adrese onay bağlantısı, eski adrese uyarı. */
  async requestEmailChange(userId: string, newEmail: string, currentPassword: string, now = new Date()) {
    const user = await this.db.run({ userId }, (tx) => tx.user.findUnique({ where: { id: userId }, select: { passwordHash: true, fullName: true, email: true } }));
    if (!user?.email) throw new UnauthorizedException();
    const oldEmail = user.email;
    await this.reauthenticate(userId, user.passwordHash, currentPassword, 'EMAIL_CHANGE_FAILED', now);
    if (newEmail === oldEmail) throw new BadRequestException('Yeni adres şu anki adresinizle aynı.');
    const issued = await this.db.run({ userId }, async (tx) => {
      const taken = await tx.user.findUnique({ where: { email: newEmail }, select: { id: true } });
      // Adresin başka kişide kayıtlı olduğu söylenir: kayıt formu da aynı bilgiyi verir.
      if (taken) throw new ConflictException('Bu e-posta adresiyle kayıtlı başka bir kullanıcı var.');
      const recent = await tx.emailChangeRequest.count({ where: { userId, createdAt: { gte: new Date(now.getTime() - 3_600_000) } } });
      if (recent >= EMAIL_CHANGE_PER_HOUR) {
        throw new BadRequestException({ statusCode: 400, code: 'TOO_MANY_REQUESTS', message: 'Bir saat içinde en fazla 3 değişiklik isteyebilirsiniz. Biraz sonra yeniden deneyin.' });
      }
      // Önceki bekleyen istekler geçersiz olur: yalnızca son bağlantı çalışır.
      await tx.emailChangeRequest.updateMany({ where: { userId, confirmedAt: null, cancelledAt: null }, data: { cancelledAt: now } });
      const { secret, secretHash } = newInvitationSecret();
      const row = await tx.emailChangeRequest.create({
        data: { userId, oldEmail, newEmail, secretHash, expiresAt: new Date(now.getTime() + EMAIL_CHANGE_TTL_HOURS * 3_600_000), createdAt: now },
      });
      await recordSecurityEvent(tx, userId, 'EMAIL_CHANGE_REQUESTED', { newEmail });
      return { row, token: buildInvitationToken(userId, row.id, secret) };
    });
    const link = `${customerUrl()}/eposta-degistir#${issued.token}`;
    const lang = await requestLanguage();
    await this.send(newEmail, emailChangeConfirmMail({ name: user.fullName, newEmail, link, hours: EMAIL_CHANGE_TTL_HOURS }, lang));
    await this.send(oldEmail, emailChangeNoticeMail({ name: user.fullName, newEmail, stage: 'requested' }, lang));
    return { pendingEmailChange: { newEmail, requestedAt: issued.row.createdAt, expiresAt: issued.row.expiresAt } };
  }

  async cancelEmailChange(userId: string, now = new Date()) {
    return this.db.run({ userId }, async (tx) => {
      const res = await tx.emailChangeRequest.updateMany({ where: { userId, confirmedAt: null, cancelledAt: null }, data: { cancelledAt: now } });
      if (res.count) await recordSecurityEvent(tx, userId, 'EMAIL_CHANGE_CANCELLED');
      return { cancelled: res.count > 0 };
    });
  }

  /** E-postadaki bağlantı (giriş gerekmez). Jeton: `<kişi>.<istek>.<gizli>`. */
  async confirmEmailChange(token: string, now = new Date()) {
    const parsed = parseInvitationToken(token);
    if (!parsed) throw new BadRequestException(INVALID_LINK);
    const { accountId: userId, invitationId: requestId, secret } = parsed;
    const result = await this.db
      .run({ userId }, async (tx) => {
        const row = await tx.emailChangeRequest.findUnique({ where: { id: requestId } });
        if (!row || row.userId !== userId || row.confirmedAt || row.cancelledAt || row.expiresAt.getTime() <= now.getTime() || row.attempts >= EMAIL_CHANGE_MAX_ATTEMPTS) {
          return null;
        }
        if (!secretMatches(secret, row.secretHash)) {
          await tx.emailChangeRequest.update({ where: { id: row.id }, data: { attempts: { increment: 1 } } });
          return null;
        }
        const user = await tx.user.findUnique({ where: { id: userId }, select: { email: true, fullName: true } });
        if (!user || user.email !== row.oldEmail) return null;
        const claimed = await tx.emailChangeRequest.updateMany({ where: { id: row.id, confirmedAt: null }, data: { confirmedAt: now } });
        if (claimed.count !== 1) return null;
        await tx.user.update({ where: { id: userId }, data: { email: row.newEmail, emailVerifiedAt: now } });
        await recordSecurityEvent(tx, userId, 'EMAIL_CHANGED', { from: row.oldEmail, to: row.newEmail });
        return { oldEmail: row.oldEmail, newEmail: row.newEmail, name: user.fullName };
      })
      .catch((e) => {
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
          throw new ConflictException('Bu e-posta adresi bu arada başka bir kullanıcıya kaydedildi. Başka bir adres deneyin.');
        }
        throw e;
      });
    if (!result) throw new BadRequestException(INVALID_LINK);
    await this.send(result.oldEmail, emailChangeNoticeMail({ name: result.name, newEmail: result.newEmail, stage: 'changed' }, await requestLanguage()));
    return { email: result.newEmail };
  }

  sessionsList(userId: string, sessionId: string | undefined) {
    return this.sessions.list(userId, sessionId);
  }

  async revokeSession(userId: string, currentSessionId: string | undefined, id: string) {
    if (id === currentSessionId) throw new BadRequestException('Bu cihazdaki oturumu kapatmak için çıkış yapın.');
    const ok = await this.sessions.revoke(userId, id, 'USER');
    if (!ok) throw new NotFoundException('Oturum bulunamadı ya da zaten kapalı.');
    return { revoked: true };
  }

  async revokeOthers(userId: string, currentSessionId: string | undefined) {
    return this.db.run({ userId }, async (tx) => {
      const r = await this.sessions.revokeOthersInTx(tx, userId, currentSessionId, 'OTHERS');
      await recordSecurityEvent(tx, userId, 'SESSIONS_REVOKED', { count: r.count });
      return { revoked: r.count };
    });
  }

  renewSession(userId: string, sessionId: string | undefined) {
    return this.sessions.renew(userId, sessionId);
  }

  async logout(userId: string, sessionId: string | undefined) {
    if (sessionId) await this.sessions.revoke(userId, sessionId, 'LOGOUT');
    return { ok: true };
  }

  async securityEvents(userId: string) {
    const rows = await this.db.run({ userId }, (tx) => tx.userSecurityEvent.findMany({ where: { userId }, orderBy: { createdAt: 'desc' }, take: 50 }));
    return {
      items: rows.map((r) => ({
        id: r.id,
        kind: r.kind,
        label: labelText(SECURITY_EVENT_LABEL[r.kind]) ?? r.kind,
        meta: r.meta,
        ip: r.ip,
        device: describeDevice(r.userAgent),
        createdAt: r.createdAt,
      })),
    };
  }

  private async send(to: string, m: { subject: string; text: string; html: string }) {
    try {
      await this.mail.send({ to, ...m });
    } catch (e) {
      this.logger.error(`Hesap güvenliği e-postası gönderilemedi: ${String(e)}`);
    }
  }
}
