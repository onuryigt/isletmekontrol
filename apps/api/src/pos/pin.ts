/**
 * Personel PIN'i ve terminal personel oturumu (POS-1).
 *
 * PIN 4-6 rakamdır, parola gibi scrypt özetiyle saklanır. Tahmin edilmesi
 * kolay PIN'ler (hep aynı rakam, ardışık) kabul edilmez. 5 hatalı denemede
 * PIN 15 dakika kilitlenir; yönetici PIN'i yenileyerek kilidi açar.
 *
 * Personel oturumu, terminale ve kişiye bağlı, imzalı kısa ömürlü bir
 * jetondur. Jeton PIN'in özetinden türeyen bir sürüm taşır: PIN değişince
 * o kişinin bütün terminal oturumları kendiliğinden düşer.
 */
import { ForbiddenException } from '@nestjs/common';
import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { tmsg } from '../i18n/msg';

export const PIN_MAX_FAILS = 5;
export const PIN_LOCK_MS = 15 * 60_000;
export const SESSION_TTL_MS = 12 * 60 * 60_000;
/** D1-11: ad seçmeden PIN girişinde terminal başına art arda hatalı deneme sınırı ve kilit süresi. */
export const DIRECT_PIN_MAX_FAILS = 10;
export const DIRECT_PIN_LOCK_MS = 15 * 60_000;

/** PIN'in kurala uymadığı durumda Türkçe neden; uygunsa `null`. */
export function pinProblem(pin: string): string | null {
  if (!/^\d{4,6}$/.test(pin)) return tmsg('PIN 4 ile 6 arasında rakamdan oluşmalı.');
  if (/^(\d)\1+$/.test(pin)) return tmsg('PIN aynı rakamın tekrarı olamaz.');
  const digits = [...pin].map(Number);
  const asc = digits.every((d, i) => i === 0 || d === (digits[i - 1] + 1) % 10);
  const desc = digits.every((d, i) => i === 0 || d === (digits[i - 1] + 9) % 10);
  if (asc || desc) return tmsg('PIN ardışık rakamlardan oluşamaz (ör. 1234).');
  return null;
}

/**
 * Kasaya yalnız telefondan QR onayıyla giren kişi. PIN satırı durur (kasa
 * oturumu ona bağlıdır) ama özetin yerinde hiçbir PIN'le eşleşmeyen bir değer
 * vardır: işareti bilmeyen bir yol ya da eski sürüm sunucu da PIN'i kabul
 * etmez. İşaret kalkınca satır silinir, kişiye yeni PIN verilir.
 */
const QR_ONLY = '!qr-';
export const newQrOnlyMark = () => QR_ONLY + randomUUID();
export const isQrOnly = (p: { pinHash: string } | null | undefined): boolean => !!p?.pinHash.startsWith(QR_ONLY);

/** Kasaya söylenen PIN sürümü: PIN değişince değişir, PIN'i ele vermez; yalnız QR ile girende yoktur. */
export const shownPinVersion = (p: { pinHash: string }): string | null => (isQrOnly(p) ? null : pinVersion(p.pinHash));
/** Sorgu koşulları: işaretli kişiler; kasada PIN'i geçerli kişiler. */
export const QR_ONLY_PIN = { pinHash: { startsWith: QR_ONLY } };
export const WITH_PIN = { NOT: QR_ONLY_PIN };
export const qrOnlyRefused = () =>
  new ForbiddenException({ statusCode: 403, code: 'POS_QR_ONLY', message: 'Bu kişi PIN kullanamaz; kasaya telefonundan QR onayıyla girer.' });

/** Oturum jetonundaki PIN sürümü: PIN özetinin kısa özeti. */
export function pinVersion(pinHash: string): string {
  return createHash('sha256').update(pinHash).digest('base64url').slice(0, 10);
}

export interface StaffSessionClaims {
  /** Hesap. */
  a: string;
  /** Terminal. */
  t: string;
  /** Üyelik. */
  m: string;
  /** PIN sürümü. */
  v: string;
  /** Bitiş (ms). */
  exp: number;
  /** D1-13: veriliş anı (ms). Eski jetonlarda yok: `exp - SESSION_TTL_MS` sayılır. */
  i?: number;
  nonce?: string;
}

/** Jetonun veriliş anı (eski jetonlarda bitişten geriye). */
export const issuedAt = (c: StaffSessionClaims) => (typeof c.i === 'number' ? c.i : c.exp - SESSION_TTL_MS);

/**
 * D1-13: oturum terminalde "Kilitle" ile bitirilmiş mi. Terminal, bitirilen
 * jetonun veriliş anını saklar; o an ve öncesinde verilmiş jetonlar geçersizdir.
 */
export const sessionRevoked = (c: StaffSessionClaims, validAfter: Date | null | undefined) => !!validAfter && issuedAt(c) <= validAfter.getTime();

export const SESSION_PREFIX = 'pss_';

function secret(): string {
  const s = process.env.POS_SESSION_SECRET || process.env.JWT_SECRET;
  if (!s) throw new Error('JWT_SECRET tanımlı değil.');
  return `pos-session:${s}`;
}

export function signStaffSession(c: StaffSessionClaims): string {
  const body = Buffer.from(JSON.stringify(c)).toString('base64url');
  const sig = createHmac('sha256', secret()).update(body).digest('base64url');
  return `${SESSION_PREFIX}${body}.${sig}`;
}

/** İmza ve süre doğruysa içerik; değilse `null`. */
export function verifyStaffSession(token: unknown, now = Date.now(), opts: { allowExpired?: boolean } = {}): StaffSessionClaims | null {
  if (typeof token !== 'string' || !token.startsWith(SESSION_PREFIX) || token.length > 600) return null;
  const [body, sig] = token.slice(SESSION_PREFIX.length).split('.');
  if (!body || !sig) return null;
  const expected = createHmac('sha256', secret()).update(body).digest();
  const given = Buffer.from(sig, 'base64url');
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const c = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as StaffSessionClaims;
    if (typeof c.exp !== 'number' || (c.exp <= now && !opts.allowExpired) || !c.a || !c.t || !c.m || !c.v) return null;
    return c;
  } catch {
    return null;
  }
}
