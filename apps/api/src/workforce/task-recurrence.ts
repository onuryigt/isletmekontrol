/**
 * Tekrarlı görev kuralları (31. aşama). Saf mantık: veritabanı istemez,
 * birim testleriyle denenir.
 *
 * Kural şubenin yerel gününe göre çalışır: "her gün", "haftanın seçilen
 * günleri" ya da "haftada bir (seçilen gün)". Kurala uyan her gün için o
 * güne ait tek bir görev üretilir; son saat verilmişse görevin son zamanı
 * o günün o saatidir (şubenin saat dilimiyle).
 */
import { dayStartIn } from '../reports/period';
import { parseDay } from './dates';

export type RecurrenceFrequency = 'DAILY' | 'WEEKDAYS' | 'WEEKLY';

export interface RecurrenceRule {
  frequency: RecurrenceFrequency;
  /** ISO hafta günleri: 1 = Pazartesi … 7 = Pazar. */
  weekdays: number[];
  /** "YYYY-MM-DD" */
  startsOn: string;
  endsOn: string | null;
  paused: boolean;
}

export const WEEKDAY_NAMES = ['Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi', 'Pazar'] as const;
const WEEKDAY_SHORT = ['Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt', 'Paz'] as const;

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** "YYYY-MM-DD" gününün ISO hafta günü (1 = Pazartesi … 7 = Pazar). */
export function isoWeekday(day: string): number {
  const d = parseDay(day);
  if (!d) throw new Error(`Geçersiz gün: ${day}`);
  const w = d.getUTCDay();
  return w === 0 ? 7 : w;
}

/** Kural verilen günde görev üretir mi? */
export function occursOn(rule: RecurrenceRule, day: string): boolean {
  if (rule.paused) return false;
  if (day < rule.startsOn) return false;
  if (rule.endsOn && day > rule.endsOn) return false;
  if (rule.frequency === 'DAILY') return true;
  return rule.weekdays.includes(isoWeekday(day));
}

/** Gün + "SS:DD" → şubenin saat dilimindeki an. Saat yoksa null. */
export function dueAtFor(day: string, dueTime: string | null, timeZone: string): Date | null {
  if (!dueTime) return null;
  const m = TIME_RE.exec(dueTime);
  if (!m) return null;
  const start = dayStartIn(parseDay(day)!, timeZone);
  return new Date(start.getTime() + (Number(m[1]) * 60 + Number(m[2])) * 60_000);
}

export interface RuleInput {
  frequency: RecurrenceFrequency;
  weekdays?: number[];
  dueTime?: string | null;
  startsOn: string;
  endsOn?: string | null;
}

/**
 * Kuralı denetler ve düzenler. Hata varsa kullanıcıya gösterilecek Türkçe
 * metinle `Error` fırlatır (servis bunu 400'e çevirir).
 */
export function normalizeRule(input: RuleInput): { frequency: RecurrenceFrequency; weekdays: number[]; dueTime: string | null; startsOn: string; endsOn: string | null } {
  if (!parseDay(input.startsOn)) throw new Error('Başlangıç günü geçersiz.');
  if (input.endsOn && !parseDay(input.endsOn)) throw new Error('Bitiş günü geçersiz.');
  if (input.endsOn && input.endsOn < input.startsOn) throw new Error('Bitiş günü başlangıçtan önce olamaz.');
  if (input.dueTime && !TIME_RE.test(input.dueTime)) throw new Error('Saat SS:DD biçiminde olmalı (ör. 09:30).');
  const days = [...new Set(input.weekdays ?? [])].filter((d) => Number.isInteger(d)).sort((a, b) => a - b);
  if (days.some((d) => d < 1 || d > 7)) throw new Error('Hafta günü geçersiz.');
  let weekdays: number[];
  switch (input.frequency) {
    case 'DAILY':
      weekdays = [];
      break;
    case 'WEEKDAYS':
      if (days.length === 0) throw new Error('En az bir gün seçin.');
      weekdays = days;
      break;
    case 'WEEKLY':
      if (days.length !== 1) throw new Error('Haftalık tekrar için tek bir gün seçin.');
      weekdays = days;
      break;
    default:
      throw new Error('Tekrar türü geçersiz.');
  }
  return { frequency: input.frequency, weekdays, dueTime: input.dueTime || null, startsOn: input.startsOn, endsOn: input.endsOn || null };
}

/** Ekranda gösterilen kısa açıklama: "Her gün · 09:00", "Pzt, Çar, Cum", "Her Pazartesi". */
export function describeRule(rule: { frequency: RecurrenceFrequency; weekdays: number[]; dueTime: string | null }): string {
  let text: string;
  if (rule.frequency === 'DAILY') text = 'Her gün';
  else if (rule.frequency === 'WEEKLY') text = `Her ${WEEKDAY_NAMES[(rule.weekdays[0] ?? 1) - 1]}`;
  else if (rule.weekdays.join() === '1,2,3,4,5') text = 'Hafta içi her gün';
  else if (rule.weekdays.join() === '6,7') text = 'Hafta sonu';
  else text = rule.weekdays.map((d) => WEEKDAY_SHORT[d - 1]).join(', ');
  return rule.dueTime ? `${text} · ${rule.dueTime}` : text;
}
