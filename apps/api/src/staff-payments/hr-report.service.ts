/**
 * İK raporu (46. aşama): bir işletmenin dönemindeki çalışma, devam, izin,
 * dakiklik ve kadro değişikliklerini tek raporda toplar; PDF olarak da
 * indirilir. Yetki: REPORT_VIEW (puantaj ve raporlarla aynı kapsam).
 * Yetkili ücretleri de görebiliyorsa (PAYROLL_VIEW) rapora tahmini maaş ve
 * dönem ödemeleri bölümü eklenir; görmüyorsa o bölüm hiç gelmez.
 */
import { ForbiddenException, Injectable } from '@nestjs/common';

import { Access } from '../access/access';
import { PrismaService } from '../db/prisma.service';
import { LEAVE_TYPE_LABEL } from '../notifications/format';
import { ReportsService } from '../reports/reports.service';
import { TimesheetService } from '../timesheet/timesheet.service';
import { activeBranches, coversPerson, expandUnits } from '../workforce/workplace';
import { PayEstimatesService } from './pay-estimates.service';
import { HrReportQueryDto } from './staff-payments.dto';
import { PAYROLL_VIEW } from './staff-payments.service';
import { labelText } from '../i18n/label-text';

const dbDay = (s: string) => new Date(`${s}T00:00:00.000Z`);
const iso = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

@Injectable()
export class HrReportService {
  constructor(
    private readonly db: PrismaService,
    private readonly timesheets: TimesheetService,
    private readonly reports: ReportsService,
    private readonly estimates: PayEstimatesService,
  ) {}

