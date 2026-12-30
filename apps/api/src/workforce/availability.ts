/**
 * Personel müsaitliği (25. aşama): saf mantık.
 *
 * Kurallar:
 * - Kayıtlar ya haftalık (haftanın günü, 1 = Pazartesi … 7 = Pazar) ya da
 *   tek seferlik (tarih) olur. Saatler şubenin yerel saatiyle, günün
 *   başından dakika olarak (0–1440) tutulur.
 * - Bir tarihte tek seferlik kayıt varsa o gün yalnız onlar geçerlidir;
 *   o günün haftalık kayıtları sayılmaz.
 * - Vardiya, "uygun değil" bir aralıkla çakışıyorsa UNAVAILABLE.
 * - O gün "uygun" aralıklar bildirilmiş ama vardiya bunların içinde
 *   kalmıyorsa OUTSIDE.
 * - Vardiyanın düştüğü günlerin hiçbirinde kayıt yoksa NONE (bilinmiyor).
 */
import type { Vars } from '../i18n/dictionary';
import { tmsg } from '../i18n/msg';
import { labelText } from '../i18n/label-text';
import { t } from '../i18n/dictionary';
import { currentLanguage } from '../i18n/language';

export type AvailabilityKindCode = 'AVAILABLE' | 'UNAVAILABLE';

export interface SlotLike {
  weekday: number | null;
  /** "YYYY-MM-DD" */
  date: string | null;
  startMinute: number;
  endMinute: number;
  kind: AvailabilityKindCode;
  note?: string | null;
}

export type AvailabilityStatus = 'NONE' | 'OK' | 'OUTSIDE' | 'UNAVAILABLE';

export interface AvailabilityCheck {
  status: AvailabilityStatus;
  /** Yöneticiye gösterilecek kısa açıklama (NONE ve OK için null). */
  message: string | null;
}

