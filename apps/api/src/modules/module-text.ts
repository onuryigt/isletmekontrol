import { t } from '../i18n/dictionary';
import { currentLanguage } from '../i18n/language';

/** Modülün adı ve açıklaması, isteği yapanın dilinde. */
export function moduleText(m: { label: string; description: string }) {
  const lang = currentLanguage();
  return { label: t(lang, m.label), description: t(lang, m.description) };
}
