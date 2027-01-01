/**
 * Yıllık fazla mesai sınırı (saf mantık: veritabanına dokunmaz).
 *
 * İş Kanunu 41: haftada 45 saati aşan çalışma fazla çalışmadır ve bir kişi
 * için yılda 270 saati geçemez. Sınır işyerine değil kişiye aittir. İşletme
 * puantajda 45 saatten düşük bir sınır seçmiş olsa da yasal hesap değişmez;
 * bu yüzden puantaj ayarındaki sınırlar değil buradaki sabitler kullanılır.
 */
import { DAY_MS, dayDate, DEFAULT_TIMESHEET_SETTINGS, isoDay, mondayOf, personTimesheet } from '../timesheet/timesheet';

export const YEAR_LIMIT_MINUTES = 270 * 60;
/** Haftada 45, günde 11 saat. */
const LEGAL = { ...DEFAULT_TIMESHEET_SETTINGS, weeklyLimitMinutes: 45 * 60, dailyLimitMinutes: 11 * 60 };
/** Sınırın bu kadarı dolunca "yaklaştı" denir. */
const NEAR_SHARE = 0.8;
/** Hız son bu kadar tam haftadan okunur; en az bu kadarı görülmeden tarih söylenmez. */
export const PACE_WEEKS = 8;
const MIN_PACE_WEEKS = 4;
/** Yılın başındaki birkaç yoğun hafta tek başına uyarı olmasın. */
const MIN_FOR_PACE = YEAR_LIMIT_MINUTES / 3;

export type YearLevel = 'OVER' | 'NEAR' | 'PACE' | 'OK';

export interface YearInput {
  year: number;
  /** Bugün (YYYY-AA-GG). */
  today: string;
  /** Gün → kapanmış kayıtların net dakikası. */
  clocked: ReadonlyMap<string, number>;
  /** Gün → giriş çıkışta görünmeyen onaylı fazla mesai. */
  extra: ReadonlyMap<string, number>;
  restDay: number | null;
  weeklyOffMarks?: ReadonlySet<string>;
  /** Onaylı izinli günler: izin hafta tatilinin yerine geçmez. */
  leave?: ReadonlySet<string>;
  holidays: ReadonlyMap<string, string>;
}

export interface YearOvertime {
  minutes: number;
  level: YearLevel;
  remainingMinutes: number;
  /** Son tam haftaların ortalaması; yeterli hafta yoksa null. */
  weeklyMinutes: number | null;
  /** Bu hızla sınırın dolacağı gün; yıl içinde dolmuyorsa null. */
  reachesOn: string | null;
  /** Sınırın dolduğu haftanın pazartesisi. */
  crossedWeek: string | null;
  /** Yıl sonuna kadar haftada en çok bu kadar yapılırsa sınır aşılmaz. */
  weeklyAllowance: number | null;
}

const plus = (day: string, n: number) => isoDay(new Date(dayDate(day).getTime() + n * DAY_MS));

/** Hesabın okuması gereken ilk gün: yılın başı ya da hız haftalarının başı, hangisi önceyse. */
export function yearReadFrom(year: number, today: string): string {
  const start = mondayOf(`${year}-01-01`);
  const pace = plus(mondayOf(today), -7 * PACE_WEEKS);
  return today.startsWith(String(year)) && pace < start ? pace : start;
}

/**
 * Hafta tatili günü çalışıp o hafta başka gün dinlenen kişinin tatili dinlendiği gündür: yedi günde bir dinlenmiştir,
 * tatil günündeki çalışması haftanın 45 saatine girer. Çıkışı eksik kayıt da o gün çalışıldığını gösterir. Kafede pazar çalışıp çarşamba dinlenen böyledir.
 */