export const WEEKDAY_SHORT = ['', 'Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt', 'Paz'];
export const WEEKDAY_LONG = ['', 'Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi', 'Pazar'];

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** "09:30" → 570. "24:00" yalnız bitiş için geçerlidir (1440). Geçersizse null. */
export function parseClock(value: string, opts: { allowEndOfDay?: boolean } = {}): number | null {
  if (opts.allowEndOfDay && value === '24:00') return 1440;
  const m = TIME_RE.exec(value);
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

/** 570 → "09:30", 1440 → "24:00". */
export function formatClock(minute: number): string {
  const h = Math.floor(minute / 60);
  const m = minute % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/** "YYYY-MM-DD" → ISO haftanın günü (1 = Pazartesi … 7 = Pazar). */
export function isoWeekday(day: string): number {
  const d = new Date(`${day}T00:00:00.000Z`).getUTCDay();
  return d === 0 ? 7 : d;
}

/** "YYYY-MM-DD" + n gün. */
export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Bir anın verilen saat dilimindeki günü ve günün başından dakikası. */
export function localParts(instant: Date, timeZone: string): { day: string; minute: number } {
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(instant);
  } catch {
    return localParts(instant, 'UTC');
  }
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '00';
  return { day: `${get('year')}-${get('month')}-${get('day')}`, minute: Number(get('hour')) * 60 + Number(get('minute')) };
}

/** Bir günde geçerli kayıtlar: o tarihe tek seferlik kayıt varsa onlar, yoksa haftalıklar. */
export function slotsForDay<S extends SlotLike>(slots: S[], day: string): { source: 'DATE' | 'WEEKLY' | null; slots: S[] } {
  const dated = slots.filter((s) => s.date === day);
  if (dated.length) return { source: 'DATE', slots: sortSlots(dated) };
  const wd = isoWeekday(day);
  const weekly = slots.filter((s) => s.date === null && s.weekday === wd);
  return { source: weekly.length ? 'WEEKLY' : null, slots: sortSlots(weekly) };
}

const sortSlots = <S extends SlotLike>(s: S[]) => [...s].sort((a, b) => a.startMinute - b.startMinute);

/** Aynı gündeki aralıklar çakışıyor mu? (Bitişik olanlar çakışmaz.) */
export function hasOverlap(ranges: { startMinute: number; endMinute: number }[]): boolean {
  const s = [...ranges].sort((a, b) => a.startMinute - b.startMinute);
  for (let i = 1; i < s.length; i++) if (s[i].startMinute < s[i - 1].endMinute) return true;
  return false;
}

/** [from, to) aralığı, verilen aralıkların birleşimiyle tamamen örtülüyor mu? */
function covered(from: number, to: number, ranges: { startMinute: number; endMinute: number }[]): boolean {
  let cursor = from;
  for (const r of sortSlots(ranges as SlotLike[])) {
    if (r.startMinute > cursor) break;
    if (r.endMinute > cursor) cursor = r.endMinute;
    if (cursor >= to) return true;
  }
  return cursor >= to;
}

const rangeText = (s: { startMinute: number; endMinute: number }) => `${formatClock(s.startMinute)}–${formatClock(s.endMinute)}`;

function dayLabel(day: string): string {
  const [, m, d] = day.split('-');
  return `${labelText(WEEKDAY_SHORT[isoWeekday(day)])} ${Number(d)}.${m}`;
}

/** Vardiyanın yerel günlere bölünmüş parçaları. */
export function shiftSegments(start: Date, end: Date, timeZone: string): { day: string; from: number; to: number }[] {
  const a = localParts(start, timeZone);
  const b = localParts(end, timeZone);
  const out: { day: string; from: number; to: number }[] = [];
  let day = a.day;
  for (let i = 0; i < 3 && day <= b.day; i++) {
    const from = day === a.day ? a.minute : 0;
    const to = day === b.day ? b.minute : 1440;
    if (to > from) out.push({ day, from, to });
    day = addDays(day, 1);
  }
  return out;
}

/** "Uygun değil" iletisi: tüm gün ya da saat aralığı, notlu ya da notsuz. */
/** Adıyla, adsız ("Bu kişi") ve kişinin kendine gösterilen cümle. */
type Say = (named: string, anonymous: string, own: string, vars: Vars) => string;

function unavailableMessage(
  say: Say,
  gun: string,
  saat: string | null,
  note: string | null | undefined,
): string {
  if (saat === null && note) {
    return say(tmsg('{ad} {gun} tüm gün uygun olmadığını bildirdi. Not: {not}'), tmsg('Bu kişi {gun} tüm gün uygun olmadığını bildirdi. Not: {not}'), tmsg('{gun} tüm gün uygun olmadığınızı bildirdiniz. Not: {not}'), { gun, not: note });
  }
  if (saat === null) return say(tmsg('{ad} {gun} tüm gün uygun olmadığını bildirdi.'), tmsg('Bu kişi {gun} tüm gün uygun olmadığını bildirdi.'), tmsg('{gun} tüm gün uygun olmadığınızı bildirdiniz.'), { gun });
  if (note) {
    return say(tmsg('{ad} {gun} {saat} uygun olmadığını bildirdi. Not: {not}'), tmsg('Bu kişi {gun} {saat} uygun olmadığını bildirdi. Not: {not}'), tmsg('{gun} {saat} uygun olmadığınızı bildirdiniz. Not: {not}'), { gun, saat, not: note });
  }
  return say(tmsg('{ad} {gun} {saat} uygun olmadığını bildirdi.'), tmsg('Bu kişi {gun} {saat} uygun olmadığını bildirdi.'), tmsg('{gun} {saat} uygun olmadığınızı bildirdiniz.'), { gun, saat });
}

/**
 * Vardiya kişinin bildirdiği müsaitliğe uyuyor mu?
 * `person`: mesajda kişinin adı.
 */
export function checkAvailability(slots: SlotLike[], start: Date, end: Date, timeZone: string, person?: string, self = false): AvailabilityCheck {
  // Adla gün yan yana: Türkçe cümleden geri okunup çevrilemez, doğrudan istek dilinde yazılır.
  const lang = currentLanguage();
  const say: Say = (named, anonymous, own, vars) => (self ? t(lang, own, vars) : person ? t(lang, named, { ad: person, ...vars }) : t(lang, anonymous, vars));
  let known = false;
  let outside: string | null = null;
  for (const seg of shiftSegments(start, end, timeZone)) {
    const { slots: day } = slotsForDay(slots, seg.day);
    if (!day.length) continue;
    known = true;
    const blocked = day.find((s) => s.kind === 'UNAVAILABLE' && s.startMinute < seg.to && s.endMinute > seg.from);
    if (blocked) {
      const whole = blocked.startMinute === 0 && blocked.endMinute === 1440;
      return {
        status: 'UNAVAILABLE',
        message: unavailableMessage(say, dayLabel(seg.day), whole ? null : rangeText(blocked), blocked.note),
      };
    }
    const avail = day.filter((s) => s.kind === 'AVAILABLE');
    if (avail.length && !outside && !covered(seg.from, seg.to, avail)) {
      outside = say(tmsg('{ad} {gun} yalnız {saatler} uygun olduğunu bildirdi.'), tmsg('Bu kişi {gun} yalnız {saatler} uygun olduğunu bildirdi.'), tmsg('{gun} yalnız {saatler} uygun olduğunuzu bildirdiniz.'), {
        gun: dayLabel(seg.day),
        saatler: avail.map(rangeText).join(', '),
      });
    }
  }
  if (outside) return { status: 'OUTSIDE', message: outside };
  return { status: known ? 'OK' : 'NONE', message: null };
}
