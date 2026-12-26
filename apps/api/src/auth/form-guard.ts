/**
 * Kayıt formunun bot koruması. Form açılınca imzalı bir zaman alır; insan hızının
 * altında dönen ya da ekranda görünmeyen alanı dolu gelen kayıt reddedilir.
 * Zaman göndermeyen eski form etkilenmez (istek sınırı onda da geçerlidir).
 */
import { createHmac, timingSafeEqual } from 'node:crypto';

const MIN_MS = 3_000;

function sign(issued: string) {
  const secret = process.env.JWT_SECRET;
  if (!secret) throw new Error('JWT_SECRET tanımlı değil.');
  return createHmac('sha256', secret).update('signup-form:' + issued).digest('base64url');
}

export function newFormToken(now = Date.now()) {
  const issued = now.toString(36);
  return issued + '.' + sign(issued);
}

export function looksAutomated(form: { formToken?: unknown; referralNote?: unknown }, now = Date.now()): boolean {
  const note = form.referralNote ?? '';
  if (typeof note !== 'string' || note.trim()) return true;
  if (form.formToken === undefined || form.formToken === null) return false;
  if (typeof form.formToken !== 'string') return true;
  const [issued = '', given = ''] = form.formToken.split('.');
  const expected = Buffer.from(sign(issued)), got = Buffer.from(given);
  if (expected.length !== got.length || !timingSafeEqual(expected, got)) return true;
  return now - parseInt(issued, 36) < MIN_MS;
}
