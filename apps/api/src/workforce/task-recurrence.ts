/**
 * Tekrarlı görev kuralları (31. aşama). Saf mantık: veritabanı istemez,
 * birim testleriyle denenir.
 *
 * Kural şubenin yerel gününe göre çalışır: "her gün", "haftanın seçilen
 * günleri" ya da "haftada bir (seçilen gün)". Kurala uyan her gün için o
 * güne ait tek bir görev üretilir; son saat verilmişse görevin son zamanı
 * o günün o saatidir (şubenin saat dilimiyle).
 *
 * 43. aşama: "ayın günleri" (1–31; ay kısaysa ayın son günü sayılır) ve
 * "günlük çoklu" (günde 1–24 kez, her biri kendi saatinde; isteğe bağlı
 * olarak yalnızca seçilen hafta günlerinde). Günlük çokluda her saat ayrı
 * bir görevdir; sıra numarası (1, 2, …) o günün anahtarına girer.
 */
import { tmsg } from '../i18n/msg';
import { dayStartIn } from '../reports/period';
import { parseDay } from './dates';
import { labelText } from '../i18n/label-text';
import { t } from '../i18n/dictionary';
import { currentLanguage } from '../i18n/language';

export type RecurrenceFrequency = 'DAILY' | 'WEEKDAYS' | 'WEEKLY' | 'MONTHLY' | 'MULTI_DAILY';

export const MAX_DAILY_TIMES = 24;

export interface RecurrenceRule {
  frequency: RecurrenceFrequency;
  /** ISO hafta günleri: 1 = Pazartesi … 7 = Pazar. */
  weekdays: number[];
  /** MONTHLY: ayın günleri (1–31). */
  monthDays?: number[];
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
  if (!d) throw new Error(tmsg('Geçersiz gün: {gun}', { gun: day }));
  const w = d.getUTCDay();
  return w === 0 ? 7 : w;
}

/** Kural verilen günde görev üretir mi? */
export function occursOn(rule: RecurrenceRule, day: string): boolean {
  if (rule.paused) return false;
  if (day < rule.startsOn) return false;
  if (rule.endsOn && day > rule.endsOn) return false;
  if (rule.frequency === 'DAILY') return true;
  if (rule.frequency === 'MONTHLY') {
    const days = rule.monthDays ?? [];
    const dom = Number(day.slice(8, 10));
    if (days.includes(dom)) return true;
    // Ay kısaysa (ör. 31 seçili, ay 30 çekiyor) görev ayın son gününe düşer.
    return dom === lastDayOfMonth(day) && days.some((d) => d > dom);
  }
  // Günlük çoklu: gün seçilmediyse her gün.
  if (rule.frequency === 'MULTI_DAILY' && rule.weekdays.length === 0) return true;
  return rule.weekdays.includes(isoWeekday(day));
}

/** "YYYY-MM-DD" gününün ayındaki son gün (28–31). */
export function lastDayOfMonth(day: string): number {
  const y = Number(day.slice(0, 4));
  const m = Number(day.slice(5, 7));
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/** Haftanın günlerine özel saatler: { "1": "08:00", "6": "10:30" } (ISO gün → "SS:DD"). */
export type DayTimes = Record<string, string>;

/** Veritabanındaki JSON'u güvenle okur; bozuk girdiler atlanır. */
export function readDayTimes(raw: unknown): DayTimes {
  const out: DayTimes = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const d = Number(k);
    if (Number.isInteger(d) && d >= 1 && d <= 7 && typeof v === 'string' && TIME_RE.test(v)) out[String(d)] = v;
  }
  return out;
}

/**
 * Kuralın bir günde açtığı görevler: tek görev (sıra 0, kuralın son saatiyle)
 * ya da günlük çokluda her saat için bir görev (sıra 1, 2, …). Seçilen
 * günlerde gün verilirse o güne özel saat (varsa) ortak saatin yerine geçer.
 */
