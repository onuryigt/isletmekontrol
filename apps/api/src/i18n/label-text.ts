import { t, translateText } from './dictionary';
import { currentLanguage } from './language';

/**
 * Sabit durum ve tür adları (ör. "Onay bekliyor", "Nakit") yanıta isteğin
 * dilinde yazılır. Bilinmeyen kod için boş gelen değer boş kalır, çağıran
 * yerdeki `?? kod` çalışır. Veritabanına yazılan metinde kullanılmaz.
 */
export function labelText(text: string): string;
export function labelText(text: string | undefined): string | undefined;
export function labelText(text: string | undefined): string | undefined {
  return text === undefined ? text : t(currentLanguage(), text);
}

/**
 * Başarılı yanıtta gösterilen açıklama ya da uyarı cümlesi. Cümle hata
 * iletisi olarak da kullanıldığında kaynağı Türkçe kalır, çeviri yalnız yanıta
 * yazılırken yapılır; içindeki ad, sayı ve tutar korunur.
 */
export function replyText(text: string): string;
export function replyText(text: string | null): string | null;
export function replyText(text: string | null): string | null {
  return text ? translateText(currentLanguage(), text) : text;
}

/** Yanıta konan denetim sonucunun (ör. müsaitlik) açıklaması istek dilinde. */
export const replyMessage = <T extends { message: string | null }>(x: T): T => ({ ...x, message: replyText(x.message) });

/**
 * Türkçe yazılmış dönem adı ("Kasım 2026", "27 Oca – 2 Şub", "2026 yılı")
 * yanıtta istek diline çevrilir. Kaydedilen başlıkta Türkçesi kalır.
 */
const MONTH_WORDS = new Set('Ocak Şubat Mart Nisan Mayıs Haziran Temmuz Ağustos Eylül Ekim Kasım Aralık Oca Şub Mar Nis May Haz Tem Ağu Eyl Eki Kas Ara'.split(' '));
export function periodText(text: string): string {
  const whole = replyText(text);
  return whole === text ? text.replace(/\p{L}+/gu, (w) => (MONTH_WORDS.has(w) ? labelText(w) : w)) : whole;
}

/**
 * Hareket notu ("Fiş 5284", "Doğum günü hediyesi"): yalnız sistemin yazdığı kalıplar
 * çevrilir, kişinin yazdığı not olduğu gibi kalır.
 */
const SYSTEM_NOTE = /^(?:Fiş \S+|Adisyon #\d+|\d+ gün hareketsiz kaldı|Doğum günü hediyesi|Ürün puanı)$/;
export const noteText = (note: string | null): string | null => (note && SYSTEM_NOTE.test(note) ? replyText(note) : note);
