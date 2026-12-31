/**
 * Vardiya planının haftalık özeti.
 *
 * Plan tablosunun yanında yöneticinin karar vermesi için gereken her şey tek
 * istekte gelir:
 *  - O haftaki izinler (onaylı ve onay bekleyen), gün gün.
 *  - Kişi başına haftalık planlı saat: bütün şubelerdeki vardiyalar sayılır,
 *    işletmenin haftalık sınırıyla (varsayılan 45 saat) karşılaştırılır.
 *  - Gün başına planlı saat, kişi sayısı ve saat saat kaç kişinin işte olduğu.
 *  - Planlanan personel maliyeti (yalnız PAYROLL_VIEW ile).
 *  - Beklenen ciro: son 4 haftanın aynı günlerinin ortalaması, saat saat
 *    (yalnız SALES_VIEW ile). Satış olmayan günler ortalamaya girmez.
 *
 * Yetki: SHIFT_MANAGE ile şubeyi kapsamak gerekir.
 */
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { Access } from '../access/access';
import { zonedInstant } from '../common/clock';
import { currencyCode } from '../sales/currency';
import { PrismaService } from '../db/prisma.service';
import { BranchDayWindow, costRatio, laborByPersonDay, RateBook } from '../payroll/cost';
import { addDays, isoWeekday, localParts } from './availability';
import { DAY, parseDay } from './dates';
import { ShiftWeekSummaryQueryDto } from './dto';
import { weeklyLimitOf } from './shift-issues';
import { businessLimitsOf, loadEffectiveLimits } from './planning-limits';
import { calendarFor, loadConditionVersions, loadHolidays, loadLeaveConfig, loadPeopleBase, loadWeeklyOffMarks } from './leave-data';
import { clockText, conditionOn, LeaveTypeKey, offReason } from './leave-terms';
import { activeBranches, branchTimeZone, expandUnits } from './workplace';

/** Beklenen ciro için geriye bakılan hafta sayısı. */
export const LOOKBACK_WEEKS = 4;
/** Bir saatte en az bu kadar dakika çalışan kişi o saatte "işte" sayılır. */
const COVER_MINUTES = 30;

const num = (v: unknown) => Number(v ?? 0);

export interface WeekLeave {
  id: string;
  membershipId: string;
  personName: string;
  type: string;
  status: 'APPROVED' | 'PENDING';
  startDate: string;
  endDate: string;
  /** Bu haftaya düşen günler. */
  days: string[];
  /** 40. aşama: saatlik izin saatleri, ücretli mi, yönetici mi atadı. */
  startTime: string | null;
  endTime: string | null;
  paid: boolean;
  assigned: boolean;
  workDays: number | null;
}

/** Kişinin haftadaki izin günü: hafta tatili (sabit ya da işaretli) ya da resmi tatil. */
export interface WeekOffDay {
  membershipId: string;
  day: string;
  reason: 'REST' | 'WEEKLY_OFF' | 'HOLIDAY';
  /** İşaretli hafta tatilinin kimliği (kaldırmak için). */
  weeklyOffId: string | null;
  name?: string;
}

export interface WeekPerson {
  membershipId: string;
  personName: string;
  /** Bu şubedeki planlı dakika. */
  branchMinutes: number;
  /** Bütün şubelerdeki planlı dakika (haftalık sınır bununla ölçülür). */
  weekMinutes: number;
  shiftCount: number;
  overLimit: boolean;
  /** Kişinin haftalık sınırı (dakika): kişi/rol sınırı ya da işletmenin normal çalışması (56. aşama). */
  limitMinutes: number | null;
  limitSource: 'PERSON' | 'ROLE' | 'BUSINESS';
  /** Haftalık hedef süre (dakika); tanımlı değilse null ("Hedef yok"). */
  targetMinutes: number | null;
  workMode: 'FULL_TIME' | 'PART_TIME' | 'ON_CALL' | null;
}

export interface WeekDay {
  date: string;
  weekday: number;
  plannedMinutes: number;
  people: number;
  /** Önceki günün vardiyası yazılmış mı: gece yarısından sonrasını o gün doldurur. */
  previousPlanned: boolean;
  /** 0..23: o saatte en az yarım saat işte olan kişi sayısı. */
  coverage: number[];
  /** Planlanan personel maliyeti (kuruş); yetki yoksa null. */
  plannedCost: number | null;
  /** Beklenen net ciro (kuruş); yetki ya da geçmiş yoksa null. */
  expectedNet: number | null;
  /** 0..23 beklenen net ciro; yoksa null. */
  expectedHours: number[] | null;
  /** Ortalamaya giren gün sayısı (0..4). */
  basisDays: number;
  /** Planlanan maliyet / beklenen ciro (%). */
  ratio: number | null;
}

