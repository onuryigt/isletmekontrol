/** Bildirim metinleri için kısa Türkçe tarih biçimleri (saf mantık). */

export function formatShiftRange(start: Date, end: Date, timeZone: string): string {
  const day = new Intl.DateTimeFormat('tr-TR', { timeZone, day: 'numeric', month: 'long', weekday: 'long' }).format(start);
  const t = new Intl.DateTimeFormat('tr-TR', { timeZone, hour: '2-digit', minute: '2-digit' });
  return `${day} ${t.format(start)}–${t.format(end)}`;
}

/** "YYYY-MM-DD" günleri: "12–14 Aralık" ya da "30 Kasım – 2 Aralık". */
export function formatDayRange(start: Date, end: Date): string {
  const f = (d: Date, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('tr-TR', { timeZone: 'UTC', ...o }).format(d);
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
