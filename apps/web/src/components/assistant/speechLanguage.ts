/**
 * Sesle yazarken konuşulan dil. Panel dilinden ayrı seçilebilir: paneli Türkçe kullanan
 * biri sorusunu Özbekçe söyleyebilir. Seçim bu tarayıcıda kalır; boşsa panelin dilidir.
 */
import { currentLocale } from '../../i18n';

/** Tarayıcıların tanıdığı bölge etiketleri. Panelde olmayan diller de vardır. */
export const SPEECH_LANGUAGES: Record<string, string> = {
  tr: 'tr', en: 'en-US', de: 'de-DE', fr: 'fr-FR', es: 'es-ES', ru: 'ru-RU', ar: 'ar-SA',
  az: 'az-AZ', bg: 'bg-BG', el: 'el-GR', fa: 'fa-IR', it: 'it-IT', ka: 'ka-GE', kk: 'kk-KZ',
  nl: 'nl-NL', pl: 'pl-PL', ro: 'ro-RO', sr: 'sr-RS', uk: 'uk-UA', uz: 'uz-UZ',
};

const KEY = 'ik.asistan.konusma-dili';

export function savedSpeechLanguage(): string {
  try {
    const v = localStorage.getItem(KEY) ?? '';
    return v in SPEECH_LANGUAGES ? v : '';
  } catch {
    return '';
  }
}

export function saveSpeechLanguage(code: string) {
  try {
    if (code) localStorage.setItem(KEY, code);
    else localStorage.removeItem(KEY);
  } catch {
    // Depolama kapalıysa seçim hatırlanmaz.
  }
}

/** Dilin adı, panelin dilinde. Tarayıcı bilmiyorsa kodu yazılır. */
export function speechLanguageName(code: string): string {
  try {
    return new Intl.DisplayNames([currentLocale()], { type: 'language' }).of(code) ?? code;
  } catch {
    return code;
  }
}

/** Ses tanımaya verilecek etiket. Arapça panelde bölge etiketi gerekir. */
export function speechLocale(chosen = savedSpeechLanguage()): string {
  if (chosen && !currentLocale().startsWith(chosen)) return SPEECH_LANGUAGES[chosen]!;
  return currentLocale() === 'ar' ? SPEECH_LANGUAGES.ar! : currentLocale();
}
