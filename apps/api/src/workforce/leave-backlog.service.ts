/**
 * Birikmiş yıllık izin: kim kullanmalı, kalan iznin işverene yaklaşık maliyeti ve izne
 * çıkmak için uygun tarih (docs/sozlesme/birikmis-izin.md). Yalnız okur.
 *
 * Yetki: liste LEAVE_APPROVE ya da LEAVE_MANAGE; tutar kişiyi kapsayan
 * PAYROLL_VIEW; geçen yılın yoğunluğu şubeyi kapsayan SALES_VIEW.
 */
import { ForbiddenException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { Access } from '../access/access';
import { PrismaService, Tx } from '../db/prisma.service';
import { hourlyCost, RateBook } from '../payroll/cost';
import { backlogOf, byUrgency, historyUnknown, HORIZON_DAYS, leaveLeft, PlanPerson, ratioFrom, suggestWindows } from './leave-backlog';
import { balancesFor, calendarFor, loadConditionVersions, loadHolidays, loadLeaveConfig, loadPeopleBase, loadWeeklyOffMarks } from './leave-data';
import { addDays, conditionOn, dayDate, eachDay, isoDay } from './leave-terms';
import { dayIn } from './dates';
import { activeBranches, coversPerson, expandUnits } from './workplace';

/** Geçen yılın aynı haftanın günü: 52 hafta. */
const YEAR_BACK = 364;
/** Öneri ufkunun sonunda başlayan izin bu kadar gün daha sürebilir. */
const TAIL_DAYS = 45;

@Injectable()
export class LeaveBacklogService {
  constructor(private readonly db: PrismaService) {}

  async list(access: Access, branchId?: string, now = new Date()) {
    const perms = ['LEAVE_APPROVE', 'LEAVE_MANAGE'];
    if (!perms.some((p) => access.has(p))) throw new ForbiddenException('İzin bakiyelerini görme yetkiniz yok.');
    return this.db.run(access, async (tx) => {
      const branches = await activeBranches(tx);
      const today = dayIn(now, branches[0]?.timezone ?? 'Europe/Istanbul');
      const members = (await tx.membership.findMany({
        where: { status: 'ACTIVE' },
        select: { id: true, hiredOn: true, createdAt: true, roleId: true, user: { select: { fullName: true } }, units: { select: { businessId: true, branchId: true } } },
      })).map((m) => ({ ...m, wp: expandUnits(m.units, branches) }));
      const visible = members.filter((m) => perms.some((p) => access.has(p) && coversPerson(access, p, m.wp)) && (!branchId || m.wp.branches.some((b) => b.id === branchId)));
      const cfg = await loadLeaveConfig(tx);
      const balances = await balancesFor(tx, visible, today, cfg);
      const recorded = new Set((await tx.leaveBalanceAdjustment.findMany({ where: { membershipId: { in: visible.map((m) => m.id) } }, select: { membershipId: true }, distinct: ['membershipId'] })).map((a) => a.membershipId));
      const before = await tx.leaveRequest.groupBy({ by: ['membershipId'], where: { membershipId: { in: visible.map((m) => m.id) }, type: 'ANNUAL', status: 'APPROVED' }, _min: { startDate: true } });
      const addedOn = new Map(visible.map((m) => [m.id, isoDay(m.createdAt)]));
      for (const l of before) if (isoDay(l._min.startDate!) < addedOn.get(l.membershipId)!) recorded.add(l.membershipId);
      // Uygulamadan önce kullandığı izin bilinmeyen kişi birikmiş sayılmaz, ayrı söylenir.
      const unknown = visible.filter((m) => historyUnknown(balances.get(m.id)!, addedOn.get(m.id)!, recorded.has(m.id)));
      const sure = visible.filter((m) => !unknown.includes(m));
      const asks = sure
        .flatMap((m) => {
          const backlog = backlogOf(balances.get(m.id)!, today, cfg.policy.maxCarryDays);
          return backlog ? [{ id: m.id, m, backlog }] : [];
        })
        .sort((a, b) => byUrgency(a.backlog, b.backlog) || a.m.user.fullName.localeCompare(b.m.user.fullName, 'tr'));

      // Kalan iznin karşılığı: ücreti görülen bütün kişiler, yalnız listelenenler değil.
      const priced = sure.filter((m) => access.has('PAYROLL_VIEW') && coversPerson(access, 'PAYROLL_VIEW', m.wp) && (leaveLeft(balances.get(m.id)!)?.free ?? 0) > 0);
      const ids = [...new Set([...asks.map((a) => a.id), ...priced.map((m) => m.id)])];
      const versions = await loadConditionVersions(tx, ids);
      const rates = new RateBook(priced.length ? await tx.memberPayRate.findMany({ where: { membershipId: { in: priced.map((m) => m.id) }, effectiveFrom: { lte: dayDate(today) } } }) : []);
      const debt = new Map<string, number | null>();
      for (const m of priced) {
        const rate = rates.on(m.id, dayDate(today));
        // Aylıkta bir günlük ücret ayın otuzda biridir; saatlikte günlük çalışma süresi kadar saat.
        const day = !rate ? null : rate.payType === 'MONTHLY' ? rate.amount / 30 : (hourlyCost(rate) * conditionOn(versions.get(m.id) ?? [], today, cfg.policy).dailyMinutes) / 60;
        debt.set(m.id, day === null ? null : Math.round(day * leaveLeft(balances.get(m.id)!)!.free));
      }
      const known = [...debt.values()].filter((v): v is number => v !== null);

      const windows = asks.length ? await this.windows(tx, access, today, asks, members, versions, cfg) : new Map();
      return {
        today,
        maxCarryDays: cfg.policy.maxCarryDays,
        rows: asks.map(({ m, backlog }) => ({
          membershipId: m.id,
          personName: m.user.fullName,
          branchNames: m.wp.all ? [] : m.wp.branches.map((b) => b.name),
          ...backlog,
          cost: debt.get(m.id) ?? null,
          window: windows.get(m.id) ?? null,
          canAssign: access.has('LEAVE_MANAGE') && coversPerson(access, 'LEAVE_MANAGE', m.wp) && (m.id !== access.membershipId || access.isOwner),
        })),
        unknown: unknown.map((m) => ({ membershipId: m.id, personName: m.user.fullName })).sort((a, b) => a.personName.localeCompare(b.personName, 'tr')),
        // Kalan iznin işverene maliyeti (ücret kaydı primler dahil tutulur); kimsenin ücreti görülmüyorsa null.
        debt: priced.length ? { amount: known.reduce((a, b) => a + b, 0), people: known.length, noRate: debt.size - known.length } : null,
      };
    });
  }

  private async windows(
    tx: Tx,
    access: Access,
    today: string,
    asks: { id: string; m: { wp: { branches: { id: string; businessId: string }[] } }; backlog: Parameters<typeof suggestWindows>[0]['asks'][number]['backlog'] }[],
    members: { id: string; roleId: string; wp: { branches: { id: string }[] } }[],
    versions: Awaited<ReturnType<typeof loadConditionVersions>>,
    cfg: Awaited<ReturnType<typeof loadLeaveConfig>>,
  ) {
    const to = addDays(today, HORIZON_DAYS + TAIL_DAYS);
    const ids = asks.map((a) => a.id);
    const [leaves, bases, marks] = await Promise.all([
      tx.leaveRequest.findMany({
        where: { status: { in: ['APPROVED', 'PENDING'] }, endDate: { gte: dayDate(today) }, startDate: { lte: dayDate(to) } },
        select: { membershipId: true, startDate: true, endDate: true, startMinute: true },
      }),
      loadPeopleBase(tx, ids),
      loadWeeklyOffMarks(tx, ids, today, to),
    ]);
    const holidays = await loadHolidays(tx, [...new Set([...bases.values()].flatMap((b) => b.businessIds))], today, to);
    const people = new Map<string, PlanPerson>(
      members.map((m) => {
        const base = bases.get(m.id);
        const calendar = base
          ? calendarFor(base, conditionOn(versions.get(m.id) ?? [], today, cfg.policy), holidays, marks.get(m.id) ?? new Set(), cfg.policy)
          : { offWeekdays: [], weeklyOffMarks: new Set<string>(), holidays: new Map<string, string>(), excludeHolidays: false };
        return [m.id, { id: m.id, roleId: m.roleId, branchIds: m.wp.branches.map((b) => b.id), calendar }];
      }),
    );
    // Geçen yılın aynı dönemi; ciroyu göremeyen kişiye yoğunluk söylenmez.
    const period = eachDay(addDays(today, -YEAR_BACK), addDays(to, -YEAR_BACK));
    const wanted = [...new Map(asks.flatMap((a) => a.m.wp.branches).map((b) => [b.id, b])).values()].filter((b) => access.coversBranch('SALES_VIEW', b)).map((b) => b.id);
    const sold = new Map<string, Map<string, number>>(wanted.map((id) => [id, new Map()]));
    if (wanted.length) {
      const rows = await tx.$queryRaw<{ branch: string; day: string; net: number }[]>(Prisma.sql`
        SELECT branch_id::text AS branch, to_char(business_date, 'YYYY-MM-DD') AS day,
          SUM((CASE WHEN type = 'RETURN' THEN -1 ELSE 1 END) * (total - non_revenue_total))::float8 AS net
        FROM sales
        WHERE branch_id IN (${Prisma.join(wanted.map((id) => Prisma.sql`${id}::uuid`))}) AND status = 'COMPLETED'
          AND business_date BETWEEN ${period[0]}::date AND ${period[period.length - 1]}::date
        GROUP BY 1, 2`);
      for (const r of rows) sold.get(r.branch)?.set(r.day, r.net);
    }
    const daily = new Map<string, Map<string, number> | null>();
    const dailyOf = (branchIds: readonly string[]) => {
      const key = branchIds.join();
      if (!daily.has(key)) {
        const maps = branchIds.map((id) => sold.get(id));
        daily.set(key, maps.length && maps.every((m) => m) ? new Map(period.map((d) => [d, maps.reduce((s, m) => s + (m!.get(d) ?? 0), 0)])) : null);
      }
      return daily.get(key)!;
    };
    return suggestWindows({
      today,
      asks,
      people,
      away: leaves.map((l) => ({ membershipId: l.membershipId, from: isoDay(l.startDate), to: isoDay(l.endDate), hourly: l.startMinute !== null })),
      salesRatio: (branchIds, from, until) => {
        const map = dailyOf(branchIds);
        return map && ratioFrom(map, eachDay(addDays(from, -YEAR_BACK), addDays(until, -YEAR_BACK)), period);
      },
    });
  }
}
