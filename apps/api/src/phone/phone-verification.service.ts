import { BadRequestException, HttpException, HttpStatus, Inject, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';

import { PrismaService, type Tx } from '../db/prisma.service';
import { lockRow } from '../db/row-lock';
import { appName } from '../mail/mail';
import { normalizePhone } from '../trial/trial';
import {
  CODE_TTL_MINUTES,
  codeHash,
  codeMatches,
  codeMessage,
  IP_WINDOWS,
  ipHash,
  isTurkishMobile,
  MAX_CODE_ATTEMPTS,
  newPhoneCode,
  normalizePhoneCode,
  PHONE_WINDOWS,
  phoneHash,
  RESEND_COOLDOWN_SECONDS,
  RETENTION_MS,
  USER_WINDOWS,
  windowWait,
} from './phone-code';
import { maskPhone, SMS_SENDER, SmsSendError, type SmsSender } from './sms';
import { PhoneVerificationSwitch } from './verification-switch';
import { tmsg } from '../i18n/msg';
import { requestLanguage } from '../i18n/language';

export type PhoneCodePurpose = 'SIGNUP' | 'NEW_ACCOUNT' | 'CHANGE';

const INVALID_CODE = tmsg('Kod geçersiz veya süresi dolmuş. Yeni kod isteyin.');
const DEFAULT_DAILY_LIMIT = 500;

export function smsDailyLimit(env: NodeJS.ProcessEnv = process.env): number {
  const n = Number(env.SMS_DAILY_LIMIT ?? DEFAULT_DAILY_LIMIT);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : DEFAULT_DAILY_LIMIT;
}

/** Doğru yazılmış ama henüz işlemde kullanılmamış kod. */
export interface CheckedPhone {
  verificationId: string;
  /** Normalleştirilmiş numara. */
  phone: string;
}

/**
 * SMS ile telefon doğrulaması.
 *
 * Akış: kişi numarasını yazıp kod ister (`requestCode`), SMS'teki kodu
 * işlemle (kayıt, yeni hesap, telefon değişikliği) birlikte gönderir.
 * İşlem kodu önce `check` ile denetler (yanlış deneme ayrı işlemde sayılır,
 * işlem geri alınsa da sayaç kalır), sonra kendi veritabanı işleminin içinde
 * `consume` ile tüketir. İşlem başka bir nedenle başarısız olursa (ör. e-posta
 * kayıtlı) doğru yazılmış kod süresi bitene kadar yeniden kullanılabilir.
 *
 * Sınırlar: kod 5 dakika, kod başına 5 yanlış deneme; aynı numaraya 60 sn ara,
 * saatte 5, günde 10; aynı IP'den saatte 10, günde 30; giriş yapmış kişiden
 * günde 10; bütün sistemde günde `SMS_DAILY_LIMIT` (varsayılan 500). Yalnızca
 * Türkiye cep telefonlarına (05xx) gönderilir.
 */
@Injectable()
export class PhoneVerificationService {
  private readonly logger = new Logger('PhoneVerification');
  private get dailyLimit() { return this.sms.dailyLimit ?? smsDailyLimit(); }

  constructor(
    private readonly db: PrismaService,
    @Inject(SMS_SENDER) private readonly sms: SmsSender,
    private readonly switcher: PhoneVerificationSwitch,
  ) {}

  /**
   * Doğrulama açık mı: SMS sağlayıcısı seçilmiş VE firma panelinde "Kayıtta
   * telefon numarasını SMS ile doğrula" açık. Kapalıyken kayıt, yeni hesap ve
   * telefon değişikliği kod istemez; telefon doğrulanmamış kaydedilir.
   */
  get required(): boolean {
    return this.sms.enabled && this.switcher.enabled;
  }

  config() {
    return {
      required: this.required,
      codeLength: 6,
      ttlMinutes: CODE_TTL_MINUTES,
      resendSeconds: RESEND_COOLDOWN_SECONDS,
      /** Gerçek bir SMS servisiyle mi gidiyor (değilse kod sunucu günlüğüne yazılır). */
      smsDelivered: this.sms.driver !== 'log' && this.sms.driver !== 'none',
    };
  }

  /** Numarayı denetler ve normalleştirir: yalnızca Türkiye cep telefonu. */
  normalize(raw: string): string {
    const phone = normalizePhone(raw);
    if (!isTurkishMobile(phone)) {
      throw new BadRequestException({
        statusCode: 400,
        code: 'PHONE_INVALID',
        message: 'Yalnızca Türkiye cep telefonu numarası kabul ediliyor (05xx xxx xx xx).',
      });
    }
    return phone;
  }

  /** Numaraya yeni kod gönderir. Aynı amaçla istenmiş eski kodlar geçersiz olur. */
  async requestCode(input: { phone: string; purpose: PhoneCodePurpose; userId?: string; ip?: string; now?: Date }) {
    const lang = await requestLanguage();
    if (!this.required) {
      throw new BadRequestException({ statusCode: 400, code: 'PHONE_VERIFICATION_OFF', message: 'Telefon doğrulaması şu an kapalı; kod gerekmiyor.' });
    }
    const now = input.now ?? new Date();
    const phone = this.normalize(input.phone);
    const pHash = phoneHash(phone);
    const iHash = ipHash(input.ip);
    const userId = input.userId ?? null;
    const dayAgo = new Date(now.getTime() - 24 * 3600_000);

    const created = await this.db.run(userId ? { userId } : {}, async (tx) => {
      // Eski kayıtları temizle (kişisel veri gereğinden uzun tutulmasın).
      await tx.phoneVerification.deleteMany({ where: { createdAt: { lt: new Date(now.getTime() - RETENTION_MS) } } });

      if (input.purpose === 'CHANGE' && userId) {
        const me = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { phone: true, phoneVerifiedAt: true } });
        if (me.phoneVerifiedAt && normalizePhone(me.phone) === phone) {
          return { error: new BadRequestException({ statusCode: 400, code: 'PHONE_SAME', message: 'Bu numara zaten doğrulanmış telefonunuz.' }) };
        }
      }

      const byPhone = await tx.phoneVerification.findMany({ where: { phoneHash: pHash, createdAt: { gt: dayAgo } }, select: { createdAt: true } });
      let wait = windowWait(byPhone.map((r) => r.createdAt), now, PHONE_WINDOWS, RESEND_COOLDOWN_SECONDS);
      if (iHash) {
        const byIp = await tx.phoneVerification.findMany({ where: { ipHash: iHash, createdAt: { gt: dayAgo } }, select: { createdAt: true } });
        wait = Math.max(wait, windowWait(byIp.map((r) => r.createdAt), now, IP_WINDOWS));
      }
      if (userId) {
        const byUser = await tx.phoneVerification.findMany({ where: { userId, createdAt: { gt: dayAgo } }, select: { createdAt: true } });
        wait = Math.max(wait, windowWait(byUser.map((r) => r.createdAt), now, USER_WINDOWS));
      }
      if (wait > 0) return { wait };

      const today = await tx.phoneVerification.count({ where: { createdAt: { gt: dayAgo } } });
      if (today >= this.dailyLimit) return { dailyLimit: true as const };

      await tx.phoneVerification.updateMany({
        where: { phoneHash: pHash, purpose: input.purpose, userId, usedAt: null },
        data: { usedAt: now },
      });
      const id = randomUUID();
      const code = newPhoneCode();
      const row = await tx.phoneVerification.create({
        data: {
          id,
          purpose: input.purpose,
          phoneHash: pHash,
          userId,
          codeHash: codeHash(id, code),
          expiresAt: new Date(now.getTime() + CODE_TTL_MINUTES * 60_000),
          ipHash: iHash,
          createdAt: now,
        },
      });
      return { id: row.id, code, expiresAt: row.expiresAt };
    });

    if ('error' in created) throw created.error;
    if ('wait' in created) {
      const wait = created.wait ?? 0;
      throw new HttpException(
        {
          statusCode: 429,
          code: 'PHONE_CODE_RESEND_LIMIT',
          retryAfterSec: wait,
          message: wait <= RESEND_COOLDOWN_SECONDS ? tmsg('Yeni kodu {saniye} saniye sonra isteyebilirsiniz.', { saniye: wait }) : tooManyCodes(wait),
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    if ('dailyLimit' in created) {
      this.logger.error(`Günlük SMS sınırına ulaşıldı (SMS_DAILY_LIMIT=${this.dailyLimit}). Kötüye kullanım olabilir; günlükleri inceleyin.`);
      throw new ServiceUnavailableException({ statusCode: 503, code: 'SMS_DAILY_LIMIT', message: 'Şu an doğrulama kodu gönderilemiyor. Lütfen daha sonra tekrar deneyin.' });
    }

    try {
      await this.sms.send({ to: phone, text: codeMessage(created.code, appName(), lang) });
    } catch (e) {
      // Gönderilemeyen kod kullanılamaz; sınırlara yine sayılır (sağlayıcı hatasında tekrar tekrar denenmesin).
      await this.db.run({}, (tx) => tx.phoneVerification.update({ where: { id: created.id }, data: { usedAt: new Date() } }));
      const err = e instanceof SmsSendError ? e : new SmsSendError(String(e));
      const log = `Doğrulama SMS'i gönderilemedi (${maskPhone(phone)}): ${err.message}`;
      if (err.permanent) this.logger.error(log);
      else this.logger.warn(log);
      throw new HttpException(
        { statusCode: 502, code: 'SMS_SEND_FAILED', message: 'Doğrulama SMS\'i gönderilemedi. Numarayı kontrol edip biraz sonra tekrar deneyin.' },
        HttpStatus.BAD_GATEWAY,
      );
    }
    return { sent: true, expiresAt: created.expiresAt, retryAfterSec: RESEND_COOLDOWN_SECONDS, smsDelivered: this.config().smsDelivered };
  }

  /**
   * Kodu denetler. Yanlışsa deneme sayılır ve hata fırlatılır; doğruysa kayıt
   * "doğrulandı" işaretlenir ve işlemin `consume` ile tüketmesi için döner.
   */
  async check(input: { phone: string; code?: string | null; purpose: PhoneCodePurpose; userId?: string; now?: Date }): Promise<CheckedPhone> {
    const now = input.now ?? new Date();
    const phone = this.normalize(input.phone);
    const code = normalizePhoneCode(input.code);
    if (!input.code) {
      throw new BadRequestException({ statusCode: 400, code: 'PHONE_CODE_REQUIRED', message: 'Telefonunuza gönderilen doğrulama kodunu yazın.' });
    }
    const userId = input.userId ?? null;
    const outcome = await this.db.run(userId ? { userId } : {}, async (tx) => {
      const last = await tx.phoneVerification.findFirst({
        where: { phoneHash: phoneHash(phone), purpose: input.purpose, userId, usedAt: null, expiresAt: { gt: now } },
        orderBy: { createdAt: 'desc' },
        select: { id: true },
      });
      if (last) await lockRow(tx, 'phone_verifications', last.id);
      const row = last && (await tx.phoneVerification.findFirst({ where: { id: last.id, usedAt: null } }));
      if (!row) return { ok: false as const, attemptsLeft: 0 };
      if (code && codeMatches(row.id, code, row.codeHash)) {
        if (!row.verifiedAt) await tx.phoneVerification.update({ where: { id: row.id }, data: { verifiedAt: now } });
        return { ok: true as const, id: row.id };
      }
      const attempts = row.attempts + 1;
      await tx.phoneVerification.update({
        where: { id: row.id },
        data: { attempts, usedAt: attempts >= MAX_CODE_ATTEMPTS ? now : null },
      });
      return { ok: false as const, attemptsLeft: Math.max(0, MAX_CODE_ATTEMPTS - attempts) };
    });
    if (!outcome.ok) {
      throw new BadRequestException({
        statusCode: 400,
        code: 'PHONE_CODE_INVALID',
        attemptsLeft: outcome.attemptsLeft,
        message: outcome.attemptsLeft > 0 ? tmsg('Doğrulama kodu hatalı. {kalan} deneme hakkınız kaldı.', { kalan: outcome.attemptsLeft }) : INVALID_CODE,
      });
    }
    return { verificationId: outcome.id, phone };
  }

  /**
   * Doğrulanmış kodu işlemin içinde tüketir. Aynı kod aynı anda iki işlemde
   * kullanılırsa ikincisi hata alır.
   */
  async consume(tx: Tx, checked: CheckedPhone, now = new Date()) {
    const r = await tx.phoneVerification.updateMany({
      where: { id: checked.verificationId, usedAt: null, verifiedAt: { not: null } },
      data: { usedAt: now },
    });
    if (r.count !== 1) {
      throw new BadRequestException({ statusCode: 400, code: 'PHONE_CODE_INVALID', attemptsLeft: 0, message: INVALID_CODE });
    }
  }
}

function tooManyCodes(sec: number): string {
  if (sec < 3600) return tmsg('Çok fazla kod istendi. {dakika} dakika sonra yeniden deneyin.', { dakika: Math.ceil(sec / 60) });
  return tmsg('Çok fazla kod istendi. {saat} saat sonra yeniden deneyin.', { saat: Math.ceil(sec / 3600) });
}