  async report(access: Access, q: HrReportQueryDto, now = new Date()) {
    if (!access.has('REPORT_VIEW')) throw new ForbiddenException('Rapor görme yetkiniz yok.');
    const ts = await this.timesheets.timesheet(access, { month: q.month, from: q.from, to: q.to, businessId: q.businessId, branchId: q.branchId, membershipId: q.membershipId }, now);
    const punct = await this.reports.punctuality(access, { from: ts.from, to: ts.to, businessId: ts.business.id, branchId: q.branchId, membershipId: q.membershipId }, now);
    const ids = new Set(ts.rows.map((r) => r.membershipId));
    const lateOf = new Map(punct.rows.filter((r) => ids.has(r.membershipId)).map((r) => [r.membershipId, r]));

    // Kadro: dönemde işe giren ve ayrılan, yetkilinin kapsadığı ve bu işletmede çalışan kişiler.
    const staffing = await this.db.run(access, async (tx) => {
      const branches = await activeBranches(tx);
      const branchIds = new Set(ts.branches.map((b) => b.id));
      const members = await tx.membership.findMany({
        where: {
          ...(q.membershipId ? { id: q.membershipId } : {}),
          OR: [{ hiredOn: { gte: dbDay(ts.from), lte: dbDay(ts.to) } }, { leftOn: { gte: dbDay(ts.from), lte: dbDay(ts.to) } }],
        },
        include: { user: { select: { fullName: true } }, units: { select: { businessId: true, branchId: true } } },
      });
      const unitsByMember = new Map(members.map((m) => [m.id, m.units]));
      // Ayrılan kişinin şubesi arşivlenmiş olabilir; birim doğrudan şubeye bakılarak da eşleşir.
      const inScope = members.filter((m) => {
        const wp = expandUnits(unitsByMember.get(m.id) ?? [], branches);
        if (!coversPerson(access, 'REPORT_VIEW', wp)) return false;
        if (wp.all) return true;
        return wp.branches.some((b) => branchIds.has(b.id)) || m.units.some((u) => (u.branchId && branchIds.has(u.branchId)) || u.businessId === ts.business.id);
      });
      return {
        hires: inScope
          .filter((m) => m.hiredOn && iso(m.hiredOn)! >= ts.from && iso(m.hiredOn)! <= ts.to)
          .map((m) => ({ membershipId: m.id, personName: m.user.fullName, day: iso(m.hiredOn)! }))
          .sort((a, b) => a.day.localeCompare(b.day)),
        departures: inScope
          .filter((m) => m.leftOn && iso(m.leftOn)! >= ts.from && iso(m.leftOn)! <= ts.to)
          .map((m) => ({ membershipId: m.id, personName: m.user.fullName, day: iso(m.leftOn)! }))
          .sort((a, b) => a.day.localeCompare(b.day)),
      };
    });

    const rows = ts.rows.map((r) => {
      const p = lateOf.get(r.membershipId);
      return {
        membershipId: r.membershipId,
        personName: r.personName,
        workedDays: r.totals.workedDays,
        netMinutes: r.totals.netMinutes,
        overtimeMinutes: r.totals.overtimeMinutes,
        approvedOvertimeMinutes: r.approvedOvertimeMinutes,
        restDayWorkMinutes: r.totals.restDayWorkMinutes,
        holidayWorkMinutes: r.totals.holidayWorkMinutes,
        leaveDays: r.totals.leaveDays,
        leaveDaysByType: r.totals.leaveDaysByType,
        absentDays: r.totals.absentDays,
        openDays: r.totals.openDays,
        shifts: p?.shifts ?? 0,
        late: p?.late ?? 0,
        lateMinutes: p?.lateMinutes ?? 0,
        earlyLeave: p?.earlyLeave ?? 0,
      };
    });
    const leaveByType = Object.keys(LEAVE_TYPE_LABEL).map((type) => ({ type, label: labelText(LEAVE_TYPE_LABEL[type]), days: rows.reduce((s, r) => s + (r.leaveDaysByType[type] ?? 0), 0) }));

    let pay: null | { rows: { membershipId: string; personName: string; total: number; accruedInPeriod: number; paidInPeriod: number; balance: number; priced: boolean }[]; total: number; paidInPeriod: number } = null;
    if (access.has(PAYROLL_VIEW)) {
      try {
        const e = await this.estimates.summary(access, { from: ts.from, to: ts.to, businessId: ts.business.id, branchId: q.branchId }, now);
        const pr = e.rows
          .filter((x) => !q.membershipId || x.membershipId === q.membershipId)
          .map((x) => ({ membershipId: x.membershipId, personName: x.personName, total: x.totals.total, accruedInPeriod: x.ledger.accruedInPeriod, paidInPeriod: x.ledger.paidInPeriod, balance: x.ledger.balance, priced: !!x.rate }));
        pay = { rows: pr, total: pr.reduce((s, x) => s + x.total, 0), paidInPeriod: pr.reduce((s, x) => s + x.paidInPeriod, 0) };
      } catch (err) {
        // Ücret kapsamı bu işletmeyi içermiyorsa bölüm gelmez.
        if (!(err instanceof ForbiddenException)) throw err;
      }
    }

    const sum = (f: (r: (typeof rows)[number]) => number) => rows.reduce((s, r) => s + f(r), 0);
    return {
      business: ts.business,
      businesses: ts.businesses,
      branches: ts.branches,
      from: ts.from,
      to: ts.to,
      timeZone: ts.timeZone,
      membershipId: q.membershipId ?? null,
      rows,
      totals: {
        people: rows.length,
        workedDays: sum((r) => r.workedDays),
        netMinutes: sum((r) => r.netMinutes),
        overtimeMinutes: sum((r) => r.overtimeMinutes),
        approvedOvertimeMinutes: sum((r) => r.approvedOvertimeMinutes),
        leaveDays: sum((r) => r.leaveDays),
        absentDays: sum((r) => r.absentDays),
        openDays: sum((r) => r.openDays),
        shifts: sum((r) => r.shifts),
        late: sum((r) => r.late),
        lateMinutes: sum((r) => r.lateMinutes),
        earlyLeave: sum((r) => r.earlyLeave),
      },
      leaveByType,
      staffing,
      pay,
    };
  }
}
