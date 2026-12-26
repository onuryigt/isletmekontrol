import { BadRequestException, HttpException, HttpStatus, Inject, Injectable, Logger, NotFoundException, UnauthorizedException } from '@nestjs/common';

import { PrismaService, type Tx } from '../db/prisma.service';
import { lockRow } from '../db/row-lock';
import { onCommit } from '../db/request-context';
import { MAIL_SENDER, MailSender, sendsRealMail } from '../mail/mail';
import { emailVerificationMail } from '../mail/templates';
import { secretMatches } from './reset-token';
import {
  buildVerificationToken,
  codeMatches,
  hashCode,
  MAX_CODE_ATTEMPTS,
  newVerificationCode,
  newVerificationSecret,
  normalizeCode,
  parseVerificationToken,
  RESEND_COOLDOWN_SECONDS,
  resendWait,
  VERIFICATION_TTL_MINUTES,
} from './email-verification';
import { tmsg } from '../i18n/msg';
import { requestLanguage } from '../i18n/language';
import { customerUrl } from '../platform/portal';
import { emailText } from '../members/login-type';

const INVALID_CODE = tmsg('Kod geçersiz veya süresi dolmuş. Yeni kod isteyin.');
const INVALID_LINK = tmsg('Bağlantı geçersiz veya süresi dolmuş. Uygulamaya girip yeni kod isteyin.');

/** Kişinin e-postasını doğrulanmış işaretler (davet ve parola sıfırlama da e-postanın sahibi olduğunu gösterir). */
export async function markEmailVerified(tx: Tx, userId: string, now = new Date()) {
  await tx.user.updateMany({ where: { id: userId, emailVerifiedAt: null }, data: { emailVerifiedAt: now } });
  await tx.emailVerification.updateMany({ where: { userId, usedAt: null }, data: { usedAt: now } });
}

/**
 * E-posta doğrulama. Kod ve bağlantı 60 dakika geçerlidir ve bir kez
 * kullanılır; yeni kod istenince eskileri geçersiz olur. Gönderimler arası
 * en az 60 saniye, saatte en fazla 5 gönderim. Kod başına 5 yanlış deneme.
 */
@Injectable()
export class EmailVerificationService {
  private readonly logger = new Logger('EmailVerification');

  constructor(
    private readonly db: PrismaService,
    @Inject(MAIL_SENDER) private readonly mail: MailSender,
  ) {}

