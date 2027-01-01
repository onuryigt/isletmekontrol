/**
 * Sahibi bugün olmayan görevler (saf mantık): kişiye verilmiş açık görevi
 * yetiştirebilecek mi, yetiştiremeyecekse o an kime verilebilir.
 * Emin olunamayan durumda (planı da kaydı da olmayan işletme) görev listelenmez.
 */
import { cameToShift } from '../reports/punctuality';

export type AwayReason =
  | { kind: 'LEAVE'; until: string }
  | { kind: 'NO_SHOW'; startsAt: Date }
  | { kind: 'OUT'; at: Date }
  | { kind: 'OFF' };

export interface DayShift { membershipId: string; branchId: string; startsAt: Date; endsAt: Date }
export interface DayRecord { membershipId: string; branchId: string; clockInAt: Date; clockOutAt: Date | null; clockOutMissing?: boolean }
export interface DayLeave { membershipId: string; until: string }

export interface DayFacts {
  now: Date;
  /** Bugün bu şubede vardiya planı var mı: yoksa "bugün vardiyası yok" denemez. */
  planned: boolean;
  /** Bugün bu şubede giriş yapan var mı: yoksa giriş çıkış kullanılmıyordur, "gelmedi" denemez. */
  clocked: boolean;
  graceMs: number;
  /** Kişinin son iki gündeki bütün kayıtları (çıkışı unutulanlar da): vardiyaya gelip gelmediği bunlardan anlaşılır. */
  known: DayRecord[];
  /** Saatlik izni: bu aralıkta gelmemesi beklenir. */
  hours?: { from: Date; to: Date; until: string };
}

/** Görevin sahibi son zamana kadar burada olacaksa ya da bilinmiyorsa `null`. */
export function awayReason(all: DayShift[], records: DayRecord[], leave: DayLeave | undefined, dueAt: Date, f: DayFacts): AwayReason | null {
  if (records.some((r) => !r.clockOutAt)) return null;
  if (leave) return { kind: 'LEAVE', until: leave.until };
  // Saatlik izin vardiyanın tamamını kaplıyorsa kişi o vardiyaya hiç gelmeyecektir.
  const shifts = all.filter((s) => !(f.hours && f.hours.from <= s.startsAt && f.hours.to >= s.endsAt));
  if (f.hours && all.length && !shifts.length) return { kind: 'LEAVE', until: f.hours.until };
  const came = (s: DayShift) => f.known.some((r) => cameToShift(s, r, f.now));
  // Saatlik izin vardiyanın başını kapsıyorsa kişi izin bitince beklenir.
  const due = (s: DayShift) => (f.hours && f.hours.from <= s.startsAt && f.hours.to > s.startsAt ? f.hours.to : s.startsAt);
  const started = (s: DayShift) => due(s).getTime() + f.graceMs <= f.now.getTime();
  const left = shifts.filter((s) => s.endsAt > f.now);
  // Daha gelecek: son zamandan önce başlıyor ya da görev zaten gecikmiş.
  if (left.some((s) => !started(s) && (s.startsAt < dueAt || dueAt < f.now))) return null;
  const missed = shifts.filter((s) => f.clocked && started(s) && !came(s)).sort((a, b) => b.startsAt.getTime() - a.startsAt.getTime())[0];
  // Vardiyası sürerken çıkan kişi molada olabilir.
  if (left.some((s) => started(s) && came(s))) return null;
  if (missed) return { kind: 'NO_SHOW', startsAt: missed.startsAt };
  const out = records.map((r) => r.clockOutAt!).sort((a, b) => b.getTime() - a.getTime())[0];
  if (out) return { kind: 'OUT', at: out };
  return f.planned && !left.length && !shifts.length ? { kind: 'OFF' } : null;
}

export interface TakeoverPerson { membershipId: string; personName: string; roleId: string }
export interface Takeover { membershipId: string; personName: string; presence: 'HERE' | 'COMING'; startsAt: Date | null; openTasks: number }

/** O an şubede içeride olanlar; kimse yoksa son zamandan önce gelecekler. Aynı rol ve az işi olan önde. */
export function takeovers(people: TakeoverPerson[], x: { ownerId: string; /** Aynı görevi zaten almış olanlar (bir görev birden çok kişiye açılabilir). */ has?: ReadonlySet<string>; roleId: string | null; branchId: string; dueAt: Date; now: Date; shifts: DayShift[]; records: DayRecord[]; onLeave: ReadonlySet<string>; load: ReadonlyMap<string, number> }, max = 3): Takeover[] {
  const rows = people.flatMap((p) => {
    if (p.membershipId === x.ownerId || x.onLeave.has(p.membershipId) || x.has?.has(p.membershipId)) return [];
    const here = x.records.some((r) => r.membershipId === p.membershipId && r.branchId === x.branchId && !r.clockOutAt);
    const next = x.shifts.filter((s) => s.membershipId === p.membershipId && s.branchId === x.branchId && s.startsAt > x.now && s.startsAt < x.dueAt).sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())[0];
    if (!here && !next) return [];
    return [{ membershipId: p.membershipId, personName: p.personName, presence: here ? ('HERE' as const) : ('COMING' as const), startsAt: here ? null : next.startsAt, openTasks: x.load.get(p.membershipId) ?? 0, same: p.roleId === x.roleId }];
  });
  const here = rows.filter((r) => r.presence === 'HERE');
  return (here.length ? here : rows)
    .sort((a, b) => Number(b.same) - Number(a.same) || a.openTasks - b.openTasks || (a.startsAt?.getTime() ?? 0) - (b.startsAt?.getTime() ?? 0) || a.personName.localeCompare(b.personName, 'tr'))
    .slice(0, max)
    .map(({ same: _, ...r }) => r);
}
