/**
 * Elle yazılan para ve miktarın tek okunuşu.
 *
 * Türkçede nokta binlik, virgül ondalık ayırıcıdır; telefon ve sayısal tuş
 * takımı ise ondalığı noktayla yazar. Kural:
 *  - Virgül varsa ondalıktır; noktalar yalnız doğru binlik gruplarıysa kabul edilir.
 *  - Virgül yoksa **parada** "1.500" bin beş yüzdür, "1500.5" ve "1500.50" ondalıktır.
 *  - Virgül yoksa **miktarda ve birim fiyatta** "1.500" iki anlama gelir (1500 ya da
 *    1,5): tahmin edilmez, geçersiz sayılır. "0.250" bellidir, okunur.
 */
import { t } from '../i18n';

function clean(text: string, money = false) {
  if (/[\r\n\t\u2028\u2029]/.test(text)) return '';
  let s = text.trim();
  // Yapıştırılan iki tutar aradaki para birimi silinerek tek sayıya dönüşmemeli.
  if (money) s = s.replace(/^(-?)(?:₺|TL) */i, '$1').replace(/(?:TL|₺)$/i, '').trim();
  if (!/[ \u00a0\u202f]/.test(s)) return s;
  return /^-?\d{1,3}(?:[ \u00a0\u202f]\d{3})+(?:[.,]\d+)?$/.test(s) ? s.replace(/[ \u00a0\u202f]/g, '') : '';
}

const COMMA = /^(\d+|\d{1,3}(?:\.\d{3})+),(\d+)$/;

function decimalOf(s: string, maxDecimals: number): number | null {
  const comma = COMMA.exec(s);
  const plain = comma ? `${comma[1].replace(/\./g, '')}.${comma[2]}` : s;
  const m = /^\d+(?:\.(\d+))?$/.exec(plain);
  if (!m || (m[1]?.length ?? 0) > maxDecimals) return null;
  const n = Number(plain);
  return Number.isFinite(n) ? n : null;
}

/** Para (TL), en çok iki ondalık; eksi okunur, işaretine çağıran karar verir. Boş ya da geçersizse null. */
export function readMoney(text: string): number | null {
  const s = clean(text, true);
  const negative = s.startsWith('-');
  const body = negative ? s.slice(1) : s;
  const value = decimalOf(/^\d{1,3}(\.\d{3})+$/.test(body) ? body.replace(/\./g, '') : body, 2);
  if (value === null || !Number.isSafeInteger(Math.round(value * 100))) return null;
  return negative && value ? -value : value;
}

/** Para → kuruş; boş ya da geçersizse null. */
export function readKurus(text: string): number | null {
  const tl = readMoney(text);
  return tl === null ? null : Math.round(tl * 100);
}

/** "1.500": bin beş yüz mü, bir buçuk mu belli değil. */
export const isAmbiguousQuantity = (text: string) => /^0*[1-9]\d{0,2}\.\d{3}$/.test(clean(text));

/** Miktar ya da birim fiyat, sıfır ya da artı; boş, geçersiz ya da belirsizse null. */
export function readQuantity(text: string, maxDecimals = 4): number | null {
  return isAmbiguousQuantity(text) ? null : decimalOf(clean(text), maxDecimals);
}

/** Belirsiz miktar yazılınca gösterilecek iki seçenek: "1500 ya da 1,500 yazın."; belirsiz değilse null. */
export function ambiguousQuantityHint(text: string): string | null {
  if (!isAmbiguousQuantity(text)) return null;
  const s = clean(text);
  return t('{binlik} ya da {ondalik} yazın.', { binlik: s.replace('.', ''), ondalik: s.replace('.', ',') });
}
