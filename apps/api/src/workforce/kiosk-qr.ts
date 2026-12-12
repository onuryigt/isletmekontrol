/**
 * Dönen QR kodu (28. aşama).
 *
 * Kiosk her `QR_STEP_SEC` saniyede bir yeni kod gösterir. Kod, kiosk
 * cihazının kimliğini ve zaman penceresinin numarasını taşır; sunucunun
 * gizli anahtarıyla (HMAC-SHA256) imzalıdır. Sunucu yalnızca içinde
 * bulunduğumuz pencerenin ve bir öncekinin kodunu kabul eder: bir kodun
 * ömrü en fazla iki pencere (`QR_STEP_SEC * 2`) sürer. Fotoğrafı çekilip
 * sonradan okutulan ya da başkasına gönderilen kod kısa sürede geçersiz olur.
 *
 * Biçim: `K1.<kiosk kimliği>.<pencere (36 tabanında)>.<imza>`
 * QR'ın içinde bu kodu `#` ile taşıyan bir bağlantı durur
 * (`<APP_URL>/m/qr#K1....`): telefonun kendi kamerasıyla okutulunca
 * personel ekranı açılır ve kod sunucuya gider; adresin `#` kısmı sunucu
 * günlüklerine düşmez.
 */
import { createHmac, hkdfSync, timingSafeEqual } from 'node:crypto';

/** Bir QR penceresinin uzunluğu (saniye). */
export const QR_STEP_SEC = 20;
/** Kabul edilen önceki pencere sayısı (ekranda yenilenirken okutan kişi için pay). */
export const QR_GRACE_STEPS = 1;

const VERSION = 'K1';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export type QrVerifyResult =
  | { ok: true; deviceId: string; step: number }
  | { ok: false; reason: 'MALFORMED' | 'BAD_SIGNATURE' | 'EXPIRED' };

/** `JWT_SECRET`'tan türetilen ayrı anahtar; oturum jetonlarıyla karışmaz. */
export function qrKeyFromEnv(env: NodeJS.ProcessEnv = process.env): Buffer {
  const base = env.JWT_SECRET;
  if (!base || base.length < 32) throw new Error('JWT_SECRET en az 32 karakter olmalı.');
  return Buffer.from(hkdfSync('sha256', base, 'isletme-kiosk', 'kiosk-qr', 32));
}

export function stepOf(nowMs: number): number {
  return Math.floor(nowMs / 1000 / QR_STEP_SEC);
}

function signature(key: Buffer, deviceId: string, step: number): string {
  return createHmac('sha256', key).update(`${VERSION}|${deviceId}|${step}`).digest().subarray(0, 16).toString('base64url');
}

export function signQr(key: Buffer, deviceId: string, nowMs: number): { token: string; step: number; expiresAt: Date; refreshAt: Date } {
  const step = stepOf(nowMs);
  const token = `${VERSION}.${deviceId}.${step.toString(36)}.${signature(key, deviceId, step)}`;
  return {
    token,
    step,
    // Kod bir sonraki pencerenin sonuna kadar kabul edilir; ekran ise yeni pencerede yenilenir.
    expiresAt: new Date((step + 1 + QR_GRACE_STEPS) * QR_STEP_SEC * 1000),
    refreshAt: new Date((step + 1) * QR_STEP_SEC * 1000),
  };
}

/**
 * QR'dan okunan metinden kodu çıkarır: düz kod, `#kod` taşıyan bağlantı
 * ya da `?k=kod` sorgusu. Tanınmazsa null.
 */
export function extractQrToken(text: string): string | null {
  const raw = text.trim();
  if (raw.length > 500) return null;
  const candidates = [raw];
  const hash = raw.indexOf('#');
  if (hash >= 0) candidates.push(raw.slice(hash + 1));
  const k = /[?&]k=([^&#]+)/.exec(raw);
  if (k) candidates.push(decodeURIComponent(k[1]));
  for (const c of candidates) {
    if (c.startsWith(`${VERSION}.`) && c.split('.').length === 4) return c;
  }
  return null;
}

export function verifyQr(key: Buffer, token: string, nowMs: number): QrVerifyResult {
  const parts = token.split('.');
  if (parts.length !== 4 || parts[0] !== VERSION) return { ok: false, reason: 'MALFORMED' };
  const [, deviceId, stepText, sig] = parts;
  if (!UUID.test(deviceId) || !/^[0-9a-z]{1,12}$/.test(stepText) || !/^[A-Za-z0-9_-]{22}$/.test(sig)) {
    return { ok: false, reason: 'MALFORMED' };
  }
  const step = parseInt(stepText, 36);
  const expected = Buffer.from(signature(key, deviceId, step));
  const given = Buffer.from(sig);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return { ok: false, reason: 'BAD_SIGNATURE' };
  const current = stepOf(nowMs);
  // Gelecekteki pencere kabul edilmez (sunucu kendi saatine göre üretir); geçmişte yalnızca tolerans kadar.
  if (step > current || current - step > QR_GRACE_STEPS) return { ok: false, reason: 'EXPIRED' };
  return { ok: true, deviceId, step };
}
