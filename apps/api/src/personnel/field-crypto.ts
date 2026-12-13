/**
 * Özlük dosyasındaki hassas alanların (kimlik numarası, IBAN, hesap numarası)
 * şifrelenmesi (39. aşama). Değerler veritabanında yalnızca AES-256-GCM ile
 * şifreli durur; günlüklere ve işlem kaydına hiç yazılmaz.
 *
 * Anahtar: `PERSONNEL_DATA_KEY` (en az 32 karakter). Verilmezse, kasa
 * bağlantı bilgisindeki düzenle aynı biçimde (src/pos-hub/secret.ts),
 * `JWT_SECRET`'tan ayrı bir bağlamla türetilir. Canlıda ayrı bir
 * `PERSONNEL_DATA_KEY` verilmesi önerilir: `JWT_SECRET` değişirse eski
 * kayıtlar açılamaz.
 *
 * Şifreli metin kişiye ve alana bağlıdır (ek doğrulama verisi): bir kişinin
 * şifreli kimlik numarası başka bir kişinin ya da başka bir alanın satırına
 * kopyalanırsa açılmaz.
 */
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';

function key(env: NodeJS.ProcessEnv): Buffer {
  const explicit = env.PERSONNEL_DATA_KEY;
  if (explicit !== undefined && explicit !== '' && explicit.length < 32) throw new Error('PERSONNEL_DATA_KEY en az 32 karakter olmalı.');
  const base = explicit || env.JWT_SECRET;
  if (!base || base.length < 32) throw new Error('PERSONNEL_DATA_KEY ya da JWT_SECRET en az 32 karakter olmalı.');
  return Buffer.from(hkdfSync('sha256', base, 'isletme-personnel-file', 'personnel-sensitive-field', 32));
}

export interface FieldRef {
  accountId: string;
  /** Alanın sahibi: üyelik ya da değişiklik talebi kimliği. */
  ownerId: string;
  field: string;
}

const aad = (ref: FieldRef) => Buffer.from(`${ref.accountId}:${ref.ownerId}:${ref.field}`);

/** `e1.<iv>.<etiket>.<şifreli>` (base64url). */
export function sealField(ref: FieldRef, value: string, env: NodeJS.ProcessEnv = process.env): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(env), iv);
  cipher.setAAD(aad(ref));
  const data = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return ['e1', iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), data.toString('base64url')].join('.');
}

export function openField(ref: FieldRef, sealed: string, env: NodeJS.ProcessEnv = process.env): string {
  const [v, iv, tag, data] = sealed.split('.');
  if (v !== 'e1' || !iv || !tag || data === undefined) throw new Error('Şifreli alan tanınmadı.');
  const decipher = createDecipheriv('aes-256-gcm', key(env), Buffer.from(iv, 'base64url'));
  decipher.setAAD(aad(ref));
  decipher.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([decipher.update(Buffer.from(data, 'base64url')), decipher.final()]).toString('utf8');
}

/** Açılamayan (anahtar değişmiş, satır bozulmuş) alan için `null`; hata fırlatmaz, değeri günlüğe yazmaz. */
export function tryOpenField(ref: FieldRef, sealed: string | null | undefined, env: NodeJS.ProcessEnv = process.env): string | null {
  if (!sealed) return null;
  try {
    return openField(ref, sealed, env);
  } catch {
    return null;
  }
}

/** Ekranda gösterilen maske: yalnızca son `keep` karakter açık. */
export function maskTail(value: string | null | undefined, keep: number): string | null {
  if (!value) return null;
  const shown = value.length > keep ? value.slice(-keep) : '';
  return `${'•'.repeat(Math.max(4, value.length - shown.length))}${shown}`;
}

/** IBAN maskesi: ülke kodu ve son 4 hane görünür; okunaklı olsun diye dörtlü gruplar halinde. */
export function maskIban(iban: string | null | undefined): string | null {
  if (!iban) return null;
  if (iban.length < 10) return '••••';
  const masked = `${iban.slice(0, 2)}${'•'.repeat(iban.length - 6)}${iban.slice(-4)}`;
  return masked.replace(/(.{4})(?=.)/g, '$1 ');
}
