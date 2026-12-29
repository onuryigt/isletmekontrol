import { Controller, Get, Header, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { Access } from '../access/access';
import { CurrentAccess, RequirePermission } from '../common/decorators';
import { PrismaService } from '../db/prisma.service';
import { coveredBranch, visibleBranches } from '../finance/finance-common';
import { moduleDisabled } from '../modules/errors';
import { AttendanceService } from '../workforce/attendance.service';
import { requirePosBranch } from './branch-availability';
import { unfinishedDays } from './drawer/days';
import { tillName } from './drawer/tills';
import { MobilePeriod, mobilePeriod, mobileReport, mobileSummary, mobileTotal } from './mobile-report';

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
        select: { branchId: true, drawerId: true, openedAt: true },
        orderBy: { openedAt: 'asc' },
      });
      // Kasanın adı yalnız birden çok kasası olan şubede yazılır.
      const tills = await tx.posDrawer.findMany({ where: { accountId, archivedAt: null, branchId: { in: sessions.map(s => s.branchId) } }, select: { id: true, branchId: true, name: true } });
      const several = (branchId: string) => tills.filter(t => t.branchId === branchId).length > 1;
      const orders = await tx.posDelivery.groupBy({
        by: ['branchId'], where: { accountId, branchId: { in: deliveries }, status: 'PENDING' }, _count: true,
      });
      // Kasası sayılıp gün sonu alınmamış günler; şube ve modül bu yüzden kapatılamaz.
      const days = await unfinishedDays(tx, accountId, drawers);
      return {
        sessions: sessions.map(({ drawerId, ...s }) => several(s.branchId) ? { ...s, drawerName: tillName(tills.find(t => t.id === drawerId)) } : s),
        ...(days.length ? { unfinishedDays: days } : {}),
        orders: orders.map(o => ({ branchId: o.branchId, count: o._count })),
      };
    });
  }

  /** Satışını görebildiği, satış ekranı açık bütün şubeler tek istekte. */
  @Get('total')
  @Header('Cache-Control', 'no-store')
  @RequirePermission('SALES_VIEW')
  total(@CurrentAccess() access: Access, @Query() query: MobilePeriod) {
    if (!access.moduleEnabled('POS')) throw moduleDisabled('POS');
    if (!access.moduleEnabled('SALES')) throw moduleDisabled('SALES');
    return this.db.run(access, async tx => {
      const branches = (await visibleBranches(tx, access, ['SALES_VIEW'])).filter(b => !access.moduleBlockedAt('POS', b.id));
      return mobileTotal(tx, access.accountId, branches, query, new Date());
    }, { timeoutMs: 30000 });
  }

  @Get(':id/summary')
  @Header('Cache-Control', 'no-store')
  @RequirePermission('SALES_VIEW')
  summary(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string) {
    if (!access.moduleEnabled('POS')) throw moduleDisabled('POS');
    if (!access.moduleEnabled('SALES')) throw moduleDisabled('SALES');
    return this.db.run(access, async tx => {
      const branch = await coveredBranch(tx, access, id, ['SALES_VIEW'], { active: true });
      await requirePosBranch(tx, access.accountId, branch.id);
      return mobileSummary(tx, access.accountId, branch, new Date());
    });
  }

  @Get(':id/sales')
  @RequirePermission('SALES_VIEW')
  sales(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string, @Query() query: MobilePeriod) {
    if (!access.moduleEnabled('POS')) throw moduleDisabled('POS');
    return this.db.run(access, async tx => {
      const branch = await coveredBranch(tx, access, id, ['SALES_VIEW']);
      await requirePosBranch(tx, access.accountId, branch.id);
      return mobileReport(tx, access.accountId, branch, mobilePeriod(branch, query, new Date()), access.coversBranch('STOCK_VIEW', branch));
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
