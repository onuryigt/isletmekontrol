import { Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { Access } from '../access/access';
import { CurrentAccess, RequirePermission } from '../common/decorators';
import { PrismaService } from '../db/prisma.service';
import { coveredBranch, visibleBranches } from '../finance/finance-common';
import { moduleDisabled } from '../modules/errors';
import { AttendanceService } from '../workforce/attendance.service';
import { MobilePeriod, mobilePeriod, mobileReport } from './mobile-report';

@Controller('pos-admin/mobile')
export class MobilePosController {
  constructor(private readonly db: PrismaService, private readonly attendance: AttendanceService) {}

  /** Özetler, onay kapsamıyla ilgili rapor izninin kesişiminde kalır. */
  @Get('notices')
  @RequirePermission('POS_APPROVE')
  notices(@CurrentAccess() access: Access) {
    if (!access.moduleEnabled('POS')) throw moduleDisabled('POS');
    return this.db.run(access, async tx => {
      const branches = await visibleBranches(tx, access, ['POS_APPROVE']);
      const accountId = access.accountId;
      const drawers = branches.filter(b => access.coversBranch('POS_REPORTS_VIEW', b)).map(b => b.id);
      const deliveries = branches.filter(b => access.coversBranch('SALES_VIEW', b)).map(b => b.id);
      const sessions = await tx.posDrawerSession.findMany({
        where: { accountId, branchId: { in: drawers }, closedAt: null },
        select: { branchId: true, openedAt: true },
      });
      const orders = await tx.posDelivery.groupBy({
        by: ['branchId'], where: { accountId, branchId: { in: deliveries }, status: 'PENDING' }, _count: true,
      });
      return {
        sessions,
        orders: orders.map(o => ({ branchId: o.branchId, count: o._count })),
      };
    });
  }

  @Get(':id/sales')
  @RequirePermission('SALES_VIEW')
  sales(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string, @Query() query: MobilePeriod) {
    if (!access.moduleEnabled('POS')) throw moduleDisabled('POS');
    return this.db.run(access, async tx => {
      const branch = await coveredBranch(tx, access, id, ['SALES_VIEW']);
      return mobileReport(tx, access.accountId, id, mobilePeriod(branch, query, new Date()), access.coversBranch('STOCK_VIEW', branch));
    }, { timeoutMs: 30000 });
  }

  @Get(':id/attendance')
  @RequirePermission('ATTENDANCE_VIEW')
  async hours(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string, @Query() query: MobilePeriod) {
    const branch = await this.db.run(access, tx => coveredBranch(tx, access, id, ['ATTENDANCE_VIEW']));
    const dates = mobilePeriod(branch, query, new Date());
    const rows = await this.attendance.list(access, { branchId: id, from: dates.from.toISOString(), to: dates.to.toISOString() });
    return { ...dates, rows: rows.map(r => ({
      id: r.id, name: r.personName, start: r.clockInAt, end: r.missingClockOut ? null : r.clockOutAt, missing: r.missingClockOut,
      minutes: r.netMinutes, pause: r.breakMinutes, resting: !!r.openBreak, late: r.plan?.lateMinutes, early: r.plan?.earlyLeaveMinutes,
    })) };
  }
}
