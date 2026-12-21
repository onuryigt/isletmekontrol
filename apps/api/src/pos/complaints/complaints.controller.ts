import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import type { Access } from '../../access/access';
import { CurrentAccess, RequirePermission } from '../../common/decorators';
import { PrismaService, Tx } from '../../db/prisma.service';
import { adminScope, BranchScope } from '../delivery/settings';
import { actOnComplaint, complaintDetail, complaintStaff, createComplaint, fromFeedback, listComplaints } from './complaints';
import { ComplaintActionDto, ComplaintCreateDto } from './complaints.dto';

const Id = (name = 'id') => Param(name, new ParseUUIDPipe());

@Controller('pos/complaints/:branchId')
@RequirePermission('POS_MANAGE')
export class PosComplaintsController {
  constructor(private db: PrismaService) { }
  private run<T>(access: Access, id: string, fn: (tx: Tx, s: BranchScope) => Promise<T>) {
    return this.db.run(access, async tx => fn(tx, await adminScope(tx, access, id)));
  }
  @Get()
  list(@CurrentAccess() a: Access, @Id('branchId') b: string, @Query('tab') tab?: string, @Query('q') q?: string) {
    return this.run(a, b, (tx, s) => listComplaints(tx, s, tab, q ?? ''));
  }
  @Get('staff')
  staff(@CurrentAccess() a: Access, @Id('branchId') b: string) { return this.run(a, b, complaintStaff); }
  @Get(':id')
  detail(@CurrentAccess() a: Access, @Id('branchId') b: string, @Id() id: string) { return this.run(a, b, (tx, s) => complaintDetail(tx, s, id)); }
  @Post()
  create(@CurrentAccess() a: Access, @Id('branchId') b: string, @Body() dto: ComplaintCreateDto) {
    return this.run(a, b, (tx, s) => createComplaint(tx, s, a, dto));
  }
  @Post('from-feedback/:id')
  convert(@CurrentAccess() a: Access, @Id('branchId') b: string, @Id() id: string) {
    return this.run(a, b, (tx, s) => fromFeedback(tx, s, id, a));
  }
  @Post(':id/action')
  act(@CurrentAccess() a: Access, @Id('branchId') b: string, @Id() id: string, @Body() dto: ComplaintActionDto) {
    return this.run(a, b, (tx, s) => actOnComplaint(tx, s, a, id, dto));
  }
}
