/**
 * Personel kartı ve kişi listesi özeti.
 *
 * Personel kartı (`GET /members/:id/profile?month=YYYY-AA`), bir kişinin
 * seçilen aydaki durumunu tek istekte verir. Her bölüm, yetkilinin o kişiyi
 * ilgili izinle kapsayıp kapsamadığına göre gelir ya da null döner:
 *  - Mesai (ATTENDANCE_VIEW): ay boyunca gün gün çalışılan ve planlanan saat,
 *    vardiya sonuçları (zamanında, geç, gelmedi, izinli), dakiklik oranı,
 *    son 6 ayın saatleri, son giriş-çıkışlar ve kişinin şu anki durumu.
 *  - Yaklaşan vardiyalar (SHIFT_VIEW).
 *  - İzinler (LEAVE_APPROVE): yıl içinde kullanılan günler, bekleyen talepler.
 *  - Ücret ve maliyet (PAYROLL_VIEW): geçerli ücret, ayın gerçekleşen ve
 *    planlanan maliyeti.
 *  - Satış (SALES_VIEW): kişiye eşlenmiş satışlar, ekip içindeki sırası, en
 *    çok sattığı ürünler.
 *  - Görevler (TASK_VIEW): ayda tamamlanan, açık ve geciken görevler.
 *
 * Yetkili bir kişiyi kapsasa bile yalnızca kapsadığı şubelerdeki kayıtlar
 * sayılır; kişi kendi kartında kendi izinlerine bakar.
 *
 * Kişi listesi özeti (`GET /members/overview`) her kişi için şu anki durumu
 * ve ayın saat, geç kalma, devamsızlık sayılarını verir (ATTENDANCE_VIEW).
 */
import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { Access } from '../access/access';
import { zonedInstant } from '../common/clock';
import { PrismaService, Tx } from '../db/prisma.service';
import { TEAM_GRACE_MINUTES } from '../overview/team.service';
import { BranchDayWindow, laborByPersonDay, RateBook } from '../payroll/cost';
import { isValidTimeZone } from '../reports/period';
import { evaluateShift, recordsFrom, recordsUntil, ShiftOutcome } from '../reports/punctuality';
import { addDays, localParts } from '../workforce/availability';
import { BREAK_SELECT, recordDurations } from '../workforce/breaks';
import { isForgottenOpen } from '../workforce/open-record';
import { coversPerson, expandUnits } from '../workforce/workplace';
import { MemberMonthQueryDto } from './dto';
import { emailText, loginTypeOf } from './login-type';
import { awayFor, leaveWindow } from '../workforce/leave-rules';

/** Son kaç ayın saatleri gösterilir (seçilen ay dahil). */
export const TREND_MONTHS = 6;
const RECENT_RECORDS = 8;
const UPCOMING_DAYS = 14;
const HOUR = 3_600_000;
const DEFAULT_TZ = 'Europe/Istanbul';

const num = (v: unknown) => Number(v ?? 0);
const iso = (d: Date) => d.toISOString().slice(0, 10);

export type DayStatus = 'ON_TIME' | 'LATE' | 'ABSENT' | 'LEAVE' | 'PLANNED' | 'EXTRA' | 'NONE';
export type NowState = 'WORKING' | 'ON_BREAK' | 'ON_LEAVE' | 'OFF';

interface BranchRow {
  id: string;
  businessId: string;
  name: string;
  businessName: string;
  timezone: string;
  archived: boolean;
}

/** "YYYY-AA" ayına n ay ekler. */
export function addMonths(month: string, n: number): string {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return d.toISOString().slice(0, 7);
}

