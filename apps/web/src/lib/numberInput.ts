/**
 * Elle yazılan para ve miktarın tek okunuşu.
 *
 * Türkçede nokta binlik, virgül ondalık ayırıcıdır; telefon ve sayısal tuş
 * takımı ise ondalığı noktayla yazar. Kural:
 *  - Virgül varsa ondalıktır; noktalar yalnız doğru binlik gruplarıysa kabul edilir.
 *  - Virgül yoksa **parada** "1.500" bin beş yüzdür, "1500.5" ve "1500.50" ondalıktır.
 *  - Binlik grup sıfırla başlamaz: "0.125" ve "0 125" para olarak geçersizdir, 125 sayılmaz.
 *  - Virgül yoksa **miktarda ve birim fiyatta** "1.500" iki anlama gelir (1500 ya da
 *    1,5): tahmin edilmez, geçersiz sayılır. "0.250" bellidir, okunur.
 */
import { t } from '../i18n';

/**
 * Sayının çevresini temizler: para simgesi yalnız kenarda, boşluk yalnız binlik
 * grup arasında ("1 500") kalkar. Başka yerdeki simge, boşluk, sekme ya da satır
 * sonu metinde kalır; iki tutar tek sayıya birleşmez, yazı geçersiz sayılır.
 */
function clean(text: string): string {
  const [, sign, rest] = /^(-?)([^]*)$/.exec(text.trim())!;
  const body = rest
    .replace(/^ *(?:₺|TL)/i, '')
    .replace(/(?:₺|TL)$/i, '')
    .replace(/^[ \u00a0\u202f]+|[ \u00a0\u202f]+$/g, '');
  return sign + (/^[1-9]\d{0,2}(?:[ \u00a0\u202f]\d{3})+(?:[.,]\d+)?$/.test(body) ? body.replace(/[ \u00a0\u202f]/g, '') : body);
}

const COMMA = /^(\d+|[1-9]\d{0,2}(?:\.\d{3})+),(\d+)$/;

function decimalOf(s: string, maxDecimals: number): number | null {
  const comma = COMMA.exec(s);
  const plain = comma ? `${comma[1].replace(/\./g, '')}.${comma[2]}` : s;
  const m = /^\d+(?:\.(\d+))?$/.exec(plain);
  if (!m || (m[1]?.length ?? 0) > maxDecimals) return null;
  const value = Number(plain);
  // Çok uzun yazıda sonsuz ya da basamağı kaybolmuş sayı dönmesin.
  return Number.isSafeInteger(Math.round(value * 10 ** maxDecimals)) ? value : null;
}

function signed(s: string, maxDecimals: number): number | null {
  const negative = s.startsWith('-');
  const value = decimalOf(negative ? s.slice(1) : s, maxDecimals);
  return value === null ? null : negative && value ? -value : value;
}

/** Para (TL), en çok iki ondalık; eksi okunur, işaretine çağıran karar verir. Boş ya da geçersizse null. */
export function readMoney(text: string, maxDecimals = 2): number | null {
  const s = clean(text);
  return signed(/^-?[1-9]\d{0,2}(\.\d{3})+$/.test(s) ? s.replace(/\./g, '') : s, maxDecimals);
}

/** Kur ve ölçüm gibi noktanın hep ondalık olduğu sayı ("32.500" = 32,5); eksi okunur. Boş ya da geçersizse null. */
export function readDecimal(text: string, maxDecimals: number): number | null {
  return signed(clean(text), maxDecimals);
}

/** Para → kuruş; boş ya da geçersizse null. */
export function readKurus(text: string): number | null {
  const tl = readMoney(text);
  return tl === null ? null : Math.round(tl * 100);
}

/**
 * Kuruş → giriş kutusu metni ("50.000", "1.250,5"); sıfır boş yazılır. `readMoney`'in
 * tersidir: arayüzün dili ne olursa olsun aynı yazım, çünkü "50,000" tutar sayılmaz.
 */
export const writeMoney = (kurus: number | null): string => (kurus ? (kurus / 100).toLocaleString('tr-TR', { maximumFractionDigits: 2 }) : '');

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
