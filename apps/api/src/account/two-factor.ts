/**
 * u-merkez G10: panel kullanıcılarının iki adımlı doğrulaması (saf yardımcılar).
 *
 * TOTP (RFC 6238) ve anahtar şifrelemesi platform yöneticisinin 2FA'sıyla
 * aynı koddur (`platform/totp.ts`, yalnız Node `crypto`). Burada yedek kodlar
 * ve "bu cihazı hatırla" jetonu var: ikisinin de yalnız SHA-256 özeti
 * saklanır, kendisi bir kez gösterilir.
 */
import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';

export const BACKUP_CODE_COUNT = 10;
/** "Bu cihazı hatırla" süresi. */
export const TRUSTED_DEVICE_DAYS = 30;
/** Giriş ikinci adımının süresi (saniye). */
export const LOGIN_CHALLENGE_SECONDS = 5 * 60;
/** Bu süre içinde bu kadar hatalı kod girilirse ikinci adım bir süre kapanır. */
export const MAX_FAILED_CODES = 5;
export const FAILED_WINDOW_MINUTES = 15;

export interface BackupCode {
  /** sha256(kod) onaltılık */
  h: string;
  usedAt: string | null;
}

const ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789'; // karışan harfler (i, l, o, 0, 1) yok

const sha = (v: string) => createHash('sha256').update(v).digest('hex');

/** "abcd-efgh" → "abcdefgh" (boşluk, tire, büyük harf önemsiz). */
export function normalizeBackupCode(v: string): string {
  return (v ?? '').toLowerCase().replace(/[\s-]/g, '');
}

/** Yeni yedek kodlar: gösterilecek düz metin ve saklanacak özetler. */
export function generateBackupCodes(n = BACKUP_CODE_COUNT): { codes: string[]; stored: BackupCode[] } {
  const codes: string[] = [];
  while (codes.length < n) {
    let c = '';
    for (let i = 0; i < 8; i++) c += ALPHABET[randomInt(ALPHABET.length)];
    const shown = `${c.slice(0, 4)}-${c.slice(4)}`;
    if (!codes.includes(shown)) codes.push(shown);
  }
  return { codes, stored: codes.map((c) => ({ h: sha(normalizeBackupCode(c)), usedAt: null })) };
}

/** Kod kullanılmamış bir yedek kodla eşleşirse o kodun sırası, değilse -1. */
export function matchBackupCode(stored: BackupCode[] | null | undefined, input: string): number {
  const clean = normalizeBackupCode(input);
  if (!/^[a-z0-9]{8}$/.test(clean) || !stored?.length) return -1;
  const h = Buffer.from(sha(clean));
  let found = -1;
  stored.forEach((s, i) => {
    if (!s.usedAt && s.h.length === h.length && timingSafeEqual(Buffer.from(s.h), h) && found < 0) found = i;
  });
  return found;
}

export const backupCodesLeft = (stored: BackupCode[] | null | undefined) => (stored ?? []).filter((s) => !s.usedAt).length;

/** "Bu cihazı hatırla" jetonu ve özeti. */
export function newDeviceToken(): { token: string; hash: string } {
  const token = 'tdv_' + randomBytes(32).toString('base64url');
  return { token, hash: sha(token) };
}

export const deviceTokenHash = (token: string) => sha(token);

/** Girilen ikinci adım kodu TOTP mi yedek kod mu? */
export function codeKind(code: string): 'TOTP' | 'BACKUP' | null {
  const c = (code ?? '').replace(/\s/g, '');
  if (/^\d{6}$/.test(c)) return 'TOTP';
  if (/^[a-z0-9]{8}$/.test(normalizeBackupCode(code))) return 'BACKUP';
  return null;
}
