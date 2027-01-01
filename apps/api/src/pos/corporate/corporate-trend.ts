/**
 * Anlaşmalı şirketlerin son dört haftası önceki dört haftayla: yemeği azalan şirket, düzenli gelirken
 * gelmeyi bırakan çalışan ve hiç kullanılmamış kart. Dört hafta alınır ki iki dönemde aynı haftanın günleri olsun;
 * hafta içine gelen tatil kadar gün eksik sayılır.
 */
import { addDays } from '../../common/clock';
import type { Tx } from '../../db/prisma.service';
import { TURKEY_FIXED_HOLIDAYS } from '../../timesheet/timesheet';
import { usageRows } from './corporate-db';
import { dbDay } from './corporate';

const WEEKS = 4, WINDOW = WEEKS * 7;
const WORKDAYS = WEEKS * 5;
/** Önceki dönemde bundan az öğün yiyen şirketin azalması rastlantıdır. */
const MIN_MEALS = 12;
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

/** Saf hesap. `split`: son dönemin ilk günü; `days`: dönemlerin tatil düşülmüş hafta içi gün sayısı. Söylenecek bir şey yoksa `null`. */
export function corporateTrend(i: { meals: Meal[]; employees: { id: string; name: string; unused: boolean }[]; split: string; days: { last: number; before: number } }): CorporateTrend | null {
  const period = (rows: Meal[]): Period => ({ meals: new Set(rows.map((r) => r.key)).size, amount: rows.reduce((a, r) => a + r.amount, 0), employees: new Set(rows.map((r) => r.employeeId)).size });
  const [late, early] = [i.meals.filter((m) => m.day >= i.split), i.meals.filter((m) => m.day < i.split)];
  const [last, before] = [period(late), period(early)];
  const share = i.days.last / Math.max(1, i.days.last + i.days.before), all = last.meals + before.meals;
  const falling = before.meals >= MIN_MEALS && i.days.last > 0 && last.meals * i.days.before < DROP * before.meals * i.days.last
    && all * share - last.meals >= SPREAD * Math.sqrt(all * share * (1 - share));
  const came = new Set(late.map((m) => m.employeeId)), dates = new Map<string, Set<string>>();
  for (const m of early) dates.set(m.employeeId, (dates.get(m.employeeId) ?? new Set()).add(m.day));
  const stopped = i.employees.flatMap((e) => {
    const d = dates.get(e.id);
    return d && d.size >= REGULAR_DAYS && !came.has(e.id) ? [{ name: e.name, lastDay: [...d].sort().at(-1)! }] : [];
  }).sort((a, b) => b.lastDay.localeCompare(a.lastDay) || a.name.localeCompare(b.name, 'tr'));
  const unused = i.employees.filter((e) => e.unused).length;
  if (!falling && !stopped.length && (unused < MIN_UNUSED || unused < UNUSED_SHARE * i.employees.length)) return null;
  return { last, before, falling, stopped: stopped.slice(0, NAMES), stoppedCount: stopped.length, unused };
}

/** Hafta içine gelen tatil günleri: sabit tatiller ve işletmenin tatil listesi. */
async function holidays(tx: Tx, businessId: string, from: string, to: string) {
  const own = await tx.businessHoliday.findMany({ where: { businessId, date: { gte: new Date(from), lte: new Date(to) } }, select: { date: true } });
  const days = new Set(own.map((h) => dbDay(h.date)));
  for (let d = from; d <= to; d = addDays(d, 1)) if (TURKEY_FIXED_HOLIDAYS.some((h) => d.endsWith(h.monthDay))) days.add(d);
  return [...days].filter((d) => ![0, 6].includes(new Date(d).getUTCDay()));
}

/** Bugün bitmediği için dönem dünle biter. */
export async function corporateTrends(tx: Tx, businessId: string, today: string, companyIds: string[]) {
  const to = addDays(today, -1), split = addDays(today, -WINDOW), from = addDays(split, -WINDOW);
  const meals = new Map<string, Meal[]>(companyIds.map((id) => [id, []]));
  // Kullanım satırı okumasının üst sınırı var; hafta hafta okununca kalabalık işletmede de kesilmez.
  for (let d = from; d <= to; d = addDays(d, 7)) {
    for (const r of await usageRows(tx, { companyId: { in: companyIds }, businessDate: { gte: new Date(d), lt: new Date(addDays(d, 7)) } })) {
      if (r.effective > 0) meals.get(r.companyId)!.push({ employeeId: r.employeeId, day: r.businessDate, key: `${r.employeeId}|${r.ticketId ?? r.paymentId}`, amount: r.effective });
    }
  }
  const employees = await tx.corporateEmployee.findMany({ where: { companyId: { in: companyIds }, active: true }, select: { id: true, companyId: true, fullName: true, createdAt: true } });
  const used = new Set((await tx.corporateMealUsage.groupBy({ by: ['employeeId'], where: { companyId: { in: companyIds } } })).map((u) => u.employeeId));
  const off = await holidays(tx, businessId, from, to);
  const days = { last: WORKDAYS - off.filter((d) => d >= split).length, before: WORKDAYS - off.filter((d) => d < split).length };
  return {
    from: split, to, days,
    of: (id: string) => corporateTrend({
      meals: meals.get(id) ?? [], split, days,
      employees: employees.filter((e) => e.companyId === id).map((e) => ({ id: e.id, name: e.fullName, unused: !used.has(e.id) && e.createdAt < new Date(split) })),
    }),
  };
}
