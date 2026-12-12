/**
 * Kasa bağlantı bilgisinin şifrelenmesi (34. aşama). Kasa firmasının API
 * anahtarı ya da istemci sırrı veritabanında yalnızca AES-256-GCM ile
 * şifreli durur; hiçbir uç onu geri döndürmez.
 *
 * Anahtar: `POS_SECRET_KEY` (en az 32 karakter) ya da yoksa `JWT_SECRET`'tan
 * ayrı bir bağlamla türetilir. Şifreli metin kaynağın kimliğine bağlıdır
 * (ek doğrulama verisi): başka bir kaynağın satırına kopyalanırsa açılmaz.
 */
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';

function key(env: NodeJS.ProcessEnv): Buffer {
  const explicit = env.POS_SECRET_KEY;
  const base = explicit || env.JWT_SECRET;
  if (explicit !== undefined && explicit !== '' && explicit.length < 32) throw new Error('POS_SECRET_KEY en az 32 karakter olmalı.');
  if (!base || base.length < 32) throw new Error('POS_SECRET_KEY ya da JWT_SECRET en az 32 karakter olmalı.');
  return Buffer.from(hkdfSync('sha256', base, 'isletme-pos-hub', 'pos-connection-secret', 32));
}

/** `p1.<iv>.<etiket>.<şifreli>` (base64url). */
export function sealConnectionSecret(sourceId: string, value: unknown, env: NodeJS.ProcessEnv = process.env): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(env), iv);
  cipher.setAAD(Buffer.from(sourceId));
  const data = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
  return ['p1', iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), data.toString('base64url')].join('.');
}

export function openConnectionSecret<T = unknown>(sourceId: string, sealed: string, env: NodeJS.ProcessEnv = process.env): T {
  const [v, iv, tag, data] = sealed.split('.');
  if (v !== 'p1' || !iv || !tag || !data) throw new Error('Şifreli bağlantı bilgisi tanınmadı.');
  const decipher = createDecipheriv('aes-256-gcm', key(env), Buffer.from(iv, 'base64url'));
  decipher.setAAD(Buffer.from(sourceId));
  decipher.setAuthTag(Buffer.from(tag, 'base64url'));
  const plain = Buffer.concat([decipher.update(Buffer.from(data, 'base64url')), decipher.final()]).toString('utf8');
  return JSON.parse(plain) as T;
}

/** Ekranda gösterilecek ipucu: yalnızca son 4 karakter. */
export function secretHint(value: string | undefined | null): string | null {
  if (!value) return null;
  return value.length <= 8 ? '••••' : `••••${value.slice(-4)}`;
}
