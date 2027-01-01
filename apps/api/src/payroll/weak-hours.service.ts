/**
 * Masrafını çıkarmayan saatler: şubenin son sekiz haftasında satış ile personel
 * maliyetinin saat saat kıyası. Yalnız okur; hesap weak-hours.ts içindedir.
 */
import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { Access } from '../access/access';
import { addDays, recordedClock, recordedDayShift, zonedInstant } from '../common/clock';
import { PrismaService } from '../db/prisma.service';
import { FinanceReportsService } from '../finance/finance-reports.service';
import { currencyCode } from '../sales/currency';
import { isoWeekday } from '../workforce/availability';
import { BREAK_SELECT } from '../workforce/breaks';
import { BranchDayWindow, laborByPersonDay, RateBook } from './cost';
import { enoughDays, HourDay, openMinutes, spreadSale, weakHours } from './weak-hours';

const WEEKS = 8;
const HOUR = 3_600_000;
/** Satışı bundan az saate dağılan gün sayılmaz: gün toplamı tek fişle aktarılmış olabilir. */
const MIN_SALE_HOURS = 3;

type Status = 'OK' | 'NO_SALES_ACCESS' | 'NO_SALES' | 'NO_STAFF' | 'NO_RATES' | 'FEW_DAYS';

@Injectable()
export class WeakHoursService {
  constructor(
    private readonly db: PrismaService,
    private readonly finance: FinanceReportsService,
  ) {}