export function restMarks(p: Pick<YearInput, 'clocked' | 'extra' | 'restDay' | 'weeklyOffMarks' | 'leave' | 'holidays'>, from: string, to: string): Set<string> {
  const marks = new Set(p.weeklyOffMarks);
  if (p.restDay === null) return marks;
  for (let monday = mondayOf(from); monday <= to; monday = plus(monday, 7)) {
    const week = [0, 1, 2, 3, 4, 5, 6].map((i) => plus(monday, i));
    const worked = (d: string) => p.clocked.has(d) || (p.extra.get(d) ?? 0) > 0;
    // Planda işaretli tatil sabit günün yerine geçer; o gün de çalıştıysa yine dinlendiği güne bakılır.
    const planned = week.filter((d) => marks.has(d));
    if (!(planned.length ? planned : [week[p.restDay - 1]]).every(worked)) continue;
    const rested = week.find((d) => d >= from && d <= to && !worked(d) && !p.holidays.has(d) && !p.leave?.has(d));
    if (!rested) continue;
    for (const d of planned) marks.delete(d);
    marks.add(rested);
  }
  return marks;
}

export function yearOvertime(p: YearInput): YearOvertime {
  const first = `${p.year}-01-01`;
  const last = `${p.year}-12-31`;
  const current = p.today >= first && p.today <= last;
  const from = yearReadFrom(p.year, p.today);
  const to = current ? p.today : last;
  const { cells } = personTimesheet(
    { restDay: p.restDay, netByDay: p.clocked, openDays: new Set(), leaveByDay: new Map(), absentDays: new Set(), weeklyOffMarks: restMarks(p, from, to) },
    from,
    to,
    LEGAL,
    p.holidays,
  );
  // Elle eklenen onaylı süre aynı haftanın giriş çıkışında zaten görünüyor
  // olabilir: ikisi toplanmaz, haftanın büyük olanı sayılır.
  const weeks = new Map<string, { clocked: number; extra: number; allClocked: number; allExtra: number }>();
  let seen: string | null = null;
  for (const c of cells) {
    const extra = p.extra.get(c.day) ?? 0;
    if (!seen && (c.netMinutes > 0 || extra > 0)) seen = c.day;
    const key = mondayOf(c.day);
    let w = weeks.get(key);
    if (!w) weeks.set(key, (w = { clocked: 0, extra: 0, allClocked: 0, allExtra: 0 }));
    w.allClocked += c.overtimeMinutes;
    w.allExtra += extra;
    if (c.day < first) continue;
    w.clocked += c.overtimeMinutes;
    w.extra += extra;
  }
  let minutes = 0;
  let crossedWeek: string | null = null;
  for (const [monday, w] of weeks) {
    minutes += Math.max(w.clocked, w.extra);
    if (!crossedWeek && minutes > YEAR_LIMIT_MINUTES) crossedWeek = monday;
  }
  const remainingMinutes = Math.max(0, YEAR_LIMIT_MINUTES - minutes);
  const out: YearOvertime = { minutes, level: 'OK', remainingMinutes, weeklyMinutes: null, reachesOn: null, crossedWeek, weeklyAllowance: null };
  if (minutes > YEAR_LIMIT_MINUTES) out.level = 'OVER';
  if (!current) return out;

  const thisMonday = mondayOf(p.today);
  const full = [...weeks].filter(([m]) => m < thisMonday && m >= plus(thisMonday, -7 * PACE_WEEKS) && seen !== null && m >= mondayOf(seen)).map(([, w]) => Math.max(w.allClocked, w.allExtra));
  if (full.length >= MIN_PACE_WEEKS) out.weeklyMinutes = Math.round(full.reduce((s, m) => s + m, 0) / full.length);
  if (out.level === 'OVER') return out;

  const daysLeft = (dayDate(last).getTime() - dayDate(p.today).getTime()) / DAY_MS;
  out.weeklyAllowance = Math.floor(remainingMinutes / Math.max(1, Math.ceil(daysLeft / 7)));
  if (out.weeklyMinutes) {
    const days = Math.ceil((remainingMinutes / out.weeklyMinutes) * 7);
    if (days <= daysLeft) out.reachesOn = plus(p.today, days);
  }
  if (minutes >= YEAR_LIMIT_MINUTES * NEAR_SHARE) out.level = 'NEAR';
  else if (out.reachesOn && minutes >= MIN_FOR_PACE) out.level = 'PACE';
  return out;
}
