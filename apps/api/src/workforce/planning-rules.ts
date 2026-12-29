/**
 * Planlama kuralları (41. aşama, saf mantık): ardışık çalışma günü ve kadro
 * kuralı (aynı anda çalışan kişi sayısı). Veritabanına dokunmaz.
 */
export type PlanningMode = 'WARN' | 'BLOCK';

export interface PlanningRuleValues {
  /** İki iş günü arasındaki en az dinlenme (saat); 0 ise denetlenmez. */
  minRestHours: number;
  restMode: PlanningMode;
  /** Üst üste en fazla çalışma günü; null ise denetlenmez. */
  maxConsecutiveDays: number | null;
  consecutiveMode: PlanningMode;
  /** Haftalık sınır aşılınca: uyar ya da yazdırma. */
  weeklyMode: PlanningMode;
  /** Kişi ya da rolün günlük sınırı aşılınca: uyar ya da yazdırma. */
  dailyMode: PlanningMode;
}

/** Kayıt yokken geçerli olan değerler: 36. aşamadaki davranışın aynısı. */
export const DEFAULT_PLANNING_RULES: PlanningRuleValues = { minRestHours: 11, restMode: 'WARN', maxConsecutiveDays: null, consecutiveMode: 'WARN', weeklyMode: 'WARN', dailyMode: 'WARN' };

/** Kayıttaki kural değerleri; kayıt yoksa varsayılanlar. */
export function ruleValues(row: PlanningRuleValues | null): PlanningRuleValues {
  if (!row) return DEFAULT_PLANNING_RULES;
  return { minRestHours: row.minRestHours, restMode: row.restMode, maxConsecutiveDays: row.maxConsecutiveDays, consecutiveMode: row.consecutiveMode, weeklyMode: row.weeklyMode, dailyMode: row.dailyMode };
}

export const MODE_LABEL: Record<PlanningMode, string> = { WARN: 'Uyar', BLOCK: 'Engelle' };

const shiftDay = (day: string, n: number) => {
  const d = new Date(`${day}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/** `day` çalışılırsa onu içeren kesintisiz çalışma günü dizisinin uzunluğu. */
export function consecutiveRun(workedDays: Iterable<string>, day: string): number {
  const set = new Set(workedDays);
  let run = 1;
  for (let d = shiftDay(day, -1); set.has(d); d = shiftDay(d, -1)) run += 1;
  for (let d = shiftDay(day, 1); set.has(d); d = shiftDay(d, 1)) run += 1;
  return run;
}

export interface Span {
  membershipId: string;
  startsAt: Date;
  endsAt: Date;
}

/** Bir zaman aralığında aynı anda çalışan kişi sayısının en azı ve en çoğu. */
export function headcountIn(shifts: Span[], from: Date, to: Date): { min: number; max: number } {
  if (to <= from) return { min: 0, max: 0 };
  const inside = shifts.filter((s) => s.startsAt < to && s.endsAt > from);
  const cuts = new Set<number>([from.getTime(), to.getTime()]);
  for (const s of inside) {
    if (s.startsAt > from) cuts.add(s.startsAt.getTime());
    if (s.endsAt < to) cuts.add(s.endsAt.getTime());
  }
  const points = [...cuts].sort((a, b) => a - b);
  let min = Infinity;
  let max = 0;
  for (let i = 0; i < points.length - 1; i += 1) {
    const mid = (points[i] + points[i + 1]) / 2;
    const people = new Set(inside.filter((s) => s.startsAt.getTime() <= mid && s.endsAt.getTime() > mid).map((s) => s.membershipId)).size;
    min = Math.min(min, people);
    max = Math.max(max, people);
  }
  return { min: min === Infinity ? 0 : min, max };
}

export interface StaffingRuleLike {
  id: string;
  /** 1 Pazartesi ... 7 Pazar; null her gün. */
  weekday: number | null;
  startMinute: number;
  endMinute: number;
  minPeople: number;
  maxPeople: number | null;
  mode: PlanningMode;
}

export const clockOf = (minute: number) => `${String(Math.floor(minute / 60) % 24).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
export const WEEKDAY_LABEL = ['', 'Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi', 'Pazar'];

/** Kuralın okunur özeti: "Cumartesi 12:00–15:00: en az 3, en çok 6 kişi". */
export function staffingLabel(r: Pick<StaffingRuleLike, 'weekday' | 'startMinute' | 'endMinute' | 'minPeople' | 'maxPeople'>): string {
  const people = [r.minPeople > 0 ? `en az ${r.minPeople}` : null, r.maxPeople !== null ? `en çok ${r.maxPeople}` : null].filter(Boolean).join(', ');
  return `${r.weekday ? WEEKDAY_LABEL[r.weekday] : 'Her gün'} ${clockOf(r.startMinute)}–${clockOf(r.endMinute)}: ${people} kişi`;
}

/** Kuralın belirli bir yerel günde kapsadığı an aralığı; o gün geçerli değilse null. */
export function ruleWindow(rule: StaffingRuleLike, day: string, weekday: number, dayStart: Date): { from: Date; to: Date } | null {
  if (rule.weekday !== null && rule.weekday !== weekday) return null;
  void day;
  return { from: new Date(dayStart.getTime() + rule.startMinute * 60_000), to: new Date(dayStart.getTime() + rule.endMinute * 60_000) };
}
