/**
 * Girilmesi unutulan düzenli alış faturası (saf mantık): docs/sozlesme/girilmeyen-fatura.md.
 * Her ay ya da her hafta fatura kesen tedarikçinin bu dönemki faturası girilmediyse
 * gider eksik, kâr fazla görünür; eksik belgeyi hiçbir liste kendiliğinden göstermez.
 */
import { plusDays } from './finance';

/** Düzenden söz etmek için en az fatura günü ve bakılan en yeni gün sayısı. */
export const MIN_DAYS = 4;
const RECENT = 12;
/** Haftalıktan sık gelende sessizlik siparişe bağlıdır; üç aylıktan seyrekte yeterli örnek birikmez. */
const SHORTEST = 6;
const LONGEST = 100;
/** Bu kadar gün arayla gelenler tek dönem sayılır. */
const SAME_ROUND = 2;
/** Aralıkların beşte dördü ortancaya yakınsa düzenlidir: daha önce unutulmuş bir ay düzeni bozmaz. */
const MOST = 0.8;
const SPREAD = 0.3;
/** Bu kadar dönem üst üste yoksa iş bitmiştir, unutulmuş değildir. */
const ENDED_AFTER = 3;

const gap = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);
export const median = (v: number[]) => {
  const s = [...v].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
};
const monthIndex = (day: string) => Number(day.slice(0, 4)) * 12 + Number(day.slice(5, 7)) - 1;

export interface EnteredInvoice {
  day: string;
  amount: number;
}

export interface MissingInvoice {
  /** Genelde kaç günde bir geliyor; `monthly` ise ayın belli bir günü değil, her ay en az bir kez. */
  everyDays: number;
  monthly: boolean;
  lastDay: string;
  /** İlk eksik dönemin beklendiği gün, son eksik dönemin beklendiği gün ve eksik dönem sayısı. */
  expectedDay: string;
  throughDay: string;
  missed: number;
  /** Son dönemlerin ortanca tutarı; eksik dönemlerin toplamı değil, tek dönemin tahmini. */
  usualAmount: number;
}

/** Gecikmiş sayılmadan önce tanınan süre: kâğıt fatura birkaç gün sonra elden gelir. */
export const graceOf = (every: number) => Math.min(10, Math.max(3, Math.round(every / 4)));

/** `skippedTo`: "bu dönem gelmeyecek" denen son beklenen gün; sayım oradan sürer. */
export function missingInvoice(invoices: EnteredInvoice[], today: string, skippedTo?: string | null): MissingInvoice | null {
  const byDay = new Map<string, number>();
  for (const i of invoices) if (i.day <= today) byDay.set(i.day, (byDay.get(i.day) ?? 0) + i.amount);
  const days = [...byDay.keys()].sort();
  if (days.length < MIN_DAYS) return null;
  const last = days[days.length - 1];
  // Birkaç gün arayla gelen faturalar aynı dönemindir: iki hattın faturası düzeni bozmasın.
  const rounds: EnteredInvoice[] = [];
  for (const day of days) {
    const r = rounds[rounds.length - 1];
    if (r && gap(r.day, day) <= SAME_ROUND) r.amount += byDay.get(day)!;
    else rounds.push({ day, amount: byDay.get(day)! });
  }
  const recent = rounds.slice(-RECENT);
  const gaps = recent.slice(1).map((r, i) => gap(recent[i].day, r.day));
  const every = gaps.length ? median(gaps) : 0;
  const near = gaps.filter((g) => Math.abs(g - every) <= Math.max(3, every * SPREAD)).length;
  if (recent.length >= MIN_DAYS && every >= SHORTEST && every <= LONGEST && near >= gaps.length * MOST) {
    const from = skippedTo && skippedTo > last ? skippedTo : last;
    const missed = Math.floor((gap(from, today) - graceOf(every) - 1) / every);
    if (missed < 1 || missed > ENDED_AFTER) return null;
    return { everyDays: every, monthly: false, lastDay: last, expectedDay: plusDays(from, every), throughDay: plusDays(from, every * missed), missed, usualAmount: median(recent.slice(-6).map((r) => r.amount)) };
  }
  return missingMonth(days, byDay, today, skippedTo);
}

/** Ayda birkaç fatura kesen: aralık düzensizdir ama hiçbir ay boş geçmez. */
function missingMonth(days: string[], byDay: Map<string, number>, today: string, skippedTo?: string | null): MissingInvoice | null {
  const last = days[days.length - 1];
  const months = new Map<number, { first: number; amount: number }>();
  for (const d of days) {
    const m = monthIndex(d);
    const seen = months.get(m);
    if (seen) seen.amount += byDay.get(d)!;
    else months.set(m, { first: Number(d.slice(8, 10)), amount: byDay.get(d)! });
  }
  const end = monthIndex(last);
  const run: { first: number; amount: number }[] = [];
  for (let m = end; months.has(m) && run.length < RECENT; m -= 1) run.push(months.get(m)!);
  if (run.length < MIN_DAYS) return null;
  // En geç başladığı gün: o güne kadar gelmemesi olağandır.
  const latest = Math.max(...run.map((r) => r.first));
  const late = (m: number) => {
    const first = (x: number) => `${String(Math.floor(x / 12)).padStart(4, '0')}-${String((x % 12) + 1).padStart(2, '0')}-01`;
    const day = plusDays(first(m), latest - 1);
    // Kısa ayda ayın 31'i sonraki aya taşmasın.
    return day < first(m + 1) ? day : plusDays(first(m + 1), -1);
  };
  const from = skippedTo && skippedTo > last ? monthIndex(skippedTo) : end;
  let missed = 0;
  while (missed <= ENDED_AFTER && gap(late(from + missed + 1), today) > graceOf(30)) missed += 1;
  if (missed < 1 || missed > ENDED_AFTER) return null;
  return { everyDays: 30, monthly: true, lastDay: last, expectedDay: late(from + 1), throughDay: late(from + missed), missed, usualAmount: median(run.slice(0, 6).map((r) => r.amount)) };
}
