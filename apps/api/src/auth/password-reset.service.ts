import { BadRequestException, Inject, Injectable, Logger } from '@nestjs/common';

import { PrismaService } from '../db/prisma.service';
import { appUrl, MAIL_SENDER, MailSender } from '../mail/mail';
import { hashPassword } from './password';
import { buildResetToken, newResetSecret, parseResetToken, secretMatches } from './reset-token';

const TOKEN_TTL_MS = 60 * 60_000;
const WINDOW_MS = 15 * 60_000;
const MAX_PER_WINDOW = 3;
const INVALID = 'Bağlantı geçersiz veya süresi dolmuş. Yeni bir bağlantı isteyin.';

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
    const issued = await this.db.run({}, async (tx) => {
      const user = await tx.user.findUnique({ where: { email }, select: { id: true, email: true, fullName: true } });
      if (!user) return null;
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
      const link = `${appUrl()}/sifre-yenile#${issued.token}`;
      // Yanıt süresi e-postanın kayıtlı olup olmadığını ele vermesin diye beklenmez.
      void this.mail
        .send({
          to: issued.user.email,
          subject: 'Parola sıfırlama',
          text:
            `Merhaba ${issued.user.fullName},\n\n` +
            `Parolanızı sıfırlamak için bu bağlantıyı açın (1 saat geçerli):\n${link}\n\n` +
            'Bu isteği siz yapmadıysanız bu e-postayı yok sayabilirsiniz; parolanız değişmez.',
        })
        .catch((e) => this.logger.error(`Parola sıfırlama e-postası gönderilemedi: ${String(e)}`));
    }
    return { ok: true };
  }

  async reset(token: string, password: string) {
    const parsed = parseResetToken(token);
    if (!parsed) throw new BadRequestException(INVALID);
    const passwordHash = await hashPassword(password);
    const ok = await this.db.run({}, async (tx) => {
      const row = await tx.passwordResetToken.findUnique({ where: { id: parsed.id } });
      if (!row || row.usedAt || row.expiresAt.getTime() < Date.now() || !secretMatches(parsed.secret, row.secretHash)) {
        return false;
      }
      const now = new Date();
      // Aynı bağlantı iki kez kullanılamasın: yalnızca hâlâ kullanılmamışsa işaretlenir.
      const claimed = await tx.passwordResetToken.updateMany({ where: { id: row.id, usedAt: null }, data: { usedAt: now } });
      if (claimed.count !== 1) return false;
      await tx.user.update({ where: { id: row.userId }, data: { passwordHash, passwordChangedAt: now } });
      await tx.passwordResetToken.updateMany({ where: { userId: row.userId, usedAt: null }, data: { usedAt: now } });
      return true;
    });
    if (!ok) throw new BadRequestException(INVALID);
    return { ok: true };
  }
}
