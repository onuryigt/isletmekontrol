/**
 * Sabit program gerçekle uyuşuyor mu: saf mantık. Programın yazdığı geçmiş
 * vardiyalar, o günkü giriş çıkışla ya da yöneticinin elle verdiği saatle
 * karşılaştırılır. Tek seferlik gecikme söylenmez; tekrar eden kayma söylenir.
 */
export interface Span {
  startsAt: Date;
  endsAt: Date;
}
export interface Punch {
  in: Date;
  /** Çıkış yoksa (açık ya da unutulmuş kayıt) boş. */
  out: Date | null;
}
/** Vardiyaya düşen giriş çıkış; `raw` kişinin asıl kaydıdır. */
export interface ShiftPunch extends Punch {
  raw: Punch;
}

export interface WeekFact {
  day: string;
  /** Programdan sapma, dakika; bilinmiyorsa boş. */
  start: number | null;
  end: number | null;
  /**
   * WORKED: giriş çıkıştan, MOVED: elle değiştirilen vardiyadan, ABSENT: gelinmedi ya da vardiya silindi,
   * KEPT: giriş çıkış yapmayan kişinin değişmemiş vardiyası.
   */
  kind: 'WORKED' | 'MOVED' | 'ABSENT' | 'KEPT';
}

/** Daha azı alışkanlık sayılmaz. */
export const DRIFT_MIN_WEEKS = 3;
const SHARE = 0.75;
const NOTICE = 15;
const TYPICAL = 20;
const STEP = 15;
const NEAR_MS = 6 * 3_600_000;

const minutes = (a: Date, b: Date) => Math.round((a.getTime() - b.getTime()) / 60_000);
const overlap = (a: Span, b: Span) => Math.max(0, Math.min(a.endsAt.getTime(), b.endsAt.getTime()) - Math.max(a.startsAt.getTime(), b.startsAt.getTime()));

/**
 * Vardiyanın giriş çıkışı: kişinin başka vardiyasına daha çok düşen kayıt sayılmaz; parçalı kayıtta ilk giriş, son çıkış.
 * Bölünmüş günde arada çıkmayan kişinin tek kaydı iki vardiyayı da kapatır; o zaman ortak sınırda programa uymuş sayılır.
 */
export function punchesOf(shift: Span, others: Span[], punches: Punch[]): ShiftPunch | null {
  const half = (span: Span, s: Span) => overlap(span, s) * 2 >= s.endsAt.getTime() - s.startsAt.getTime();
  const mine = punches.flatMap((p) => {
    const span = { startsAt: p.in, endsAt: p.out ?? new Date(p.in.getTime() + 60_000) };
    const own = overlap(span, shift);
    const best = Math.max(0, ...others.map((o) => overlap(span, o)));
    const covers = !!p.out && half(span, shift);
    if (!(covers || (own > 0 ? own >= best : best === 0 && Math.abs(p.in.getTime() - shift.startsAt.getTime()) <= NEAR_MS))) return [];
    const shared = covers ? others.filter((o) => half(span, o)) : [];
    const before = shared.some((o) => o.startsAt < shift.startsAt);
    const after = shared.some((o) => o.startsAt > shift.startsAt);
    return [{ in: before && p.in < shift.startsAt ? shift.startsAt : p.in, out: after && p.out! > shift.endsAt ? shift.endsAt : p.out, raw: p }];
  });
  if (!mine.length) return null;
  const join = (list: Punch[]): Punch => ({ in: new Date(Math.min(...list.map((p) => p.in.getTime()))), out: list.some((p) => !p.out) ? null : new Date(Math.max(...list.map((p) => p.out!.getTime()))) });
  return { ...join(mine), raw: join(mine.map((p) => p.raw)) };
}

/** Çıkışı unutulan kayıt, kişinin aynı günün sonraki vardiyasında da olup olmadığını söylemez. */
export const stillOpen = (shift: Span, punches: Punch[]) => punches.some((p) => !p.out && p.in < shift.startsAt && shift.startsAt.getTime() - p.in.getTime() <= 16 * 3_600_000);

