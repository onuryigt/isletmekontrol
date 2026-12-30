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
