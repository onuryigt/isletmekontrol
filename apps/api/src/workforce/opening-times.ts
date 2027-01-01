/**
 * Şube yazılı saatinde açılıp kapanıyor mu (docs/sozlesme/acilis-saati.md), saf hesap.
 * Dakikalar günün 00:00'ından sayılır; gece yarısını geçen kapanış 1440'tan büyüktür.
 */

/** Bu kadar dakikaya kadar fark sayılmaz. */
export const GRACE = 10;
/** Bundan uzun fark geç açılış değil eksik kayıttır: açan kişi giriş yapmamış olabilir. */
const MAX_GAP = 180;
/** Bu kadar gün olmadan söylenmez. */
const MIN_TIMES = 3;
/** Neredeyse her gün böyleyse yazılı saat yanlış olabilir. */
const ALWAYS_DAYS = 8;
const ALWAYS_SHARE = 0.8;
/** Kaçan satış için aynı saatte açılmış, haftanın aynı gününden en az bu kadar gün gerekir. */
const MIN_PEERS = 2;
/** Bu kadar günde (ve günlerin bu kadarında) içeride giriş kaydı olmayan biri görüldüyse şubeyi o açıyor (ya da kapatıyor) olabilir: o yön söylenmez. */
const UNSEEN = { days: 3, share: 0.07 };

export interface EdgeDay {
  day: string;
  /** Pazartesi 0. */
  weekday: number;
  open: number;
  close: number;
  /** Giriş çıkış kayıtları; çıkışı bilinmeyen null. */
  stays: { in: number; out: number | null }[];
  /** İçeride birinin olduğunu gösteren öteki anlar: kasanın açılıp kapanması, ilk ve son fiş. */
  marks: number[];
  shifts: { from: number; to: number }[];
}

export type Side = 'OPEN' | 'CLOSE';
/** Fark dakikası; 0 zamanında, null bilinmiyor. */
export interface Gap { late: number | null; early: number | null }

/** İlk girişten önce ya da son çıkıştan sonra kasada hareket var: içeride giriş kaydı olmayan biri vardı. */
function unseen(d: EdgeDay): { OPEN: boolean; CLOSE: boolean } {
  const at = inside(d);
  if (!at?.stays.length) return { OPEN: false, CLOSE: false };
  return {
    OPEN: Math.min(...at.marks) < Math.min(...at.stays.map((s) => s.in)) - GRACE,
    CLOSE: at.stays.every((s) => s.out !== null) && Math.max(...at.marks) > Math.max(...at.stays.map((s) => s.out!)) + GRACE,
  };
}

/** O günün kayıtları; hiç kapanmayan şubede null. */
function inside(d: EdgeDay) {
  const shut = (1440 - (d.close - d.open)) / 2;
  // Hiç kapanmayan ya da bir saatten az kapanan şubenin açılışı ve kapanışı yoktur.
  if (shut < 30) return null;
  const [lo, hi] = [d.open - shut, d.close + shut];
  return {
    stays: d.stays.filter((s) => s.in < hi && (s.out === null ? s.in >= lo : s.out > lo)),
    marks: d.marks.filter((m) => m >= lo && m < hi),
  };
}

export function dayGap(d: EdgeDay): Gap {
  const at = inside(d);
  if (!at?.stays.length) return { late: null, early: null };
  const { stays, marks } = at;
  const gap = (v: number) => (v <= GRACE ? 0 : v > MAX_GAP ? null : Math.round(v));

  const firstIn = Math.min(...stays.map((s) => s.in)) - d.open;
  const firstMark = Math.min(...marks) - d.open;
  // Girişten önce kasa ya da fiş hareketi varsa içeride kaydı olmayan biri vardır.
  const late = firstMark < firstIn && firstMark > GRACE ? null : gap(Math.min(firstIn, firstMark));

  if (stays.some((s) => s.out === null)) return { late, early: null };
  const lastOut = d.close - Math.max(...stays.map((s) => s.out!));
  const lastMark = d.close - Math.max(...marks);
  const early = lastMark < lastOut && lastMark > GRACE ? null : gap(Math.min(lastOut, lastMark));
  return { late, early };
}

export interface EdgeIssue {
  side: Side;
  /** Bilinen gün ve farkın olduğu gün sayısı. */
  days: number;
  times: number;
  /** Farkın ortancası, dakika. */
  minutes: number;
  /** Çoğunlukla bu günler; belirgin değilse boş. */
  weekdays: number[];
  /** Neredeyse her gün böyle: yazılı saat yanlış olabilir. */
  always: boolean;
  /** Vardiya planı olan günlerden, o saati kapsayan vardiyası olmayanlar. */
  planned: number;
  uncovered: number;
  recent: { day: string; minutes: number }[];
  /** Farkın olduğu günler ve kaçan satış için bakılacak dakikalar. */
  gaps: { day: string; from: number; to: number; peers: string[] }[];
}

const median = (v: number[]) => {
  const s = [...v].sort((a, b) => a - b);
  const m = s.length >> 1;
  return Math.round(s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2);
};

/** `days` kıyas günlerini de taşır; `from` ve sonrası değerlendirilir. */
export function edgeIssues(days: EdgeDay[], from: string): EdgeIssue[] {
  const known = days.map((d) => ({ d, gap: dayGap(d) }));
  return (['OPEN', 'CLOSE'] as const).flatMap((side) => {
    if (days.filter((d) => unseen(d)[side]).length >= Math.max(UNSEEN.days, days.length * UNSEEN.share)) return [];
    const of = (g: Gap) => (side === 'OPEN' ? g.late : g.early);
    const judged = known.filter((x) => x.d.day >= from && of(x.gap) !== null);
    const bad = judged.filter((x) => of(x.gap)! > 0);
    if (bad.length < MIN_TIMES) return [];
    const always = judged.length >= ALWAYS_DAYS && bad.length >= judged.length * ALWAYS_SHARE;
    const weekdays = [0, 1, 2, 3, 4, 5, 6].filter((w) => {
      const n = bad.filter((x) => x.d.weekday === w).length;
      return n >= MIN_TIMES && n >= judged.filter((x) => x.d.weekday === w).length * ALWAYS_SHARE * 0.9;
    });
    const planned = bad.filter((x) => x.d.shifts.length);
    const covers = (d: EdgeDay) => d.shifts.some((s) => (side === 'OPEN' ? s.from <= d.open + GRACE && s.to > d.open : s.to >= d.close - GRACE && s.from < d.close));
    return [{
      side,
      days: judged.length,
      times: bad.length,
      minutes: median(bad.map((x) => of(x.gap)!)),
      weekdays: always || weekdays.length > 3 ? [] : weekdays,
      always,
      planned: planned.length,
      uncovered: planned.filter((x) => !covers(x.d)).length,
      recent: bad.slice(-3).reverse().map((x) => ({ day: x.d.day, minutes: of(x.gap)! })),
      gaps: bad.map((x) => {
        const g = of(x.gap)!;
        const peers = known.filter((p) => p.d.weekday === x.d.weekday && of(p.gap) === 0 && (side === 'OPEN' ? p.d.open === x.d.open : p.d.close === x.d.close)).map((p) => p.d.day);
        return { day: x.d.day, from: side === 'OPEN' ? x.d.open : x.d.close - g, to: side === 'OPEN' ? x.d.open + g : x.d.close, peers: peers.length >= MIN_PEERS ? peers : [] };
      }),
    }];
  });
}
