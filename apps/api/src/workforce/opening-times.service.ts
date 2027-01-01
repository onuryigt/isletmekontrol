/**
 * Yazılı çalışma saatinden geç açılan ya da erken kapanan şubeler (docs/sozlesme/acilis-saati.md).
 * Son dört hafta değerlendirilir, önceki dört hafta yalnız satış kıyası içindir. Yalnız okur.
 */
import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { Access } from '../access/access';
import { addDays, localClock, openSpan, zonedInstant } from '../common/clock';
import { Tx, PrismaService } from '../db/prisma.service';
import { currencyCode } from '../sales/currency';
import { loadHolidayCalendar } from '../settings/holiday-calendar';
import { resolveDay } from '../settings/holiday-hours';
import { crossesMidnightDay } from '../settings/working-hours';
import { type EdgeDay, type EdgeIssue, edgeIssues } from './opening-times';

const DAYS = 28;
const MINUTE = 60_000;
/** Zamanlar saat dilimsiz, UTC saklanır. */
const utc = (d: Date) => d.toISOString().slice(0, -1);

@Injectable()
export class OpeningTimesService {
  constructor(private readonly db: PrismaService) {}

  async find(access: Access, branchId?: string, now = new Date()) {
    return this.db.run(access, async (tx) => {
      const all = await tx.branch.findMany({
        where: { archivedAt: null, ...(branchId ? { id: branchId } : {}) },
        select: {
          id: true, name: true, businessId: true, timezone: true, business: { select: { timezone: true, currency: true } },
          salesTarget: { select: { openHour: true, closeHour: true, updatedAt: true } },
        },
        orderBy: { name: 'asc' },
      });
      const mine = all.filter((b) => access.coversBranch('ATTENDANCE_VIEW', b));
      const since = new Date(now.getTime() - (2 * DAYS + 2) * 1440 * MINUTE);
      // Giriş çıkış tutmayan şube baştan elenir.
      const used = new Set((await tx.attendanceRecord.groupBy({ by: ['branchId'], where: { branchId: { in: mine.map((b) => b.id) }, clockInAt: { gte: since } } })).map((g) => g.branchId));
      const branches = mine.filter((b) => used.has(b.id)).map((b) => ({ ...b, tz: b.timezone ?? b.business.timezone }));
      if (!branches.length) return { days: DAYS, items: [] };
      const ids = branches.map((b) => b.id);

      const [records, shifts, drawers, sales] = [
        await tx.attendanceRecord.findMany({ where: { branchId: { in: ids }, clockInAt: { gte: since } }, select: { branchId: true, clockInAt: true, clockOutAt: true, clockOutMissing: true } }),
        await tx.shift.findMany({ where: { branchId: { in: ids }, startsAt: { gte: since, lt: now } }, select: { branchId: true, startsAt: true, endsAt: true } }),
        await tx.posDrawerSession.findMany({ where: { branchId: { in: ids }, openedAt: { gte: since } }, select: { branchId: true, openedAt: true, closedAt: true } }),
        await tx.$queryRaw<{ branchId: string; first: Date; last: Date }[]>(Prisma.sql`
          SELECT s.branch_id::text AS "branchId", min(least(s.opened_at, s.sold_at)) AS first, max(s.sold_at) AS last
          FROM sales s WHERE s.branch_id IN (${Prisma.join(ids.map((id) => Prisma.sql`${id}::uuid`))}) AND s.status = 'COMPLETED' AND s.type = 'SALE'
            AND s.business_date >= ${since.toISOString().slice(0, 10)}::date
          GROUP BY s.branch_id, s.business_date`),
      ];
      const hours = await tx.branchWorkingHours.findMany({ where: { branchId: { in: ids } }, select: { branchId: true, weekday: true, updatedAt: true } });
      const group = <T extends { branchId: string }>(rows: T[]) => {
        const m = new Map<string, T[]>();
        for (const r of rows) (m.get(r.branchId) ?? m.set(r.branchId, []).get(r.branchId)!).push(r);
        return (id: string) => m.get(id) ?? [];
      };
      const [recordsOf, shiftsOf, drawersOf, salesOf, hoursOf] = [group(records), group(shifts), group(drawers), group(sales), group(hours)];

      const items: { branchId: string; branchName: string; currency: string | null; canEditHours: boolean; targetHours: { open: number; close: number } | null; issues: (Omit<EdgeIssue, 'gaps'> & { lost: { amount: number; days: number } | null })[] }[] = [];
      for (const b of branches) {
        const today = localClock(now, b.tz).day;
        const [start, from, to] = [addDays(today, -2 * DAYS), addDays(today, -DAYS), addDays(today, -1)];
        const cal = await loadHolidayCalendar(tx, b, start, to);
        // Haftalık saat girilmemişse ciro hedefindeki saat; o da yoksa kıyas yapılamaz.
        const fromTarget = cal.week.length !== 7;
        // Saat değiştiyse önceki günler yeni saate göre yargılanmaz; eski saat bilinmez.
        const changedOn = new Map(hoursOf(b.id).map((h) => [h.weekday, localClock(h.updatedAt, b.tz).day]));
        if (fromTarget) {
          if (!b.salesTarget) continue;
          for (let w = 0; w < 7; w++) changedOn.set(w, localClock(b.salesTarget.updatedAt, b.tz).day);
          const span = openSpan(b.salesTarget);
          cal.week = [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, closed: false, openMinute: span.open, closeMinute: span.close % 1440 }));
        }
        /** Kaydın yerel gününe göre dakikası; komşu günler bir tam gün kaydırılarak bakılır. */
        const place = <T>(rows: T[], at: (r: T) => Date) => {
          const m = new Map<string, { base: number; r: T }[]>();
          for (const r of rows) {
            const { day } = localClock(at(r), b.tz);
            (m.get(day) ?? m.set(day, []).get(day)!).push({ base: zonedInstant(day, 0, b.tz).getTime(), r });
          }
          return m;
        };
        const stays = place(recordsOf(b.id), (r) => r.clockInAt);
        const plans = place(shiftsOf(b.id), (r) => r.startsAt);
        const marks = place([...drawersOf(b.id).flatMap((d) => [d.openedAt, d.closedAt]), ...salesOf(b.id).flatMap((s) => [s.first, s.last])].filter((x): x is Date => !!x), (x) => x);
        const days: EdgeDay[] = [];
        for (let day = start; day <= to; day = addDays(day, 1)) {
          const r = resolveDay(day, cal);
          if (r.closed || day <= (changedOn.get(r.weekday) ?? '')) continue;
          const close = r.closeMinute + (crossesMidnightDay(r) ? 1440 : 0);
          // Kapanışı henüz geçmemiş gün bitince değerlendirilir.
          if (zonedInstant(day, 0, b.tz).getTime() + (close + 60) * MINUTE > now.getTime()) continue;
          const near = <T, U>(m: Map<string, { base: number; r: T }[]>, f: (r: T, minute: (d: Date) => number) => U) =>
            [-1, 0, 1].flatMap((n) => (m.get(addDays(day, n)) ?? []).map((x) => f(x.r, (d) => n * 1440 + (d.getTime() - x.base) / MINUTE)));
          days.push({
            day,
            weekday: r.weekday,
            open: r.openMinute,
            close,
            stays: near(stays, (s, m) => ({ in: m(s.clockInAt), out: s.clockOutAt && !s.clockOutMissing ? m(s.clockOutAt) : null })),
            marks: near(marks, (x, m) => m(x)),
            shifts: near(plans, (s, m) => ({ from: m(s.startsAt), to: m(s.endsAt) })).filter((s) => s.from < close && s.to > r.openMinute),
          });
        }
        const issues = edgeIssues(days, from);
        if (!issues.length) continue;
        const currency = currencyCode(b.business.currency);
        const seesSales = access.coversBranch('SALES_VIEW', b);
        items.push({
          branchId: b.id,
          branchName: b.name,
          currency: seesSales ? currency : null,
          canEditHours: access.coversBranch('BRANCH_UPDATE', b),
          targetHours: fromTarget ? { open: cal.week[0].openMinute, close: cal.week[0].closeMinute } : null,
          issues: await Promise.all(issues.map(async ({ gaps, ...i }) => ({ ...i, lost: seesSales ? await this.lost(tx, b.id, b.tz, currency, gaps) : null }))),
        });
      }
      const weight = (i: (typeof items)[number]) => i.issues.reduce((a, x) => a + x.times * x.minutes, 0);
      return { days: DAYS, items: items.sort((a, b) => weight(b) - weight(a) || a.branchName.localeCompare(b.branchName, 'tr')) };
    });
  }

  /** O dakikalarda, haftanın aynı gününde şube açıkken yapılan satışın ortalaması. Kıyası olmayan gün sayılmaz. */
  private async lost(tx: Tx, branchId: string, tz: string, currency: string, gaps: EdgeIssue['gaps']) {
    const rows = gaps.flatMap((g, i) => g.peers.map((p) => Prisma.sql`(${i}::int, ${utc(zonedInstant(p, g.from, tz))}::timestamp, ${utc(zonedInstant(p, g.to, tz))}::timestamp)`));
    if (!rows.length) return null;
    const sums = await tx.$queryRaw<{ amount: number }[]>(Prisma.sql`
      SELECT (SUM(COALESCE((
          SELECT SUM(s.total - s.non_revenue_total) FROM sales s
          WHERE s.branch_id = ${branchId}::uuid AND s.status = 'COMPLETED' AND s.type = 'SALE' AND upper(trim(s.currency)) = ${currency}
            AND s.sold_at >= g.a AND s.sold_at < g.b + interval '6 hours' AND COALESCE(s.opened_at, s.sold_at) >= g.a AND COALESCE(s.opened_at, s.sold_at) < g.b
        ), 0)) / COUNT(*))::float8 AS amount
      FROM (VALUES ${Prisma.join(rows)}) AS g(i, a, b) GROUP BY g.i`);
    const amount = Math.round(sums.reduce((a, s) => a + s.amount, 0));
    return amount > 0 ? { amount, days: sums.length } : null;
  }
}
