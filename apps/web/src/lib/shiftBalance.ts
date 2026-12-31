/**
 * Vardiya planında fazla ve eksik saatler (docs/sozlesme/vardiya-dengesi.md).
 * Ölçü haftanın kendisidir: beklenen ciro, plandaki kişi saatine bölünür; bir
 * saatte bu ortalamaya göre gereken kişiyle plandaki kişi kıyaslanır.
 */
import type { ShiftWeekSummary } from '../api/types';

/** Bundan az geçmiş gün varsa o gün için bir şey söylenmez. */
const MIN_BASIS_DAYS = 2;
/** Tek saatlik dalgalanma için vardiya değiştirilmez; hiç kimsenin olmadığı saat ayrıdır. */
const MIN_HOURS = 2;
/** Kimsenin olmadığı saat, beklenen iş bir kişinin bu kadarını bulursa söylenir: tek tük satış uyarı olmaz. */
const MIN_EMPTY = 0.25;

export interface BalanceBlock {
  date: string;
  /** İlk ve son saat (son hariç, en çok 24). */
  from: number;
  to: number;
  kind: 'OVER' | 'SHORT' | 'EMPTY';
  /** Blok boyunca fazla ya da eksik olan en az kişi. */
  people: number;
  /** Blokta fazla ya da eksik kişi saati. */
  personHours: number;
  expected: number;
}

export interface WeekBalance {
  blocks: BalanceBlock[];
  /** Fazla görünen kişi saati ve planın ortalama saat maliyetiyle tutarı; maliyet görünmüyor ya da eksikse null. */
  overHours: number;
  overCost: number | null;
}

/** Geçmiş günler değiştirilemez; yalnız `today` ve sonrası söylenir. */
export function weekBalance(summary: ShiftWeekSummary, today: string): WeekBalance | null {
  let revenue = 0;
  let personHours = 0;
  const days = summary.days.filter((d) => d.expectedHours && d.basisDays >= MIN_BASIS_DAYS);
  for (const d of days) for (let h = 0; h < 24; h++) if (d.expectedHours![h] > 0 && d.coverage[h] > 0) {
    revenue += d.expectedHours![h];
    personHours += d.coverage[h];
  }
  if (!personHours) return null;
  const perHead = revenue / personHours;
  const blocks: BalanceBlock[] = [];
  for (const d of days) {
    // Planı hiç yazılmamış gün eksik değil, henüz yapılmamıştır; önceki günün gece vardiyası plan sayılmaz.
    if (d.date < today || !d.people) continue;
    // Gece yarısından sonrası önceki günün işidir: o günün planı yoksa boş görünmesi uyarı değildir.
    let eve = d.previousPlanned === false;
    let open: BalanceBlock | null = null;
    const close = () => {
      if (open && (open.kind === 'EMPTY' || open.to - open.from >= MIN_HOURS)) blocks.push(open);
      open = null;
    };
    for (let h = 0; h < 24; h++) {
      const expected = d.expectedHours![h];
      const people = d.coverage[h];
      const ratio = expected / perHead;
      const over = expected > 0 ? people - Math.max(1, Math.ceil(ratio)) : 0;
      if (eve && (people > 0 || expected <= 0)) eve = false;
      const short = expected > 0 && people > 0 ? Math.floor(ratio - people) : 0;
      const kind = people === 0 && !eve && ratio >= MIN_EMPTY ? 'EMPTY' : over > 0 ? 'OVER' : short > 0 ? 'SHORT' : null;
      const n = kind === 'EMPTY' ? Math.max(1, Math.round(ratio)) : kind === 'OVER' ? over : short;
      const last = open as BalanceBlock | null;
      if (last && last.kind !== kind) close();
      if (!kind) continue;
      if (open) {
        const b = open as BalanceBlock;
        open = { ...b, to: h + 1, people: Math.min(b.people, n), personHours: b.personHours + n, expected: b.expected + expected };
      } else open = { date: d.date, from: h, to: h + 1, kind, people: n, personHours: n, expected };
    }
    close();
  }
  const overHours = blocks.reduce((a, b) => a + (b.kind === 'OVER' ? b.personHours : 0), 0);
  const { plannedCost, plannedMinutes } = summary.totals;
  const priced = summary.costVisible && !summary.missingRates.length && plannedCost && plannedMinutes;
  return { blocks, overHours, overCost: priced && overHours ? Math.round((plannedCost / plannedMinutes) * 60 * overHours) : null };
}
