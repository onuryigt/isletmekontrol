/**
 * Anlaşmalı şirketlerin son dört haftası önceki dört haftayla: yemeği azalan şirket, düzenli gelirken
 * gelmeyi bırakan çalışan ve hiç kullanılmamış kart. Dört hafta alınır ki iki dönemde aynı haftanın günleri olsun;
 * hafta içine gelen tatil kadar gün eksik sayılır. Bütün şirketler birlikte azaldıysa (bayram haftası, ramazan, tadilat)
 * hiçbirinden daha çoğu beklenmez.
 */
import { CHANCE } from '../../common/chance';
import { addDays } from '../../common/clock';
import type { Tx } from '../../db/prisma.service';
import { holidayOf } from '../../treasury/treasury';
import { usageRows } from './corporate-db';
import { dbDay } from './corporate';

const WEEKS = 4, WINDOW = WEEKS * 7;
const WORKDAYS = WEEKS * 5;
/** Önceki dönemde bundan az öğün yiyen şirketin azalması rastlantıdır. */
const MIN_MEALS = 12;
/** Öğünler en az bu kadar ayrı günde olmalı: toplu yemek tek olaydır. */
const MIN_MEAL_DAYS = 4;
/** Öteki şirketlerin değişimine ancak önceki dönemde bu kadar öğünden çoksa bakılır. */
const MIN_OTHERS = 60;
/** Günlük öğün önceki dönemin bu payının altına inmeli ve fark olağan oynamanın iki katını aşmalı. */
const DROP = 0.7, SPREAD = 2;
/** Önceki dönemde en az bu kadar gün gelen çalışan düzenli sayılır. */
const REGULAR_DAYS = 4;
/** Kullanılmayan kart tek başına ancak bu sayıda ve payda yazılır. */
const MIN_UNUSED = 3, UNUSED_SHARE = 0.2;
const NAMES = 10;

interface Meal { employeeId: string; day: string; key: string; amount: number }
interface Period { meals: number; amount: number; employees: number }
export interface CorporateTrend { last: Period; before: Period; falling: boolean; stopped: { name: string; lastDay: string }[]; stoppedCount: number; unused: number }

/** İki dönemin öğünlerinden son döneme düşmesi beklenen pay: takvimden, öteki şirketler daha çok azaldıysa onlardan. */
export function shareOf(days: { last: number; before: number }, others = { last: 0, before: 0 }): number {
  const calendar = days.last / Math.max(1, days.last + days.before);
  return others.before > MIN_OTHERS ? Math.min(calendar, others.last / (others.last + others.before)) : calendar;
}

const daysOf = (rows: Meal[]) => {
  const dates = new Map<string, Set<string>>();
  for (const m of rows) { const d = dates.get(m.employeeId); if (d) d.add(m.day); else dates.set(m.employeeId, new Set([m.day])); }
  return dates;
};
/** Önceki dönemde düzenli gelen çalışan sayısı. */
export const regularsOf = (meals: Meal[], split: string) => [...daysOf(meals.filter((m) => m.day < split)).values()].filter((d) => d.size >= REGULAR_DAYS).length;
const mealCount = (rows: Meal[]) => new Set(rows.map((r) => r.key)).size;

/**
 * Saf hesap. `split`: son dönemin ilk günü; `share`: `shareOf`; `regulars`: bakılan bütün şirketlerin düzenli çalışanı.
 * Bugünün (`today`) öğünü sayılara girmez, yalnız çalışanın geldiğini gösterir. Söylenecek bir şey yoksa `null`.
 */
