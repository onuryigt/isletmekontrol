/**
 * Kadro ihtiyacı önerisi (docs/sozlesme/kadro-ihtiyaci-onerisi.md), saf hesap.
 *
 * Ölçü şubenin kendisidir: satış olan ve planda kişi bulunan saatlerin cirosu,
 * aynı saatlerin kişi saatine bölünür. Haftanın günündeki bir saatin ortalama
 * cirosu bu ölçüye bölününce o saatte kaç kişi gerektiği çıkar.
 */
import type { StaffingRuleLike } from './planning-rules';

/** Haftanın aynı gününden bundan az satışlı gün varsa o gün için öneri yoktur. */
export const MIN_SAME_DAYS = 3;
/** Tek saatlik artış için kural önerilmez. */
export const MIN_HOURS = 2;
/** Bir kişilik ihtiyaç zaten açık olmanın kendisidir; kural iki kişiden başlar. */
const FIRST_LEVEL = 2;

/** Günler arasında bu kadar saat kayan aralık aynı sayılır; ortak kısmı önerilir. */
const SHIFT_HOURS = 1;

export interface PastDay {
  /** 1 Pazartesi ... 7 Pazar. */
  weekday: number;
  /** 0..23 net ciro (kuruş). */
  net: number[];
  /** 0..23 plandaki kişi. */
  people: number[];
}

export interface StaffingSuggestion {
  weekdays: number[];
  startMinute: number;
  endMinute: number;
  minPeople: number;
  /** Bu saatlerde saat başına ortalama ciro (kuruş). */
  hourlyNet: number;
  /** Bu saatlerde planda ortalama kaç kişi vardı (bir ondalık). */
  plannedPeople: number;
}

const mean = (list: number[]) => (list.length ? list.reduce((a, b) => a + b, 0) / list.length : 0);

/** Haftanın hiçbir günü öneri için yeterli değil mi. */
export const tooFewDays = (days: PastDay[]) => [1, 2, 3, 4, 5, 6, 7].every((w) => days.filter((d) => d.weekday === w).length < MIN_SAME_DAYS);

/** Bir kişinin bir saatte taşıdığı ortalama iş; planlı saatte satış yoksa null. */
export function workPerPerson(days: PastDay[]): number | null {
  let net = 0;
  let people = 0;
  for (const d of days) for (let h = 0; h < 24; h++) if (d.net[h] > 0 && d.people[h] > 0) {
    net += d.net[h];
    people += d.people[h];
  }
  return people ? net / people : null;
}

/** Kural ortak saatlerle yazılır (`joinDays`): aralığın iki ucunda en çok bir saat eksik kalan kural karşılamış sayılır. */
const covered = (rules: StaffingRuleLike[], weekday: number, start: number, end: number, n: number) =>
  rules.some((r) => (r.weekday === null || r.weekday === weekday) && r.minPeople >= n && r.startMinute <= start + SHIFT_HOURS * 60 && r.endMinute >= end - SHIFT_HOURS * 60);

interface Span {
  weekdays: number[];
  start: number;
  end: number;
  n: number;
}

/** Aynı kişi sayısını isteyen, saatleri birbirine yakın günleri tek öneride toplar. */
function joinDays(spans: Span[]): Span[] {
  const groups: { span: Span; members: Span[] }[] = [];
  for (const s of spans) {
    const fits = groups.find(({ span, members }) => {
      if (span.n !== s.n || span.weekdays.includes(s.weekdays[0])) return false;
      const start = Math.max(span.start, s.start);
      const end = Math.min(span.end, s.end);
      return end - start >= MIN_HOURS && [...members, s].every((m) => start - m.start <= SHIFT_HOURS && m.end - end <= SHIFT_HOURS);
    });
    if (!fits) {
      groups.push({ span: { ...s }, members: [s] });
      continue;
    }
    fits.members.push(s);
    fits.span = { n: s.n, weekdays: [...fits.span.weekdays, ...s.weekdays], start: Math.max(fits.span.start, s.start), end: Math.min(fits.span.end, s.end) };
  }
  return groups.map((g) => g.span);
}

/**
 * Öneriler üst üste biner: "11:00–22:00 en az 2" ve onun içinde "12:00–14:00
 * en az 3". Yürürlükteki bir kuralın karşıladığı aralık önerilmez.
 */
export function suggestStaffing(days: PastDay[], rules: StaffingRuleLike[]): StaffingSuggestion[] {
  const perHead = workPerPerson(days);
  if (!perHead) return [];
  const averages = new Map<number, { net: number[]; people: number[] }>();
  const spans: Span[] = [];
  for (let weekday = 1; weekday <= 7; weekday++) {
    const same = days.filter((d) => d.weekday === weekday);
    if (same.length < MIN_SAME_DAYS) continue;
    const net = Array.from({ length: 24 }, (_, h) => mean(same.map((d) => d.net[h])));
    // Planı hiç yazılmamış gün "planda 0 kişi" değildir.
    const planned = same.filter((d) => d.people.some((n) => n > 0));
    averages.set(weekday, { net, people: Array.from({ length: 24 }, (_, h) => mean(planned.map((d) => d.people[h]))) });
    const need = net.map((v) => Math.round(v / perHead));
    // Aynı aralıkta daha yüksek sayı alttakinin yerine geçer.
    const own = new Map<string, Span>();
    for (let n = FIRST_LEVEL; n <= Math.max(...need); n++) {
      for (let h = 0; h < 24; h++) {
        if (need[h] < n) continue;
        const from = h;
        while (h < 24 && need[h] >= n) h++;
        if (h - from >= MIN_HOURS) own.set(`${from}-${h}`, { weekdays: [weekday], start: from, end: h, n });
      }
    }
    spans.push(...[...own.values()].filter((s) => !covered(rules, weekday, s.start * 60, s.end * 60, s.n)));
  }
  const joined = joinDays(spans);
  const swallowed = (s: Span) => joined.some((o) => o.n > s.n && o.start <= s.start && o.end >= s.end && s.weekdays.every((d) => o.weekdays.includes(d)));
  return joined
    .filter((s) => !swallowed(s))
    .sort((a, b) => a.weekdays[0] - b.weekdays[0] || b.weekdays.length - a.weekdays.length || a.start - b.start || b.end - a.end)
    .map((s) => {
      // Planı hiç yazılmamış gün ortalamaya da girmez.
      const planned = s.weekdays.filter((d) => averages.get(d)!.people.some((n) => n > 0));
      const over = (key: 'net' | 'people') => mean((key === 'people' ? planned : s.weekdays).map((d) => mean(averages.get(d)![key].slice(s.start, s.end))));
      return {
        weekdays: s.weekdays,
        startMinute: s.start * 60,
        endMinute: s.end * 60,
        minPeople: s.n,
        hourlyNet: Math.round(over('net')),
        plannedPeople: Math.round(over('people') * 10) / 10,
      };
    });
}