/**
 * Bir haftanın gerçeği. `now` hâlâ duran vardiya (silindiyse boş), `tracked`
 * kişinin o şubede giriş çıkış yaptığını söyler: yapmıyorsa değişmemiş vardiya
 * "gelmedi" değildir.
 */
export function weekFact(day: string, planned: Span, now: Span | null, punch: Punch | null, tracked: boolean): WeekFact {
  if (punch) return { day, kind: 'WORKED', start: minutes(punch.in, planned.startsAt), end: punch.out ? minutes(punch.out, planned.endsAt) : null };
  if (!now || tracked) return { day, kind: 'ABSENT', start: null, end: null };
  const start = minutes(now.startsAt, planned.startsAt);
  const end = minutes(now.endsAt, planned.endsAt);
  return { day, kind: start || end ? 'MOVED' : 'KEPT', start, end };
}

export interface Drift {
  kind: 'HOURS' | 'ABSENT';
  /** Karşılaştırılan hafta ve programa uymayan hafta. */
  weeks: number;
  offWeeks: number;
  /** Önerilen saatler, günün dakikası; ABSENT'te boş. */
  /** `dayShift`: başlangıç gece yarısını aştıysa hafta gününün kayması (-1, 0, 1). */
  suggest: { startMinute: number; endMinute: number; dayShift: number } | null;
}

/** Bir ucun alışılmış kayması (çeyrek saate yuvarlanmış); alışkanlık yoksa 0. `values` eskiden yeniye. */
function habit(values: number[]): number {
  if (values.length < DRIFT_MIN_WEEKS) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  const median = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  if (Math.abs(median) < TYPICAL) return 0;
  const agrees = (v: number) => Math.sign(v) === Math.sign(median) && Math.abs(v) >= NOTICE;
  // Son hafta düzeldiyse eski alışkanlık söylenmez.
  if (!agrees(values.at(-1)!) || values.filter(agrees).length / values.length < SHARE) return 0;
  return Math.round(median / STEP) * STEP;
}

/** `facts` eskiden yeniye sıralı gelir. */
export function driftOf(rule: { startMinute: number; endMinute: number }, facts: WeekFact[]): Drift | null {
  const absent = facts.filter((f) => f.kind === 'ABSENT').length;
  if (absent >= DRIFT_MIN_WEEKS && absent / facts.length >= SHARE && facts.at(-1)!.kind === 'ABSENT') return { kind: 'ABSENT', weeks: facts.length, offWeeks: absent, suggest: null };
  // Giriş çıkış varsa saati o söyler; kayıtsız ve değişmemiş hafta yalnız sıklığa girer.
  const timed = facts.some((f) => f.kind === 'WORKED') ? facts.filter((f) => f.kind !== 'KEPT') : facts;
  const known = (k: 'start' | 'end') => timed.map((f) => f[k]).filter((v): v is number => v !== null);
  const start = habit(known('start'));
  const end = habit(known('end'));
  if (!start && !end) return null;
  const planned = rule.endMinute > rule.startMinute ? rule.endMinute - rule.startMinute : rule.endMinute + 1440 - rule.startMinute;
  const length = planned - start + end;
  // Bir saatten kısa ya da on altı saatten uzun öneri kayıt hatasına benzer.
  if (length < 60 || length > 16 * 60) return null;
  const clock = (m: number) => ((m % 1440) + 1440) % 1440;
  const off = facts.filter((f) => (start && f.start !== null && Math.sign(f.start) === Math.sign(start) && Math.abs(f.start) >= NOTICE) || (end && f.end !== null && Math.sign(f.end) === Math.sign(end) && Math.abs(f.end) >= NOTICE)).length;
  return { kind: 'HOURS', weeks: timed.filter((f) => f.kind !== 'ABSENT').length, offWeeks: off, suggest: { startMinute: clock(rule.startMinute + start), endMinute: clock(rule.endMinute + end), dayShift: Math.floor((rule.startMinute + start) / 1440) } };
}
