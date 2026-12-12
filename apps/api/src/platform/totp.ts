/**
 * İki adımlı doğrulama: zamana dayalı tek kullanımlık kod (TOTP, RFC 6238).
 *
 * Google Authenticator, Microsoft Authenticator, 1Password gibi
 * uygulamalarla uyumlu: SHA-1, 6 hane, 30 saniye. Saat kaymasına karşı bir
 * önceki ve bir sonraki adım da kabul edilir. Aynı adımın kodu ikinci kez
 * kabul edilmez (son kullanılan adım saklanır).
 *
 * Anahtar veritabanında AES-256-GCM ile şifreli durur. Şifreleme anahtarı
 * `PLATFORM_2FA_KEY` (en az 32 karakter); yoksa `JWT_SECRET`'tan türetilir.
 * `JWT_SECRET` değiştirilecekse önce `PLATFORM_2FA_KEY` eski türetilmiş
 * değerle sabitlenmeli ya da yöneticilerin 2FA'sı sıfırlanmalı.
 */
import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto';

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export const TOTP_STEP_SECONDS = 30;
export const TOTP_DIGITS = 6;

export function base32Encode(buf: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(input: string): Buffer {
  const clean = input.toUpperCase().replace(/[\s=-]/g, '');
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const idx = ALPHABET.indexOf(ch);
    if (idx < 0) throw new Error('Geçersiz base32 karakteri.');
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

/** Yeni rastgele anahtar (160 bit, base32). */
export function generateTotpSecret(): string {
  return base32Encode(randomBytes(20));
}

export function stepAt(time: Date): number {
  return Math.floor(time.getTime() / 1000 / TOTP_STEP_SECONDS);
}

/** RFC 4226 HOTP. */
export function hotp(secret: Buffer, counter: number): string {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const mac = createHmac('sha1', secret).update(msg).digest();
  const offset = mac[mac.length - 1] & 0x0f;
  const code = (mac.readUInt32BE(offset) & 0x7fffffff) % 10 ** TOTP_DIGITS;
  return String(code).padStart(TOTP_DIGITS, '0');
}

export function totpCode(secretBase32: string, time: Date = new Date()): string {
  return hotp(base32Decode(secretBase32), stepAt(time));
}

/**
 * Kodu doğrular. Kabul edilirse kodun zaman adımını döner (tekrar
 * kullanımı engellemek için saklanır), edilmezse null. `lastStep` ve
 * öncesine ait kodlar reddedilir.
 */
export function verifyTotp(secretBase32: string, code: string, opts: { now?: Date; lastStep?: number | null; window?: number } = {}): number | null {
  const clean = (code ?? '').replace(/\s/g, '');
  if (!/^\d{6}$/.test(clean)) return null;
  const secret = base32Decode(secretBase32);
  const current = stepAt(opts.now ?? new Date());
  const window = opts.window ?? 1;
  for (let d = -window; d <= window; d++) {
    const step = current + d;
    if (opts.lastStep != null && step <= opts.lastStep) continue;
    const expected = Buffer.from(hotp(secret, step));
    if (timingSafeEqual(expected, Buffer.from(clean))) return step;
  }
  return null;
}

/** Doğrulayıcı uygulamaya eklemek için adres (QR kod içeriği). */
export function otpauthUri(secretBase32: string, label: string, issuer: string): string {
  const enc = encodeURIComponent;
  return `otpauth://totp/${enc(issuer)}:${enc(label)}?secret=${secretBase32}&issuer=${enc(issuer)}&algorithm=SHA1&digits=${TOTP_DIGITS}&period=${TOTP_STEP_SECONDS}`;
}

function encryptionKey(env: NodeJS.ProcessEnv = process.env): Buffer {
  const explicit = env.PLATFORM_2FA_KEY;
  if (explicit) {
    if (explicit.length < 32) throw new Error('PLATFORM_2FA_KEY en az 32 karakter olmalı.');
    return Buffer.from(hkdfSync('sha256', explicit, 'isletme-platform-2fa', 'totp-secret', 32));
  }
  const jwt = env.JWT_SECRET;
  if (!jwt || jwt.length < 32) throw new Error('JWT_SECRET en az 32 karakter olmalı.');
  return Buffer.from(hkdfSync('sha256', jwt, 'isletme-platform-2fa', 'totp-secret', 32));
}

/** `v1.<iv>.<etiket>.<şifreli>` (base64url). */
export function sealSecret(plain: string, env?: NodeJS.ProcessEnv): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', encryptionKey(env), iv);
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return ['v1', iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), data.toString('base64url')].join('.');
}

export function openSecret(sealed: string, env?: NodeJS.ProcessEnv): string {
  const [v, iv, tag, data] = sealed.split('.');
  if (v !== 'v1' || !iv || !tag || !data) throw new Error('Şifreli anahtar biçimi tanınmadı.');
  const decipher = createDecipheriv('aes-256-gcm', encryptionKey(env), Buffer.from(iv, 'base64url'));
  decipher.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([decipher.update(Buffer.from(data, 'base64url')), decipher.final()]).toString('utf8');
}