@Injectable()
export class ShiftWeekSummaryService {
  constructor(private readonly db: PrismaService) {}

  async summary(access: Access, q: ShiftWeekSummaryQueryDto) {
    if (!parseDay(q.weekStart) || isoWeekday(q.weekStart) !== 1) throw new BadRequestException('Hafta Pazartesi günüyle başlamalı.');
    return this.db.run(access, async (tx) => {
      const branch = await tx.branch.findUnique({
        where: { id: q.branchId },
        include: { business: { select: { timezone: true, currency: true } } },
      });
      if (!branch || !access.coversBranch('SHIFT_MANAGE', branch)) throw new NotFoundException('Şube bulunamadı.');
      const tz = branchTimeZone(branch);
      const dates = Array.from({ length: 7 }, (_, i) => addDays(q.weekStart, i));
      const weekFrom = zonedInstant(q.weekStart, 0, tz);
      const weekTo = zonedInstant(addDays(q.weekStart, 7), 0, tz);
      const dayStart = dates.map((d) => zonedInstant(d, 0, tz));
      const dayEnd = dates.map((d) => zonedInstant(addDays(d, 1), 0, tz));
      const indexOf = (instant: Date) => dates.indexOf(localParts(instant, tz).day);

      // Bu şubenin vardiyaları (haftaya başladığı günle girer).
      const shifts = (
        await tx.shift.findMany({
          where: { branchId: branch.id, startsAt: { gte: weekFrom, lt: weekTo } },
          select: { id: true, membershipId: true, branchId: true, startsAt: true, endsAt: true, membership: { select: { user: { select: { fullName: true } } } } },
          orderBy: { startsAt: 'asc' },
        })
      ).filter((s) => indexOf(s.startsAt) >= 0);

      // Pazartesinin ilk saatleri pazar gecesi başlayan vardiyanındır; o vardiya haftanın toplamına girmez.
      const eve = await tx.shift.findMany({
        where: { branchId: branch.id, startsAt: { gte: zonedInstant(addDays(q.weekStart, -1), 0, tz), lt: weekFrom } },
        select: { startsAt: true, endsAt: true },
      });

      // Şubede çalışan aktif kişiler ve vardiyası olanlar.
      const branches = await activeBranches(tx);
      const members = await tx.membership.findMany({
        where: { status: 'ACTIVE' },
        select: { id: true, user: { select: { fullName: true } }, units: { select: { businessId: true, branchId: true } } },
      });
      const names = new Map<string, string>();
      for (const m of members) {
        if (expandUnits(m.units, branches).branches.some((b) => b.id === branch.id)) names.set(m.id, m.user.fullName);
      }
      for (const s of shifts) if (!names.has(s.membershipId)) names.set(s.membershipId, s.membership.user.fullName);
      const ids = [...names.keys()];

      // Kişilerin bu haftaki bütün vardiyaları (her şubede).
      const allShifts = ids.length
        ? (
            await tx.shift.findMany({
              where: { membershipId: { in: ids }, startsAt: { gte: new Date(weekFrom.getTime() - DAY), lt: new Date(weekTo.getTime() + DAY) } },
              select: { membershipId: true, startsAt: true, endsAt: true },
            })
          ).filter((s) => indexOf(s.startsAt) >= 0)
        : [];
      const limit = await weeklyLimitOf(tx, branch.businessId);
      // Kişi ve rol planlama sınırları (56. aşama): haftalık hedef ve kişiye özel üst sınır.
      const personLimits = await loadEffectiveLimits(tx, ids, await businessLimitsOf(tx, branch.businessId));
      const minutes = (s: { startsAt: Date; endsAt: Date }) => Math.round((s.endsAt.getTime() - s.startsAt.getTime()) / 60_000);
      const people: WeekPerson[] = ids
        .map((id) => {
          const mine = shifts.filter((s) => s.membershipId === id);
          const weekMinutes = allShifts.filter((s) => s.membershipId === id).reduce((a, s) => a + minutes(s), 0);
          const lim = personLimits.get(id);
          const personLimit = lim?.weeklyMaxMinutes.value ?? limit;
          return {
            membershipId: id,
            personName: names.get(id)!,
            branchMinutes: mine.reduce((a, s) => a + minutes(s), 0),
            weekMinutes,
            shiftCount: mine.length,
            overLimit: personLimit !== null && weekMinutes > personLimit,
            limitMinutes: personLimit,
            limitSource: lim?.weeklyMaxMinutes.source ?? 'BUSINESS',
            targetMinutes: lim?.weeklyTargetMinutes.value ?? null,
            workMode: lim?.workMode.value ?? null,
          };
        })
        .sort((a, b) => a.personName.localeCompare(b.personName, 'tr'));

      // İzinler: onaylı ve bekleyen, haftayla kesişenler.
      const leaveRows = ids.length
        ? await tx.leaveRequest.findMany({
            where: {
              membershipId: { in: ids },
              status: { in: ['APPROVED', 'PENDING'] },
              startDate: { lte: new Date(`${dates[6]}T00:00:00.000Z`) },
              endDate: { gte: new Date(`${dates[0]}T00:00:00.000Z`) },
            },
            orderBy: [{ startDate: 'asc' }],
          })
        : [];
      const iso = (d: Date) => d.toISOString().slice(0, 10);
      const leaveConfig = await loadLeaveConfig(tx);
      const leaves: WeekLeave[] = leaveRows.map((l) => ({
        id: l.id,
        membershipId: l.membershipId,
        personName: names.get(l.membershipId)!,
        type: l.type,
        status: l.status as 'APPROVED' | 'PENDING',
        startDate: iso(l.startDate),
        endDate: iso(l.endDate),
        days: dates.filter((d) => d >= iso(l.startDate) && d <= iso(l.endDate)),
        startTime: l.startMinute !== null ? clockText(l.startMinute) : null,
        endTime: l.endMinute !== null ? clockText(l.endMinute) : null,
        paid: leaveConfig.types[l.type as LeaveTypeKey]?.paid ?? false,
        assigned: !!l.assignedById,
        workDays: l.workDays,
      }));

      // 40. aşama: kişilerin hafta tatili (sabit ya da işaretli) ve resmi tatil günleri.
      const offDays: WeekOffDay[] = [];
      if (ids.length) {
        const [bases, versions, marks, markRows] = await Promise.all([
          loadPeopleBase(tx, ids),
          loadConditionVersions(tx, ids),
          loadWeeklyOffMarks(tx, ids, dates[0], dates[6]),
          tx.weeklyOffDay.findMany({
            where: { membershipId: { in: ids }, day: { gte: new Date(`${dates[0]}T00:00:00.000Z`), lte: new Date(`${dates[6]}T00:00:00.000Z`) } },
            select: { id: true, membershipId: true, day: true },
          }),
        ]);
        const holidays = await loadHolidays(tx, [...new Set([...bases.values()].flatMap((b) => b.businessIds))], dates[0], dates[6]);
        for (const id of ids) {
          for (const d of dates) {
            const cal = calendarFor(bases.get(id)!, conditionOn(versions.get(id) ?? [], d, leaveConfig.policy), holidays, marks.get(id) ?? new Set(), { ...leaveConfig.policy, excludeHolidays: true });
            const reason = offReason(d, cal);
            if (!reason) continue;
            const mark = markRows.find((m) => m.membershipId === id && iso(m.day) === d);
            offDays.push({ membershipId: id, day: d, reason, weeklyOffId: mark?.id ?? null, ...(reason === 'HOLIDAY' ? { name: cal.holidays.get(d) } : {}) });
          }
        }
      }

      // Planlanan maliyet: yalnız personel maliyetini görebilene.
      const costVisible = access.coversBranch('PAYROLL_VIEW', branch);
      let costs: number[] | null = null;
      let missingRates: { membershipId: string; personName: string }[] = [];
      if (costVisible) {
        const windows: BranchDayWindow[] = dates.map((d, i) => ({ branchId: branch.id, key: d, day: new Date(`${d}T00:00:00.000Z`), start: dayStart[i], end: dayEnd[i] }));
        const peopleIds = [...new Set(shifts.map((s) => s.membershipId))];
        const rates = peopleIds.length
          ? await tx.memberPayRate.findMany({
              where: { membershipId: { in: peopleIds } },
              select: { membershipId: true, payType: true, amount: true, monthlyHours: true, effectiveFrom: true },
            })
          : [];
        const book = new RateBook(rates);
        const labor = laborByPersonDay(windows, [], shifts, book, new Date());
        costs = dates.map((d) => Math.round(labor.rows.filter((r) => r.day === d).reduce((a, r) => a + r.plannedCost, 0)));
        const missing = peopleIds.filter((id) => shifts.some((s) => s.membershipId === id && !book.on(id, new Date(`${localParts(s.startsAt, tz).day}T00:00:00.000Z`))));
        missingRates = missing.map((id) => ({ membershipId: id, personName: names.get(id)! })).sort((a, b) => a.personName.localeCompare(b.personName, 'tr'));
      }

      // Beklenen ciro: son 4 haftanın aynı günleri, saat saat.
      const salesVisible = access.coversBranch('SALES_VIEW', branch);
      const currency = currencyCode(branch.business.currency);
      const others = new Set<string>();
      let history: Map<string, number[]> | null = null;
      if (salesVisible) {
        const from = zonedInstant(addDays(q.weekStart, -7 * LOOKBACK_WEEKS), 0, tz);
        // Bugün bitmedi: yarım satış tam gün sayılırsa ortalama düşer, plan fazla görünür.
        const today = zonedInstant(localParts(new Date(), tz).day, 0, tz);
        const until = today < weekFrom ? today : weekFrom;
        const rows = await tx.$queryRaw<{ day: string; hour: number; currency: string; net: number }[]>(Prisma.sql`
          SELECT to_char((s.sold_at AT TIME ZONE 'UTC') AT TIME ZONE ${tz}, 'YYYY-MM-DD') AS day,
            EXTRACT(HOUR FROM (s.sold_at AT TIME ZONE 'UTC') AT TIME ZONE ${tz})::int AS hour, upper(trim(s.currency)) AS currency,
            COALESCE(SUM((CASE WHEN s.type = 'RETURN' THEN -1 ELSE 1 END) * (s.total - s.non_revenue_total)), 0)::float8 AS net
          FROM sales s
          WHERE s.branch_id = ${branch.id}::uuid AND s.status = 'COMPLETED' AND s.sold_at >= ${from} AND s.sold_at < ${until}
          GROUP BY 1, 2, 3`);
        history = new Map();
        for (const r of rows) {
          // Planlanan maliyet işletmenin birimindedir; beklenen ciro da o birimin satışından gelir.
          if (r.currency !== currency) {
            others.add(r.currency);
            continue;
          }
          const hours = history.get(r.day) ?? new Array(24).fill(0);
          hours[num(r.hour)] += num(r.net);
          history.set(r.day, hours);
        }
      }

      const days: WeekDay[] = dates.map((date, i) => {
        const today = shifts.filter((s) => indexOf(s.startsAt) === i);
        const coverage = new Array(24).fill(0);
        for (let h = 0; h < 24; h++) {
          const a = dayStart[i].getTime() + h * 3_600_000;
          const b = a + 3_600_000;
          // Bu şubenin bütün vardiyaları: gece yarısını geçen dünkü vardiya da sayılır.
          coverage[h] = [...eve, ...shifts].filter((s) => Math.min(s.endsAt.getTime(), b) - Math.max(s.startsAt.getTime(), a) >= COVER_MINUTES * 60_000).length;
        }
        let expectedNet: number | null = null;
        let expectedHours: number[] | null = null;
        let basisDays = 0;
        if (history) {
          const past = Array.from({ length: LOOKBACK_WEEKS }, (_, w) => history!.get(addDays(date, -7 * (w + 1)))).filter((x): x is number[] => !!x);
          basisDays = past.length;
          if (past.length) {
            expectedHours = Array.from({ length: 24 }, (_, h) => Math.round(past.reduce((a, d) => a + d[h], 0) / past.length));
            expectedNet = expectedHours.reduce((a, v) => a + v, 0);
          }
        }
        const plannedCost = costs ? costs[i] : null;
        return {
          date,
          weekday: i + 1,
          plannedMinutes: today.reduce((a, s) => a + minutes(s), 0),
          people: new Set(today.map((s) => s.membershipId)).size,
          previousPlanned: i ? shifts.some((s) => indexOf(s.startsAt) === i - 1) : eve.length > 0,
          coverage,
          plannedCost,
          expectedNet,
          expectedHours,
          basisDays,
          ratio: plannedCost !== null && expectedNet !== null ? costRatio(plannedCost, expectedNet) : null,
        };
      });

      const sum = (f: (d: WeekDay) => number | null) => days.reduce<number | null>((a, d) => (f(d) === null ? a : (a ?? 0) + f(d)!), null);
      const totalCost = costVisible ? (sum((d) => d.plannedCost) ?? 0) : null;
      const totalNet = salesVisible ? sum((d) => d.expectedNet) : null;
      return {
        currency,
        otherCurrencies: [...others].sort(),
        branchId: branch.id,
        weekStart: q.weekStart,
        timeZone: tz,
        weeklyLimitMinutes: limit,
        costVisible,
        salesVisible,
        lookbackWeeks: LOOKBACK_WEEKS,
        people,
        leaves,
        offDays,
        days,
        missingRates,
        totals: {
          plannedMinutes: days.reduce((a, d) => a + d.plannedMinutes, 0),
          plannedCost: totalCost,
          expectedNet: totalNet,
          ratio: totalCost !== null && totalNet !== null ? costRatio(totalCost, totalNet) : null,
          overLimit: people.filter((p) => p.overLimit).length,
        },
      };
    });
  }
}