export function slotsOf(
  rule: { frequency: RecurrenceFrequency; dueTime: string | null; times?: string[]; dayTimes?: unknown },
  day?: string,
): { slot: number; time: string | null }[] {
  if (rule.frequency !== 'MULTI_DAILY') {
    const own = rule.frequency === 'WEEKDAYS' && day ? readDayTimes(rule.dayTimes)[String(isoWeekday(day))] : undefined;
    return [{ slot: 0, time: own ?? rule.dueTime }];
  }
  return (rule.times ?? []).map((time, i) => ({ slot: i + 1, time }));
}

/** Görevin o güne ait anahtarı: "gün|sıra|kişi" (kişi yoksa "-"). */
export function occurrenceKey(day: string, slot: number, assigneeId: string | null): string {
  return `${day}|${slot}|${assigneeId ?? '-'}`;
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
  monthDays?: number[];
  times?: string[];
  dueTime?: string | null;
  /** WEEKDAYS: güne özel saatler. Seçilmemiş günlerin saati atılır. */
  dayTimes?: unknown;
  startsOn: string;
  endsOn?: string | null;
}

export interface NormalizedRule {
  frequency: RecurrenceFrequency;
  weekdays: number[];
  monthDays: number[];
  times: string[];
  dueTime: string | null;
  dayTimes: DayTimes;
  startsOn: string;
  endsOn: string | null;
}

/**
 * Kuralı denetler ve düzenler. Hata varsa kullanıcıya gösterilecek Türkçe
 * metinle `Error` fırlatır (servis bunu 400'e çevirir).
 */
export function normalizeRule(input: RuleInput): NormalizedRule {
  if (!parseDay(input.startsOn)) throw new Error(tmsg('Başlangıç günü geçersiz.'));
  if (input.endsOn && !parseDay(input.endsOn)) throw new Error(tmsg('Bitiş günü geçersiz.'));
  if (input.endsOn && input.endsOn < input.startsOn) throw new Error(tmsg('Bitiş günü başlangıçtan önce olamaz.'));
  if (input.dueTime && !TIME_RE.test(input.dueTime)) throw new Error(tmsg('Saat SS:DD biçiminde olmalı (ör. 09:30).'));
  const days = [...new Set(input.weekdays ?? [])].filter((d) => Number.isInteger(d)).sort((a, b) => a - b);
  if (days.some((d) => d < 1 || d > 7)) throw new Error(tmsg('Hafta günü geçersiz.'));
  let weekdays: number[];
  let monthDays: number[] = [];
  let times: string[] = [];
  let dueTime = input.dueTime || null;
  let dayTimes: DayTimes = {};
  switch (input.frequency) {
    case 'DAILY':
      weekdays = [];
      break;
    case 'MONTHLY':
      monthDays = [...new Set(input.monthDays ?? [])].filter((d) => Number.isInteger(d)).sort((a, b) => a - b);
      if (monthDays.length === 0) throw new Error(tmsg('Ayın en az bir gününü seçin.'));
      if (monthDays.some((d) => d < 1 || d > 31)) throw new Error(tmsg('Ayın günü 1 ile 31 arasında olmalı.'));
      weekdays = [];
      break;
    case 'MULTI_DAILY':
      times = [...new Set((input.times ?? []).map((t) => (typeof t === 'string' ? t.trim() : t)))];
      if (times.length === 0) throw new Error(tmsg('Günlük çoklu görev için en az bir saat girin.'));
      if (times.length > MAX_DAILY_TIMES) throw new Error(tmsg('Bir günde en fazla {adet} saat girilebilir.', { adet: MAX_DAILY_TIMES }));
      if (times.some((t) => typeof t !== 'string' || !TIME_RE.test(t))) throw new Error(tmsg('Saatler SS:DD biçiminde olmalı (ör. 09:30).'));
      if (times.length !== (input.times ?? []).length) throw new Error(tmsg('Aynı saat iki kez girilemez.'));
      times.sort();
      // Gün seçilmediyse her gün.
      weekdays = days.length === 7 ? [] : days;
      dueTime = null;
      break;
    case 'WEEKDAYS':
      if (days.length === 0) throw new Error(tmsg('En az bir gün seçin.'));
      weekdays = days;
      if (input.dayTimes != null) {
        if (typeof input.dayTimes !== 'object' || Array.isArray(input.dayTimes)) throw new Error(tmsg('Güne özel saatler geçersiz.'));
        for (const [k, v] of Object.entries(input.dayTimes as Record<string, unknown>)) {
          const d = Number(k);
          if (!Number.isInteger(d) || d < 1 || d > 7) throw new Error(tmsg('Hafta günü geçersiz.'));
          if (v === null || v === '') continue;
          if (typeof v !== 'string' || !TIME_RE.test(v)) throw new Error(tmsg('Saat SS:DD biçiminde olmalı (ör. 09:30).'));
          // Seçilmemiş güne saat yazılmaz; ortak saatle aynıysa ayrıca tutulmaz.
          if (days.includes(d) && v !== dueTime) dayTimes[String(d)] = v;
        }
      }
      break;
    case 'WEEKLY':
      if (days.length !== 1) throw new Error(tmsg('Haftalık tekrar için tek bir gün seçin.'));
      weekdays = days;
      break;
    default:
      throw new Error(tmsg('Tekrar türü geçersiz.'));
  }
  return { frequency: input.frequency, weekdays, monthDays, times, dueTime, dayTimes, startsOn: input.startsOn, endsOn: input.endsOn || null };
}

