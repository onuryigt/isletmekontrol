/**
 * Telefon doğrulama: saf yardımcılar (kod, özet, sınırlar).
 *
 * Kod 6 hanelidir, 5 dakika geçerlidir ve tek kullanımlıktır; yalnızca
 * özeti saklanır. Gönderim sınırları SMS'in parasal maliyeti ve kötüye
 * kullanım (başkasının numarasını bombalama, ücretli numaralara toplu
 * gönderim) yüzünden e-postadakinden sıkıdır.
 */
import { createHash, randomInt, timingSafeEqual } from 'node:crypto';
import { t, type Lang } from '../i18n/dictionary';

/** Kod bu kadar geçerli. */
export const CODE_TTL_MINUTES = 5;
/** Bir kod için en fazla yanlış deneme; aşılınca yeni kod istenmeli. */
export const MAX_CODE_ATTEMPTS = 5;
/** Aynı numaraya iki gönderim arasında en az bu kadar beklenir. */
export const RESEND_COOLDOWN_SECONDS = 60;

const HOUR = 3600_000;
const DAY = 24 * HOUR;

export interface Window {
  limit: number;
  ms: number;
}

/** Aynı numaraya: saatte 5, günde 10. */
export const PHONE_WINDOWS: Window[] = [
  { limit: 5, ms: HOUR },
  { limit: 10, ms: DAY },
];
/** Aynı IP adresinden (farklı numaralar dahil): saatte 10, günde 30. */
export const IP_WINDOWS: Window[] = [
  { limit: 10, ms: HOUR },
  { limit: 30, ms: DAY },
];
/** Giriş yapmış aynı kişiden (farklı numaralar dahil): günde 10. */
export const USER_WINDOWS: Window[] = [{ limit: 10, ms: DAY }];
/** Eski kayıtlar bu kadar sonra silinir (sınırlar en çok 1 günü sayar). */
export const RETENTION_MS = 2 * DAY;

export function newPhoneCode(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, '0');
}

/** Numaranın özeti (normalleştirilmiş: 905321234567). */
export function phoneHash(normalized: string): string {
  return createHash('sha256').update(`phone-verify:${normalized}`).digest('hex');
}

export function ipHash(ip: string | undefined): string | null {
  return ip ? createHash('sha256').update(`ip:${ip}`).digest('hex').slice(0, 32) : null;
}

/** Kayda bağlı kod özeti: aynı kod iki kayıtta aynı özeti vermez. */
export function codeHash(id: string, code: string): string {
  return createHash('sha256').update(`${id}:${code}`).digest('hex');
}

export function codeMatches(id: string, code: string, stored: string): boolean {
  const a = Buffer.from(codeHash(id, code), 'hex');
  const b = Buffer.from(stored, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Kullanıcının yazdığı kodu sadeleştirir (boşluk ve tireleri atar). */
export function normalizePhoneCode(input: string | null | undefined): string | null {
  if (!input) return null;
  const digits = input.replace(/[\s-]/g, '');
  return /^\d{6}$/.test(digits) ? digits : null;
}

/** Türkiye cep telefonu mu (normalleştirilmiş: 905xxxxxxxxx). Yurt dışı ve sabit hatlara kod gönderilmez. */
export function isTurkishMobile(normalized: string | null): normalized is string {
  return !!normalized && /^905\d{9}$/.test(normalized);
}

/**
 * Yeni gönderime izin var mı? `sentAt` son bir gündeki gönderimler.
 * İzin yoksa kaç saniye beklenmesi gerektiği döner, varsa 0.
 */
export function windowWait(sentAt: Date[], now: Date, windows: Window[], cooldownSec = 0): number {
  const ms = now.getTime();
  const times = sentAt.map((d) => d.getTime()).sort((a, b) => b - a);
  let wait = 0;
  if (cooldownSec && times.length) wait = Math.max(wait, times[0] + cooldownSec * 1000 - ms);
  for (const w of windows) {
    const recent = times.filter((t) => t > ms - w.ms);
    if (recent.length >= w.limit) wait = Math.max(wait, recent[w.limit - 1] + w.ms - ms);
  }
  return wait > 0 ? Math.ceil(wait / 1000) : 0;
}

/** Ürün adı SMS'te Türkçe karaktersiz (OTP hatları Türkçe karakter kabul etmez). */
export function asciiOnly(text: string): string {
  const map: Record<string, string> = { ç: 'c', Ç: 'C', ğ: 'g', Ğ: 'G', ı: 'i', İ: 'I', ö: 'o', Ö: 'O', ş: 's', Ş: 'S', ü: 'u', Ü: 'U' };
  return text
    .replace(/[çÇğĞıİöÖşŞüÜ]/g, (c) => map[c])
    .normalize('NFKD')
    .replace(/[^\x20-\x7E]/g, '');
}

/**
 * SMS metni alıcının dilinde: Türkçe olduğu gibi (zaten Türkçe karaktersiz);
 * Latin alfabeli dillerde aksanlı harfler atılır (OTP hatları kabul etmez);
 * Rusça ve Arapçada metin olduğu gibi (Unicode SMS).
 */
export function smsText(text: string, lang: Lang = 'tr'): string {
  if (lang === 'tr' || unicodeSms(lang)) return text;
  return asciiOnly(text);
}

/** Bu dilde SMS Unicode gider (Latin dışı alfabe). */
export const unicodeSms = (lang: Lang) => lang === 'ru' || lang === 'ar';

/** Kod SMS'inin metni (160 karakterin altında, Türkçe karaktersiz). */
export function codeMessage(code: string, product: string, lang: Lang = 'tr'): string {
  const name = asciiOnly(product).trim().slice(0, 40) || 'Isletme Paneli';
  return smsText(
    t(lang, '{urun} dogrulama kodunuz: {kod}. Kod {dakika} dakika gecerlidir, kimseyle paylasmayin.', { urun: name, kod: code, dakika: CODE_TTL_MINUTES }),
    lang,
  );
}
