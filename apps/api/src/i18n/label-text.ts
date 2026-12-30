import { t } from './dictionary';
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