function weekdaysText(weekdays: number[]): string {
  if (weekdays.join() === '1,2,3,4,5') return labelText('Hafta içi her gün');
  if (weekdays.join() === '6,7') return labelText('Hafta sonu');
  return weekdays.map((d) => labelText(WEEKDAY_SHORT[d - 1])).join(', ');
}

/** Ekranda, istek dilinde gösterilen kısa açıklama: "Her gün · 09:00", "Pzt, Çar, Cum", "Her Pazartesi". */
export function describeRule(rule: {
  frequency: RecurrenceFrequency;
  weekdays: number[];
  dueTime: string | null;
  monthDays?: number[];
  times?: string[];
  dayTimes?: unknown;
}): string {
  let text: string;
  if (rule.frequency === 'WEEKDAYS') {
    const own = readDayTimes(rule.dayTimes);
    if (rule.weekdays.some((d) => own[String(d)])) {
      // Güne göre saat: "Pzt 08:00, Cmt 10:30, Paz" (saati olmayan gün yalnız adıyla).
      return rule.weekdays
        .map((d) => {
          const at = own[String(d)] ?? rule.dueTime;
          return at ? `${labelText(WEEKDAY_SHORT[d - 1])} ${at}` : labelText(WEEKDAY_SHORT[d - 1]);
        })
        .join(', ');
    }
  }
  if (rule.frequency === 'MULTI_DAILY') {
    const times = rule.times ?? [];
    const days = rule.weekdays.length ? weekdaysText(rule.weekdays) : labelText('Her gün');
    const shown = times.length > 4 ? `${times.slice(0, 4).join(', ')} …` : times.join(', ');
    return `${days} · ${t(currentLanguage(), 'günde {n} kez', { n: times.length })}${shown ? ` (${shown})` : ''}`;
  }
  if (rule.frequency === 'DAILY') text = labelText('Her gün');
  else if (rule.frequency === 'MONTHLY') text = t(currentLanguage(), 'Her ayın {gunler}. günü', { gunler: (rule.monthDays ?? []).join(', ') });
  else if (rule.frequency === 'WEEKLY') text = labelText(`Her ${WEEKDAY_NAMES[(rule.weekdays[0] ?? 1) - 1]}`);
  else text = weekdaysText(rule.weekdays);
  return rule.dueTime ? `${text} · ${rule.dueTime}` : text;
}