export function corporateTrend(i: { meals: Meal[]; employees: { id: string; name: string; unused: boolean }[]; split: string; today: string; share: number; regulars: number }): CorporateTrend | null {
  const period = (rows: Meal[]): Period => ({ meals: mealCount(rows), amount: rows.reduce((a, r) => a + r.amount, 0), employees: new Set(rows.map((r) => r.employeeId)).size });
  const [late, early] = [i.meals.filter((m) => m.day >= i.split && m.day < i.today), i.meals.filter((m) => m.day < i.split)];
  const [last, before] = [period(late), period(early)];
  const { share } = i, all = last.meals + before.meals;
  const falling = before.meals >= MIN_MEALS && new Set(early.map((m) => m.day)).size >= MIN_MEAL_DAYS && last.meals * (1 - share) < DROP * before.meals * share
    && all * share - last.meals >= SPREAD * Math.sqrt(all * share * (1 - share));
  const came = new Set(i.meals.filter((m) => m.day >= i.split).map((m) => m.employeeId)), dates = daysOf(early);
  const stopped = i.employees.flatMap((e) => {
    const d = dates.get(e.id);
    // Alışkanlığı değişmeden bu dönemde hiç gelmeme olasılığı.
    return d && d.size >= REGULAR_DAYS && !came.has(e.id) && (1 - share) ** d.size <= CHANCE / i.regulars ? [{ name: e.name, lastDay: [...d].sort().at(-1)! }] : [];
  }).sort((a, b) => b.lastDay.localeCompare(a.lastDay) || a.name.localeCompare(b.name, 'tr'));
  const unused = i.employees.filter((e) => e.unused).length;
  if (!falling && !stopped.length && (unused < MIN_UNUSED || unused < UNUSED_SHARE * i.employees.length)) return null;
  return { last, before, falling, stopped: stopped.slice(0, NAMES), stoppedCount: stopped.length, unused };
}

/** Hafta içine gelen tatil günleri: resmî tatiller, dinî bayramlar ve işletmenin tatil listesi. */
async function holidays(tx: Tx, businessId: string, from: string, to: string) {
  const own = await tx.businessHoliday.findMany({ where: { businessId, date: { gte: new Date(from), lte: new Date(to) } }, select: { date: true } });
  const days = new Set(own.map((h) => dbDay(h.date)));
  for (let d = from; d <= to; d = addDays(d, 1)) if (holidayOf(d)) days.add(d);
  return [...days].filter((d) => ![0, 6].includes(new Date(d).getUTCDay()));
}

/** Bugün bitmediği için dönem dünle biter. */
export async function corporateTrends(tx: Tx, businessId: string, today: string, companyIds: string[]) {
  const to = addDays(today, -1), split = addDays(today, -WINDOW), from = addDays(split, -WINDOW);
  const meals = new Map<string, Meal[]>(companyIds.map((id) => [id, []]));
  // Kullanım satırı okumasının üst sınırı var; hafta hafta okununca kalabalık işletmede de kesilmez.
  for (let d = from; d <= today; d = addDays(d, 7)) {
    for (const r of await usageRows(tx, { companyId: { in: companyIds }, businessDate: { gte: new Date(d), lt: new Date(addDays(d, 7)) } })) {
      if (r.effective > 0) meals.get(r.companyId)!.push({ employeeId: r.employeeId, day: r.businessDate, key: `${r.employeeId}|${r.ticketId ?? r.paymentId}`, amount: r.effective });
    }
  }
  const employees = await tx.corporateEmployee.findMany({ where: { companyId: { in: companyIds }, active: true }, select: { id: true, companyId: true, fullName: true, createdAt: true } });
  const used = new Set((await tx.corporateMealUsage.groupBy({ by: ['employeeId'], where: { companyId: { in: companyIds } } })).map((u) => u.employeeId));
  const off = await holidays(tx, businessId, from, to);
  const days = { last: WORKDAYS - off.filter((d) => d >= split).length, before: WORKDAYS - off.filter((d) => d < split).length };
  const totals = new Map([...meals].map(([id, rows]) => [id, { last: mealCount(rows.filter((m) => m.day >= split && m.day < today)), before: mealCount(rows.filter((m) => m.day < split)) }]));
  const sum = { last: 0, before: 0 };
  for (const t of totals.values()) { sum.last += t.last; sum.before += t.before; }
  const regulars = [...meals.values()].reduce((n, rows) => n + regularsOf(rows, split), 0);
  return {
    from: split, to, days,
    of: (id: string) => corporateTrend({
      meals: meals.get(id) ?? [], split, today, regulars, share: shareOf(days, { last: sum.last - totals.get(id)!.last, before: sum.before - totals.get(id)!.before }),
      employees: employees.filter((e) => e.companyId === id).map((e) => ({ id: e.id, name: e.fullName, unused: !used.has(e.id) && e.createdAt < new Date(split) })),
    }),
  };
}
