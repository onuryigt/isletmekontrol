/**
 * Masrafını çıkarmayan saatler (docs/sozlesme/masrafini-cikarmayan-saatler.md), saf hesap.
 *
 * Haftanın bir gününde, satıştan kalan para o saatte çalışanların maliyetini
 * karşılamıyorsa o saat "çıkarmıyor" sayılır. Tek kötü gün yetmez: aynı
 * günlerin çoğunda böyle olmalıdır. Tutarlar kuruştur.
 */

/** Haftanın aynı gününden bundan az gün varsa o gün için bir şey söylenmez. */
export const MIN_SAME_DAYS = 4;
/** Saat, aynı günlerin en az bu kadarında masrafını çıkarmamış olmalı. */
const MOSTLY = 0.75;
/** Maliyetin onda birinden küçük açık söylenmez: saatin payı o kadar ince ölçülemez. */
const MIN_GAP = 0.1;
/** Gün ortasındaki tek saat için plan değişmez. */
const MIN_MIDDLE = 2;
/** Günler arasında bu kadar saat kayan aralık aynı sayılır; ortak kısmı söylenir. */
const SHIFT = 1;
/** Bu kadar günde satış olmayan saat, açılış öncesi hazırlık ya da kapanış sonrası temizliktir. */
const MIN_SALE_DAYS = 2;

export interface HourDay {
  /** 1 Pazartesi ... 7 Pazar. */
  weekday: number;
  /** İş gününün başından 24 saat: KDV'siz satış. */
  sales: number[];
  /** Aynı saatlerde personel maliyeti. */
  cost: number[];
  /** Aynı saatlerde çalışılan dakika ve bunun ücreti bilinen kısmı. */
  minutes: number[];
  paidMinutes: number[];
}

export type WeakKind = 'START' | 'MIDDLE' | 'END' | 'ALL';

export interface WeakHours {
  kind: WeakKind;
  weekdays: number[];
  /** İş gününün başından saat; bitiş dahil değil. */
  from: number;
  to: number;
  /** Aralığın tamamı için bir günün ortalaması. */
  sales: number;
  kept: number;
  cost: number;
  /** Haftada kaç kuruş eksik kalıyor. */
  weeklyGap: number;
  people: number;
  /** Kalan paranın maliyetini karşıladığı kişi sayısı. */
  affordable: number;
  /** Bu aralığın masrafını çıkarmadığı gün sayısı ve bakılan gün. */
  lostDays: number;
  days: number;
}

interface Run { weekday: number; from: number; to: number; kind: WeakKind }

const mean = (list: number[]) => (list.length ? list.reduce((a, b) => a + b, 0) / list.length : 0);
const sum = (list: number[], r: { from: number; to: number }) => list.slice(r.from, r.to).reduce((a, b) => a + b, 0);

/** Haftanın bir gününün çıkarmayan aralıkları. `keep`: 1 kuruş satıştan malzeme sonrası kalan. */
function runsOf(weekday: number, same: HourDay[], keep: number): Run[] {
  const sells = Array.from({ length: 24 }, (_, h) => same.filter((d) => d.sales[h] > 0).length >= MIN_SALE_DAYS);
  const open = sells.indexOf(true);
  if (open < 0) return [];
  const close = sells.lastIndexOf(true) + 1;
  const weak = Array.from({ length: 24 }, (_, h) => {
    const cost = mean(same.map((d) => d.cost[h]));
    const lost = same.filter((d) => d.sales[h] * keep < d.cost[h]).length;
    return h >= open && h < close && cost - mean(same.map((d) => d.sales[h])) * keep >= Math.max(1, cost * MIN_GAP) && lost >= same.length * MOSTLY;
  });
  const out: Run[] = [];
  for (let h = open; h < close; h++) {
    if (!weak[h]) continue;
    const from = h;
    while (h < close && weak[h]) h++;
    const kind = from === open ? (h === close ? 'ALL' : 'START') : h === close ? 'END' : 'MIDDLE';
    if (kind !== 'MIDDLE' || h - from >= MIN_MIDDLE) out.push({ weekday, from, to: h, kind });
  }
  return out;
}

