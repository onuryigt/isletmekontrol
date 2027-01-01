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
/** Şube bir saatte en az bu kadar dakika müşteriye açık kalmış olmalı ve aynı günlerin en az bu kadarında böyle olmalı. */
const OPEN_MINUTES = 15;
const OPEN_DAYS = 0.5;
/** İki satış arasında bundan uzun boşluk varsa şubenin arada açık olduğu bilinmez. */
const BRIDGE = 60;

export interface HourDay {
  /** 1 Pazartesi ... 7 Pazar. */
  weekday: number;
  /** İş gününün başından 24 saat: KDV'siz satış. */
  sales: number[];
  /** Aynı saatlerde müşteriye açık geçen dakika (`openMinutes`). */
  open: number[];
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
  // Kalan saatler hazırlık, temizlik ya da servis arasıdır: satış beklenmez, çıkarmadı denmez.
  const serves = Array.from({ length: 24 }, (_, h) => same.filter((d) => d.open[h] >= OPEN_MINUTES).length >= same.length * OPEN_DAYS);
  const open = serves.indexOf(true);
  if (open < 0) return [];
  const close = serves.lastIndexOf(true) + 1;
  const weak = Array.from({ length: 24 }, (_, h) => {
    const cost = mean(same.map((d) => d.cost[h]));
    const lost = same.filter((d) => d.sales[h] * keep < d.cost[h]).length;
    return serves[h] && cost - mean(same.map((d) => d.sales[h])) * keep >= Math.max(1, cost * MIN_GAP) && lost >= same.length * MOSTLY;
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

const wasOpen = (opened: number | null, sold: number) => opened !== null && opened >= 0 && opened < sold && sold - opened <= LONGEST_OPEN;

/**
 * Satışı, adisyonun açık kaldığı dakikalara eşit böler: sabah yenip öğlen
 * ödenen kahvaltı sabahın da satışıdır. `opened` ve `sold` iş gününün başından
 * dakikadır.
 */
export function spreadSale(into: number[], amount: number, opened: number | null, sold: number) {
  const at = (m: number) => Math.min(23, Math.max(0, Math.floor(m / 60)));
  if (!wasOpen(opened, sold)) {
    into[at(sold)] += amount;
    return;
  }
  for (let m = opened!; m < sold; ) {
    const next = Math.min(sold, (Math.floor(m / 60) + 1) * 60);
    into[at(m)] += (amount * (next - m)) / (sold - opened!);
    m = next;
  }
}

/**
 * Saat başına müşteriye açık geçen dakika: adisyon açıkken ya da iki satış arasında en çok bir saat varken. Kapanışta
 * ödenen tek hesap ya da erken gelen tek misafir o saati satış saati yapmaz. Anında ödenen satış da böylece sayılır.
 */
export function openMinutes(sales: { opened: number | null; sold: number }[]): number[] {
  const out = new Array<number>(24).fill(0);
  const fill = (from: number, to: number) => {
    for (let m = Math.max(0, Math.floor(from)); m < Math.min(1440, to); m += 1) out[Math.floor(m / 60)] += 1;
  };
  const spans = sales.map((s) => ({ from: wasOpen(s.opened, s.sold) ? s.opened! : s.sold, to: s.sold })).sort((a, b) => a.from - b.from);
  let run: { from: number; to: number } | null = null;
  for (const s of spans) {
    if (run && s.from - run.to <= BRIDGE) run.to = Math.max(run.to, s.to);
    else {
      if (run) fill(run.from, run.to);
      run = { ...s };
    }
  }
  if (run) fill(run.from, run.to);
  return out;
}
