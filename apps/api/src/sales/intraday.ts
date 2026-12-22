/**
 * Gün içi ciro takibi (saf mantık).
 *
 * "Bu saate kadar beklenen ciro": günlük hedefin, şubenin o saate kadar
 * normalde yaptığı payı. Pay, şubenin son haftalardaki aynı gününün saatlik
 * satışlarından çıkarılır (ör. son 4 cumartesi). Yeterli geçmiş yoksa açılış
 * ile kapanış arasında eşit dağıldığı varsayılır.
 *
 * Saatler şubenin kendi saat dilimindedir. `minuteOfDay` şubenin iş
 * gününün başından itibaren dakikadır: gece yarısını geçen şubede (ör.
 * 18:00–02:00) 1440'ı geçebilir (bkz. common/clock.ts).
 */
import { businessDayShift, OpenHours, openSpan, openSpans } from '../common/clock';

export type { OpenHours };

/** Saatlik geçmişin kullanılabilmesi için satış olmuş en az gün sayısı. */
export const MIN_PROFILE_DAYS = 2;
/** Geçmişten bakılan hafta sayısı. */
export const PROFILE_WEEKS = 4;

/**
 * O ana kadar günün cirosunun yüzde kaçının yapılmış olması beklenir (0-1).
 * `hourly`: iş gününün her saati için (0-47) geçmiş günlerin toplam net cirosu.
 * `profileDays`: geçmişte satış olmuş gün sayısı. `shift`: iş gününün başladığı
 * dakika; verilmezse çalışma saatlerinden (gece yarısını geçen kapanış).
 */
export function expectedShare(hours: OpenHours, minuteOfDay: number, hourly: number[] | null, profileDays: number, shift = businessDayShift(hours)): number {
  const spans = openSpans(hours, shift);
  if (minuteOfDay <= spans[0].open) return 0;
  if (minuteOfDay >= spans[spans.length - 1].close) return 1;
  const inHours = (h: number) => spans.some((s) => h * 60 >= s.open && h * 60 < s.close);
  const weights = hourly && profileDays >= MIN_PROFILE_DAYS ? hourly.map((v, h) => (inHours(h) ? Math.max(0, v) : 0)) : null;
  const total = weights ? weights.reduce((a, b) => a + b, 0) : 0;
  if (!weights || total <= 0) {
    const done = spans.reduce((a, s) => a + Math.max(0, Math.min(minuteOfDay, s.close) - s.open), 0);
    return done / spans.reduce((a, s) => a + s.close - s.open, 0);
  }
  const hour = Math.floor(minuteOfDay / 60);
  let done = 0;
  for (let h = 0; h < hour; h++) done += weights[h] ?? 0;
  done += (weights[hour] ?? 0) * ((minuteOfDay % 60) / 60);
  return Math.min(1, done / total);
}

/** Beklenen ciro (kuruş): günlük hedef × beklenen pay. */
export function expectedSoFar(target: number, share: number): number {
  return Math.round(target * share);
}

/**
 * Hedefin gerisinde mi. Henüz hiç satış yoksa uyarı verilmez (kasa
 * bağlantısı sorunu olabilir; onu "satış yok" uyarısı söyler).
 */
export function isBehind(input: { net: number; receipts: number; expected: number; thresholdPct: number }): boolean {
  if (input.receipts === 0 || input.expected <= 0) return false;
  return input.net < (input.expected * input.thresholdPct) / 100;
}

/**
 * Satış yok uyarısı. Sessizlik, son satıştan (bugün yoksa açılıştan)
 * itibaren sayılır; yalnızca açık saatte. Döndürülen `ref`, aynı sessizlik
 * için ikinci uyarıyı engelleyen anahtardır.
 */
export function noSalesGap(input: {
  hours: OpenHours;
  minuteOfDay: number;
  /** Bu iş günündeki son satışın dakikası (iş gününün başından) ya da null. */
  lastSaleMinute: number | null;
  /** Son satışın anı; anahtar için. */
  lastSaleAt: Date | null;
  limitMinutes: number;
  /** Açık aralık çalışma saatlerinden değil buradan alınır (24 saat açık şube). */
  span?: { open: number; close: number };
}): { silentMinutes: number; since: 'open' | 'sale'; ref: string } | null {
  if (input.limitMinutes <= 0) return null;
  const { open, close } = input.span ?? openSpan(input.hours);
  if (input.minuteOfDay < open || input.minuteOfDay >= close) return null;
  const sale = input.lastSaleMinute !== null && input.lastSaleMinute >= open ? input.lastSaleMinute : null;
  const from = sale ?? open;
  const silent = input.minuteOfDay - from;
  if (silent < input.limitMinutes) return null;
  return {
    silentMinutes: silent,
    since: sale === null ? 'open' : 'sale',
    ref: sale === null || !input.lastSaleAt ? 'open' : input.lastSaleAt.toISOString(),
  };
}

/**
 * Gün açık mı: o günün hedefi varsa açık. Hiçbir güne hedef girilmemişse
 * (yalnızca satış yok uyarısı kullanılıyorsa) her gün açık sayılır.
 */
export function isOpenDay(amounts: number[], weekday: number): boolean {
  if (amounts.every((v) => v <= 0)) return true;
  return (amounts[weekday] ?? 0) > 0;
}

/** Dakikayı "14:05" yazar. */
export function formatMinute(minuteOfDay: number): string {
  const h = Math.floor(minuteOfDay / 60) % 24;
  const m = minuteOfDay % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/** "95 dakika" ya da "2 saat 10 dakika". */
export function formatDuration(minutes: number): string {
  if (minutes < 120) return `${minutes} dakika`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m ? `${h} saat ${m} dakika` : `${h} saat`;
}

/** Bir anın verilen saat dilimindeki günü (YYYY-MM-DD) ve dakikası. */
export function localMinute(instant: Date, timeZone: string): { day: string; minute: number } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).formatToParts(instant);
  const get = (t: string) => parts.find((p) => p.type === t)!.value;
  return { day: `${get('year')}-${get('month')}-${get('day')}`, minute: Number(get('hour')) * 60 + Number(get('minute')) };
}
