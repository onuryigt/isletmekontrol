/**
 * E-posta doğrulama: saf yardımcılar (kod, jeton, kurallar).
 *
 * Her gönderimde 6 haneli bir kod ve bir bağlantı jetonu (`<kayıt>.<gizli>`)
 * üretilir; ikisinin de yalnızca özeti saklanır. Kod giriş yapmış kişinin
 * kendisi tarafından yazılır, bağlantı giriş gerektirmez.
 */
import { createHash, randomInt, timingSafeEqual } from 'node:crypto';

import { buildResetToken, newResetSecret, parseResetToken } from './reset-token';

/** Kod ve bağlantı bu kadar geçerli. */
export const VERIFICATION_TTL_MINUTES = 60;
/** Bir kod için en fazla yanlış deneme; aşılınca yeni kod istenmeli. */
export const MAX_CODE_ATTEMPTS = 5;
/** İki gönderim arasında en az bu kadar beklenir. */
export const RESEND_COOLDOWN_SECONDS = 60;
/** Bir saatte en fazla bu kadar doğrulama e-postası. */
export const MAX_SENDS_PER_HOUR = 5;

export function newVerificationCode(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, '0');
}

export function hashCode(userId: string, code: string): string {
  // Kullanıcıya bağlı özet: aynı kod iki kişide aynı özeti vermez.
  return createHash('sha256').update(`${userId}:${code}`).digest('hex');
}

export function codeMatches(userId: string, code: string, stored: string): boolean {
  const a = Buffer.from(hashCode(userId, code), 'hex');
  const b = Buffer.from(stored, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Kullanıcının yazdığı kodu sadeleştirir (boşluk ve tireleri atar). */
export function normalizeCode(input: string): string | null {
  const digits = input.replace(/[\s-]/g, '');
  return /^\d{6}$/.test(digits) ? digits : null;
}

export const newVerificationSecret = newResetSecret;
export const buildVerificationToken = buildResetToken;
export const parseVerificationToken = parseResetToken;

/**
 * Yeni gönderime izin var mı? `sentAt` son bir saatteki gönderimler
 * (yeniden eskiye ya da karışık). İzin yoksa kaç saniye beklenmesi gerektiği döner.
 */
export function resendWait(sentAt: Date[], now: Date): number {
  const ms = now.getTime();
  const recent = sentAt.map((d) => d.getTime()).filter((t) => t > ms - 3600_000).sort((a, b) => b - a);
  let wait = 0;
  if (recent.length) wait = Math.max(wait, recent[0] + RESEND_COOLDOWN_SECONDS * 1000 - ms);
  if (recent.length >= MAX_SENDS_PER_HOUR) {
    const oldest = recent[MAX_SENDS_PER_HOUR - 1];
    wait = Math.max(wait, oldest + 3600_000 - ms);
  }
  return wait > 0 ? Math.ceil(wait / 1000) : 0;
}