  async status(userId: string, now = new Date()) {
    return this.db.run({ userId }, async (tx) => {
      const user = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { email: true, emailVerifiedAt: true } });
      if (user.emailVerifiedAt) return { email: emailText(user.email), verified: true, verifiedAt: user.emailVerifiedAt, pending: null };
      const rows = await tx.emailVerification.findMany({
        where: { userId, createdAt: { gt: new Date(now.getTime() - 3600_000) } },
        orderBy: { createdAt: 'desc' },
      });
      const active = rows.find((r) => !r.usedAt && r.expiresAt > now && r.email === user.email);
      return {
        email: emailText(user.email),
        verified: false,
        verifiedAt: null,
        pending: active ? { expiresAt: active.expiresAt, attemptsLeft: MAX_CODE_ATTEMPTS - active.attempts } : null,
        retryAfterSec: resendWait(rows.map((r) => r.createdAt), now),
        emailed: sendsRealMail(this.mail),
      };
    });
  }

  /**
   * Yeni kod gönderir. `quiet`: sınır aşılmışsa hata vermez (kayıttan hemen
   * sonraki otomatik gönderim).
   */
  async send(userId: string, opts: { quiet?: boolean; now?: Date } = {}) {
    const now = opts.now ?? new Date();
    const lang = await requestLanguage();
    const result = await this.db.run({ userId }, async (tx) => {
      const user = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { email: true, fullName: true, emailVerifiedAt: true } });
      const email = user.email;
      // E-postası olmayan kasa personelinin oturumu olamaz.
      if (!email) throw new UnauthorizedException();
      if (user.emailVerifiedAt) return { alreadyVerified: true as const };
      const recent = await tx.emailVerification.findMany({
        where: { userId, createdAt: { gt: new Date(now.getTime() - 3600_000) } },
        select: { createdAt: true },
      });
      const wait = resendWait(recent.map((r) => r.createdAt), now);
      if (wait > 0) return { wait };
      await tx.emailVerification.updateMany({ where: { userId, usedAt: null }, data: { usedAt: now } });
      const code = newVerificationCode();
      const { secret, secretHash } = newVerificationSecret();
      const row = await tx.emailVerification.create({
        data: {
          userId,
          email,
          secretHash,
          codeHash: hashCode(userId, code),
          expiresAt: new Date(now.getTime() + VERIFICATION_TTL_MINUTES * 60_000),
          createdAt: now,
        },
      });
      const link = `${customerUrl()}/eposta-dogrula#${buildVerificationToken(row.id, secret)}`;
      const mail = emailVerificationMail({ name: user.fullName, code, link, minutes: VERIFICATION_TTL_MINUTES }, lang);
      onCommit(() =>
        this.mail.send({ to: email, ...mail }).catch((e) => this.logger.error(`Doğrulama e-postası gönderilemedi: ${String(e)}`)),
      );
      return { expiresAt: row.expiresAt };
    });
    if ('alreadyVerified' in result) return { sent: false, alreadyVerified: true };
    if ('wait' in result) {
      if (opts.quiet) return { sent: false, retryAfterSec: result.wait };
      const minutes = Math.ceil((result.wait ?? 0) / 60);
      throw new HttpException(
        {
          statusCode: 429,
          code: 'VERIFICATION_RESEND_LIMIT',
          retryAfterSec: result.wait,
          message: result.wait! <= RESEND_COOLDOWN_SECONDS
            ? tmsg('Yeni kodu {saniye} saniye sonra isteyebilirsiniz.', { saniye: result.wait })
            : tmsg('Çok fazla kod istendi. {dakika} dakika sonra yeniden deneyin.', { dakika: minutes }),
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    return {
      sent: true,
      expiresAt: result.expiresAt,
      retryAfterSec: RESEND_COOLDOWN_SECONDS,
      /** Gerçek bir e-posta servisiyle mi gönderildi (değilse sunucu günlüğüne yazıldı). */
      emailed: sendsRealMail(this.mail),
    };
  }

  /** Giriş yapmış kişi e-postadaki kodu yazar. */
  async verifyCode(userId: string, input: string, now = new Date()) {
    const code = normalizeCode(input);
    const outcome = await this.db.run({ userId }, async (tx) => {
      const user = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { email: true, emailVerifiedAt: true } });
      if (!user.email) throw new UnauthorizedException();
      if (user.emailVerifiedAt) return { ok: true as const };
      const last = await tx.emailVerification.findFirst({
        where: { userId, usedAt: null, expiresAt: { gt: now }, email: user.email },
        orderBy: { createdAt: 'desc' },
        select: { id: true },
      });
      if (last) await lockRow(tx, 'email_verifications', last.id);
      const row = last && (await tx.emailVerification.findFirst({ where: { id: last.id, usedAt: null } }));
      if (!row) return { ok: false as const, attemptsLeft: 0 };
      if (code && codeMatches(userId, code, row.codeHash)) {
        await markEmailVerified(tx, userId, now);
        return { ok: true as const };
      }
      // Yanlış deneme: sayaç artar; sınıra gelince kod kullanılamaz olur.
      const attempts = row.attempts + 1;
      await tx.emailVerification.update({
        where: { id: row.id },
        data: { attempts, usedAt: attempts >= MAX_CODE_ATTEMPTS ? now : null },
      });
      return { ok: false as const, attemptsLeft: Math.max(0, MAX_CODE_ATTEMPTS - attempts) };
    });
    if (!outcome.ok) {
      throw new BadRequestException({
        statusCode: 400,
        code: 'VERIFICATION_CODE_INVALID',
        attemptsLeft: outcome.attemptsLeft,
        message: outcome.attemptsLeft > 0 ? tmsg('Kod hatalı. {kalan} deneme hakkınız kaldı.', { kalan: outcome.attemptsLeft }) : INVALID_CODE,
      });
    }
    return { verified: true };
  }

  /** E-postadaki bağlantı: giriş gerekmez, bağlantının kendisi kanıttır. */
  async verifyLink(token: string, now = new Date()) {
    const parsed = parseVerificationToken(token);
    if (!parsed) throw new BadRequestException(INVALID_LINK);
    const email = await this.db.run({}, async (tx) => {
      const row = await tx.emailVerification.findUnique({ where: { id: parsed.id }, include: { user: { select: { email: true, emailVerifiedAt: true } } } });
      if (!row || !secretMatches(parsed.secret, row.secretHash) || row.user.email !== row.email) return null;
      if (row.user.emailVerifiedAt) return row.email;
      if (row.usedAt || row.expiresAt <= now) return null;
      await markEmailVerified(tx, row.userId, now);
      return row.email;
    });
    if (!email) throw new NotFoundException(INVALID_LINK);
    return { verified: true, email };
  }
}
