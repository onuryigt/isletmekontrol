/**
 * Saat aralıkları ve şube "iş günü" hesabı (saf mantık).
 *
 * Dakikalar gece yarısından itibaren sayılır (0-1439). Bir aralık başlangıcı
 * bitişinden büyükse gece yarısını geçer: 22:00–08:00 gibi.
 *
 * Gece yarısını geçen çalışma saatleri (ör. 18:00–02:00): şubenin "iş
 * günü" açıldığı gündür. Cumartesi 01:30'daki satış cuma gecesinin, yani
 * cuma iş gününün satışıdır. İş günü içindeki dakika bu yüzden 1440'ı
 * geçebilir (cumartesi 01:30 = cuma için 1530. dakika).
 */
import { tzOffsetMinutes } from '../reports/period';

export const MINUTES_PER_DAY = 1440;
const DAY_MS = 86_400_000;

/** "22:00" → 1320. Geçersizse null. */
export function parseHm(value: string): number | null {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value);
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

/** 1320 → "22:00" (1440 ve üstü bir sonraki günün saati olarak yazılır). */
export function formatHm(minute: number): string {
  const m = ((minute % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

/** Dakika aralığın içinde mi (başlangıç dahil, bitiş hariç). Başlangıç = bitiş: boş aralık. */
export function inWindow(minute: number, start: number, end: number): boolean {
  if (start === end) return false;
  if (start < end) return minute >= start && minute < end;
  return minute >= start || minute < end;
}

/** Biçimleyici kurmak pahalıdır (bin satırda 0,1 sn); saat dilimi başına bir kez kurulur. */
const clocks = new Map<string, Intl.DateTimeFormat>();
function clockOf(timeZone: string): Intl.DateTimeFormat {
  let f = clocks.get(timeZone);
  if (!f) clocks.set(timeZone, f = new Intl.DateTimeFormat('en-CA', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }));
  return f;
}

/** Bir anın verilen saat dilimindeki günü (YYYY-MM-DD) ve dakikası. */
export function localClock(instant: Date, timeZone: string): { day: string; minute: number } {
  const parts = clockOf(timeZone).formatToParts(instant);
  const get = (t: string) => parts.find((p) => p.type === t)!.value;
  return { day: `${get('year')}-${get('month')}-${get('day')}`, minute: Number(get('hour')) * 60 + Number(get('minute')) };
}

/** "YYYY-MM-DD" gününe gün ekler. */
export function addDays(day: string, n: number): string {
  return new Date(Date.parse(`${day}T00:00:00.000Z`) + n * DAY_MS).toISOString().slice(0, 10);
}

/**
 * Verilen saat dilimindeki bir günün `minute`. dakikasının anı. `minute`
 * 1440'ı geçebilir (ertesi gün). Yaz saati geçişinde bir kez düzeltilir.
 */
export function zonedInstant(day: string, minute: number, timeZone: string): Date {
  const guess = Date.parse(`${day}T00:00:00.000Z`) + minute * 60_000;
  let t = guess - tzOffsetMinutes(new Date(guess), timeZone) * 60_000;
  t = guess - tzOffsetMinutes(new Date(t), timeZone) * 60_000;
  return new Date(t);
}

/**
 * `now` sessiz aralığın içindeyse aralığın bittiği an, değilse null.
 * Aralık kişinin (ya da şubenin) saat dilimindedir.
 */
export function quietUntil(now: Date, timeZone: string, start: number, end: number): Date | null {
  const local = localClock(now, timeZone);
  if (!inWindow(local.minute, start, end)) return null;
  // Bitiş bugün mü yarın mı: bitiş saati şimdiden sonraysa bugün.
  const day = local.minute < end ? local.day : addDays(local.day, 1);
  return zonedInstant(day, end, timeZone);
}

/** Şube çalışma saatleri (tam saat). `closeHour` <= `openHour` ise gece yarısını geçer. */
export interface OpenHours {
  /** 0-23 */
  openHour: number;
  /** 1-24; açılıştan küçük ya da eşitse ertesi gün (ör. 18 → 2). */
  closeHour: number;
}

export function crossesMidnight(h: OpenHours): boolean {
  return h.closeHour < h.openHour;
}

/** Çalışma saatlerinin iş günü içindeki dakikaları: [açılış, kapanış). Kapanış 1440'ı geçebilir. */
export function openSpan(h: OpenHours): { open: number; close: number } {
  const open = h.openHour * 60;
  const close = h.closeHour * 60 + (crossesMidnight(h) ? MINUTES_PER_DAY : 0);
  return { open, close };
}

/**
 * İş gününün takvim gününün başından ne kadar kaydığı (dakika). Gece
 * yarısını geçen şubede kapanış saati: o saatten önceki satışlar önceki
 * iş gününe yazılır. Diğer şubelerde 0 (iş günü = takvim günü).
 */
export function businessDayShift(h: OpenHours): number {
  return crossesMidnight(h) ? h.closeHour * 60 : 0;
}

/**
 * Bir anın şubenin iş günündeki yeri: iş günü (YYYY-MM-DD), o günün
 * başından itibaren dakika (1440'ı geçebilir) ve şube açık mı.
 */
export function businessClock(instant: Date, timeZone: string, h: OpenHours): { day: string; minute: number; open: boolean } {
  const local = localClock(instant, timeZone);
  const span = openSpan(h);
  if (crossesMidnight(h) && local.minute < businessDayShift(h)) {
    const minute = local.minute + MINUTES_PER_DAY;
    return { day: addDays(local.day, -1), minute, open: minute >= span.open && minute < span.close };
  }
  return { day: local.day, minute: local.minute, open: local.minute >= span.open && local.minute < span.close };
}

/**
 * Güne göre açılış ve kapanış dakikası (kapanış 1440'ı geçebilir); şube o gün
 * kapalıysa null. Haftanın günleri farklı olabilir.
 */
export type OpenSpanOn = (day: string) => { open: number; close: number } | null;

/** Her gün aynı çalışma saatleri. */
export const everyDay = (h: OpenHours): OpenSpanOn => () => openSpan(h);

/** Şube şu an açık mı (gece yarısını geçen dünün saatleri dahil). */
export function openAt(now: Date, timeZone: string, spanOn: OpenSpanOn): boolean {
  const today = localClock(now, timeZone).day;
  return [today, addDays(today, -1)].some((day) => {
    const span = spanOn(day);
    return !!span && zonedInstant(day, span.open, timeZone) <= now && now < zonedInstant(day, span.close, timeZone);
  });
}

/**
 * Sessizliğin ölçüldüğü an: şube kapalıyken satış gelmemesi olağandır, bu
 * yüzden kapalı saatte ve açılıştan sonraki ilk `graceMinutes` dakikada son
 * kapanış anı, diğer zamanda (ya da çalışma saati girilmemişse) şimdi.
 * Haftanın bütün günleri kapalıysa null.
 */
export function silenceReference(now: Date, timeZone: string, spanOn: OpenSpanOn | null, graceMinutes: number): Date | null {
  if (!spanOn) return now;
  const today = localClock(now, timeZone).day;
  let lastClose: Date | null = null;
  // Haftada tek gün açık şubenin son kapanışı bir hafta önceki aynı gündür.
  for (let back = 0; back <= 7 && (back < 2 || !lastClose); back++) {
    const day = addDays(today, -back);
    const span = spanOn(day);
    if (!span) continue;
    const open = zonedInstant(day, span.open, timeZone);
    if (open > now) continue;
    const close = zonedInstant(day, span.close, timeZone);
    if (now < close) {
      if (now.getTime() - open.getTime() >= graceMinutes * 60_000) return now;
    } else if (!lastClose || close > lastClose) lastClose = close;
  }
  return lastClose;
}

/**
 * Satışın kayıtlı iş gününün takvim gününden kayması (dakika): şubenin kesim
 * saati; yoksa gece yarısını geçen kapanış; o da yoksa 0. Satışa iş gününü
 * yazan veritabanı kuralıyla (sale_set_business_date) aynıdır.
 */
export function recordedDayShift(cutoffHour: number | null | undefined, hours?: OpenHours | null): number {
  return cutoffHour != null ? cutoffHour * 60 : hours ? businessDayShift(hours) : 0;
}

/** Bir anın kayıtlı iş günü ve o günün takvim başından itibaren dakikası (gece yarısından sonra 1440'ı geçer). */
export function recordedClock(instant: Date, timeZone: string, shift: number): { day: string; minute: number } {
  const local = localClock(instant, timeZone);
  return local.minute < shift ? { day: addDays(local.day, -1), minute: local.minute + MINUTES_PER_DAY } : local;
}

/** Şube günün 24 saati açık mı (açılış ve kapanış anı yoktur). */
export const roundTheClock = (h: OpenHours) => h.openHour === 0 && h.closeHour === 24;

/**
 * `shift` dakikasında başlayan iş gününün içindeki açık aralıklar. Kesim saati
 * çalışma saatlerinin ortasına düşerse gün iki parça olabilir.
 */
export function openSpans(h: OpenHours, shift: number): { open: number; close: number }[] {
  const { open, close } = openSpan(h);
  return [-MINUTES_PER_DAY, 0, MINUTES_PER_DAY]
    .map((k) => ({ open: Math.max(open + k, shift), close: Math.min(close + k, shift + MINUTES_PER_DAY) }))
    .filter((s) => s.open < s.close);
}

/** Çalışma saatlerinin dışındaki aralık (kapanıştan açılışa), dakika olarak. 24 saat açıksa null. */
export function closedWindow(h: OpenHours): { start: number; end: number } | null {
  const start = (h.closeHour * 60) % MINUTES_PER_DAY;
  const end = h.openHour * 60;
  if (start === end) return null;
  return { start, end };
}

/** Çalışma saatleri geçerli mi: açılış 0-23, kapanış 1-24 ve açılışa eşit değil. */
export function validOpenHours(h: OpenHours): boolean {
  if (!Number.isInteger(h.openHour) || !Number.isInteger(h.closeHour)) return false;
  if (h.openHour < 0 || h.openHour > 23 || h.closeHour < 1 || h.closeHour > 24) return false;
  return h.closeHour !== h.openHour;
}

/** Tam saat (takvim günündeki saat) çalışma saatleri içinde mi. */
export function hourInOpenHours(hour: number, h: OpenHours): boolean {
  const span = openSpan(h);
  const m = businessMinuteOfHour(hour, h);
  return m >= span.open && m < span.close;
}

/** Takvim saatinin (0-23) iş günündeki dakikası: gece yarısını geçen şubede kapanıştan önceki saatler 1440 eklenir. */
export function businessMinuteOfHour(hour: number, h: OpenHours): number {
  return crossesMidnight(h) && hour * 60 < businessDayShift(h) ? hour * 60 + MINUTES_PER_DAY : hour * 60;
}
