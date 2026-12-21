/**
 * Ortak tarih aralığı (51. aşama, docs/ortak-desenler.md). Hazır aralıklar
 * yerel takvim günüyle hesaplanır; hafta pazartesi başlar. Pano dönemleri
 * sunucuda da aynı adlarla çözülür (apps/api/src/overview/period-range.ts).
 */
import { addDays, dayKey, fmtDate, startOfWeek } from './format';

export type RangePreset = 'today' | 'yesterday' | 'thisWeek' | 'lastWeek' | 'thisMonth' | 'lastMonth' | 'last7' | 'last30' | 'last60' | 'last90' | 'custom';

export const RANGE_PRESET_LABEL: Record<RangePreset, string> = {
  today: 'Bugün',
  yesterday: 'Dün',
  thisWeek: 'Bu hafta',
  lastWeek: 'Geçen hafta',
  thisMonth: 'Bu ay',
  lastMonth: 'Geçen ay',
  last7: 'Son 7 gün',
  last30: 'Son 30 gün',
  last60: 'Son 60 gün',
  last90: 'Son 90 gün',
  custom: 'Özel aralık',
};

export interface DayRange {
  from: string;
  to: string;
}

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
export const isDay = (v: string | null | undefined): v is string => !!v && DAY_RE.test(v) && !Number.isNaN(parseDay(v).getTime());

/** "YYYY-MM-DD" → yerel gece yarısı. */
export function parseDay(day: string): Date {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y, m - 1, d);
}

/** İki gün arasındaki gün sayısı, iki uç dahil. */
export function daysInRange(r: DayRange): number {
  return Math.round((parseDay(r.to).getTime() - parseDay(r.from).getTime()) / 86_400_000) + 1;
}

export function presetRange(preset: Exclude<RangePreset, 'custom'>, now = new Date()): DayRange {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  switch (preset) {
    case 'today':
      return { from: dayKey(today), to: dayKey(today) };
    case 'yesterday': {
      const y = addDays(today, -1);
      return { from: dayKey(y), to: dayKey(y) };
    }
    case 'thisWeek':
      return { from: dayKey(startOfWeek(today)), to: dayKey(today) };
    case 'lastWeek': {
      const mon = addDays(startOfWeek(today), -7);
      return { from: dayKey(mon), to: dayKey(addDays(mon, 6)) };
    }
    case 'thisMonth':
      return { from: dayKey(new Date(today.getFullYear(), today.getMonth(), 1)), to: dayKey(today) };
    case 'lastMonth':
      return { from: dayKey(new Date(today.getFullYear(), today.getMonth() - 1, 1)), to: dayKey(new Date(today.getFullYear(), today.getMonth(), 0)) };
    case 'last7':
      return { from: dayKey(addDays(today, -6)), to: dayKey(today) };
    case 'last30':
      return { from: dayKey(addDays(today, -29)), to: dayKey(today) };
    case 'last60':
      return { from: dayKey(addDays(today, -59)), to: dayKey(today) };
    case 'last90':
      return { from: dayKey(addDays(today, -89)), to: dayKey(today) };
  }
}

/** Seçilen aralık hazır bir aralığa denk geliyorsa onun adı. */
export function matchPreset(r: DayRange, presets: readonly RangePreset[], now = new Date()): RangePreset {
  for (const p of presets) {
    if (p === 'custom') continue;
    const x = presetRange(p, now);
    if (x.from === r.from && x.to === r.to) return p;
  }
  return 'custom';
}

/** "3 Ara 2026 – 9 Ara 2026"; tek günse yalnız o gün. */
export function rangeText(r: DayRange): string {
  return r.from === r.to ? fmtDate(r.from) : `${fmtDate(r.from)} – ${fmtDate(r.to)}`;
}

/**
 * Seçimin geçerliliği: başlangıç bitişten sonra olamaz, üst sınır aşılamaz.
 * Hata yoksa null; varsa ekranda gösterilecek cümle.
 */
export function rangeError(r: DayRange, maxDays?: number, maxDay?: string): string | null {
  if (!isDay(r.from) || !isDay(r.to)) return 'Başlangıç ve bitiş gününü seçin.';
  if (r.from > r.to) return 'Başlangıç günü bitiş gününden sonra olamaz.';
  if (maxDay && r.to > maxDay) return `En geç ${fmtDate(maxDay)} seçilebilir.`;
  if (maxDays && daysInRange(r) > maxDays) return `En fazla ${maxDays} günlük aralık seçilebilir. Daha uzun dönemler için raporları kullanın.`;
  return null;
}

/** Ayın takvim ızgarası: pazartesiden başlayan haftalar, ay dışı günler null. */
export function monthGrid(year: number, month: number): (string | null)[][] {
  const first = new Date(year, month, 1);
  const lead = (first.getDay() + 6) % 7;
  const count = new Date(year, month + 1, 0).getDate();
  const cells: (string | null)[] = [...Array(lead).fill(null), ...Array.from({ length: count }, (_, i) => dayKey(new Date(year, month, i + 1)))];
  while (cells.length % 7) cells.push(null);
  const weeks: (string | null)[][] = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
  return weeks;
}
