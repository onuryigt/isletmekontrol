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
/**
 * Kioskun ekran modu (41. aşama): `shift` giriş-çıkış, `break` mola
 * başlat/bitir. Mola kodu ayrı önekle (`M1`) imzalanır; giriş-çıkış kodu
 * mola için, mola kodu giriş-çıkış için kullanılamaz.
 */
export type QrMode = 'shift' | 'break';
const BREAK_VERSION = 'M1';
const versionOf = (mode: QrMode) => (mode === 'break' ? BREAK_VERSION : VERSION);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export type QrVerifyResult =
  | { ok: true; deviceId: string; step: number; mode: QrMode }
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

function signature(key: Buffer, deviceId: string, step: number, mode: QrMode = 'shift'): string {
  return createHmac('sha256', key).update(`${versionOf(mode)}|${deviceId}|${step}`).digest().subarray(0, 16).toString('base64url');
}

export function signQr(key: Buffer, deviceId: string, nowMs: number, mode: QrMode = 'shift'): { token: string; step: number; expiresAt: Date; refreshAt: Date } {
  const step = stepOf(nowMs);
  const token = `${versionOf(mode)}.${deviceId}.${step.toString(36)}.${signature(key, deviceId, step, mode)}`;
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
    if ((c.startsWith(`${VERSION}.`) || c.startsWith(`${BREAK_VERSION}.`)) && c.split('.').length === 4) return c;
  }
  return null;
}

export function verifyQr(key: Buffer, token: string, nowMs: number): QrVerifyResult {
  const parts = token.split('.');
  if (parts.length !== 4 || (parts[0] !== VERSION && parts[0] !== BREAK_VERSION)) return { ok: false, reason: 'MALFORMED' };
  const mode: QrMode = parts[0] === BREAK_VERSION ? 'break' : 'shift';
  const [, deviceId, stepText, sig] = parts;
  if (!UUID.test(deviceId) || !/^[0-9a-z]{1,12}$/.test(stepText) || !/^[A-Za-z0-9_-]{22}$/.test(sig)) {
    return { ok: false, reason: 'MALFORMED' };
  }
  const step = parseInt(stepText, 36);
  const expected = Buffer.from(signature(key, deviceId, step, mode));
  const given = Buffer.from(sig);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return { ok: false, reason: 'BAD_SIGNATURE' };
  const current = stepOf(nowMs);
  // Gelecekteki pencere kabul edilmez (sunucu kendi saatine göre üretir); geçmişte yalnızca tolerans kadar.
  if (step > current || current - step > QR_GRACE_STEPS) return { ok: false, reason: 'EXPIRED' };
  return { ok: true, deviceId, step, mode };
}

// ---------------------------------------------------------------------------
// Dönen dört haneli sayısal kod (41. aşama): kamerası olmayan ya da kamera
// izni vermeyen telefon için. QR ile aynı anahtar, aynı pencere ve aynı
// tolerans; kod veritabanında saklanmaz.
// ---------------------------------------------------------------------------

export const NUMERIC_CODE_LENGTH = 4;

export function numericCode(key: Buffer, deviceId: string, step: number, mode: QrMode = 'shift'): string {
  const digest = createHmac('sha256', key).update(`N1|${mode}|${deviceId}|${step}`).digest();
  return String(digest.readUInt32BE(0) % 10 ** NUMERIC_CODE_LENGTH).padStart(NUMERIC_CODE_LENGTH, '0');
}

/** Kod, bu kioskun şu anki ya da bir önceki penceresinin kodu mu? */
export function matchesNumericCode(key: Buffer, deviceId: string, code: string, nowMs: number, mode: QrMode = 'shift'): boolean {
  const current = stepOf(nowMs);
  const given = Buffer.from(code);
  for (let back = 0; back <= QR_GRACE_STEPS; back += 1) {
    const expected = Buffer.from(numericCode(key, deviceId, current - back, mode));
    if (expected.length === given.length && timingSafeEqual(expected, given)) return true;
  }
  return false;
}

// ---------------------------------------------------------------------------
// İkinci onay bileti (41. aşama): erken giriş / geç çıkış / erken çıkış
// sorusunu yanıtlayan kişi QR'ı yeniden okutmak zorunda kalmasın diye
// sunucu kısa ömürlü, kişiye ve kioska bağlı bir bilet verir.
// ---------------------------------------------------------------------------

export const CONFIRM_TICKET_TTL_MS = 3 * 60_000;

export function signConfirmTicket(key: Buffer, membershipId: string, deviceId: string, nowMs: number): string {
  const exp = nowMs + CONFIRM_TICKET_TTL_MS;
  const sig = createHmac('sha256', key).update(`T1|${membershipId}|${deviceId}|${exp}`).digest().subarray(0, 16).toString('base64url');
  return `T1.${deviceId}.${exp.toString(36)}.${sig}`;
}

export function verifyConfirmTicket(key: Buffer, ticket: string, membershipId: string, nowMs: number): { ok: true; deviceId: string } | { ok: false } {
  const parts = ticket.split('.');
  if (parts.length !== 4 || parts[0] !== 'T1' || !UUID.test(parts[1]) || !/^[0-9a-z]{1,12}$/.test(parts[2])) return { ok: false };
  const exp = parseInt(parts[2], 36);
  if (!Number.isFinite(exp) || exp < nowMs || exp > nowMs + CONFIRM_TICKET_TTL_MS) return { ok: false };
  const expected = Buffer.from(createHmac('sha256', key).update(`T1|${membershipId}|${parts[1]}|${exp}`).digest().subarray(0, 16).toString('base64url'));
  const given = Buffer.from(parts[3]);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return { ok: false };
  return { ok: true, deviceId: parts[1] };
}
