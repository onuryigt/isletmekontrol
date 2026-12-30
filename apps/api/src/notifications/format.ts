/**
 * Bildirim metinleri için kısa tarih biçimleri ve etiketler (saf mantık).
 * Son parametre alıcının dilidir (varsayılan Türkçe: çıktı eskisiyle aynı).
 */
import { t, type Lang } from '../i18n/dictionary';
import { MAIL_LOCALE } from '../mail/templates';

export const locale = (lang: Lang) => MAIL_LOCALE[lang] ?? 'tr-TR';

export function formatShiftRange(start: Date, end: Date, timeZone: string, lang: Lang = 'tr'): string {
  const day = new Intl.DateTimeFormat(locale(lang), { timeZone, day: 'numeric', month: 'long', weekday: 'long' }).format(start);
  const hm = new Intl.DateTimeFormat(locale(lang), { timeZone, hour: '2-digit', minute: '2-digit' });
  return `${day} ${hm.format(start)}–${hm.format(end)}`;
}

/** "YYYY-MM-DD" günleri: "12–14 Aralık" ya da "30 Kasım – 2 Aralık". */
export function formatDayRange(start: Date, end: Date, lang: Lang = 'tr'): string {
  const f = (d: Date, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(locale(lang), { timeZone: 'UTC', ...o }).format(d);
  if (start.getTime() === end.getTime()) return f(start, { day: 'numeric', month: 'long' });
  if (start.getUTCMonth() === end.getUTCMonth() && start.getUTCFullYear() === end.getUTCFullYear()) {
    return `${f(start, { day: 'numeric' })}–${f(end, { day: 'numeric', month: 'long' })}`;
  }
  return `${f(start, { day: 'numeric', month: 'long' })} – ${f(end, { day: 'numeric', month: 'long' })}`;
}

export const LEAVE_TYPE_LABEL: Record<string, string> = {
  ANNUAL: 'Yıllık izin',
  SICK: 'Raporlu',
  EXCUSE: 'Mazeret izni',
  UNPAID: 'Ücretsiz izin',
  OTHER: 'Diğer izin',
};

/** İzin türünün adı alıcının dilinde (bilinmeyen tür olduğu gibi). */
export function leaveTypeLabel(type: string, lang: Lang = 'tr'): string {
  switch (type) {
    case 'ANNUAL':
      return t(lang, 'Yıllık izin');
    case 'SICK':
      return t(lang, 'Raporlu');
    case 'EXCUSE':
      return t(lang, 'Mazeret izni');
    case 'UNPAID':
      return t(lang, 'Ücretsiz izin');
    case 'OTHER':
      return t(lang, 'Diğer izin');
    default:
      return LEAVE_TYPE_LABEL[type] ?? type;
  }
}
