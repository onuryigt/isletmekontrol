/**
 * Satıştaki müşteri alanı (55. aşama, sadakat).
 *
 * Kasa fişte müşteriyi telefon numarası ya da sadakat kart koduyla
 * gönderebilir. Ham telefon satış tablosuna yazılmaz: numara normalleştirilip
 * sunucu anahtarıyla özetlenir ("p:" + özet). Kart kodu olduğu gibi kalır
 * ("c:" + kod). Sadakat üyesinin telefon özeti aynı yoldan hesaplanır;
 * eşleşme bu iki değer üzerinden yapılır.
 *
 * Anahtar: `LOYALTY_HASH_KEY` (en az 32 karakter) ya da yoksa `JWT_SECRET`'tan
 * ayrı bir bağlamla türetilir. Anahtar değişirse eski fişlerle yeni üyeler
 * eşleşmez (yalnızca yeni fişler etkilenir).
 */
import { createHmac, hkdfSync } from 'node:crypto';

function key(env: NodeJS.ProcessEnv): Buffer {
  const base = env.LOYALTY_HASH_KEY || env.JWT_SECRET;
  if (!base || base.length < 32) throw new Error('LOYALTY_HASH_KEY ya da JWT_SECRET en az 32 karakter olmalı.');
  return Buffer.from(hkdfSync('sha256', base, 'isletme-loyalty', 'customer-phone', 32));
}

/** Türkiye cep telefonu: 905xxxxxxxxx. Değilse null. */
export function normalizeMobile(raw: string | null | undefined): string | null {
  if (!raw || !/^[\d\s+()-]+$/.test(raw.trim())) return null;
  let d = raw.replace(/\D/g, '');
  if (d.startsWith('00')) d = d.slice(2);
  if (d.length === 11 && d.startsWith('0')) d = `90${d.slice(1)}`;
  else if (d.length === 10 && d.startsWith('5')) d = `90${d}`;
  return /^905\d{9}$/.test(d) ? d : null;
}

/** Normalleştirilmiş telefonun anahtarlı özeti. */
export function phoneRefHash(normalized: string, env: NodeJS.ProcessEnv = process.env): string {
  return createHmac('sha256', key(env)).update(normalized).digest('base64url');
}

/** Kart kodunun karşılaştırma biçimi: boşluksuz, büyük harf. */
export function normalizeMemberCode(raw: string | null | undefined): string | null {
  const v = (raw ?? '').replace(/[\s-]/g, '').toUpperCase();
  return /^[A-Z0-9]{4,20}$/.test(v) ? v : null;
}

/** Fişin müşteri alanından saklanacak değer: "p:<özet>", "c:<kod>" ya da null. */
export function customerRefOf(raw: string | null | undefined, env: NodeJS.ProcessEnv = process.env): string | null {
  const v = raw?.trim();
  if (!v) return null;
  const phone = normalizeMobile(v);
  if (phone) return `p:${phoneRefHash(phone, env)}`;
  const code = normalizeMemberCode(v);
  return code ? `c:${code}` : null;
}

/** Ekranda gösterilen maskeli müşteri bilgisi ("0532 *** ** 67", "Kart ••1234"). */
export function maskCustomer(raw: string): string | null {
  const phone = normalizeMobile(raw);
  if (phone) return `0${phone.slice(2, 5)} *** ** ${phone.slice(-2)}`;
  const code = normalizeMemberCode(raw);
  return code ? `Kart ••${code.slice(-4)}` : null;
}
