/**
 * Personel maliyeti ekranının saf hesapları: saat başı maliyet, plandan
 * sapma, dönem kıyası, kişi arama/sıralama. Tutarlar kuruş, süreler dakika.
 */
import { fmtPct } from '../../lib/format';
import type { LaborCell, LaborCostReport } from '../../api/types';
import { t, tx, signMark } from '../../i18n';

type Costed = Pick<LaborCell, 'cost' | 'minutes' | 'plannedCost' | 'plannedMinutes'>;
export type LaborPerson = LaborCostReport['people'][number];
export type LaborPeriod = LaborCostReport['periods'][number];

/** Çalışılan saat başına maliyet (kuruş); çalışma yoksa null. */
export function hourlyCost(c: Pick<LaborCell, 'cost' | 'minutes'>): number | null {
  if (!c.minutes) return null;
  return Math.round((c.cost / c.minutes) * 60);
}

export interface PlanGap {
  minutes: number;
  cost: number;
  /** Planlanan süreye göre yüzde; plan yoksa null. */
  pct: number | null;
  /** Plan yokken çalışılmış. */
  unplanned: boolean;
}

/** Gerçekleşen − planlanan. Plan da çalışma da yoksa null. */
export function planGap(c: Costed): PlanGap | null {
  if (!c.plannedMinutes && !c.minutes) return null;
  if (!c.plannedMinutes) return { minutes: c.minutes, cost: c.cost, pct: null, unplanned: true };
  const minutes = c.minutes - c.plannedMinutes;
  return { minutes, cost: c.cost - c.plannedCost, pct: Math.round((minutes / c.plannedMinutes) * 1000) / 10, unplanned: false };
}

/** "+2 sa 30 dk" / "−45 dk" / "plana uygun". */
export function gapText(g: PlanGap | null, fmtDuration: (m: number) => string): string {
  if (!g) return '–';
  if (g.unplanned) return t('plansız çalışma');
  if (Math.abs(g.minutes) < 15) return 'plana uygun';
  return `${g.minutes > 0 ? signMark('+') : signMark('−')}${fmtDuration(Math.abs(g.minutes))}`;
}

/**
 * Son dönem sürüyorsa (bitişi rapor anından sonra) kıyas, tamamlanmış son
 * iki dönem arasında yapılır; yarım dönemi tam dönemle kıyaslamak yanıltır.
 */
export function periodCompare(periods: LaborPeriod[], asOfDay: string): { current: LaborPeriod; previous: LaborPeriod; costPct: number | null } | null {
  const done = periods.filter((p) => p.to < asOfDay);
  if (done.length < 2) return null;
  const current = done[done.length - 1];
  const previous = done[done.length - 2];
  const costPct = previous.total.cost ? Math.round(((current.total.cost - previous.total.cost) / previous.total.cost) * 1000) / 10 : null;
  return { current, previous, costPct };
}

/** Plandan en çok sapan kişiler: %10 üstü fark ya da plansız çalışma; en fazla `limit` kişi. */
export function planDeviants(people: LaborPerson[], limit = 6): (LaborPerson & { gap: PlanGap })[] {
  return people
    .map((p) => ({ ...p, gap: planGap(p) }))
    .filter((p): p is LaborPerson & { gap: PlanGap } => !!p.gap && (p.gap.unplanned ? p.gap.minutes >= 60 : Math.abs(p.gap.pct ?? 0) >= 10 && Math.abs(p.gap.minutes) >= 30))
    .sort((a, b) => Math.abs(b.gap.minutes) - Math.abs(a.gap.minutes) || a.personName.localeCompare(b.personName, 'tr'))
    .slice(0, limit);
}

export type LaborPeopleSort = 'cost' | 'minutes' | 'gap' | 'name';
export const LABOR_PEOPLE_SORTS: { value: LaborPeopleSort; label: string }[] = [
  { value: 'cost', label: tx('En yüksek maliyet') },
  { value: 'minutes', label: tx('En çok çalışan') },
  { value: 'gap', label: tx('Plandan en çok sapan') },
  { value: 'name', label: tx('Ada göre') },
];

export function arrangePeople(people: LaborPerson[], q: string, sort: LaborPeopleSort): LaborPerson[] {
  const needle = q.trim().toLocaleLowerCase('tr');
  const list = needle ? people.filter((p) => p.personName.toLocaleLowerCase('tr').includes(needle)) : [...people];
  const byName = (a: LaborPerson, b: LaborPerson) => a.personName.localeCompare(b.personName, 'tr');
  if (sort === 'name') return list.sort(byName);
  const key: Record<Exclude<LaborPeopleSort, 'name'>, (p: LaborPerson) => number> = {
    cost: (p) => p.cost,
    minutes: (p) => p.minutes,
    gap: (p) => Math.abs(planGap(p)?.minutes ?? 0),
  };
  return list.sort((a, b) => key[sort](b) - key[sort](a) || byName(a, b));
}

/** Toplam içindeki pay (%), bir ondalık. */
export function sharePct(part: number, total: number): number {
  return total > 0 ? Math.round((part / total) * 1000) / 10 : 0;
}

/** "%12,5" — işaretli: "+%12,5" / "−%4". */
export function signedPct(pct: number): string {
  return `${pct > 0 ? signMark('+') : pct < 0 ? signMark('−') : ''}${fmtPct(Math.abs(pct))}`;
}
