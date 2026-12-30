import { t, type Vars } from '../i18n/dictionary';
import { currentLanguage } from '../i18n/language';
import { MAIL_LOCALE } from '../mail/templates';

/** Asistanın yanıt metni, soranın dilinde. İstek dışında (zamanlayıcı) Türkçe. */
export const say = (key: string, vars?: Vars): string => t(currentLanguage(), key, vars);
/** Sayı ve tarih yazımının dili. */
export const answerLocale = (): string => MAIL_LOCALE[currentLanguage()] ?? 'tr-TR';
/** Cümle içinde geçen ad: Almanca adlar büyük harfle kalır. */
export const inline = (text: string): string => (currentLanguage() === 'de' ? text : text.toLocaleLowerCase(answerLocale()));
/** "3 saat 20 dk". */
export function hoursText(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (!h) return say('{m} dk', { m });
  return m ? say('{h} saat {m} dk', { h, m }) : say('{h} saat', { h });
}