  async find(access: Access, branchId: string, now = new Date()) {
    const base = await this.db.run(access, async (tx) => {
      const branch = await tx.branch.findUnique({
        where: { id: branchId },
        select: { id: true, businessId: true, timezone: true, archivedAt: true, dayCutoffHour: true, business: { select: { timezone: true, currency: true } }, salesTarget: { select: { openHour: true, closeHour: true } } },
      });
      if (!branch || branch.archivedAt) throw new NotFoundException('Şube bulunamadı.');
      if (!access.coversBranch('PAYROLL_VIEW', branch)) throw new ForbiddenException('Bu şubeyi göremezsiniz.');
      const tz = branch.timezone ?? branch.business.timezone;
      const shift = recordedDayShift(branch.dayCutoffHour, branch.salesTarget);
      const currency = currencyCode(branch.business.currency);
      const today = recordedClock(now, tz, shift).day;
      const from = addDays(today, -WEEKS * 7);
      const head = { currency, from, to: addDays(today, -1), shift, financeVisible: access.moduleEnabled('FINANCE') && access.coversBranch('FINANCE_VIEW', branch) };
      const empty = (status: Status) => ({ ...head, status, days: [] as HourDay[], planned: 0, missing: 0, monthly: [] as { weekday: number; cost: number[] }[] });
      if (!access.coversBranch('SALES_VIEW', branch)) return empty('NO_SALES_ACCESS');

      const local = (c: Prisma.Sql) => Prisma.sql`(EXTRACT(EPOCH FROM ((${c} AT TIME ZONE 'UTC') AT TIME ZONE ${tz}) - s.business_date::timestamp) / 60 - ${shift})::float8`;
      const sales = await tx.$queryRaw<{ day: string; amount: number; opened: number | null; sold: number }[]>(Prisma.sql`
        SELECT to_char(s.business_date, 'YYYY-MM-DD') AS day, (s.total - s.non_revenue_total - COALESCE(s.tax_total, 0))::float8 AS amount,
          ${local(Prisma.sql`s.opened_at`)} AS opened, ${local(Prisma.sql`s.sold_at`)} AS sold
        FROM sales s
        WHERE s.account_id = ${access.accountId}::uuid AND s.branch_id = ${branchId}::uuid AND s.status = 'COMPLETED' AND s.type = 'SALE'
          AND s.business_date >= ${from}::date AND s.business_date < ${today}::date AND upper(trim(s.currency)) = ${currency}`);
      if (!sales.length) return empty('NO_SALES');
      const sold = new Map<string, number[]>();
      for (const s of sales) spreadSale(sold.get(s.day) ?? sold.set(s.day, new Array(24).fill(0)).get(s.day)!, s.amount, s.opened, s.sold);

      const byDay = new Map<string, typeof sales>();
      for (const s of sales) (byDay.get(s.day) ?? byDay.set(s.day, []).get(s.day)!).push(s);

      const windows: BranchDayWindow[] = [];
      for (const day of sold.keys()) {
        const start = zonedInstant(day, shift, tz).getTime();
        for (let h = 0; h < 24; h++) windows.push({ branchId, key: `${day}|${h}`, day: new Date(`${day}T00:00:00.000Z`), start: new Date(start + h * HOUR), end: new Date(start + (h + 1) * HOUR) });
      }
      const lo = zonedInstant(from, shift, tz);
      const hi = zonedInstant(today, shift, tz);
      const records = await tx.attendanceRecord.findMany({
        where: { branchId, clockInAt: { lt: hi }, OR: [{ clockOutAt: null }, { clockOutAt: { gt: lo } }] },
        select: { membershipId: true, branchId: true, clockInAt: true, clockOutAt: true, clockOutMissing: true, breaks: BREAK_SELECT },
      });
      const shifts = await tx.shift.findMany({ where: { branchId, startsAt: { lt: hi }, endsAt: { gt: lo } }, select: { membershipId: true, branchId: true, startsAt: true, endsAt: true } });
      const people = [...new Set([...records, ...shifts].map((r) => r.membershipId))];
      if (!people.length) return empty('NO_STAFF');
      const book = new RateBook(await tx.memberPayRate.findMany({ where: { membershipId: { in: people } }, select: { membershipId: true, payType: true, amount: true, monthlyHours: true, effectiveFrom: true } }));
      const labor = laborByPersonDay(windows, records, shifts, book, now).rows;
      const clocked = new Set(labor.filter((r) => r.minutes > 0).map((r) => r.day.slice(0, 10)));

      const days = new Map<string, HourDay>();
      const monthly = new Map<string, number[]>();
      const missing = new Set<string>();
      const planned = new Set<string>();
      for (const r of labor) {
        const [day, h] = [r.day.slice(0, 10), Number(r.day.slice(11))];
        // Giriş çıkış tutulmayan günde plan sayılır.
        const real = clocked.has(day);
        const minutes = real ? r.minutes : r.plannedMinutes;
        if (!minutes || sold.get(day)!.filter((v) => v > 0).length < MIN_SALE_HOURS) continue;
        if (!real) planned.add(day);
        const d = days.get(day) ?? days.set(day, { weekday: isoWeekday(day), sales: sold.get(day)!, open: openMinutes(byDay.get(day)!), cost: new Array(24).fill(0), minutes: new Array(24).fill(0), paidMinutes: new Array(24).fill(0) }).get(day)!;
        d.minutes[h] += minutes;
        const rate = book.on(r.membershipId, new Date(`${day}T00:00:00.000Z`));
        if (!rate) {
          missing.add(r.membershipId);
          continue;
        }
        const cost = real ? r.cost : r.plannedCost;
        d.paidMinutes[h] += minutes;
        d.cost[h] += cost;
        if (rate.payType === 'MONTHLY') (monthly.get(day) ?? monthly.set(day, new Array(24).fill(0)).get(day)!)[h] += cost;
      }
      const list = [...days.values()];
      const status: Status = !list.length ? (clocked.size || labor.length ? 'FEW_DAYS' : 'NO_STAFF') : list.every((d) => d.cost.every((c) => !c)) ? 'NO_RATES' : enoughDays(list) ? 'OK' : 'FEW_DAYS';
      return { ...head, status, days: list, planned: planned.size, missing: missing.size, monthly: [...monthly].map(([day, cost]) => ({ weekday: isoWeekday(day), cost })) };
    });

    // Satıştan kalan: malzeme gibi ciroyla artan giderin payı, başabaş hesabıyla aynı aylardan.
    const keep = base.status === 'OK' && base.financeVisible ? await this.keep(access, branchId) : null;
    const items = base.status === 'OK' ? weakHours(base.days, keep ?? 1) : [];
    let cost = 0;
    let fixed = 0;
    for (const i of items) {
      const over = (list: { weekday: number; cost: number[] }[]) => list.filter((d) => i.weekdays.includes(d.weekday)).reduce((a, d) => a + d.cost.slice(i.from, i.to).reduce((x, y) => x + y, 0), 0);
      cost += over(base.days);
      fixed += over(base.monthly);
    }
    const clock = (h: number) => (base.shift + h * 60) % 1440;
    return {
      branchId,
      weeks: WEEKS,
      from: base.from,
      to: base.to,
      currency: base.currency,
      status: base.status,
      /** 100 birim satıştan malzeme ve benzeri gidere giden; bilinmiyorsa boş ve düşülmez. */
      materialPct: keep === null ? null : Math.round((1 - keep) * 1000) / 10,
      days: base.days.length,
      plannedDays: base.planned,
      missingRates: base.missing,
      /** Bulunan saatlerdeki maliyetin aylık ücretlilere ait payı. */
      monthlyPct: cost ? Math.round((fixed / cost) * 100) : 0,
      weeklyGap: items.reduce((a, i) => a + i.weeklyGap, 0),
      items: items.map(({ from, to, ...i }) => ({ ...i, startMinute: clock(from), endMinute: clock(to) })),
    };
  }

  private async keep(access: Access, branchId: string): Promise<number | null> {
    const { basis } = await this.finance.breakEven(access, { branchId }, false);
    const keep = basis.revenue > 0 && basis.variable > 0 ? 1 - basis.variable / basis.revenue : 0;
    return keep > 0 ? keep : null;
  }
}
