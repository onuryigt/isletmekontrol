/**
 * e-Belge entegratörü giriş bilgisinin şifrelenmesi (55. aşama).
 *
 * Parola ya da API anahtarı veritabanında yalnızca AES-256-GCM ile şifreli
 * durur; hiçbir uç onu geri döndürmez, dışa aktarmaya da girmez. Anahtar
 * `EINVOICE_SECRET_KEY` (en az 32 karakter) ya da yoksa `JWT_SECRET`'tan
 * ayrı bir bağlamla türetilir. Şifreli metin ayar satırının kimliğine
 * bağlıdır: başka bir satıra kopyalanırsa açılmaz.
 */
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';

function key(env: NodeJS.ProcessEnv): Buffer {
  const explicit = env.EINVOICE_SECRET_KEY;
  const base = explicit || env.JWT_SECRET;
  if (explicit !== undefined && explicit !== '' && explicit.length < 32) throw new Error('EINVOICE_SECRET_KEY en az 32 karakter olmalı.');
  if (!base || base.length < 32) throw new Error('EINVOICE_SECRET_KEY ya da JWT_SECRET en az 32 karakter olmalı.');
  return Buffer.from(hkdfSync('sha256', base, 'isletme-einvoice', 'einvoice-credential', 32));
}

/** `e1.<iv>.<etiket>.<şifreli>` (base64url). */
export function sealEInvoiceSecret(settingsId: string, value: string, env: NodeJS.ProcessEnv = process.env): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(env), iv);
  cipher.setAAD(Buffer.from(settingsId));
  const data = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return ['e1', iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), data.toString('base64url')].join('.');
}

export function openEInvoiceSecret(settingsId: string, sealed: string, env: NodeJS.ProcessEnv = process.env): string {
  const [v, iv, tag, data] = sealed.split('.');
  if (v !== 'e1' || !iv || !tag || !data) throw new Error('Şifreli giriş bilgisi tanınmadı.');
  const decipher = createDecipheriv('aes-256-gcm', key(env), Buffer.from(iv, 'base64url'));
  decipher.setAAD(Buffer.from(settingsId));
  decipher.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([decipher.update(Buffer.from(data, 'base64url')), decipher.final()]).toString('utf8');
}

/** Ekranda gösterilecek ipucu: yalnızca son 2 karakter. */
export function einvoiceSecretHint(value: string): string {
  return value.length <= 6 ? '••••' : `••••${value.slice(-2)}`;
}
