import { BadRequestException, Inject, Injectable, Logger } from '@nestjs/common';

import { currentPortal, customerUrl, portalAdmin } from '../platform/portal';
import { PrismaService } from '../db/prisma.service';
import { MAIL_SENDER, MailSender } from '../mail/mail';
import { recordSecurityEvent } from '../account/sessions.service';
import { passwordResetMail } from '../mail/templates';
import { markEmailVerified } from './email-verification.service';
import { hashPassword } from './password';
import { buildResetToken, newResetSecret, parseResetToken, secretMatches } from './reset-token';
import { tmsg } from '../i18n/msg';
import { requestLanguage } from '../i18n/language';

const TOKEN_TTL_MS = 60 * 60_000;
const WINDOW_MS = 15 * 60_000;
const MAX_PER_WINDOW = 3;
const INVALID = tmsg('Bağlantı geçersiz veya süresi dolmuş. Yeni bir bağlantı isteyin.');

const usable = (row: { usedAt: Date | null; expiresAt: Date; secretHash: string }, secret: string) =>
  !row.usedAt && row.expiresAt.getTime() >= Date.now() && secretMatches(secret, row.secretHash);

/**
 * Parola sıfırlama. İstek her durumda aynı yanıtı verir (e-postanın kayıtlı
 * olup olmadığı belli olmaz). Bağlantı 1 saat geçerlidir ve bir kez
 * kullanılır; parola değişince eski oturumlar da kapanır.
 */
@Injectable()
export class PasswordResetService {
  private readonly logger = new Logger(PasswordResetService.name);

  constructor(
    private readonly db: PrismaService,
    @Inject(MAIL_SENDER) private readonly mail: MailSender,
  ) {}

  async requestReset(email: string) {
    const lang = await requestLanguage();
    const portal = currentPortal();
    const user = await this.db.run({}, tx => tx.user.findUnique({ where: { email }, select: { id: true, email: true, fullName: true } }));
    if (!user) return { ok: true };
    const issued = await this.db.run({ userId: user.id }, async (tx) => {
      if (portal && !await portalAdmin(tx, user.id)) return null;
      // Recheck the destination inside the same transaction as token issuance.
      const current = await tx.user.findUnique({ where: { id: user.id }, select: { email: true } });
      if (current?.email !== email) return null;
      const recent = await tx.passwordResetToken.count({
        where: { userId: user.id, createdAt: { gte: new Date(Date.now() - WINDOW_MS) } },
      });
      if (recent >= MAX_PER_WINDOW) return null;
      const { secret, secretHash } = newResetSecret();
      const row = await tx.passwordResetToken.create({
        data: { userId: user.id, secretHash, expiresAt: new Date(Date.now() + TOKEN_TTL_MS) },
      });
      return { user, token: buildResetToken(row.id, secret) };
    });
    if (issued) {
      const base = portal ? `https://${portal}.roofpos.com` : customerUrl();
      const link = `${base}/sifre-yenile#${issued.token}`;
      // Yanıt süresi e-postanın kayıtlı olup olmadığını ele vermesin diye beklenmez.
      void this.mail
        .send({ to: issued.user.email, ...passwordResetMail({ name: issued.user.fullName, link }, lang) })
        .catch((e) => this.logger.error(`Parola sıfırlama e-postası gönderilemedi: ${String(e)}`));
    }
    return { ok: true };
  }

  /** Bağlantı açılınca: süresi dolmuş, kullanılmış ve uydurma bağlantı aynı yanıtı alır. */
  async check(token: string) {
    const parsed = parseResetToken(token);
    const row = parsed && (await this.db.run({}, (tx) => tx.passwordResetToken.findUnique({ where: { id: parsed.id } })));
    return { valid: !!row && usable(row, parsed.secret) };
  }

  async reset(token: string, password: string) {
    const parsed = parseResetToken(token);
    if (!parsed) throw new BadRequestException(INVALID);
    const passwordHash = await hashPassword(password);
    const ok = await this.db.run({}, async (tx) => {
      const row = await tx.passwordResetToken.findUnique({ where: { id: parsed.id } });
      if (!row || !usable(row, parsed.secret)) {
        return false;
      }
      const now = new Date(Math.floor(Date.now() / 1000) * 1000);
      // Aynı bağlantı iki kez kullanılamasın: yalnızca hâlâ kullanılmamışsa işaretlenir.
      const claimed = await tx.passwordResetToken.updateMany({ where: { id: row.id, usedAt: null }, data: { usedAt: now } });
      if (claimed.count !== 1) return false;
      await tx.user.update({ where: { id: row.userId }, data: { passwordHash, passwordChangedAt: now } });
      await tx.passwordResetToken.updateMany({ where: { userId: row.userId, usedAt: null }, data: { usedAt: now } });
      // Sıfırlama bağlantısı e-postaya gitti: adresin sahibi olduğu bellidir.
      await markEmailVerified(tx, row.userId, now);
      return row.userId;
    });
    if (!ok) throw new BadRequestException(INVALID);
    // 54. aşama: açık bütün oturumlar kapanır (kişi düzeyinde işlem).
    await this.db.run({ userId: ok }, async (tx) => {
      const r = await tx.userSession.updateMany({ where: { userId: ok, revokedAt: null }, data: { revokedAt: new Date(), revokedReason: 'RESET' } });
      await recordSecurityEvent(tx, ok, 'PASSWORD_RESET', { closedSessions: r.count });
    });
    return { ok: true };
  }
}