/** Ayın günleri ("YYYY-AA-GG"). */
export function daysOfMonth(month: string): string[] {
  const [y, m] = month.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return Array.from({ length: last }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`);
}

/**
 * Bir günün vardiya sonuçlarından tek durum: en kötüsü öne çıkar. Vardiya
 * yoksa çalıştıysa EXTRA, izinliyse LEAVE.
 */
export function dayStatus(outcomes: ShiftOutcome[], workedMinutes: number, onLeave: boolean): DayStatus {
  if (outcomes.includes('ABSENT')) return 'ABSENT';
  if (outcomes.includes('LATE')) return 'LATE';
  if (outcomes.includes('ON_TIME')) return 'ON_TIME';
  if (outcomes.includes('ON_LEAVE') || (onLeave && workedMinutes === 0)) return 'LEAVE';
  if (outcomes.includes('PENDING')) return 'PLANNED';
  if (workedMinutes > 0) return 'EXTRA';
  return 'NONE';
}

/** Zamanında / (zamanında + geç + gelmedi), yüzde, bir ondalık. */
export function punctualityPct(onTime: number, late: number, absent: number): number | null {
  const base = onTime + late + absent;
  return base === 0 ? null : Math.round((onTime / base) * 1000) / 10;
}

/** Şu an izinde mi: tam gün izin bugünü kapsıyor ya da saatlik iznin saati sürüyor. */
function onLeaveNow(l: { startDate: Date; endDate: Date; startMinute: number | null; endMinute: number | null }, today: string, now: Date, tz: string): boolean {
  const day = (d: Date) => d.toISOString().slice(0, 10);
  if (l.startMinute === null) return day(l.startDate) <= today && day(l.endDate) >= today;
  const w = leaveWindow(day(l.startDate), day(l.startDate), l, tz);
  return w.from <= now && w.to > now;
}

@Injectable()
export class MemberProfileService {
  constructor(private readonly db: PrismaService) {}

  private async branches(tx: Tx): Promise<BranchRow[]> {
    const rows = await tx.branch.findMany({
      include: { business: { select: { name: true, timezone: true, archivedAt: true } } },
      orderBy: { createdAt: 'asc' },
    });
    return rows.map((b) => {
      const tz = b.timezone ?? b.business.timezone;
      return {
        id: b.id,
        businessId: b.businessId,
        name: b.name,
        businessName: b.business.name,
        timezone: tz && isValidTimeZone(tz) ? tz : DEFAULT_TZ,
        archived: !!b.archivedAt || !!b.business.archivedAt,
      };
    });
  }

  /** İzinle görülebilen şubeler; null: hepsi. */
  private allowed(access: Access, perm: string, self: boolean, branches: BranchRow[]): Set<string> | null {
    if (self || access.scopeOf(perm) === 'ACCOUNT') return null;
    return new Set(branches.filter((b) => access.coversBranch(perm, b)).map((b) => b.id));
  }

  async profile(access: Access, id: string, q: MemberMonthQueryDto, now = new Date()) {
    return this.db.run(access, async (tx) => {
      const m = await tx.membership.findUnique({
        where: { id },
        include: {
          user: { select: { fullName: true, email: true, phone: true, tillAccountId: true } },
          role: { select: { id: true, name: true, isOwner: true } },
          units: { select: { businessId: true, branchId: true } },
        },
      });
      if (!m) throw new NotFoundException('Kişi bulunamadı.');
      const branches = await this.branches(tx);
      const active = branches.filter((b) => !b.archived);
      const wp = expandUnits(m.units, active);
      const self = m.id === access.membershipId;
      if (!self && !coversPerson(access, 'MEMBER_VIEW', wp)) throw new NotFoundException('Kişi bulunamadı.');

      const sees = (perm: string) => (self ? access.has(perm) : coversPerson(access, perm, wp));
      const branchById = new Map(branches.map((b) => [b.id, b]));
      const tz = wp.branches[0]?.timezone ?? active[0]?.timezone ?? DEFAULT_TZ;
      const tzOf = (branchId: string) => branchById.get(branchId)?.timezone ?? tz;
      const today = localParts(now, tz).day;
      const month = q.month ?? today.slice(0, 7);
      const dates = daysOfMonth(month);
      const monthStart = zonedInstant(dates[0], 0, tz);
      const monthEnd = zonedInstant(addDays(dates[dates.length - 1], 1), 0, tz);
      const trendFirst = addMonths(month, -(TREND_MONTHS - 1));
      const trendStart = zonedInstant(`${trendFirst}-01`, 0, tz);

      const can = {
        attendance: sees('ATTENDANCE_VIEW'),
        shifts: sees('SHIFT_VIEW'),
        leaves: self || coversPerson(access, 'LEAVE_APPROVE', wp),
        pay: sees('PAYROLL_VIEW'),
        sales: sees('SALES_VIEW'),
        tasks: sees('TASK_VIEW'),
      };

      const unitLabels = m.units.map((u) => {
        if (u.branchId) {
          const b = branchById.get(u.branchId);
          return { businessId: b?.businessId ?? null, branchId: u.branchId, label: b ? `${b.businessName} · ${b.name}` : 'Şube' };
        }
        const b = branches.find((x) => x.businessId === u.businessId);
        return { businessId: u.businessId, branchId: null, label: b ? `${b.businessName} (tüm şubeler)` : 'İşletme' };
      });

      const person = {
        id: m.id,
        fullName: m.user.fullName,
        email: emailText(m.user.email),
        phone: m.user.phone,
        status: m.status,
        loginType: loginTypeOf(m.user),
        role: m.role,
        units: unitLabels,
        allBranches: wp.all,
        memberSince: m.createdAt,
        self,
      };

      // Mesai ve maliyet için kaydı ve vardiyaları bir kez yükle.
      const needWork = can.attendance || can.pay;
      const [records, shifts, monthLeaves] = needWork
        ? await Promise.all([
            tx.attendanceRecord.findMany({
              where: { membershipId: m.id, clockInAt: { gte: recordsFrom(trendStart), lt: recordsUntil(monthEnd) } },
              select: { id: true, branchId: true, membershipId: true, clockInAt: true, clockOutAt: true, clockOutMissing: true, breaks: BREAK_SELECT },
              orderBy: { clockInAt: 'asc' },
            }),
            tx.shift.findMany({
              where: { membershipId: m.id, startsAt: { gte: trendStart, lt: monthEnd } },
              select: { id: true, branchId: true, membershipId: true, startsAt: true, endsAt: true },
              orderBy: { startsAt: 'asc' },
            }),
            tx.leaveRequest.findMany({
              where: { membershipId: m.id, status: 'APPROVED', startDate: { lte: new Date(Date.parse(`${dates[dates.length - 1]}T00:00:00.000Z`) + 24 * HOUR) }, endDate: { gte: new Date(`${dates[0]}T00:00:00.000Z`) } },
              select: { membershipId: true, type: true, startDate: true, endDate: true, startMinute: true, endMinute: true },
            }),
          ])
        : [[], [], []];
      const leaveOn = (day: string) => monthLeaves.find((l) => iso(l.startDate) <= day && iso(l.endDate) >= day)?.type ?? null;

      // --- Mesai ---------------------------------------------------------------
      let attendance: unknown = null;
      let nowState: unknown = null;
      let recent: unknown = null;
      if (can.attendance) {
        const ok = this.allowed(access, 'ATTENDANCE_VIEW', self, branches);
        const inOk = (b: string) => ok === null || ok.has(b);
        const recs = records.filter((r) => inOk(r.branchId));
        const shs = shifts.filter((s) => inOk(s.branchId));
        const dayOfRec = (r: { clockInAt: Date; branchId: string }) => localParts(r.clockInAt, tzOf(r.branchId)).day;
        const dayOfShift = (s: { startsAt: Date; branchId: string }) => localParts(s.startsAt, tzOf(s.branchId)).day;
        const monthOf = (d: string) => d.slice(0, 7);

        const totals = { onTime: 0, late: 0, absent: 0, onLeave: 0, pending: 0, earlyLeave: 0, lateMinutes: 0, earlyLeaveMinutes: 0 };
        let missingClockOut = 0;
        let breakMinutes = 0;
        const days = dates.map((date) => {
          const dayRecs = recs.filter((r) => dayOfRec(r) === date);
          const durations = dayRecs.map((r) => recordDurations(r, now));
          const worked = durations.reduce((a, d) => a + d.netMinutes, 0);
          breakMinutes += durations.reduce((a, d) => a + d.breakMinutes, 0);
          const missing = durations.filter((d) => d.missingClockOut).length;
          missingClockOut += missing;
          const leaveType = leaveOn(date);
          const dayShifts = shs.filter((s) => dayOfShift(s) === date);
          let lateMinutes = 0;
          let earlyLeaveMinutes = 0;
          const outcomes = dayShifts.map((s) => {
            // Değerlendirmede kişinin bütün kayıtları sayılır (başka şubeye gelmiş olabilir).
            const res = evaluateShift(s, records, { graceMinutes: TEAM_GRACE_MINUTES, now, onLeave: awayFor(monthLeaves, s, tzOf(s.branchId)) });
            lateMinutes += res.lateMinutes;
            earlyLeaveMinutes += res.earlyLeaveMinutes;
            if (res.outcome === 'ON_TIME') totals.onTime++;
            else if (res.outcome === 'LATE') totals.late++;
            else if (res.outcome === 'ABSENT') totals.absent++;
            else if (res.outcome === 'ON_LEAVE') totals.onLeave++;
            else totals.pending++;
            if (res.earlyLeave) totals.earlyLeave++;
            return res.outcome;
          });
          totals.lateMinutes += lateMinutes;
          totals.earlyLeaveMinutes += earlyLeaveMinutes;
          const planned = dayShifts.reduce((a, s) => a + Math.round((s.endsAt.getTime() - s.startsAt.getTime()) / 60_000), 0);
          return {
            date,
            workedMinutes: worked,
            plannedMinutes: planned,
            status: dayStatus(outcomes, worked, monthLeaves.some((l) => l.startMinute === null && iso(l.startDate) <= date && iso(l.endDate) >= date)),
            lateMinutes,
            earlyLeaveMinutes,
            leaveType,
            missingClockOut: missing > 0,
          };
        });

        const trend = Array.from({ length: TREND_MONTHS }, (_, i) => {
          const mm = addMonths(trendFirst, i);
          return {
            month: mm,
            workedMinutes: recs.filter((r) => monthOf(dayOfRec(r)) === mm).reduce((a, r) => a + recordDurations(r, now).netMinutes, 0),
            plannedMinutes: shs
              .filter((s) => monthOf(dayOfShift(s)) === mm)
              .reduce((a, s) => a + Math.round((s.endsAt.getTime() - s.startsAt.getTime()) / 60_000), 0),
          };
        });

        attendance = {
          workedMinutes: days.reduce((a, d) => a + d.workedMinutes, 0),
          plannedMinutes: days.reduce((a, d) => a + d.plannedMinutes, 0),
          workedDays: days.filter((d) => d.workedMinutes > 0).length,
          breakMinutes,
          missingClockOut,
          shifts: { total: totals.onTime + totals.late + totals.absent + totals.onLeave + totals.pending, ...totals },
          punctualityPct: punctualityPct(totals.onTime, totals.late, totals.absent),
          averageLateMinutes: totals.late ? Math.round(totals.lateMinutes / totals.late) : 0,
          days,
          trend,
        };

        const lastRecords = await tx.attendanceRecord.findMany({
          where: { membershipId: m.id, ...(ok === null ? {} : { branchId: { in: [...ok] } }) },
          select: { id: true, branchId: true, clockInAt: true, clockOutAt: true, clockOutMissing: true, clockInMethod: true, source: true, breaks: BREAK_SELECT },
          orderBy: { clockInAt: 'desc' },
          take: RECENT_RECORDS,
        });
        recent = lastRecords.map((r) => {
          const d = recordDurations(r, now);
          return {
            id: r.id,
            branchId: r.branchId,
            branchName: branchById.get(r.branchId)?.name ?? '',
            clockInAt: r.clockInAt,
            clockOutAt: r.clockOutAt,
            netMinutes: d.netMinutes,
            breakMinutes: d.breakMinutes,
            missingClockOut: d.missingClockOut,
            method: r.clockInMethod,
            manual: r.source !== 'SELF',
          };
        });

        nowState = await this.nowOf(tx, m.id, ok, branchById, today, now, tz);
      }

      // --- Yaklaşan vardiyalar --------------------------------------------------
      let upcoming: unknown = null;
      if (can.shifts) {
        const ok = this.allowed(access, 'SHIFT_VIEW', self, branches);
        const rows = await tx.shift.findMany({
          where: {
            membershipId: m.id,
            endsAt: { gt: now },
            startsAt: { lt: new Date(now.getTime() + UPCOMING_DAYS * 24 * HOUR) },
            ...(ok === null ? {} : { branchId: { in: [...ok] } }),
          },
          select: { id: true, branchId: true, startsAt: true, endsAt: true, note: true },
          orderBy: { startsAt: 'asc' },
          take: 10,
        });
        upcoming = rows.map((s) => ({ id: s.id, branchId: s.branchId, branchName: branchById.get(s.branchId)?.name ?? '', startsAt: s.startsAt, endsAt: s.endsAt, note: s.note }));
      }

      // --- İzinler -------------------------------------------------------------
      let leaves: unknown = null;
      if (can.leaves) {
        const year = month.slice(0, 4);
        const yFrom = `${year}-01-01`;
        const yTo = `${year}-12-31`;
        const [yearRows, pendingRows, upcomingRows, historyRows] = await Promise.all([
          tx.leaveRequest.findMany({
            where: { membershipId: m.id, status: 'APPROVED', startDate: { lte: new Date(`${yTo}T00:00:00.000Z`) }, endDate: { gte: new Date(`${yFrom}T00:00:00.000Z`) } },
            select: { type: true, startDate: true, endDate: true },
          }),
          tx.leaveRequest.findMany({ where: { membershipId: m.id, status: 'PENDING' }, orderBy: { startDate: 'asc' }, take: 10 }),
          tx.leaveRequest.findMany({
            where: { membershipId: m.id, status: 'APPROVED', endDate: { gte: new Date(`${today}T00:00:00.000Z`) } },
            orderBy: { startDate: 'asc' },
            take: 5,
          }),
          tx.leaveRequest.findMany({ where: { membershipId: m.id }, orderBy: { createdAt: 'desc' }, take: 8 }),
        ]);
        const used = new Map<string, number>();
        for (const l of yearRows) {
          const s = iso(l.startDate) < yFrom ? yFrom : iso(l.startDate);
          const e = iso(l.endDate) > yTo ? yTo : iso(l.endDate);
          const n = Math.round((Date.parse(e) - Date.parse(s)) / 86_400_000) + 1;
          if (n > 0) used.set(l.type, (used.get(l.type) ?? 0) + n);
        }
        const view = (l: { id: string; type: string; status: string; startDate: Date; endDate: Date; note: string | null; createdAt: Date }) => ({
          id: l.id,
          type: l.type,
          status: l.status,
          startDate: iso(l.startDate),
          endDate: iso(l.endDate),
          days: Math.round((l.endDate.getTime() - l.startDate.getTime()) / 86_400_000) + 1,
          note: l.note,
          createdAt: l.createdAt,
        });
        const usedByType = [...used.entries()].map(([type, days]) => ({ type, days })).sort((a, b) => b.days - a.days);
        leaves = {
          year: Number(year),
          usedByType,
          usedDays: usedByType.reduce((a, u) => a + u.days, 0),
          pending: pendingRows.map(view),
          upcoming: upcomingRows.map(view),
          history: historyRows.map(view),
        };
      }

      // --- Ücret ve maliyet ------------------------------------------------------
      let pay: unknown = null;
      if (can.pay) {
        const ok = this.allowed(access, 'PAYROLL_VIEW', self, branches);
        const inOk = (b: string) => ok === null || ok.has(b);
        const rates = await tx.memberPayRate.findMany({
          where: { membershipId: m.id },
          select: { membershipId: true, payType: true, amount: true, monthlyHours: true, effectiveFrom: true },
        });
        const book = new RateBook(rates);
        const current = book.on(m.id, new Date(`${today}T00:00:00.000Z`));
        const next = rates
          .filter((r) => iso(r.effectiveFrom) > today)
          .sort((a, b) => a.effectiveFrom.getTime() - b.effectiveFrom.getTime())[0];
        const monthRecs = records.filter((r) => inOk(r.branchId) && r.clockInAt < monthEnd && r.clockInAt >= new Date(monthStart.getTime() - 24 * HOUR));
        const monthShifts = shifts.filter((s) => inOk(s.branchId) && s.startsAt >= new Date(monthStart.getTime() - 24 * HOUR));
        const used = new Set([...monthRecs.map((r) => r.branchId), ...monthShifts.map((s) => s.branchId)]);
        const windows: BranchDayWindow[] = [];
        for (const b of used) {
          const btz = tzOf(b);
          for (const d of dates) windows.push({ branchId: b, key: d, day: new Date(`${d}T00:00:00.000Z`), start: zonedInstant(d, 0, btz), end: zonedInstant(addDays(d, 1), 0, btz) });
        }
        const labor = laborByPersonDay(windows, monthRecs, monthShifts, book, now);
        const rateView = (r: (typeof rates)[number] | null | undefined) =>
          r ? { payType: r.payType, amount: r.amount, monthlyHours: r.monthlyHours, effectiveFrom: iso(r.effectiveFrom) } : null;
        pay = {
          current: rateView(current),
          upcoming: rateView(next),
          monthCost: Math.round(labor.rows.reduce((a, r) => a + r.cost, 0)),
          plannedCost: Math.round(labor.rows.reduce((a, r) => a + r.plannedCost, 0)),
          missingRate: labor.missingRate.length > 0 || (!current && windows.length > 0),
        };
      }

      // --- Satış ---------------------------------------------------------------
      let sales: unknown = null;
      if (can.sales) {
        const ok = this.allowed(access, 'SALES_VIEW', self, branches);
        const scope = ok === null ? Prisma.sql`TRUE` : Prisma.sql`s.branch_id = ANY(${[...ok]}::uuid[])`;
        const period = Prisma.sql`s.business_date BETWEEN ${dates[0]}::date AND ${dates.at(-1)}::date AND s.status = 'COMPLETED'`;
        const signed = Prisma.sql`((CASE WHEN s.type = 'RETURN' THEN -1 ELSE 1 END) * (s.total - s.non_revenue_total))`;
        // Kişinin satışı birden çok birimdeyse tutarlar toplanmaz: çok fişli birim gösterilir, ötekiler söylenir.
        const units = (await tx.$queryRaw<{ currency: string }[]>(Prisma.sql`
          SELECT upper(trim(s.currency)) AS currency FROM sales s
          WHERE ${period} AND ${scope} AND s.staff_membership_id = ${m.id}::uuid
          GROUP BY 1 ORDER BY COUNT(*) DESC, 1`)).map((r) => r.currency);
        const own = units.length ? Prisma.sql`${period} AND upper(trim(s.currency)) = ${units[0]}` : period;
        const [team, byDay, top] = await Promise.all([
          tx.$queryRaw<{ mid: string; net: number; receipts: number }[]>(Prisma.sql`
            SELECT s.staff_membership_id::text AS mid, COALESCE(SUM(${signed}), 0)::float8 AS net,
              COUNT(*) FILTER (WHERE s.type <> 'RETURN')::int AS receipts
            FROM sales s WHERE ${own} AND ${scope} AND s.staff_membership_id IS NOT NULL
            GROUP BY 1`),
          tx.$queryRaw<{ day: string; net: number }[]>(Prisma.sql`
            SELECT to_char(s.business_date, 'YYYY-MM-DD') AS day, COALESCE(SUM(${signed}), 0)::float8 AS net
            FROM sales s WHERE ${own} AND ${scope} AND s.staff_membership_id = ${m.id}::uuid
            GROUP BY 1`),
          tx.$queryRaw<{ name: string; quantity: number; revenue: number }[]>(Prisma.sql`
            SELECT i.name, COALESCE(SUM(CASE WHEN s.type = 'RETURN' THEN -i.quantity ELSE i.quantity END), 0)::float8 AS quantity,
              COALESCE(SUM(CASE WHEN s.type = 'RETURN' THEN -i.total ELSE i.total END), 0)::float8 AS revenue
            FROM sale_items i JOIN sales s ON s.id = i.sale_id
            WHERE ${own} AND ${scope} AND s.staff_membership_id = ${m.id}::uuid
            GROUP BY i.name ORDER BY revenue DESC, i.name ASC LIMIT 5`),
        ]);
        const ranked = team.map((t) => ({ mid: t.mid, net: num(t.net), receipts: num(t.receipts) })).sort((a, b) => b.net - a.net);
        const mine = ranked.find((t) => t.mid === m.id);
        const net = mine?.net ?? 0;
        const receipts = mine?.receipts ?? 0;
        const netByDay = new Map(byDay.map((r) => [r.day, num(r.net)]));
        sales = {
          currency: units[0] ?? null,
          otherCurrencies: units.slice(1),
          net,
          receipts,
          averageReceipt: receipts ? Math.round(net / receipts) : null,
          rank: mine ? ranked.findIndex((t) => t.mid === m.id) + 1 : null,
          teamSize: ranked.length,
          teamAverageNet: ranked.length ? Math.round(ranked.reduce((a, t) => a + t.net, 0) / ranked.length) : null,
          days: dates.map((d) => ({ date: d, net: netByDay.get(d) ?? 0 })),
          topProducts: top.map((t) => ({ name: t.name, quantity: num(t.quantity), revenue: num(t.revenue) })),
        };
      }

      // --- Görevler -------------------------------------------------------------
      let tasks: unknown = null;
      if (can.tasks) {
        const ok = this.allowed(access, 'TASK_VIEW', self, branches);
        const base = { assigneeId: m.id, ...(ok === null ? {} : { branchId: { in: [...ok] } }) };
        const [done, open, overdue] = await Promise.all([
          tx.task.count({ where: { ...base, status: 'DONE', completedAt: { gte: monthStart, lt: monthEnd } } }),
          tx.task.count({ where: { ...base, status: 'OPEN' } }),
          tx.task.count({ where: { ...base, status: 'OPEN', submittedAt: null, dueAt: { lt: now } } }),
        ]);
        tasks = { doneThisMonth: done, open, overdue };
      }

      return {
        month,
        today,
        timeZone: tz,
        person,
        visible: can,
        now: nowState,
        attendance,
        recent,
        upcoming,
        leaves,
        pay,
        sales,
        tasks,
      };
    });
  }

  /** Kişinin şu anki durumu: açık kaydı (işte/molada), bugün onaylı izni ya da yok. */
  private async nowOf(tx: Tx, membershipId: string, ok: Set<string> | null, branchById: Map<string, BranchRow>, today: string, now: Date, tz: string) {
    const open = await tx.attendanceRecord.findFirst({
      where: { membershipId, clockOutAt: null, clockOutMissing: false, ...(ok === null ? {} : { branchId: { in: [...ok] } }) },
      select: { branchId: true, clockInAt: true, clockOutAt: true, breaks: { select: { startedAt: true, endedAt: true } } },
      orderBy: { clockInAt: 'desc' },
    });
    if (open && !isForgottenOpen(open, now)) {
      const openBreak = open.breaks.find((b) => b.endedAt === null);
      return {
        state: (openBreak ? 'ON_BREAK' : 'WORKING') as NowState,
        since: openBreak ? openBreak.startedAt : open.clockInAt,
        branchName: branchById.get(open.branchId)?.name ?? null,
        leaveType: null,
      };
    }
    const leaves = await tx.leaveRequest.findMany({
      where: { membershipId, status: 'APPROVED', startDate: { lte: new Date(`${today}T00:00:00.000Z`) }, endDate: { gte: new Date(`${today}T00:00:00.000Z`) } },
      select: { type: true, startDate: true, endDate: true, startMinute: true, endMinute: true },
    });
    const leave = leaves.find((l) => onLeaveNow(l, today, now, tz));
    if (leave) return { state: 'ON_LEAVE' as NowState, since: null, branchName: null, leaveType: leave.type };
    return { state: 'OFF' as NowState, since: null, branchName: null, leaveType: null };
  }

  /**
   * Kişi listesi için: yetkilinin mesaisini görebildiği kişilerin şu anki
   * durumu ve ayın toplamları. Görülemeyen kişi listede yer almaz.
   */
  async overview(access: Access, q: MemberMonthQueryDto, now = new Date()) {
    return this.db.run(access, async (tx) => {
      if (!access.has('ATTENDANCE_VIEW')) return { month: null, people: [] };
      const branches = await this.branches(tx);
      const active = branches.filter((b) => !b.archived);
      const tz = active[0]?.timezone ?? DEFAULT_TZ;
      const tzOf = new Map(branches.map((b) => [b.id, b.timezone]));
      const today = localParts(now, tz).day;
      const month = q.month ?? today.slice(0, 7);
      const dates = daysOfMonth(month);
      const monthStart = zonedInstant(dates[0], 0, tz);
      const monthEnd = zonedInstant(addDays(dates[dates.length - 1], 1), 0, tz);

      const members = await tx.membership.findMany({ select: { id: true, units: { select: { businessId: true, branchId: true } } } });
      const ids = members
        .filter((m) => m.id === access.membershipId || coversPerson(access, 'ATTENDANCE_VIEW', expandUnits(m.units, active)))
        .map((m) => m.id);
      if (ids.length === 0) return { month, people: [] };
      const ok = access.scopeOf('ATTENDANCE_VIEW') === 'ACCOUNT' ? null : new Set(branches.filter((b) => access.coversBranch('ATTENDANCE_VIEW', b)).map((b) => b.id));
      const inOk = (b: string, mid: string) => ok === null || ok.has(b) || mid === access.membershipId;

      const [records, shifts, leaves, openRecs] = await Promise.all([
        tx.attendanceRecord.findMany({
          where: { membershipId: { in: ids }, clockInAt: { gte: recordsFrom(monthStart), lt: recordsUntil(monthEnd) } },
          select: { branchId: true, membershipId: true, clockInAt: true, clockOutAt: true, clockOutMissing: true, breaks: BREAK_SELECT },
        }),
        tx.shift.findMany({
          where: { membershipId: { in: ids }, startsAt: { gte: monthStart, lt: monthEnd } },
          select: { id: true, branchId: true, membershipId: true, startsAt: true, endsAt: true },
        }),
        tx.leaveRequest.findMany({
          where: { membershipId: { in: ids }, status: 'APPROVED', startDate: { lte: new Date(Date.parse(`${[dates[dates.length - 1], today].sort()[1]}T00:00:00.000Z`) + 24 * HOUR) }, endDate: { gte: new Date(`${[dates[0], today].sort()[0]}T00:00:00.000Z`) } },
          select: { membershipId: true, type: true, startDate: true, endDate: true, startMinute: true, endMinute: true },
        }),
        tx.attendanceRecord.findMany({
          where: { membershipId: { in: ids }, clockOutAt: null, clockOutMissing: false },
          select: { branchId: true, membershipId: true, clockInAt: true, clockOutAt: true, clockOutMissing: true, breaks: { select: { startedAt: true, endedAt: true } } },
          orderBy: { clockInAt: 'desc' },
        }),
      ]);
      const branchName = new Map(branches.map((b) => [b.id, b.name]));
      const leaveNow = (mid: string) => leaves.find((l) => l.membershipId === mid && onLeaveNow(l, today, now, tz)) ?? null;

      const people = ids.map((mid) => {
        const recs = records.filter((r) => r.membershipId === mid && inOk(r.branchId, mid));
        const inMonth = recs.filter((r) => dates.includes(localParts(r.clockInAt, tzOf.get(r.branchId) ?? tz).day));
        const workedMinutes = inMonth.reduce((a, r) => a + recordDurations(r, now).netMinutes, 0);
        const mine = records.filter((r) => r.membershipId === mid);
        let late = 0;
        let absent = 0;
        let plannedMinutes = 0;
        for (const s of shifts) {
          if (s.membershipId !== mid || !inOk(s.branchId, mid)) continue;
          plannedMinutes += Math.round((s.endsAt.getTime() - s.startsAt.getTime()) / 60_000);
          const res = evaluateShift(s, mine, { graceMinutes: TEAM_GRACE_MINUTES, now, onLeave: awayFor(leaves, s, tzOf.get(s.branchId) ?? tz) });
          if (res.outcome === 'LATE') late++;
          else if (res.outcome === 'ABSENT') absent++;
        }
        const open = openRecs.find((r) => r.membershipId === mid && inOk(r.branchId, mid) && !isForgottenOpen(r, now));
        let state: { state: NowState; since: Date | null; branchName: string | null; leaveType: string | null };
        if (open) {
          const ob = open.breaks.find((b) => b.endedAt === null);
          state = { state: ob ? 'ON_BREAK' : 'WORKING', since: ob ? ob.startedAt : open.clockInAt, branchName: branchName.get(open.branchId) ?? null, leaveType: null };
        } else {
          const l = leaveNow(mid);
          state = l ? { state: 'ON_LEAVE', since: null, branchName: null, leaveType: l.type } : { state: 'OFF', since: null, branchName: null, leaveType: null };
        }
        return { membershipId: mid, now: state, workedMinutes, plannedMinutes, late, absent };
      });
      return { month, people };
    });
  }
}