/** Aynı türden, saatleri en çok bir saat kayan günler ortak saatleriyle tek satır olur. */
function join(runs: Run[]) {
  const groups: Run[][] = [];
  const shared = (g: Run[]) => ({ from: Math.max(...g.map((r) => r.from)), to: Math.min(...g.map((r) => r.to)) });
  for (const r of runs) {
    const fits = groups.find((g) => {
      const all = [...g, r];
      const s = shared(all);
      return g[0].kind === r.kind && s.to - s.from >= (r.kind === 'MIDDLE' ? MIN_MIDDLE : 1) && all.every((m) => m.weekday !== r.weekday || m === r) && all.every((m) => s.from - m.from <= SHIFT && m.to - s.to <= SHIFT);
    });
    if (fits) fits.push(r);
    else groups.push([r]);
  }
  return groups.map((g) => ({ kind: g[0].kind, weekdays: g.map((r) => r.weekday), ...shared(g) }));
}

/** En çok eksik kalan aralık önce. */
export function weakHours(days: HourDay[], keep: number): WeakHours[] {
  const same = new Map<number, HourDay[]>();
  for (const d of days) (same.get(d.weekday) ?? same.set(d.weekday, []).get(d.weekday)!).push(d);
  const runs = [1, 2, 3, 4, 5, 6, 7].flatMap((w) => ((same.get(w)?.length ?? 0) >= MIN_SAME_DAYS ? runsOf(w, same.get(w)!, keep) : []));
  return join(runs)
    .map((g): WeakHours => {
      const list = g.weekdays.map((w) => same.get(w)!);
      const all = list.flat();
      const over = (f: (d: HourDay) => number) => mean(list.map((l) => mean(l.map(f))));
      const sales = over((d) => sum(d.sales, g));
      const cost = over((d) => sum(d.cost, g));
      const hours = g.to - g.from;
      const paid = over((d) => sum(d.paidMinutes, g)) / 60;
      return {
        ...g,
        sales: Math.round(sales),
        kept: Math.round(sales * keep),
        cost: Math.round(cost),
        weeklyGap: Math.round((cost - sales * keep) * g.weekdays.length),
        people: Math.round((over((d) => sum(d.minutes, g)) / 60 / hours) * 10) / 10,
        affordable: paid > 0 ? Math.floor((sales * keep) / (cost / paid) / hours) : 0,
        lostDays: all.filter((d) => sum(d.sales, g) * keep < sum(d.cost, g)).length,
        days: all.length,
      };
    })
    .sort((a, b) => b.weeklyGap - a.weeklyGap || a.weekdays[0] - b.weekdays[0] || a.from - b.from);
}

export const enoughDays = (days: HourDay[]) => [1, 2, 3, 4, 5, 6, 7].some((w) => days.filter((d) => d.weekday === w).length >= MIN_SAME_DAYS);

/** Uzun süre açık unutulan adisyon bütün güne yayılmasın: o zaman yalnız ödeme anı sayılır. */
const LONGEST_OPEN = 6 * 60;

/**
 * Satışı, adisyonun açık kaldığı dakikalara eşit böler: sabah yenip öğlen
 * ödenen kahvaltı sabahın da satışıdır. `opened` ve `sold` iş gününün başından
 * dakikadır.
 */
export function spreadSale(into: number[], amount: number, opened: number | null, sold: number) {
  const at = (m: number) => Math.min(23, Math.max(0, Math.floor(m / 60)));
  if (opened === null || opened < 0 || opened >= sold || sold - opened > LONGEST_OPEN) {
    into[at(sold)] += amount;
    return;
  }
  for (let m = opened; m < sold; ) {
    const next = Math.min(sold, (Math.floor(m / 60) + 1) * 60);
    into[at(m)] += (amount * (next - m)) / (sold - opened);
    m = next;
  }
}
